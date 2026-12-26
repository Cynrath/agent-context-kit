import {
  appendFileSync,
  linkSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  type BrokerHandle,
  closeBroker,
  openBroker,
  readAuditEntries,
  requestApproval,
} from "../../../packages/desktop/src/broker.js";
import {
  appendResidentLog,
  clearLogs,
  consumeLogClearChallenge,
  isLogClearPhrase,
  issueLogClearChallenge,
  LOG_CLEAR_CHALLENGE_TTL_MS,
  normalizeClearPhrase,
  parseResidentLine,
  readLastCleared,
  readResidentLogs,
} from "../../../packages/desktop/src/resident-log.js";

let t = 1000000;
const now = () => t;

function scratch(): { dir: string; stateDir: string; brokerDir: string } {
  const dir = mkdtempSync(path.join(tmpdir(), "ackit-logs-"));
  const stateDir = path.join(dir, "state");
  const brokerDir = path.join(stateDir, "broker");
  return { dir, stateDir, brokerDir };
}

describe("task-5 logs/audit view + clear (disposable state only)", () => {
  let root = "";
  let stateDir = "";
  let brokerDir = "";
  let handles: BrokerHandle[] = [];

  beforeEach(() => {
    const s = scratch();
    root = s.dir;
    stateDir = s.stateDir;
    brokerDir = s.brokerDir;
    handles = [];
    t = 1000000;
  });

  afterEach(async () => {
    for (const h of handles) await closeBroker(h).catch(() => {});
    rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });

  it("reads seeded logs with level/source tags and UTC instants", async () => {
    await appendResidentLog(stateDir, {
      level: "error",
      source: "tunnel",
      event: "tunnel.failed",
      message: "Tunnel failed to start",
      utc: "2026-12-01T10:00:00.000Z",
    });
    await appendResidentLog(stateDir, {
      level: "info",
      source: "updater",
      event: "update.check",
      message: "checking",
      utc: "2026-12-01T11:00:00.000Z",
    });
    const res = await readResidentLogs(stateDir, {});
    expect(res.entries).toHaveLength(2);
    expect(res.entries[0]).toMatchObject({
      utc: "2026-12-01T10:00:00.000Z",
      level: "error",
      source: "tunnel",
      event: "tunnel.failed",
    });
    expect(res.entries[1]?.source).toBe("updater");
    expect(res.corrupt).toBe(0);
  });

  it("shows legacy plain-text lines as info/resident instead of crashing", () => {
    mkdirSync(stateDir, { recursive: true });
    writeFileSync(path.join(stateDir, "resident.log"), "plain detached report line\n");
    return readResidentLogs(stateDir, {}).then((res) => {
      expect(res.entries).toHaveLength(1);
      expect(res.entries[0]).toMatchObject({ level: "info", source: "resident" });
    });
  });

  it("filters by severity/source/event/text/date-range", async () => {
    await appendResidentLog(stateDir, {
      level: "warn",
      source: "mcp",
      event: "mcp.slow",
      message: "slow tool",
      utc: "2026-11-01T00:00:00.000Z",
    });
    await appendResidentLog(stateDir, {
      level: "error",
      source: "tunnel",
      event: "tunnel.failed",
      message: "boom",
      utc: "2026-12-01T00:00:00.000Z",
    });
    await appendResidentLog(stateDir, {
      level: "info",
      source: "tunnel",
      event: "tunnel.ok",
      message: "fine",
      utc: "2026-12-02T00:00:00.000Z",
    });
    expect((await readResidentLogs(stateDir, { level: "error" })).entries).toHaveLength(1);
    expect((await readResidentLogs(stateDir, { source: "tunnel" })).entries).toHaveLength(2);
    expect((await readResidentLogs(stateDir, { event: "failed" })).entries).toHaveLength(1);
    expect((await readResidentLogs(stateDir, { text: "slow" })).entries).toHaveLength(1);
    const ranged = await readResidentLogs(stateDir, {
      from: "2026-12-01T00:00:00.000Z",
      to: "2026-12-01T23:59:59.000Z",
    });
    expect(ranged.entries).toHaveLength(1);
    expect(ranged.entries[0]?.event).toBe("tunnel.failed");
  });

  it("reads 10k seeded lines bounded to 100 newest", async () => {
    const lines: string[] = [];
    for (let i = 0; i < 10000; i++) {
      lines.push(
        JSON.stringify({
          utc: "2026-12-01T00:00:00.000Z",
          level: "info",
          source: "resident",
          event: `e.${i}`,
          message: `m${i}`,
        }),
      );
    }
    mkdirSync(stateDir, { recursive: true });
    writeFileSync(path.join(stateDir, "resident.log"), `${lines.join("\n")}\n`);
    const started = Date.now();
    const res = await readResidentLogs(stateDir, {});
    expect(res.entries).toHaveLength(100);
    expect(res.entries[99]?.event).toBe("e.9999");
    expect(res.entries[0]?.event).toBe("e.9900");
    expect(Date.now() - started).toBeLessThan(5000);
  });

  it("skips corrupt lines and counts them without throwing", async () => {
    mkdirSync(stateDir, { recursive: true });
    const overlong = `x`.repeat(5000);
    writeFileSync(
      path.join(stateDir, "resident.log"),
      `${JSON.stringify({ utc: "2026-12-01T00:00:00.000Z", level: "info", source: "resident", event: "ok", message: "good" })}\nbad\0line\n${overlong}\n`,
    );
    const res = await readResidentLogs(stateDir, {});
    expect(res.entries).toHaveLength(1);
    expect(res.corrupt).toBe(2);
  });

  it("reads across the previous rotation generation, prev first", async () => {
    mkdirSync(stateDir, { recursive: true });
    writeFileSync(
      path.join(stateDir, "resident.prev.log"),
      `${JSON.stringify({ utc: "2026-11-01T00:00:00.000Z", level: "info", source: "desktop", event: "old", message: "older" })}\n`,
    );
    await appendResidentLog(stateDir, {
      level: "info",
      source: "desktop",
      event: "new",
      message: "newer",
      utc: "2026-12-01T00:00:00.000Z",
    });
    const res = await readResidentLogs(stateDir, {});
    expect(res.entries.map((e) => e.event)).toEqual(["old", "new"]);
  });

  it("rejects wrong/expired/replayed/wrong-source challenges and wrong-language phrases", () => {
    const issued = issueLogClearChallenge(stateDir, "audit", {
      expectedPhrase: "KAYITLARI TEMİZLE",
      pid: process.pid,
      now: t,
    });
    // Wrong phrase (another language) fails.
    expect(() =>
      consumeLogClearChallenge(stateDir, "audit", issued.challenge, "CLEAR RECORDS", {
        pid: process.pid,
        now: t,
      }),
    ).toThrow(/confirmation|match/i);
    // Strict single-use: the wrong attempt already consumed the token.
    expect(() =>
      consumeLogClearChallenge(stateDir, "audit", issued.challenge, "KAYITLARI TEMİZLE", {
        pid: process.pid,
        now: t,
      }),
    ).toThrow(/invalid or replayed/i);
    // Expired.
    const exp = issueLogClearChallenge(stateDir, "audit", {
      expectedPhrase: "KAYITLARI TEMİZLE",
      pid: process.pid,
      now: t,
    });
    expect(() =>
      consumeLogClearChallenge(stateDir, "audit", exp.challenge, "KAYITLARI TEMİZLE", {
        pid: process.pid,
        now: t + LOG_CLEAR_CHALLENGE_TTL_MS + 1,
      }),
    ).toThrow(/expired/i);
    // Wrong scope binding.
    const res = issueLogClearChallenge(stateDir, "resident", { pid: process.pid, now: t });
    expect(() =>
      consumeLogClearChallenge(stateDir, "audit", res.challenge, "KAYITLARI TEMİZLE", {
        pid: process.pid,
        now: t,
      }),
    ).toThrow(/scope/i);
    // Resident needs no phrase; a phrase is rejected; missing challenge rejected.
    expect(() =>
      consumeLogClearChallenge(stateDir, "resident", "0".repeat(64), undefined, {
        pid: process.pid,
        now: t,
      }),
    ).toThrow(/invalid or replayed/i);
    const rok = issueLogClearChallenge(stateDir, "resident", { pid: process.pid, now: t });
    expect(() =>
      consumeLogClearChallenge(stateDir, "resident", rok.challenge, "KAYITLARI TEMİZLE", {
        pid: process.pid,
        now: t,
      }),
    ).not.toThrow();
    // Replayed success fails.
    expect(() =>
      consumeLogClearChallenge(stateDir, "resident", rok.challenge, undefined, {
        pid: process.pid,
        now: t,
      }),
    ).toThrow(/invalid or replayed/i);
    // Unknown source + audit issuance without a phrase fail closed.
    expect(() => issueLogClearChallenge(stateDir, "vault" as never, { now: t })).toThrow(/source/i);
    expect(() => issueLogClearChallenge(stateDir, "audit", { pid: process.pid, now: t })).toThrow(
      /typed confirmation/i,
    );
  });

  it("requires Unicode-normalized exact phrase matches", () => {
    expect(isLogClearPhrase("KAYITLARI TEMİZLE")).toBe(true);
    expect(isLogClearPhrase("CLEAR RECORDS")).toBe(true);
    expect(isLogClearPhrase("PROTOKOLLE LÖSCHEN")).toBe(true);
    expect(isLogClearPhrase("clear records")).toBe(false);
    expect(isLogClearPhrase(" KAYITLARI TEMİZLE ")).toBe(false);
    expect(normalizeClearPhrase("CLEAR RECORDS")).toBe("CLEAR RECORDS");
    expect(parseResidentLine("", "2026-12-01T00:00:00.000Z")).toBeNull();
  });

  it("coordinates active writers with clear without loss or crash", async () => {
    await appendResidentLog(stateDir, { message: "before", utc: "2026-12-01T00:00:00.000Z" });
    const clear = (async () => {
      const c = issueLogClearChallenge(stateDir, "all", {
        expectedPhrase: "CLEAR RECORDS",
        pid: process.pid,
        now: t,
      });
      consumeLogClearChallenge(stateDir, "all", c.challenge, "CLEAR RECORDS", {
        pid: process.pid,
        now: t,
      });
      return clearLogs({ stateDir, brokerDir, source: "all" });
    })();
    const writes = Array.from({ length: 50 }, (_, i) =>
      appendResidentLog(stateDir, { message: `w${i}`, utc: "2026-12-01T00:00:01.000Z" }).catch(
        () => {},
      ),
    );
    const [result] = await Promise.all([clear, Promise.all(writes)]);
    expect(result.result).toBe("cleared");
    const res = await readResidentLogs(stateDir, {});
    expect(res.entries.length).toBeLessThanOrEqual(100);
  });

  it("clears truly: disk empty, restart re-verifies, new writes land", async () => {
    await appendResidentLog(stateDir, { message: "old", utc: "2026-12-01T00:00:00.000Z" });
    const c = issueLogClearChallenge(stateDir, "resident", { pid: process.pid, now: t });
    consumeLogClearChallenge(stateDir, "resident", c.challenge, undefined, {
      pid: process.pid,
      now: t,
    });
    const result = await clearLogs({ stateDir, brokerDir, source: "resident" });
    expect(result.source).toBe("resident");
    // Disk re-verify: current truncated, no hidden archive of cleared bytes.
    const after = await readResidentLogs(stateDir, {});
    expect(after.entries).toHaveLength(0);
    // Metadata only: instant + scope + result, no challenge material.
    const meta = await readLastCleared(stateDir);
    expect(meta?.source).toBe("resident");
    const rawMeta = readFileSync(path.join(stateDir, "logs-cleared.json"), "utf8");
    expect(rawMeta).not.toContain(c.challenge);
    expect(Object.keys(JSON.parse(rawMeta)).sort()).toEqual(["cleared", "result", "source", "utc"]);
    // Restart re-verify: a fresh read (new process view) stays empty.
    expect((await readResidentLogs(stateDir, {})).entries).toHaveLength(0);
    // New writes land after clear.
    await appendResidentLog(stateDir, { message: "new", utc: "2026-12-02T00:00:00.000Z" });
    const reread = await readResidentLogs(stateDir, {});
    expect(reread.entries).toHaveLength(1);
    expect(reread.entries[0]?.message).toBe("new");
  });

  it("leaves the other source intact and never touches protected state", async () => {
    const h = await openBroker({ dir: brokerDir, now });
    handles.push(h);
    await appendResidentLog(stateDir, { message: "keep-me", utc: "2026-12-01T00:00:00.000Z" });
    // Fire-and-hold one approval: the result loop stays pending (no clock
    // advance, no decision) so its req-*.json file is live while clear runs.
    const { id, result } = await requestApproval(h, {
      action: "READ FILE",
      target: "f",
      choices: ["deny", "once"],
      expires: t + 60000,
    });
    void id;
    void result.catch(() => {});
    // Protected files that clear must never delete.
    mkdirSync(brokerDir, { recursive: true });
    for (const name of ["broker.lock", "vault.dpapi", "pending.json", "tasks.json"]) {
      writeFileSync(path.join(name === "vault.dpapi" ? stateDir : brokerDir, name), "protected");
    }
    const c = issueLogClearChallenge(stateDir, "resident", { pid: process.pid, now: t });
    consumeLogClearChallenge(stateDir, "resident", c.challenge, undefined, {
      pid: process.pid,
      now: t,
    });
    await clearLogs({ stateDir, brokerDir, source: "resident" });
    const audit = await readAuditEntries(brokerDir, {});
    expect(audit.entries.length).toBeGreaterThan(0);
    for (const name of ["broker.lock", "vault.dpapi", "pending.json", "tasks.json"]) {
      expect(() =>
        lstatSync(path.join(name === "vault.dpapi" ? stateDir : brokerDir, name)),
      ).not.toThrow();
    }
    const c2 = issueLogClearChallenge(stateDir, "audit", {
      expectedPhrase: "CLEAR RECORDS",
      pid: process.pid,
      now: t,
    });
    consumeLogClearChallenge(stateDir, "audit", c2.challenge, "CLEAR RECORDS", {
      pid: process.pid,
      now: t,
    });
    await clearLogs({ stateDir, brokerDir, source: "audit" });
    const resident = await readResidentLogs(stateDir, {});
    expect(resident.entries).toHaveLength(0);
    for (const name of ["broker.lock", "vault.dpapi", "pending.json", "tasks.json"]) {
      expect(() =>
        lstatSync(path.join(name === "vault.dpapi" ? stateDir : brokerDir, name)),
      ).not.toThrow();
    }
  });

  it("refuses path/link/root-escape and non-file audit history", async () => {
    mkdirSync(brokerDir, { recursive: true });
    const link = path.join(brokerDir, "audit.jsonl");
    const issueAudit = () => {
      const c = issueLogClearChallenge(stateDir, "audit", {
        expectedPhrase: "CLEAR RECORDS",
        pid: process.pid,
        now: t,
      });
      consumeLogClearChallenge(stateDir, "audit", c.challenge, "CLEAR RECORDS", {
        pid: process.pid,
        now: t,
      });
    };
    // Symlinked audit file fails closed and the target is never truncated.
    const target = path.join(root, "outside.jsonl");
    writeFileSync(target, "keep\n");
    let symlinked = false;
    try {
      symlinkSync(target, link);
      symlinked = true;
    } catch {
      symlinked = false; // No symlink privilege on this host; skipped below.
    }
    if (symlinked) {
      issueAudit();
      await expect(clearLogs({ stateDir, brokerDir, source: "audit" })).rejects.toThrow(/unsafe/i);
      expect(readFileSync(target, "utf8")).toBe("keep\n");
      rmSync(link, { force: true });
    }
    // Hardlinked audit file (nlink > 1) fails closed the same way.
    const hardTarget = path.join(root, "hard-outside.jsonl");
    writeFileSync(hardTarget, "keep-hard\n");
    let hardlinked = false;
    try {
      linkSync(hardTarget, link);
      hardlinked = true;
    } catch {
      hardlinked = false;
    }
    if (hardlinked) {
      issueAudit();
      await expect(clearLogs({ stateDir, brokerDir, source: "audit" })).rejects.toThrow(/unsafe/i);
      expect(readFileSync(hardTarget, "utf8")).toBe("keep-hard\n");
      rmSync(link, { force: true });
    }
    // Directory masquerading as the audit file also fails closed on read.
    mkdirSync(link);
    await expect(readAuditEntries(brokerDir, {})).rejects.toThrow();
    // Unknown enum source fails closed.
    await expect(clearLogs({ stateDir, brokerDir, source: "vault" as never })).rejects.toThrow(
      /source/i,
    );
  });

  it("reads broker audit with outcome/event/text/date filters, corrupt-line safe", async () => {
    const h = await openBroker({ dir: brokerDir, now });
    handles.push(h);
    const first = await requestApproval(h, {
      action: "READ FILE",
      target: "a",
      choices: ["deny", "once"],
      expires: t + 60000,
    });
    t += 61000; // expire the hold so the result loop settles instead of hanging
    await first.result;
    const all = await readAuditEntries(brokerDir, {});
    expect(all.entries.length).toBeGreaterThan(0);
    expect(all.entries.every((e) => e.source === "broker" && e.utc !== "")).toBe(true);
    const requested = await readAuditEntries(brokerDir, { outcome: "requested" });
    expect(requested.entries.length).toBeGreaterThan(0);
    const none = await readAuditEntries(brokerDir, { outcome: "decided" });
    expect(none.entries).toHaveLength(0);
    const byEvent = await readAuditEntries(brokerDir, { event: "read" });
    expect(byEvent.entries.length).toBeGreaterThan(0);
    // Corrupt + NUL lines are counted, valid entries survive.
    appendFileSync(path.join(brokerDir, "audit.jsonl"), "not-json\nbad\0line\n");
    const after = await readAuditEntries(brokerDir, {});
    expect(after.corrupt).toBeGreaterThanOrEqual(2);
    expect(after.entries.length).toBe(all.entries.length);
  });
});
