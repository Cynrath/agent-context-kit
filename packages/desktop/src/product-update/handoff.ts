/**
 * Supervised product-update handoff (ADR-0039).
 *
 * The old resident never waits for the new one (that ordering deadlocks:
 * `launch --takeover` blocks until the predecessor exits, while the
 * predecessor blocked until the successor was ready). Instead the old
 * resident verifies the staged slot, records the pending activation, spawns
 * this supervisor detached, and stops immediately.
 *
 * The supervisor — running the proven previous code, in its own detached
 * process that survives the old resident's exit — waits for the predecessor
 * to exit, boots the new slot entry, proves health through the same
 * readiness predicate the panel uses, and only then commits the active
 * pointer. When the new slot never boots, the supervisor stops the failed
 * child (owned session pid only, never an arbitrary pid) and boots the
 * previous-good slot when one exists. First activation without a previous
 * slot reports failure with the pointer untouched.
 *
 * Everything is fail-closed and idempotent: a re-run that finds the new
 * slot already active and healthy just clears the pending activation.
 * Crash/power-loss recovery is explicit — a leftover pending activation
 * with a `handoff-started` journal entry and no outcome is resolved by the
 * user's next manual apply/rollback, never by silent auto-activation.
 */

import path from "node:path";
import {
  activateSlot,
  activeSlotId,
  requireSlotEntry,
  SLOT_ENTRY_REL,
  setPendingActivation,
  slotsDir,
  verifySlot,
} from "./slots.js";

export type HandoffHealth = {
  sessionPid: number | null;
  live: boolean;
  running: boolean;
  ready: boolean;
};

export type HandoffDeps = {
  /** Bounded wait for a pid to exit; throws on timeout. */
  waitPidExit: (pid: number, timeoutMs: number) => Promise<void>;
  /** Boot a slot entry as a detached resident; resolves with the child pid. */
  launchEntry: (entry: string) => Promise<{ pid: number }>;
  /** Current readiness snapshot for the owned state dir. */
  readHealth: () => Promise<HandoffHealth>;
  /**
   * Signal exactly one owned pid (SIGTERM) and wait for its session to go
   * away (bounded). The caller passes only pids it launched or re-verified
   * from the owned session; this function never chooses a pid itself.
   */
  stopPid: (pid: number) => Promise<void>;
  recordJournal: (result: string, detail: string) => Promise<void>;
  sleep: (ms: number) => Promise<void>;
  selfPid: number;
};

export type SuperviseHandoffOptions = {
  stateDir: string;
  newSlotId: string;
  /** Null on first activation: no rollback target exists. */
  previousSlotId: string | null;
  oldPid: number;
  takeoverTimeoutMs?: number;
};

export type SuperviseHandoffResult = {
  ok: boolean;
  active: string | null;
  rolledBack: boolean;
};

function fail(code: string, message: string): never {
  throw new Error(`${code}: ${message}`);
}

function isHealthyFor(h: HandoffHealth, oldPid: number): boolean {
  return (
    h.sessionPid !== null &&
    h.sessionPid !== oldPid &&
    h.live === true &&
    h.running === true &&
    h.ready === true
  );
}

/**
 * Run the supervised handoff to completion. Returns `{ ok: true }` only
 * after the new slot proved healthy AND the active pointer committed to it.
 * Any failure leaves a journal entry; the pointer is committed to the new
 * slot only on proven health, or back to the previous-good slot on explicit
 * rollback.
 */
