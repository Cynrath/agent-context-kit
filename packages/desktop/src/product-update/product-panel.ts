/**
 * Web-panel binding for the shared product updater (TASK-0130).
 *
 * Pure dispatch over an injected context: the resident wires the real
 * controller, quiescence readers, and restart handoff; unit tests inject
 * fakes. Ops are typed allowlist strings — the web panel never exposes
 * the updater as an MCP tool and never forwards free-form input.
 */

import type {
  CheckResult,
  DevelopmentObservation,
  ProductController,
  ProductStatus,
  Quiescence,
} from "./controller.js";
import type { DevelopmentBranches } from "./git.js";

export interface ProductPanelSnapshot {
  version: string;
  channel: string;
  developmentBranch: string;
  installationKind: string;
  candidate: {
    version: string;
    tag: string;
    commit: string;
    channel: string;
    downgrade: boolean;
    notes: string;
  } | null;
  checkFailed: string | null;
  developmentObservation?: DevelopmentObservation;
  localCheckoutCommit?: string;
  lastCheck: { at: string; result: string } | null;
  lastResult: { state: string; at: string; version: string | null } | null;
  activeSlot: string | null;
  previousSlot: string | null;
  pendingActivation: string | null;
  autoUpdate: boolean;
  autoIntervalHours: number;
  autoRestart: boolean;
  legacyLocalPrepareAuto: boolean;
  actionInFlight: boolean;
}

export interface ProductPanelContext {
  controller: Pick<
    ProductController,
    | "status"
    | "check"
    | "stageRelease"
    | "stageDevelopment"
    | "setPending"
    | "rollback"
    | "setChannel"
    | "setAuto"
  >;
  quiescence: () => Promise<Quiescence>;
  /** Background-safe handoff: verify, activate, spawn, prove health, stop old. */
  restartHandoff: (slotId: string) => Promise<{ active: string }>;
  isBusy: () => boolean;
  markBusy: (busy: boolean) => void;
  lastCandidate: { result: CheckResult; localCheckoutCommit?: string } | null;
  listBranches?: (remote: boolean) => Promise<DevelopmentBranches>;
  readCheckoutCommit?: () => Promise<string | null>;
}

export async function buildProductSnapshot(
  controller: Pick<ProductController, "status">,
  lastCandidate: { result: CheckResult; localCheckoutCommit?: string } | null,
  actionInFlight: boolean,
): Promise<ProductPanelSnapshot> {
  const status: ProductStatus = await controller.status();
  const candidate = lastCandidate?.result.candidate;
  return {
    version: status.version,
    channel: status.state.channel,
    developmentBranch: status.state.developmentBranch,
    installationKind: status.installationKind,
    candidate: candidate
      ? {
          version: candidate.version,
          tag: candidate.tag,
          commit: candidate.commit,
          channel: candidate.channel,
          downgrade: lastCandidate?.result.downgrade ?? false,
          notes: "",
        }
      : null,
    checkFailed: lastCandidate?.result.noGo ?? null,
    ...(lastCandidate?.localCheckoutCommit
      ? { localCheckoutCommit: lastCandidate.localCheckoutCommit }
      : {}),
    ...(lastCandidate?.result.developmentObservation
      ? { developmentObservation: lastCandidate.result.developmentObservation }
      : {}),
    lastCheck: status.state.lastCheck,
    lastResult: status.state.lastResult,
    activeSlot: status.activeSlot,
    previousSlot: status.state.previousSlot,
    pendingActivation: status.pendingActivation,
    autoUpdate: status.state.autoUpdate,
    autoIntervalHours: status.state.autoIntervalHours,
    autoRestart: status.state.autoRestart,
    legacyLocalPrepareAuto: status.legacyLocalPrepareAuto,
    actionInFlight,
  };
}

export type ProductPanelOp =
  | "product-check"
  | "product-apply"
  | "product-apply-restart"
  | "product-rollback"
  | "product-channel"
  | "product-branches"
  | "product-auto";

/**
 * Development staging for the panel (TASK-0133 AC-005): re-resolve the exact
 * branch SHA + exact-SHA CI gate at apply time, then stage the verified
 * materialized slot. Never trusts a stale check; refuses when CI is not
 * green, rate-limited, or the observation is missing/mismatched. The
 * supervisor handoff + rollback path is shared with release applies.
 */
async function stageDevelopmentCandidate(
  ctx: ProductPanelContext,
  allowDowngrade: boolean,
): Promise<string> {
  const status = await ctx.controller.status();
  const branch = status.state.developmentBranch;
  if (!branch) throw new Error("Development needs an explicit branch.");
  const fresh = await ctx.controller.check({ allowDowngrade });
  if (fresh.noGo || !fresh.candidate || !fresh.developmentObservation) {
    throw new Error(`Development apply refused (${fresh.noGo ?? "no candidate"}).`);
  }
  const observed = fresh.developmentObservation;
  if (observed.branch !== branch) {
    throw new Error("Development branch changed since the check; re-check first.");
  }
  if (fresh.candidate.commit !== observed.commit) {
    throw new Error("Development candidate identity mismatch; re-check first.");
  }
  const slotId = await ctx.controller.stageDevelopment({ branch, sha: observed.commit });
  ctx.lastCandidate = { result: fresh };
  return slotId;
}

/**
 * Dispatch one typed panel op. `product-apply-restart` returns
 * `{ restarting: true }` immediately after staging; the handoff itself
 * runs in the background (like `quit`) and the panel observes readiness
 * through its normal status polling.
 */
