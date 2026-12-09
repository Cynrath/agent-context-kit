/**
 * Connection-independent permission policy (TASK-0152).
 *
 * The grant *setting* lives here; the grant *lifetime* lives in the
 * transient `session-grants` store. This file holds what the user approved
 * in the Permissions screen (or a per-workspace override): per-category
 * decisions (`ask` / `deny` / `allow` with a duration) that apply without
 * any tunnel connection, on the next eligible connection, and live on the
 * current one — no reconnect, no re-confirm, no per-field prompts.
 *
 * Authority boundary (unchanged): explicit deny and persistent read blocks
 * win over everything; every effective allow is revalidated (authorized
 * root, category policy, path identity, session liveness) at request time
 * by `LocalCore`; MCP arguments can never create or extend entries here —
 * only the local panel `set-permission-policy` op writes this file, and it
 * lives in the state dir outside every workspace root.
 *
 * Semantics:
 * - Global entries are defaults for already-authorized roots only. A
 *   per-root override replaces inheritance for that category, never for
 *   other roots. New roots still need separate workspace authorization.
 * - `timed` entries carry an absolute `expiresAt` set at Apply time; time
 *   advances while disconnected and reconnect/restart never extends it.
 *   Past expiry the entry falls back to `ask` (never auto-persistent).
 * - `session` entries approved while disconnected are stored with
 *   `awaitingSession: true` (pending preference, shown as such). The next
 *   eligible connect activates each into the transient store for the
 *   connecting root and disarms it — one approval arms one session, never
 *   a standing auto-derive. Chosen while connected, `session` binds to the
 *   current session only (transient grant + disarmed record).
 * - `persistent` entries are always effective once stored (explicit opt-in
 *   only; nothing is ever auto-promoted to persistent).
 * - Absent file = no policy (legacy behavior). Corrupt file = fail closed
 *   on load; it is never silently overwritten.
 */

import path from "node:path";
import { type Env, invalid, isObject, keys, MAX_AUTO_READ_GRANT_MS } from "./core.js";
import { addSessionGrantDir, sessionGrantDir } from "./session-grants.js";
import { loadAccess, readState, withRuleLock, writeState } from "./settings.js";

export type PolicyCategory = "read" | "file-write" | "doc-write" | "search";

export const POLICY_CATEGORIES: readonly PolicyCategory[] = [
  "read",
  "file-write",
  "doc-write",
  "search",
] as const;

const CATEGORY_SET = new Set<string>(POLICY_CATEGORIES);

export type PolicyDecision = "ask" | "deny" | "allow";

const DECISION_SET = new Set(["ask", "deny", "allow"]);

export type PolicyDuration = "session" | "15m" | "30m" | "1h" | "24h" | "persistent";

const DURATION_SET = new Set(["session", "15m", "30m", "1h", "24h", "persistent"]);

export type CategoryPolicy = {
  decision: PolicyDecision;
  /** `allow` only. */
  duration?: PolicyDuration;
  /** `allow` only: Apply moment (epoch ms). */
  grantedAt?: number;
  /** `allow` + timed only: absolute expiry (epoch ms). */
  expiresAt?: number;
  /** `allow` + `session` only: armed while disconnected, disarmed on use. */
  awaitingSession?: boolean;
};

export type PermissionPolicy = {
  version: 1;
  /** Defaults for already-authorized roots. Always complete. */
  global: Record<PolicyCategory, CategoryPolicy>;
  /** Absolute root path -> per-category override (partial). */
  overrides: Record<string, Partial<Record<PolicyCategory, CategoryPolicy>>>;
};

export const PERMISSION_POLICY_FILE = "permission-policy.json";
const PERMISSION_POLICY_LOCK = "permission-policy.lock";
const PERMISSION_POLICY_LIMIT = 16 * 1024;
const MAX_OVERRIDE_ROOTS = 32;

function epochMs(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) return invalid();
  return value;
}

function policyRoot(value: unknown): string {
  if (typeof value !== "string" || value.length < 1 || value.length > 512 || value.includes("\0")) {
    return invalid();
  }
  if (!path.isAbsolute(value)) return invalid();
  return value;
}

