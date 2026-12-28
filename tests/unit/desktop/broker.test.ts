import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  BrokerError,
  type BrokerHandle,
  brokerSession,
  cancel,
  closeBroker,
  decide,
  isBrokerAvailable,
  openBroker,
  pending,
  readAudit,
  readRequest,
  requestApproval,
  sweepExpired,
} from "../../../packages/desktop/src/broker.js";

let t = 0;
const now = () => t;

async function scratch(): Promise<string> {
  return mkdtemp(path.join(tmpdir(), "ackit-broker-"));
}

describe("ackit desktop broker (private IPC, fail-closed)", () => {
  let dir = "";
  let handles: BrokerHandle[] = [];

  beforeEach(async () => {
    // Real-time-based deterministic clock: the broker's liveness marker uses
    // file mtimes, so the test clock must track wall time.
    t = Date.now();
    dir = await scratch();
    handles = [];
  });

  afterEach(async () => {
    for (const h of handles) await closeBroker(h).catch(() => {});
    await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });

  async function open() {
    const h = await openBroker({ dir, now });
    handles.push(h);
    return h;
  }

  it("opens a live broker and reports an active session", async () => {
    const h = await open();
    expect(await isBrokerAvailable(dir, now)).toBe(true);
    const session = await brokerSession(h);
    expect(session.active).toBe(true);
    expect(session.approvalDir).toBe(dir);
    const audit = await readAudit(h);
    expect(audit.some((l) => l.includes('"opened"'))).toBe(true);
  });

  it("resolves a nonce-bound approval once and hides nonces from producers", async () => {
    const h = await open();
    const { id, result } = await requestApproval(h, {
      action: "READ FILE",
      target: "fixture",
      choices: ["deny", "once"],
      expires: t + 60000,
    });
    const list = await pending(h);
    expect(list).toHaveLength(1);
    expect(list[0]?.id).toBe(id);
    expect("nonce" in (list[0] as object)).toBe(false);
    const stored = await readRequest(h, id);
    expect(stored?.nonce).toMatch(/^[a-f0-9]{48}$/);
    await expect(decide(h, id, "0".repeat(48), "once")).rejects.toThrow(BrokerError);
    await expect(decide(h, id, stored?.nonce ?? "", "always")).rejects.toThrow(BrokerError);
    await expect(decide(h, id, stored?.nonce ?? "", "once")).resolves.toBe("once");
    await expect(result).resolves.toBe("once");
    await expect(decide(h, id, stored?.nonce ?? "", "once")).rejects.toThrow(BrokerError);
    expect(await pending(h)).toHaveLength(0);
    await cancel(h, id);
    const audit = await readAudit(h);
    expect(audit.some((line) => line.includes(id) && line.includes('"canceled"'))).toBe(false);
  });

  it("fails expired approvals closed with originals untouched", async () => {
    const h = await open();
    const { id, result } = await requestApproval(h, {
      action: "WRITE FILE",
      target: "fixture",
      choices: ["deny", "once"],
      expires: t + 1000,
    });
    const stored = await readRequest(h, id);
    t += 2000;
    await expect(result).resolves.toBe("deny");
    // The expired request was swept by the result loop: deciding afterwards
    // fails closed as unknown (never as an approval).
    await expect(decide(h, id, stored?.nonce ?? "", "once")).rejects.toThrow(
      /unknown approval request|expired/i,
    );
    expect(await pending(h)).toHaveLength(0);
  });

  it("cancels queued approvals and rejects invalid requests", async () => {
    const h = await open();
    const { id, result } = await requestApproval(h, {
      action: "LIST DIRECTORY",
      target: "fixture",
      choices: ["deny", "once"],
      expires: t + 60000,
    });
    expect(await cancel(h, id)).toBe(true);
    expect(await cancel(h, id)).toBe(false);
    await expect(result).resolves.toBe("deny");
    await expect(
      requestApproval(h, { action: "X", target: "y", choices: ["deny", "once"], expires: t - 1 }),
    ).rejects.toThrow(/expiry/i);
    await expect(
      requestApproval(h, {
        action: "X",
        target: "y",
        choices: ["once", "once"] as unknown as ["deny", "once"],
        expires: t + 1000,
      }),
    ).rejects.toThrow();
  });

  // TASK-0175: cancel must atomically win against a decision whose
  // read-before-write interleave lands after the sweep. Simulated
  // deterministically: cancel completes, then the decision's exclusive
  // write lands (exactly what decide()'s wx write does when its read
  // preceded the sweep). The consumer must still resolve "deny".
  it("a decision landing after cancel completes cannot grant (fail-closed)", async () => {
    const h = await open();
    const { id, result } = await requestApproval(h, {
      action: "READ FILE",
      target: "fixture",
      choices: ["deny", "once"],
      expires: t + 60000,
    });
    const stored = await readRequest(h, id);
    expect(await cancel(h, id)).toBe(true);
    // The racing decide() write: exclusive-create, as decide() does.
    await expect(
      writeFile(
        path.join(dir, `dec-${id}.json`),
        JSON.stringify({ nonce: stored?.nonce, choice: "once" }),
        {
          flag: "wx",
          mode: 0o600,
        },
      ),
    ).rejects.toMatchObject({ code: "EEXIST" });
    await expect(result).resolves.toBe("deny");
  });

  it("concurrent decide/cancel never grants after cancel claimed the request", async () => {
    const h = await open();
    for (let i = 0; i < 120; i++) {
      const { id, result } = await requestApproval(h, {
        action: "READ FILE",
        target: "fixture",
        choices: ["deny", "once"],
        expires: t + 60000,
      });
      const stored = await readRequest(h, id);
      const decideP = (async () => {
        await new Promise((r) => setTimeout(r, i % 3));
        return decide(h, id, stored?.nonce ?? "", "once").catch(() => null);
      })();
      const canceled = await cancel(h, id);
      const decided = await decideP;
      const resolved = await result;
      // Security invariant: a cancel that claimed the request (tombstone
      // won) must never coexist with a grant. The converse is not asserted:
      // cancel-after-decide may sweep before the consumer poll, resolving
      // deny despite a granted decide() — fail-closed, pre-existing.
      expect(canceled && resolved === "once").toBe(false);
      if (resolved === "once") expect(decided).toBe("once");
    }
  });

  it("refuses a second live owner and recovers a stale lock", async () => {
    const h = await open();
    await expect(openBroker({ dir, now })).rejects.toThrow(/owned by a live broker/);
    await closeBroker(h);
    expect(await isBrokerAvailable(dir, now)).toBe(false);
    await expect(
      requestApproval(h, {
        action: "X",
        target: "y",
        choices: ["deny"],
        expires: t + 1000,
      }),
    ).rejects.toThrow(/closed/i);
    await writeFile(
      path.join(dir, "broker.lock"),
      JSON.stringify({ pid: 1073741824, owner: "b".repeat(48) }),
    );
    const h2 = await openBroker({ dir, now });
    handles.push(h2);
    expect(await isBrokerAvailable(dir, now)).toBe(true);
  });

  it("sweeps expired requests and keeps a bounded audit", async () => {
    const h = await open();
    await requestApproval(h, {
      action: "A",
      target: "one",
      choices: ["deny"],
      expires: t + 1000,
    });
    await requestApproval(h, {
      action: "B",
      target: "two",
      choices: ["deny"],
      expires: t + 60000,
    });
    t += 5000;
    expect(await sweepExpired(h)).toBeGreaterThanOrEqual(1);
    expect((await pending(h)).map((p) => p.action)).toEqual(["B"]);
    const audit = await readAudit(h, 10);
    expect(audit.length).toBeGreaterThan(0);
    expect(audit.every((l) => l.length <= 4000)).toBe(true);
  });

  it("accepts native timed/session read choices and rejects forged ones", async () => {
    const h = await open();
    const { id, result } = await requestApproval(h, {
      action: "READ FILE",
      target: "fixture",
      choices: ["deny", "once", "session", "15m", "1h", "24h"],
      expires: t + 60000,
    });
    const stored = await readRequest(h, id);
    // A choice outside the request list is forged: fail closed.
    await expect(decide(h, id, stored?.nonce ?? "", "always")).rejects.toThrow(BrokerError);
    await expect(decide(h, id, stored?.nonce ?? "", "1h")).resolves.toBe("1h");
    await expect(result).resolves.toBe("1h");
  });

  it("rejects a sibling peer's decision on another directory's request", async () => {
    const h = await open();
    const { id, result } = await requestApproval(h, {
      action: "READ FILE",
      target: "fixture",
      choices: ["deny", "once"],
      expires: t + 60000,
    });
    const stored = await readRequest(h, id);
    // A second broker bound to its own private directory is a dummy
    // sibling local peer: even with the exact id + nonce, it must not
    // resolve a request it does not own (authority is directory-bound).
    const dirB = await scratch();
    try {
      const peer = await openBroker({ dir: dirB, now });
      handles.push(peer);
      await expect(decide(peer, id, stored?.nonce ?? "", "once")).rejects.toThrow(BrokerError);
      expect(await pending(peer)).toHaveLength(0);
    } finally {
      await rm(dirB, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
    // The owning broker still holds the undecided request exactly once.
    expect(await pending(h)).toHaveLength(1);
    await expect(decide(h, id, stored?.nonce ?? "", "once")).resolves.toBe("once");
    await expect(result).resolves.toBe("once");
  });

  it("accepts persistent and block read choices and rejects forged ones", async () => {
    const h = await open();
    const { id, result } = await requestApproval(h, {
      action: "READ FILE",
      target: "fixture",
      choices: ["deny", "once", "session", "persistent", "block"],
      expires: t + 60000,
    });
    const stored = await readRequest(h, id);
    await expect(decide(h, id, stored?.nonce ?? "", "always")).rejects.toThrow(BrokerError);
    await expect(decide(h, id, stored?.nonce ?? "", "persistent")).resolves.toBe("persistent");
    await expect(result).resolves.toBe("persistent");
    const second = await requestApproval(h, {
      action: "READ FILE",
      target: "fixture",
      choices: ["deny", "once", "block"],
      expires: t + 60000,
    });
    const stored2 = await readRequest(h, second.id);
    await expect(decide(h, second.id, stored2?.nonce ?? "", "block")).resolves.toBe("block");
    await expect(second.result).resolves.toBe("block");
  });
});
