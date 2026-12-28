import { realpathSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type BrokerHandle, openBroker, readAudit } from "../../../packages/desktop/src/broker.js";
import { startLegacyProducer } from "../../../packages/desktop/src/legacy-producer.js";
import { LocalCore } from "../../../packages/local-tools/src/index.js";

function scratchBase(): string {
  // Policy roots reject home-nested paths by design (and on Windows the
  // AppData containment of tmpdir()), so tests use a runner-provided or
  // machine-local base outside the user profile. Never hard-code a drive;
  // override with ACKIT_TEST_SCRATCH on exotic hosts. The base is
  // canonicalized because LocalCore resolves roots: a symlinked base
  // (macOS /tmp) would otherwise mismatch derived absolute paths.
  const raw = (() => {
    const override = process.env["ACKIT_TEST_SCRATCH"];
    if (override) return override;
    if (process.platform === "win32") {
      const runnerTemp = process.env["RUNNER_TEMP"];
      if (runnerTemp) return runnerTemp;
      return path.join(path.parse(tmpdir()).root, "Users", "Public");
    }
    return tmpdir();
  })();
  try {
    return realpathSync(raw);
  } catch {
    return raw;
  }
}

describe("ackit desktop legacy producer (consent file <-> real broker)", () => {
  let base = "";
  let root = "";
  let brokerDir = "";
  let fakeAppData = "";
  let handle: BrokerHandle | null = null;

  const showOnce = () => ({ result: Promise.resolve("once" as const), cancel: () => {} });
  const showFail = () => ({
    result: Promise.reject(new Error("no visible session")),
    cancel: () => {},
  });

  async function waitForRequest(timeoutMs = 10000): Promise<void> {
    const { readdir } = await import("node:fs/promises");
    const start = Date.now();
    for (;;) {
      const names = await readdir(brokerDir);
      if (names.some((n) => /^[a-f0-9]{48}\.request\.json$/.test(n))) return;
      if (Date.now() - start > timeoutMs) throw new Error("Legacy request file never appeared");
      await new Promise((r) => setTimeout(r, 25));
    }
  }

  function envFor(): NodeJS.ProcessEnv {
    return {
      ...process.env,
      ACKIT_LOCAL_ROOT: root,
      ACKIT_LOCAL_ENABLE_WRITE: "1",
      ACKIT_LOCAL_STATE_DIR: path.join(root, ".ackit-test-state"),
      ACKIT_LOCAL_APPROVAL_DIR: brokerDir,
      APPDATA: fakeAppData,
      LOCALAPPDATA: fakeAppData,
    } as NodeJS.ProcessEnv;
  }

  beforeEach(async () => {
    base = scratchBase();
    await mkdir(base, { recursive: true });
    root = await mkdtemp(path.join(base, "ackit-leg-root-"));
    brokerDir = await mkdtemp(path.join(base, "ackit-leg-broker-"));
    fakeAppData = await mkdtemp(path.join(base, "ackit-leg-appdata-"));
    handle = await openBroker({ dir: brokerDir });
  });

  afterEach(async () => {
    if (handle) await (await import("../../../packages/desktop/src/broker.js")).closeBroker(handle);
    handle = null;
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    await rm(brokerDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    await rm(fakeAppData, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });

  it("carries a real consent request to approval and back", { timeout: 30000 }, async () => {
    const core = await LocalCore.open({ ...envFor(), ACKIT_LOCAL_ROOT: root });
    const producer = startLegacyProducer({
      dir: brokerDir,
      handle: handle as BrokerHandle,
      show: showOnce,
      intervalMs: 60000,
    });
    try {
      const consent = core.consent(
        "operation",
        "READ FILE",
        path.join(root, "notes.txt"),
        "Read-only fixture preview",
        ["deny", "once"],
      );
      // The producer polls; wait for the request file before the manual tick.
      await waitForRequest();
      await producer.tick();
      await expect(consent).resolves.toBe("once");
      const audit = await readAudit(handle as BrokerHandle);
      expect(audit.some((l) => l.includes('"requested"'))).toBe(true);
      expect(audit.some((l) => l.includes('"decided"'))).toBe(true);
    } finally {
      producer.stop();
    }
  });

  it("uses one resident notifier presentation for bridged consent", {
    timeout: 30000,
  }, async () => {
    const { createApprovalNotifier } = await import(
      "../../../packages/desktop/src/native-approval.js"
    );
    const { pending, readRequest, decide } = await import(
      "../../../packages/desktop/src/broker.js"
    );
    const live = handle as BrokerHandle;
    const core = await LocalCore.open({ ...envFor(), ACKIT_LOCAL_ROOT: root });
    let windows = 0;
    const notifier = createApprovalNotifier({
      pending: async () =>
        (await pending(live)).map((request) => ({ ...request, kind: "operation" as const })),
      decide: async (id, choice) => {
        const request = await readRequest(live, id);
        if (!request) throw new Error("missing broker request");
        await decide(live, id, request.nonce, choice);
      },
      show: () => {
        windows += 1;
        return showOnce();
      },
      interval: 50,
    });
    const producer = startLegacyProducer({ dir: brokerDir, handle: live, intervalMs: 50 });
    try {
      const choice = await core.consent(
        "operation",
        "READ FILE",
        path.join(root, "notes.txt"),
        "Fixture",
        ["deny", "once"],
      );
      expect(choice).toBe("once");
      expect(windows).toBe(1);
    } finally {
      producer.stop();
      notifier.stop();
    }
  });

  it("fails closed to deny when the native channel is unavailable", {
    timeout: 30000,
  }, async () => {
    const core = await LocalCore.open({ ...envFor(), ACKIT_LOCAL_ROOT: root });
    const producer = startLegacyProducer({
      dir: brokerDir,
      handle: handle as BrokerHandle,
      show: showFail,
      intervalMs: 60000,
    });
    try {
      const consent = core.consent(
        "operation",
        "WRITE FILE",
        path.join(root, "notes.txt"),
        "Write fixture preview",
        ["deny", "once"],
      );
      await waitForRequest();
      await producer.tick();
      await expect(consent).resolves.toBe("deny");
    } finally {
      producer.stop();
    }
  });

  it("ignores malformed, expired and oversized legacy requests", async () => {
    const producer = startLegacyProducer({
      dir: brokerDir,
      handle: handle as BrokerHandle,
      show: showOnce,
      intervalMs: 60000,
    });
    try {
      const expired = "e".repeat(48);
      await writeFile(
        path.join(brokerDir, `${expired}.request.json`),
        JSON.stringify({
          id: expired,
          kind: "operation",
          action: "READ FILE",
          target: "x",
          preview: "p",
          choices: ["deny", "once"],
          expires: Date.now() - 1000,
        }),
      );
      const mismatched = "f".repeat(48);
      await writeFile(
        path.join(brokerDir, `${mismatched}.request.json`),
        JSON.stringify({
          id: "0".repeat(48),
          kind: "operation",
          action: "READ FILE",
          target: "x",
          preview: "p",
          choices: ["deny", "once"],
          expires: Date.now() + 60000,
        }),
      );
      await producer.tick();
      await new Promise((r) => setTimeout(r, 500));
      const { readdir } = await import("node:fs/promises");
      const names = await readdir(brokerDir);
      expect(names.some((n) => n === `${expired}.decision.json`)).toBe(false);
      expect(names.some((n) => n === `${mismatched}.decision.json`)).toBe(false);
    } finally {
      producer.stop();
    }
  });

  it("never overwrites an existing decision", async () => {
    const id = "a".repeat(48);
    const producer = startLegacyProducer({
      dir: brokerDir,
      handle: handle as BrokerHandle,
      show: showOnce,
      intervalMs: 60000,
    });
    try {
      await writeFile(
        path.join(brokerDir, `${id}.request.json`),
        JSON.stringify({
          id,
          kind: "operation",
          action: "READ FILE",
          target: "x",
          preview: "p",
          choices: ["deny", "once"],
          expires: Date.now() + 60000,
        }),
      );
      const before = JSON.stringify({ id, choice: "deny" });
      await writeFile(path.join(brokerDir, `${id}.decision.json`), before);
      await producer.tick();
      await new Promise((r) => setTimeout(r, 500));
      expect(await readFile(path.join(brokerDir, `${id}.decision.json`), "utf8")).toBe(before);
    } finally {
      producer.stop();
    }
  });

  it("denies when broker validation rejects even though the native window approved once", async () => {
    const { cancel } = await import("../../../packages/desktop/src/broker.js");
    const live = handle as BrokerHandle;
    // Production `service` path via `tick()`: the native window returns
    // "once", but the broker request is revoked before `decide()` runs, so
    // `decide()` must reject and the published file must be "deny".
    const showOnceThenRevoked = (item: { id: string }): ReturnType<typeof showOnce> => {
      const result = (async (): Promise<"once"> => {
        await cancel(live, item.id).catch(() => {});
        return "once";
      })();
      return { result, cancel: () => {} };
    };
    const producer = startLegacyProducer({
      dir: brokerDir,
      handle: live,
      show: showOnceThenRevoked as typeof showOnce,
      intervalMs: 60000,
    });
    try {
      const id = "c".repeat(48);
      await writeFile(
        path.join(brokerDir, `${id}.request.json`),
        JSON.stringify({
          id,
          kind: "operation",
          action: "READ FILE",
          target: "x",
          preview: "p",
          choices: ["deny", "once"],
          expires: Date.now() + 60000,
        }),
      );
      await producer.tick();
      const start = Date.now();
      for (;;) {
        try {
          const body = await readFile(path.join(brokerDir, `${id}.decision.json`), "utf8");
          // Fail-open would publish the unvalidated "once"; fail-closed denies.
          expect(body).toBe(JSON.stringify({ id, choice: "deny" }));
          expect(body).not.toContain('"once"');
          return;
        } catch (error) {
          if (error instanceof Error && /persistent|failed|Expected/i.test(error.message))
            throw error;
          if (Date.now() - start > 10000) throw new Error("Denied decision file never appeared");
          await new Promise((r) => setTimeout(r, 50));
        }
      }
    } finally {
      producer.stop();
    }
  });

  it("publishes deny when the broker is closed", { timeout: 30000 }, async () => {
    const { closeBroker } = await import("../../../packages/desktop/src/broker.js");
    const closedHandle = handle as BrokerHandle;
    await closeBroker(closedHandle);
    handle = null;
    const producer = startLegacyProducer({
      dir: brokerDir,
      handle: closedHandle,
      show: showOnce,
      intervalMs: 60000,
    });
    try {
      const id = "b".repeat(48);
      await writeFile(
        path.join(brokerDir, `${id}.request.json`),
        JSON.stringify({
          id,
          kind: "operation",
          action: "READ FILE",
          target: "x",
          preview: "p",
          choices: ["deny", "once"],
          expires: Date.now() + 60000,
        }),
      );
      await producer.tick();
      await new Promise((r) => setTimeout(r, 500));
      expect(await readFile(path.join(brokerDir, `${id}.decision.json`), "utf8")).toBe(
        JSON.stringify({ id, choice: "deny" }),
      );
    } finally {
      producer.stop();
    }
  });

  it("carries a validated always choice verbatim (test presenter)", async () => {
    const showAlways = () => ({ result: Promise.resolve("always" as const), cancel: () => {} });
    const producer = startLegacyProducer({
      dir: brokerDir,
      handle: handle as BrokerHandle,
      show: showAlways,
      intervalMs: 60000,
    });
    try {
      const id = "d".repeat(48);
      await writeFile(
        path.join(brokerDir, `${id}.request.json`),
        JSON.stringify({
          id,
          kind: "command",
          action: "RUN COMMAND",
          target: "node --version",
          preview: "Command fixture",
          choices: ["deny", "once", "ask", "always", "block"],
          expires: Date.now() + 60000,
        }),
      );
      await producer.tick();
      const start = Date.now();
      for (;;) {
        try {
          const body = await readFile(path.join(brokerDir, `${id}.decision.json`), "utf8");
          // A persistent grant must reach the consent reader verbatim; mapping
          // it to deny would make always/ask/block unusable and lose the rule.
          expect(body).toBe(JSON.stringify({ id, choice: "always" }));
          const audit = await readAudit(handle as BrokerHandle);
          expect(audit.some((l) => l.includes('"always"'))).toBe(true);
          return;
        } catch (error) {
          if (error instanceof Error && /Expected/i.test(error.message)) throw error;
          if (Date.now() - start > 10000) throw new Error("Always decision file never appeared");
          await new Promise((r) => setTimeout(r, 50));
        }
      }
    } finally {
      producer.stop();
    }
  });

  it("carries a broker-decided always choice verbatim (resident notifier)", {
    timeout: 30000,
  }, async () => {
    const { createApprovalNotifier } = await import(
      "../../../packages/desktop/src/native-approval.js"
    );
    const live = handle as BrokerHandle;
    const notifier = createApprovalNotifier({
      pending: async () => {
        const { pending } = await import("../../../packages/desktop/src/broker.js");
        return (await pending(live)).map((request) => ({ ...request, kind: "operation" as const }));
      },
      decide: async (id, choice) => {
        const { readRequest, decide } = await import("../../../packages/desktop/src/broker.js");
        const request = await readRequest(live, id);
        if (!request) throw new Error("missing broker request");
        await decide(live, id, request.nonce, choice);
      },
      show: () => ({ result: Promise.resolve("always" as const), cancel: () => {} }),
      interval: 50,
    });
    const producer = startLegacyProducer({ dir: brokerDir, handle: live, intervalMs: 50 });
    try {
      const core = await LocalCore.open({ ...envFor(), ACKIT_LOCAL_ROOT: root });
      const choice = await core.consent(
        "command",
        "RUN COMMAND",
        "node --version",
        "Command fixture",
        ["deny", "once", "ask", "always", "block"],
      );
      expect(choice).toBe("always");
    } finally {
      producer.stop();
      notifier.stop();
    }
  });

  it("keeps deny-only requests narrow: always is not published when unoffered", async () => {
    // A deny/once file request must never resolve to a choice outside its
    // offered set, even if the broker somehow decided one.
    const showAlways = () => ({ result: Promise.resolve("always" as const), cancel: () => {} });
    const producer = startLegacyProducer({
      dir: brokerDir,
      handle: handle as BrokerHandle,
      show: showAlways,
      intervalMs: 60000,
    });
    try {
      const id = "e".repeat(48);
      await writeFile(
        path.join(brokerDir, `${id}.request.json`),
        JSON.stringify({
          id,
          kind: "operation",
          action: "READ FILE",
          target: "x",
          preview: "p",
          choices: ["deny", "once"],
          expires: Date.now() + 60000,
        }),
      );
      await producer.tick();
      const start = Date.now();
      for (;;) {
        try {
          const body = await readFile(path.join(brokerDir, `${id}.decision.json`), "utf8");
          expect(body).toBe(JSON.stringify({ id, choice: "deny" }));
          return;
        } catch (error) {
          if (error instanceof Error && /Expected/i.test(error.message)) throw error;
          if (Date.now() - start > 10000) throw new Error("Narrow decision file never appeared");
          await new Promise((r) => setTimeout(r, 50));
        }
      }
    } finally {
      producer.stop();
    }
  });
});
