import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  ProductScheduler,
  updateProductPrefs,
} from "../../../packages/desktop/src/product-update/index.js";

describe("product-update scheduler (resident-owned, bounded, no 429 retry)", () => {
  let dir = "";
  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "ackit-sched-"));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });

  function controller(result: {
    candidate: null;
    release: null;
    downgrade: boolean;
    noGo: string | null;
  }) {
    return { check: async () => result };
  }

  it("stays quiet when auto checks are off", async () => {
    await updateProductPrefs(dir, { autoUpdate: false });
    const sched = new ProductScheduler({
      stateDir: dir,
      controller: controller({ candidate: null, release: null, downgrade: false, noGo: null }),
    });
    expect(await sched.tick()).toEqual({ ran: false, deferred: "auto-off" });
  });

  it("runs when due and records the check time", async () => {
    await updateProductPrefs(dir, { autoUpdate: true, autoIntervalHours: 1 });
    let calls = 0;
    const sched = new ProductScheduler({
      stateDir: dir,
      now: () => 3600_000 * 5,
      controller: {
        check: async () => {
          calls += 1;
          return { candidate: null, release: null, downgrade: false, noGo: null };
        },
      },
    });
    expect(await sched.tick()).toEqual({ ran: true, deferred: null });
    expect(calls).toBe(1);
    expect(sched.consecutiveFailures()).toBe(0);
  });

  it("defers on NO-GO with backoff and requires manual checks after the bound", async () => {
    await updateProductPrefs(dir, { autoUpdate: true, autoIntervalHours: 1 });
    let now = 3600_000 * 5;
    const sched = new ProductScheduler({
      stateDir: dir,
      now: () => now,
      controller: controller({
        candidate: null,
        release: null,
        downgrade: false,
        noGo: "distribution-pending",
      }),
    });
    for (let i = 0; i < 5; i++) {
      now += 3600_000 * 2;
      const tick = await sched.tick();
      expect(tick.ran).toBe(true);
      expect(tick.deferred).toBe("distribution-pending");
    }
    expect(sched.consecutiveFailures()).toBe(5);
    now += 3600_000 * 2;
    expect(await sched.tick()).toEqual({ ran: false, deferred: "manual-required" });
  });

  it("stages resolved candidates through the hook and counts hook errors", async () => {
    await updateProductPrefs(dir, { autoUpdate: true, autoIntervalHours: 1 });
    const seen: unknown[] = [];
    const candidate = {
      channel: "stable" as const,
      version: "0.5.6",
      tag: "v0.5.6",
      commit: "a".repeat(40),
      draft: false,
      prerelease: false,
      os: "win32",
      arch: "x64",
    };
    const sched = new ProductScheduler({
      stateDir: dir,
      now: () => 3600_000 * 5,
      controller: {
        check: async () => ({ candidate, release: null, downgrade: false, noGo: null }),
      },
      onCandidate: async (result) => {
        seen.push(result.candidate);
      },
    });
    expect(await sched.tick()).toEqual({ ran: true, deferred: null });
    expect(seen).toEqual([candidate]);
    expect(sched.consecutiveFailures()).toBe(0);
    const failing = new ProductScheduler({
      stateDir: dir,
      now: () => 3600_000 * 9,
      controller: {
        check: async () => ({ candidate, release: null, downgrade: false, noGo: null }),
      },
      onCandidate: async () => {
        throw new Error("stage failed");
      },
    });
    expect(await failing.tick()).toEqual({ ran: true, deferred: "candidate-error" });
    expect(failing.consecutiveFailures()).toBe(1);
  });

  it("never overlaps in-flight checks", async () => {
    await updateProductPrefs(dir, { autoUpdate: true, autoIntervalHours: 1 });
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const sched = new ProductScheduler({
      stateDir: dir,
      now: () => 3600_000 * 5,
      controller: {
        check: async () => {
          await gate;
          return { candidate: null, release: null, downgrade: false, noGo: null };
        },
      },
    });
    const first = sched.tick();
    expect(await sched.tick()).toEqual({ ran: false, deferred: "busy" });
    release();
    expect((await first).ran).toBe(true);
  });
});
