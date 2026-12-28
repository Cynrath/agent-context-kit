import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  closeResidentLog,
  openResidentLog,
  RESIDENT_LOG_MAX_BYTES,
  residentLogPath,
} from "../../../packages/desktop/src/resident-log.js";

describe("ackit desktop resident log (bounded detached diagnostics)", () => {
  let dir = "";
  let stateDir = "";

  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), "ackit-reslog-"));
    stateDir = path.join(dir, "state");
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });

  it("creates an append-only log under the state directory", () => {
    expect(residentLogPath(stateDir)).toBe(path.join(stateDir, "resident.log"));
    const log = openResidentLog(stateDir);
    expect(log).not.toBeNull();
    closeResidentLog(log);
    expect(statSync(path.join(stateDir, "resident.log")).size).toBe(0);
    const again = openResidentLog(stateDir);
    expect(again).not.toBeNull();
    closeResidentLog(again);
  });

  it("rotates only when the log exceeds the bound", () => {
    // openResidentLog creates the directory itself.
    const first = openResidentLog(stateDir);
    expect(first).not.toBeNull();
    closeResidentLog(first);
    writeFileSync(path.join(stateDir, "resident.log"), "y".repeat(100));
    const kept = openResidentLog(stateDir);
    expect(kept).not.toBeNull();
    closeResidentLog(kept);
    expect(statSync(path.join(stateDir, "resident.log")).size).toBe(100);
    expect(() => statSync(path.join(stateDir, "resident.prev.log"))).toThrow();

    writeFileSync(path.join(stateDir, "resident.log"), "x".repeat(RESIDENT_LOG_MAX_BYTES + 1));
    const rotated = openResidentLog(stateDir);
    expect(rotated).not.toBeNull();
    closeResidentLog(rotated);
    expect(statSync(path.join(stateDir, "resident.prev.log")).size).toBe(
      RESIDENT_LOG_MAX_BYTES + 1,
    );
    expect(statSync(path.join(stateDir, "resident.log")).size).toBeLessThan(RESIDENT_LOG_MAX_BYTES);
  });

  it("returns null instead of throwing when the state location is unusable", () => {
    const blocker = path.join(dir, "blocker");
    writeFileSync(blocker, "not a directory");
    expect(openResidentLog(path.join(blocker, "state"))).toBeNull();
    expect(readFileSync(blocker, "utf8")).toBe("not a directory");
    expect(() => closeResidentLog(null)).not.toThrow();
  });
});
