import { describe, expect, it, vi } from "vitest";
import type {
  ProductPanelContext,
  ProductUpdateState,
} from "../../../packages/desktop/src/product-update/index.js";
import {
  buildProductSnapshot,
  dispatchProductAction,
} from "../../../packages/desktop/src/product-update/index.js";

function state(over: Partial<ProductUpdateState> = {}): ProductUpdateState {
  return {
    version: 1 as const,
    channel: "stable" as const,
    developmentBranch: "",
    autoUpdate: false,
    autoIntervalHours: 24 as const,
    autoRestart: false,
    lastCheck: null,
    lastResult: null,
    activeSlot: "0.5.5-abc-win32-x64",
    previousSlot: null,
    ...over,
  };
}

function context(
  over: Partial<ProductPanelContext> = {},
): ProductPanelContext & { calls: string[] } {
  const calls: string[] = [];
  const ctx = {
    calls,
    controller: {
      status: async () => ({
        version: "0.5.5",
        state: state(),
        installationKind: "managed",
        activeSlot: "0.5.5-abc-win32-x64",
        pendingActivation: null,
        legacyLocalPrepareAuto: false,
      }),
      check: async () => ({
        candidate: null,
        release: null,
        downgrade: false,
        noGo: "distribution-pending",
      }),
      stageRelease: async () => {
        calls.push("stageRelease");
        return "slot-1";
      },
      stageDevelopment: async () => "slot-dev",
      setPending: async () => {
        calls.push("setPending");
      },
      rollback: async () => ({ active: "slot-0" }),
      setChannel: async () => state(),
      setAuto: async () => state(),
      ...over.controller,
    },
    quiescence: async () => ({ idle: true, reason: "idle" }),
    restartHandoff: async () => {
      calls.push("restartHandoff");
      return { active: "slot-1" };
    },
    isBusy: () => false,
    markBusy: () => {},
    lastCandidate: null,
    ...over,
  } as unknown as ProductPanelContext & { calls: string[] };
  return ctx;
}