export async function superviseHandoff(
  options: SuperviseHandoffOptions,
  deps: HandoffDeps,
): Promise<SuperviseHandoffResult> {
  const { stateDir, newSlotId, previousSlotId, oldPid } = options;
  const takeoverTimeoutMs = options.takeoverTimeoutMs ?? 30000;
  if (!Number.isSafeInteger(oldPid) || oldPid <= 0)
    fail("handoff-pid", "Refusing an unsafe predecessor pid");
  if (deps.selfPid === oldPid) fail("handoff-pid", "Supervisor must not supervise its own exit");

  // Idempotency: a re-run that finds the new slot already active and healthy
  // (e.g. after a crash between commit and journal) just clears the pending
  // activation instead of booting anything.
  try {
    const current = await activeSlotId(stateDir);
    if (current === newSlotId) {
      const health = await deps.readHealth();
      if (isHealthyFor(health, oldPid)) {
        await setPendingActivation(stateDir, null).catch(() => {});
        await deps.recordJournal("handoff-ok", `slot=${newSlotId} already active`);
        return { ok: true, active: newSlotId, rolledBack: false };
      }
    }
  } catch {
    // Fall through to the full handoff; the checks below fail closed.
  }

  await deps.recordJournal("handoff-started", `slot=${newSlotId} oldPid=${oldPid}`);

  // The predecessor must be gone before anything boots: a live predecessor
  // still owns the session and the broker lock, and booting against it
  // would either throw "already running" or split the state. Timeout is a
  // fail-closed abort with the pointer untouched.
  try {
    await deps.waitPidExit(oldPid, takeoverTimeoutMs);
  } catch {
    await deps.recordJournal("handoff-aborted", `slot=${newSlotId} predecessor still alive`);
    return { ok: false, active: await activeSlotId(stateDir).catch(() => null), rolledBack: false };
  }

  // Verify while nothing serves: cheap, and a corrupt staged slot must never
  // be booted, let alone activated.
  try {
    await verifySlot(stateDir, newSlotId);
    await requireSlotEntry(path.join(slotsDir(stateDir), newSlotId, "payload"));
  } catch (error) {
    await deps.recordJournal(
      "handoff-failed",
      `slot=${newSlotId} verify failed: ${error instanceof Error ? error.message : "unknown"}`.slice(
        0,
        200,
      ),
    );
    return { ok: false, active: await activeSlotId(stateDir).catch(() => null), rolledBack: false };
  }

  // Boot the new slot entry. The entry path comes from the verified slot;
  // no shell, no PATH lookup, no guessing.
  let childPid: number | null = null;
  try {
    const entry = path.join(slotsDir(stateDir), newSlotId, "payload", SLOT_ENTRY_REL);
    const launched = await deps.launchEntry(entry);
    if (!Number.isSafeInteger(launched.pid) || launched.pid <= 0) {
      throw new Error("launcher returned an unsafe pid");
    }
    childPid = launched.pid;
  } catch (error) {
    await deps.recordJournal(
      "handoff-failed",
      `slot=${newSlotId} launch failed: ${error instanceof Error ? error.message : "unknown"}`.slice(
        0,
        200,
      ),
    );
    return {
      ok: false,
      active: await rollbackToPrevious(
        stateDir,
        previousSlotId,
        null,
        deps,
        `slot=${newSlotId} launch failed`,
      ),
      rolledBack: true,
    };
  }

  // Prove health through the panel's own predicate: a live session owned by
  // someone other than the predecessor, with the resident running + ready.
  // The launch primitive already polls with its own deadline; an extra
  // settling check here guards against a child that exits right after
  // reporting ready.
  await deps.sleep(1000);
  const health = await deps.readHealth().catch(() => null);
  if (
    health === null ||
    !isHealthyFor(health, oldPid) ||
    (childPid !== null && health.sessionPid !== childPid)
  ) {
    await deps.recordJournal(
      "handoff-failed",
      `slot=${newSlotId} pid=${childPid ?? "?"} unhealthy`,
    );
    if (childPid !== null) await stopOwnedChild(childPid, oldPid, deps);
    return {
      ok: false,
      active: await rollbackToPrevious(
        stateDir,
        previousSlotId,
        childPid,
        deps,
        `slot=${newSlotId} unhealthy`,
      ),
      rolledBack: true,
    };
  }

  // Health proven: commit the pointer only now. Activation failure after a
  // proven boot is reported without touching a previous-good pointer.
  try {
    const { active } = await activateSlot(stateDir, newSlotId);
    await setPendingActivation(stateDir, null).catch(() => {});
    await deps.recordJournal("handoff-ok", `slot=${newSlotId} pid=${childPid ?? "?"}`);
    return { ok: true, active, rolledBack: false };
  } catch (error) {
    await deps.recordJournal(
      "handoff-failed",
      `slot=${newSlotId} activate failed: ${error instanceof Error ? error.message : "unknown"}`.slice(
        0,
        200,
      ),
    );
    if (childPid !== null) await stopOwnedChild(childPid, oldPid, deps);
    return {
      ok: false,
      active: await rollbackToPrevious(
        stateDir,
        previousSlotId,
        childPid,
        deps,
        `slot=${newSlotId} activate failed`,
      ),
      rolledBack: true,
    };
  }
}

/**
 * Stop exactly one owned child pid. Guards: never the predecessor, never
 * ourselves, never a non-positive pid, and only when the owned health
 * snapshot still attributes the session to that pid. Best-effort: stop
 * failures are swallowed because the rollback boot below is what restores
 * service; the journal records the attempt.
 */
async function stopOwnedChild(childPid: number, oldPid: number, deps: HandoffDeps): Promise<void> {
  if (!Number.isSafeInteger(childPid) || childPid <= 0) return;
  if (childPid === oldPid || childPid === deps.selfPid) return;
  const health = await deps.readHealth().catch(() => null);
  if (health?.sessionPid !== childPid) return;
  await deps.stopPid(childPid).catch(() => {});
}

/**
 * Boot the previous-good slot and point at it. Returns the resulting active
 * slot id, or null when there is no previous slot (first activation) or the
 * rollback boot failed. A failed rollback never invents a pointer: the
 * active id is re-read, so a half-written state stays visible as-is.
 */
async function rollbackToPrevious(
  stateDir: string,
  previousSlotId: string | null,
  failedChildPid: number | null,
  deps: HandoffDeps,
  reason: string,
): Promise<string | null> {
  if (previousSlotId === null) {
    await deps.recordJournal("handoff-failed", `${reason}; no previous slot (first activation)`);
    return activeSlotId(stateDir).catch(() => null);
  }
  try {
    await verifySlot(stateDir, previousSlotId);
    const entry = path.join(slotsDir(stateDir), previousSlotId, "payload", SLOT_ENTRY_REL);
    await requireSlotEntry(path.join(slotsDir(stateDir), previousSlotId, "payload"));
    const launched = await deps.launchEntry(entry);
    void launched;
    const health = await deps.readHealth().catch(() => null);
    // The failed child must be gone: a health snapshot still attributed to
    // it (or anything unhealthy) refuses the rollback commit.
    if (
      health === null ||
      !health.live ||
      !health.running ||
      !health.ready ||
      health.sessionPid === null ||
      health.sessionPid === failedChildPid ||
      health.sessionPid === deps.selfPid
    ) {
      throw new Error("previous slot did not prove health");
    }
    const { active } = await activateSlot(stateDir, previousSlotId);
    await setPendingActivation(stateDir, null).catch(() => {});
    await deps.recordJournal("handoff-rolled-back", `${reason}; restored slot=${previousSlotId}`);
    return active;
  } catch (error) {
    await deps.recordJournal(
      "handoff-failed",
      `${reason}; rollback failed: ${error instanceof Error ? error.message : "unknown"}`.slice(
        0,
        200,
      ),
    );
    return activeSlotId(stateDir).catch(() => null);
  }
}