function normalizeEntry(value: unknown): CategoryPolicy {
  if (!isObject(value)) return invalid();
  keys(value, ["decision", "duration", "grantedAt", "expiresAt", "awaitingSession"], ["decision"]);
  const rawDecision = value["decision"];
  if (typeof rawDecision !== "string" || !DECISION_SET.has(rawDecision)) return invalid();
  const decision = rawDecision as PolicyDecision;
  if (decision === "ask" || decision === "deny") {
    if (
      value["duration"] !== undefined ||
      value["grantedAt"] !== undefined ||
      value["expiresAt"] !== undefined ||
      value["awaitingSession"] !== undefined
    ) {
      return invalid();
    }
    return { decision };
  }
  const duration = value["duration"];
  if (typeof duration !== "string" || !DURATION_SET.has(duration)) return invalid();
  const typedDuration = duration as PolicyDuration;
  const grantedAt = value["grantedAt"] === undefined ? undefined : epochMs(value["grantedAt"]);
  if (grantedAt === undefined) return invalid();
  if (typedDuration === "persistent") {
    if (value["expiresAt"] !== undefined || value["awaitingSession"] !== undefined) {
      return invalid();
    }
    return { decision, duration: typedDuration, grantedAt };
  }
  if (typedDuration === "session") {
    if (value["expiresAt"] !== undefined) return invalid();
    if (typeof value["awaitingSession"] !== "boolean") return invalid();
    return {
      decision,
      duration: typedDuration,
      grantedAt,
      awaitingSession: value["awaitingSession"] as boolean,
    };
  }
  const expiresAt = value["expiresAt"] === undefined ? undefined : epochMs(value["expiresAt"]);
  if (expiresAt === undefined || value["awaitingSession"] !== undefined) return invalid();
  if (!(expiresAt > grantedAt) || expiresAt - grantedAt > MAX_AUTO_READ_GRANT_MS) {
    return invalid();
  }
  return { decision, duration: typedDuration, grantedAt, expiresAt };
}

export function normalizePermissionPolicy(value: unknown): PermissionPolicy {
  if (!isObject(value)) return invalid();
  keys(value, ["version", "global", "overrides"], ["version", "global", "overrides"]);
  if (value["version"] !== 1) return invalid();
  if (!isObject(value["global"])) return invalid();
  keys(value["global"], [...CATEGORY_SET], [...CATEGORY_SET]);
  const global = {} as Record<PolicyCategory, CategoryPolicy>;
  for (const cat of POLICY_CATEGORIES) {
    global[cat] = normalizeEntry((value["global"] as Record<string, unknown>)[cat]);
  }
  if (!isObject(value["overrides"])) return invalid();
  const rawOverrides = value["overrides"] as Record<string, unknown>;
  const rootNames = Object.keys(rawOverrides);
  if (rootNames.length > MAX_OVERRIDE_ROOTS) return invalid();
  const overrides: Record<string, Partial<Record<PolicyCategory, CategoryPolicy>>> = {};
  for (const root of rootNames) {
    const entry = rawOverrides[root];
    if (!isObject(entry)) return invalid();
    const cats = Object.keys(entry);
    if (cats.length === 0 || cats.length > POLICY_CATEGORIES.length) return invalid();
    const partial: Partial<Record<PolicyCategory, CategoryPolicy>> = {};
    for (const cat of cats) {
      if (!CATEGORY_SET.has(cat)) return invalid();
      partial[cat as PolicyCategory] = normalizeEntry((entry as Record<string, unknown>)[cat]);
    }
    overrides[policyRoot(root)] = partial;
  }
  return { version: 1, global, overrides };
}

export function defaultPermissionPolicy(): PermissionPolicy {
  const ask = (): CategoryPolicy => ({ decision: "ask" });
  return {
    version: 1,
    global: { read: ask(), "file-write": ask(), "doc-write": ask(), search: ask() },
    overrides: {},
  };
}

/** Null when the file was never created (legacy behavior); corrupt throws. */
export async function loadPermissionPolicy(env: Env): Promise<PermissionPolicy | null> {
  const raw = await readState(env, PERMISSION_POLICY_FILE, PERMISSION_POLICY_LIMIT);
  if (raw === null) return null;
  return normalizePermissionPolicy(raw);
}

export async function savePermissionPolicy(env: Env, value: unknown): Promise<PermissionPolicy> {
  const policy = normalizePermissionPolicy(value);
  await withRuleLock(
    env,
    async () => {
      await writeState(env, PERMISSION_POLICY_FILE, policy, PERMISSION_POLICY_LIMIT);
    },
    PERMISSION_POLICY_LOCK,
  );
  return policy;
}

/**
 * First-run migration: create an all-ask policy when absent (fail-closed
 * default, preserves current effective behavior). Never migrates live
 * session grants, checkbox states, or persistent read grants into allows.
 * Present files are validated, never rewritten here.
 */
export async function migratePermissionPolicy(env: Env): Promise<{ created: boolean }> {
  const existing = await readState(env, PERMISSION_POLICY_FILE, PERMISSION_POLICY_LIMIT);
  if (existing !== null) {
    normalizePermissionPolicy(existing);
    return { created: false };
  }
  await withRuleLock(
    env,
    async () => {
      const again = await readState(env, PERMISSION_POLICY_FILE, PERMISSION_POLICY_LIMIT);
      if (again !== null) {
        normalizePermissionPolicy(again);
        return;
      }
      await writeState(
        env,
        PERMISSION_POLICY_FILE,
        defaultPermissionPolicy(),
        PERMISSION_POLICY_LIMIT,
      );
    },
    PERMISSION_POLICY_LOCK,
  );
  return { created: true };
}

