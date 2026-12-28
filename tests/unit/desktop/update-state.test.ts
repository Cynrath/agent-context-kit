import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  acquireUpdateLock,
  assertUpdateAllowed,
  autoUpdateEnabled,
  readUpdateResult,
  recordUpdate,
  recoverUpdateLock,
  setAutoUpdate,
} from "../../../packages/desktop/src/update-state.js";

describe("ackit desktop local update state (owned locks, no network)", () => {
  let dir = "";

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "ackit-upd-"));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });

  it("serializes preparation with an owned lock", async () => {
    const first = await acquireUpdateLock(dir);
    await expect(acquireUpdateLock(dir)).rejects.toThrow(/in progress/);
    await expect(assertUpdateAllowed(dir, "nope")).rejects.toThrow(/in progress/);
    await first.release();
    const second = await acquireUpdateLock(dir);
    await second.release();
    await assertUpdateAllowed(dir, undefined);
  });

  it("recovers a stale lock but never a live one", async () => {
    expect(await recoverUpdateLock(dir)).toBe(false);
    const held = await acquireUpdateLock(dir);
    await expect(recoverUpdateLock(dir)).rejects.toThrow(/still running/);
    await held.release();
    const stale = await acquireUpdateLock(dir);
    await stale.release();
    expect(await recoverUpdateLock(dir)).toBe(false);
  });

  it("records settings and bounded results", async () => {
    expect(await autoUpdateEnabled(dir)).toBe(false);
    await setAutoUpdate(dir, true);
    expect(await autoUpdateEnabled(dir)).toBe(true);
    await expect(setAutoUpdate(dir, "yes" as unknown as boolean)).rejects.toThrow();
    expect(await readUpdateResult(dir)).toBeNull();
    await recordUpdate(dir, "success", "a".repeat(24));
    const result = await readUpdateResult(dir);
    expect(result?.state).toBe("success");
    expect(result?.digest).toBe("a".repeat(8));
  });
});