export async function dispatchProductAction(
  op: ProductPanelOp,
  input: Record<string, unknown>,
  ctx: ProductPanelContext,
): Promise<unknown> {
  switch (op) {
    case "product-check": {
      if (ctx.isBusy()) throw new Error("Another local operation is in progress");
      ctx.markBusy(true);
      try {
        const allowDowngrade = input["allowDowngrade"] === true;
        const result = await ctx.controller.check({ allowDowngrade });
        const localCheckoutCommit = result.developmentObservation
          ? await ctx.readCheckoutCommit?.().catch(() => null)
          : null;
        ctx.lastCandidate = { result, ...(localCheckoutCommit ? { localCheckoutCommit } : {}) };
        if (result.developmentObservation) {
          return {
            ok: true,
            developmentObservation: result.developmentObservation,
            activationBlocked: true,
            ...(localCheckoutCommit ? { localCheckoutCommit } : {}),
          };
        }
        if (result.noGo || !result.candidate) {
          return { ok: false, code: result.noGo ?? "check-failed" };
        }
        return {
          ok: true,
          candidate: {
            version: result.candidate.version,
            tag: result.candidate.tag,
            commit: result.candidate.commit,
            channel: result.candidate.channel,
            downgrade: result.downgrade,
          },
        };
      } finally {
        ctx.markBusy(false);
      }
    }
    case "product-apply": {
      if (ctx.isBusy()) throw new Error("Another local operation is in progress");
      const quiescent = await ctx.quiescence();
      if (!quiescent.idle) throw new Error(`Activation deferred: ${quiescent.reason}`);
      ctx.markBusy(true);
      try {
        const status = await ctx.controller.status();
        let slotId = status.pendingActivation;
        if (!slotId) {
          if (status.state.channel === "development") {
            slotId = await stageDevelopmentCandidate(ctx, input["allowDowngrade"] === true);
          } else {
            const checked = await ctx.controller.check({
              allowDowngrade: input["allowDowngrade"] === true,
            });
            if (checked.noGo || !checked.candidate || !checked.release) {
              throw new Error(`Nothing to apply (${checked.noGo ?? "no candidate"}).`);
            }
            slotId = await ctx.controller.stageRelease(checked.release, checked.candidate);
            ctx.lastCandidate = { result: checked };
          }
        }
        await ctx.controller.setPending(slotId);
        return { ok: true, slotId, pending: true };
      } finally {
        ctx.markBusy(false);
      }
    }
    case "product-apply-restart": {
      if (ctx.isBusy()) throw new Error("Another local operation is in progress");
      const quiescent = await ctx.quiescence();
      if (!quiescent.idle) throw new Error(`Activation deferred: ${quiescent.reason}`);
      ctx.markBusy(true);
      try {
        const status = await ctx.controller.status();
        let slotId = status.pendingActivation;
        if (!slotId) {
          if (status.state.channel === "development") {
            slotId = await stageDevelopmentCandidate(ctx, input["allowDowngrade"] === true);
          } else {
            const checked = await ctx.controller.check({
              allowDowngrade: input["allowDowngrade"] === true,
            });
            if (checked.noGo || !checked.candidate || !checked.release) {
              throw new Error(`Nothing to apply (${checked.noGo ?? "no candidate"}).`);
            }
            slotId = await ctx.controller.stageRelease(checked.release, checked.candidate);
            ctx.lastCandidate = { result: checked };
          }
        }
        await ctx.controller.setPending(slotId);
        const staged = slotId;
        // Background handoff: the panel observes readiness via polling.
        setTimeout(() => {
          void ctx.restartHandoff(staged).catch(() => {});
        }, 100).unref?.();
        return { ok: true, slotId: staged, restarting: true };
      } finally {
        ctx.markBusy(false);
      }
    }
    case "product-rollback": {
      if (ctx.isBusy()) throw new Error("Another local operation is in progress");
      ctx.markBusy(true);
      try {
        const result = await ctx.controller.rollback();
        return { ok: true, active: result.active };
      } finally {
        ctx.markBusy(false);
      }
    }
    case "product-branches": {
      if (ctx.isBusy()) throw new Error("Another local operation is in progress");
      if (typeof input["remote"] !== "boolean" || !ctx.listBranches) {
        throw new Error("Branch listing unavailable");
      }
      ctx.markBusy(true);
      try {
        return { ok: true, ...(await ctx.listBranches(input["remote"])) };
      } finally {
        ctx.markBusy(false);
      }
    }
    case "product-channel": {
      if (ctx.isBusy()) throw new Error("Another local operation is in progress");
      const channel = input["channel"];
      if (channel !== "stable" && channel !== "preview" && channel !== "development") {
        throw new Error("Select stable, preview, or development.");
      }
      const branch = input["branch"];
      if (channel === "development") {
        if (typeof branch !== "string" || branch === "" || branch.length > 128) {
          throw new Error("Development needs an explicit branch.");
        }
        await ctx.controller.setChannel(channel, branch);
      } else {
        await ctx.controller.setChannel(channel);
      }
      ctx.lastCandidate = null;
      return { ok: true };
    }
    case "product-auto": {
      const auto = input["autoUpdate"];
      if (typeof auto !== "boolean") throw new Error("Invalid auto preference.");
      const interval = input["autoIntervalHours"];
      if (
        interval !== undefined &&
        interval !== 1 &&
        interval !== 6 &&
        interval !== 12 &&
        interval !== 24
      ) {
        throw new Error("Interval must be 1, 6, 12, or 24 hours.");
      }
      const restart = input["autoRestart"];
      if (restart !== undefined && typeof restart !== "boolean")
        throw new Error("Invalid restart preference.");
      await ctx.controller.setAuto({
        autoUpdate: auto,
        ...(interval === undefined ? {} : { autoIntervalHours: interval as 1 | 6 | 12 | 24 }),
        ...(restart === undefined ? {} : { autoRestart: restart }),
      });
      return { ok: true };
    }
  }
}