export type EffectivePolicy =
  | { effective: "ask" }
  | { effective: "deny" }
  | { effective: "allow"; kind: "timed" | "persistent" }
  | { effective: "pending-session" }
  | { effective: "expired" };

/** Pure resolution (testable): override wins over global; no I/O. */
export function resolveEffectiveCategory(
  policy: PermissionPolicy,
  root: string,
  category: PolicyCategory,
  now: number,
): EffectivePolicy {
  const override = policy.overrides[root]?.[category];
  const entry = override ?? policy.global[category];
  if (entry.decision === "deny") return { effective: "deny" };
  if (entry.decision === "ask") return { effective: "ask" };
  if (entry.duration === "persistent") return { effective: "allow", kind: "persistent" };
  if (entry.duration === "session") return { effective: "pending-session" };
  if (entry.expiresAt === undefined) return { effective: "ask" };
  return now < entry.expiresAt ? { effective: "allow", kind: "timed" } : { effective: "expired" };
}

/** True only for grants enforceable right now (never for pending session). */
export function effectiveAllows(effective: EffectivePolicy): boolean {
  return effective.effective === "allow";
}

/**
 * Drop per-root overrides for workspaces that were removed. Called before
 * the workspace list itself is saved so a prune failure aborts the removal
 * (no orphaned override survives, no setting auto-returns). Removed roots
 * never regain authority from this file: re-adding a root starts from the
 * global defaults.
 */
export async function prunePermissionPolicyRoots(
  env: Env,
  removedRoots: string[],
): Promise<number> {
  if (removedRoots.length === 0) return 0;
  const policy = await loadPermissionPolicy(env);
  if (policy === null) return 0;
  const norm = (s: string): string => (process.platform === "win32" ? s.toLowerCase() : s);
  const doomed = new Set(removedRoots.map(norm));
  let pruned = 0;
  for (const root of Object.keys(policy.overrides)) {
    if (doomed.has(norm(root))) {
      delete policy.overrides[root];
      pruned += 1;
    }
  }
  if (pruned > 0) {
    await withRuleLock(
      env,
      async () => {
        await writeState(env, PERMISSION_POLICY_FILE, policy, PERMISSION_POLICY_LIMIT);
      },
      PERMISSION_POLICY_LOCK,
    );
  }
  return pruned;
}

export type ActivationResult = { activated: number; failed: number };

/**
 * Arm-discharge for one-time session preferences. Called once per connect
 * with the connecting root: every `session` entry awaiting a session —
 * global, or an override naming this root — is written into the transient
 * store for this root and disarmed in the policy file. One approval arms
 * one session; later sessions need a fresh explicit arm. Best-effort per
 * entry (a failed transient write keeps the arm so a later connect
 * retries); never throws away user intent silently — failures are counted.
 */
export async function activateArmedSessionPolicies(
  env: Env,
  root: string,
  approvalDir?: string,
): Promise<ActivationResult> {
  const policy = await loadPermissionPolicy(env);
  if (policy === null) return { activated: 0, failed: 0 };
  const access = await loadAccess(env);
  if (!access.workspaces.some((w) => w === root)) return { activated: 0, failed: 0 };
  // The resident passes its owned session dir explicitly (its own env
  // carries no approval dir); MCP-side callers omit it and resolve from env.
  const dir = approvalDir ?? sessionGrantDir(env);
  if (dir === null || typeof dir !== "string" || !path.isAbsolute(dir)) {
    return { activated: 0, failed: 0 };
  }
  let changed = false;
  let activated = 0;
  let failed = 0;
  const arm = async (
    get: () => CategoryPolicy,
    set: (next: CategoryPolicy) => void,
    category: PolicyCategory,
  ) => {
    const entry = get();
    if (entry.decision !== "allow" || entry.duration !== "session") return;
    if (entry.awaitingSession !== true) return;
    try {
      await addSessionGrantDir(dir, root, category, "session");
      set({ ...entry, awaitingSession: false });
      changed = true;
      activated += 1;
    } catch {
      failed += 1;
    }
  };
  for (const category of POLICY_CATEGORIES) {
    if (policy.overrides[root]?.[category] === undefined) {
      await arm(
        () => policy.global[category],
        (next) => {
          policy.global[category] = next;
        },
        category,
      );
    } else {
      const partial = policy.overrides[root] as Partial<Record<PolicyCategory, CategoryPolicy>>;
      await arm(
        () => partial[category] as CategoryPolicy,
        (next) => {
          partial[category] = next;
        },
        category,
      );
    }
  }
  if (changed) {
    await withRuleLock(
      env,
      async () => {
        await writeState(env, PERMISSION_POLICY_FILE, policy, PERMISSION_POLICY_LIMIT);
      },
      PERMISSION_POLICY_LOCK,
    );
  }
  return { activated, failed };
}
