/**
 * Idle update scheduler (TASK-0130).
 *
 * Owned by the Desktop resident: ticks while the resident runs, performs
 * the explicit remote check only when automatic checks are on and the
 * interval elapsed, and never retries 429-class failures outside the
 * schedule. Activation is always deferred on quiescence failure, and
 * consecutive failures are bounded (manual check required after the bound).
 */

import type { ProductController } from "./controller.js";
import { appendProductJournal, loadProductUpdate } from "./store.js";

export const SCHEDULER_MAX_CONSECUTIVE_FAILURES = 5;

export interface SchedulerDeps {
  stateDir: string;
  controller: Pick<ProductController, "check">;
  /** Milliseconds since epoch; injected for tests. */
  now?: () => number;
  /** Sleep between backoff waits; injected for tests. */
  sleep?: (ms: number) => Promise<void>;
  /** Jitter source in [0,1); injected for tests. */
  random?: () => number;
  onEvent?: (event: { tick: string; detail: string }) => void;
  /**
   * Called when a check resolves a candidate (never on NO-GO). The
   * resident wires automatic staging/restart here; hook failures count
   * like check errors (bounded, then manual required).
   */
  onCandidate?: (result: { candidate: unknown; release: unknown }) => Promise<void>;
}

export interface SchedulerTick {
  ran: boolean;
  deferred: string | null;
}

function intervalMs(hours: 1 | 6 | 12 | 24): number {
  return hours * 3600 * 1000;
}

/** Parse the ISO timestamp of the last check; 0 when absent/unparsable. */
export function lastCheckTimeMs(state: { lastCheck: { at: string } | null }): number {
  if (!state.lastCheck) return 0;
  const t = Date.parse(state.lastCheck.at);
  return Number.isSafeInteger(t) && t > 0 ? t : 0;
}

export class ProductScheduler {
  private timer: ReturnType<typeof setInterval> | null = null;
  private inFlight = false;
  private failures = 0;

  constructor(private readonly deps: SchedulerDeps) {}

  /** Start periodic ticks (60s cadence); safe to call twice. */
  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      void this.tick().catch(() => {});
    }, 60000);
    if (typeof this.timer.unref === "function") this.timer.unref();
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  get running(): boolean {
    return this.timer !== null;
  }

  consecutiveFailures(): number {
    return this.failures;
  }

  /**
   * One bounded tick: check only when due, idle-safe, never overlapping.
   * The in-flight flag is set synchronously so concurrent ticks serialize
   * even across the async due-check reads.
   */
  async tick(): Promise<SchedulerTick> {
    if (this.inFlight) return { ran: false, deferred: "busy" };
    this.inFlight = true;
    try {
      const now = this.deps.now?.() ?? Date.now();
      const state = await loadProductUpdate(this.deps.stateDir);
      if (state?.autoUpdate !== true) return { ran: false, deferred: "auto-off" };
      if (now - lastCheckTimeMs(state) < intervalMs(state.autoIntervalHours)) {
        return { ran: false, deferred: "interval" };
      }
      if (this.failures >= SCHEDULER_MAX_CONSECUTIVE_FAILURES) {
        return { ran: false, deferred: "manual-required" };
      }
      try {
        const result = await this.deps.controller.check();
        if (result.developmentObservation && result.noGo) {
          // Discovery succeeded. An unverified commit is not a network failure
          // and must never be passed to the staging callback.
          this.failures = 0;
          this.deps.onEvent?.({ tick: "checked", detail: result.noGo });
          return { ran: true, deferred: result.noGo };
        }
        if (result.noGo) {
          this.failures += 1;
          const backoff = Math.min(3600000, 60000 * 2 ** Math.min(this.failures, 6));
          const jitter = Math.floor(backoff * 0.2 * ((this.deps.random?.() ?? 0.5) - 0.5) * 2);
          await appendProductJournal(this.deps.stateDir, {
            op: "check",
            result: "scheduler-deferred",
            detail: `${result.noGo} backoff=${String(Math.max(0, backoff + jitter))}`,
          }).catch(() => {});
          this.deps.onEvent?.({ tick: "deferred", detail: result.noGo });
          return { ran: true, deferred: result.noGo };
        }
        if (result.candidate && this.deps.onCandidate) {
          try {
            await this.deps.onCandidate({ candidate: result.candidate, release: result.release });
          } catch {
            this.failures += 1;
            return { ran: true, deferred: "candidate-error" };
          }
        }
        this.failures = 0;
        this.deps.onEvent?.({ tick: "checked", detail: result.candidate?.tag ?? "current" });
        return { ran: true, deferred: null };
      } catch {
        this.failures += 1;
        return { ran: true, deferred: "error" };
      }
    } finally {
      this.inFlight = false;
    }
  }
}