describe("product-update panel dispatch (typed ops, same controller)", () => {
  it("builds a redacted snapshot without network", async () => {
    const ctx = context();
    const snapshot = await buildProductSnapshot(ctx.controller, ctx.lastCandidate, false);
    expect(snapshot.version).toBe("0.5.5");
    expect(snapshot.channel).toBe("stable");
    expect(snapshot.candidate).toBeNull();
    expect(snapshot.actionInFlight).toBe(false);
  });

  it("reports a discovered non-green branch without authorizing activation", async () => {
    const ctx = context();
    const observed = {
      branch: "feat/fixture",
      commit: "a".repeat(40),
      ciStatus: "failure" as const,
      rateLimited: false,
    };
    ctx.controller.check = async () => ({
      candidate: null,
      release: null,
      downgrade: false,
      noGo: "development-ci-not-green",
      developmentObservation: observed,
    });
    expect(await dispatchProductAction("product-check", {}, ctx)).toEqual({
      ok: true,
      developmentObservation: observed,
      activationBlocked: true,
    });
    const snapshot = await buildProductSnapshot(ctx.controller, ctx.lastCandidate, false);
    expect(snapshot.developmentObservation).toEqual(observed);
    expect(snapshot.candidate).toBeNull();
    expect(ctx.calls).toEqual([]);
  });

  it("checks and remembers the candidate", async () => {
    const candidate = {
      version: "0.5.6",
      tag: "v0.5.6",
      commit: "a".repeat(40),
      channel: "stable" as const,
      draft: false,
      prerelease: false,
      os: "win32",
      arch: "x64",
    };
    const ctx = context({
      controller: {
        status: async () => ({
          version: "0.5.5",
          state: state(),
          installationKind: "managed",
          activeSlot: null,
          pendingActivation: null,
          legacyLocalPrepareAuto: false,
        }),
        check: async () => ({
          candidate,
          release: {
            tag: "v0.5.6",
            draft: false,
            prerelease: false,
            commit: "a".repeat(40),
            assets: [],
            notes: "",
            publishedAt: "2026-12-01T00:00:00.000Z",
          },
          downgrade: false,
          noGo: null,
        }),
        stageRelease: async () => "slot-1",
        stageDevelopment: async () => "slot-dev",
        setPending: async () => {},
        rollback: async () => ({ active: "x" }),
        setChannel: async () => state(),
        setAuto: async () => state(),
      },
    });
    const result = (await dispatchProductAction("product-check", {}, ctx)) as {
      ok: boolean;
      candidate: unknown;
    };
    expect(result.ok).toBe(true);
    expect(ctx.lastCandidate?.result.candidate).toEqual(candidate);
  });

  it("applies a pending slot and restarts in the background", async () => {
    const pending = context({
      controller: {
        status: async () => ({
          version: "0.5.5",
          state: state(),
          installationKind: "managed",
          activeSlot: "slot-0",
          pendingActivation: "slot-1",
          legacyLocalPrepareAuto: false,
        }),
        check: async () => ({ candidate: null, release: null, downgrade: false, noGo: "x" }),
        stageRelease: async () => {
          throw new Error("must not stage when pending exists");
        },
        stageDevelopment: async () => "slot-dev",
        setPending: async () => {},
        rollback: async () => ({ active: "slot-0" }),
        setChannel: async () => state(),
        setAuto: async () => state(),
      },
    });
    const applied = (await dispatchProductAction("product-apply", {}, pending)) as {
      ok: boolean;
      slotId: string;
    };
    expect(applied).toEqual({ ok: true, slotId: "slot-1", pending: true });
    const restarted = (await dispatchProductAction("product-apply-restart", {}, pending)) as {
      ok: boolean;
      restarting: boolean;
    };
    expect(restarted.ok).toBe(true);
    expect(restarted.restarting).toBe(true);
    await new Promise((r) => setTimeout(r, 300));
    expect(pending.calls).toContain("restartHandoff");
  });

  it("defers activation when not quiescent and rolls back owned slots", async () => {
    const ctx = context({
      quiescence: async () => ({ idle: false, reason: "2 pending approval(s)" }),
    });
    await expect(dispatchProductAction("product-apply", {}, ctx)).rejects.toThrow(
      /pending approval/,
    );
    const rolled = (await dispatchProductAction("product-rollback", {}, ctx)) as {
      ok: boolean;
      active: string;
    };
    expect(rolled).toEqual({ ok: true, active: "slot-0" });
  });

  it("validates channel and auto preferences", async () => {
    const ctx = context();
    await expect(
      dispatchProductAction("product-channel", { channel: "bogus" }, ctx),
    ).rejects.toThrow(/stable/);
    await expect(
      dispatchProductAction("product-channel", { channel: "development" }, ctx),
    ).rejects.toThrow(/branch/);
    await expect(dispatchProductAction("product-auto", { autoUpdate: "yes" }, ctx)).rejects.toThrow(
      /Invalid auto/,
    );
    await expect(
      dispatchProductAction("product-auto", { autoUpdate: true, autoIntervalHours: 5 }, ctx),
    ).rejects.toThrow(/Interval/);
    expect(await dispatchProductAction("product-channel", { channel: "preview" }, ctx)).toEqual({
      ok: true,
    });
  });

  it("marks busy around operations", async () => {
    let busy = false;
    const seen: boolean[] = [];
    const ctx = context({
      isBusy: () => busy,
      markBusy: (value: boolean) => {
        busy = value;
      },
      controller: {
        status: async () => ({
          version: "0.5.5",
          state: state(),
          installationKind: "managed",
          activeSlot: null,
          pendingActivation: null,
          legacyLocalPrepareAuto: false,
        }),
        check: async () => {
          seen.push(busy);
          return { candidate: null, release: null, downgrade: false, noGo: "distribution-pending" };
        },
        stageRelease: async () => "slot-1",
        stageDevelopment: async () => "slot-dev",
        setPending: async () => {},
        rollback: async () => ({ active: "x" }),
        setChannel: async () => state(),
        setAuto: async () => state(),
      },
    });
    await dispatchProductAction("product-check", {}, ctx);
    expect(seen).toEqual([true]);
    expect(busy).toBe(false);
    expect(vi.isMockFunction(ctx.controller.check)).toBe(false);
  });

  it("stages development from a fresh green check (AC-005 guard removal)", async () => {
    const sha = "d".repeat(40);
    const staged: { branch: string; sha?: string }[] = [];
    const ctx = context({
      controller: {
        status: async () => ({
          version: "0.5.5",
          state: state({ channel: "development", developmentBranch: "feat/unified-local-toolkit" }),
          installationKind: "managed",
          activeSlot: "slot-0",
          pendingActivation: null,
          legacyLocalPrepareAuto: false,
        }),
        check: async () => ({
          candidate: {
            version: "0.5.5",
            tag: `dev-${sha.slice(0, 12)}`,
            commit: sha,
            channel: "development" as const,
            downgrade: false,
            draft: false,
            prerelease: false,
            os: "win32",
            arch: "x64",
          },
          release: null,
          downgrade: false,
          noGo: null,
          developmentObservation: {
            branch: "feat/unified-local-toolkit",
            commit: sha,
            ciStatus: "success" as const,
            rateLimited: false,
          },
        }),
        stageRelease: async () => {
          throw new Error("release staging must not run for development");
        },
        stageDevelopment: async (opts: { branch: string; sha?: string }) => {
          staged.push(opts);
          return "slot-dev";
        },
        setPending: async () => {
          ctx.calls.push("setPending");
        },
        rollback: async () => ({ active: "slot-0" }),
        setChannel: async () => state(),
        setAuto: async () => state(),
      },
    });
    const applied = (await dispatchProductAction("product-apply", {}, ctx)) as {
      ok: boolean;
      slotId: string;
    };
    expect(applied).toEqual({ ok: true, slotId: "slot-dev", pending: true });
    expect(staged).toEqual([{ branch: "feat/unified-local-toolkit", sha }]);
  });

  it("refuses development apply when the fresh check is not green", async () => {
    const ctx = context({
      controller: {
        status: async () => ({
          version: "0.5.5",
          state: state({ channel: "development", developmentBranch: "feat/x" }),
          installationKind: "managed",
          activeSlot: "slot-0",
          pendingActivation: null,
          legacyLocalPrepareAuto: false,
        }),
        check: async () => ({
          candidate: null,
          release: null,
          downgrade: false,
          noGo: "development-ci-not-green",
          developmentObservation: {
            branch: "feat/x",
            commit: "e".repeat(40),
            ciStatus: "failure" as const,
            rateLimited: false,
          },
        }),
        stageRelease: async () => {
          throw new Error("must not stage");
        },
        stageDevelopment: async () => {
          throw new Error("must not stage an unverified commit");
        },
        setPending: async () => {},
        rollback: async () => ({ active: "slot-0" }),
        setChannel: async () => state(),
        setAuto: async () => state(),
      },
    });
    await expect(dispatchProductAction("product-apply", {}, ctx)).rejects.toThrow(
      /Development apply refused/,
    );
  });
});
