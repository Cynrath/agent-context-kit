/**
 * ACKit Desktop settings service (canonical store-facing contract).
 *
 * Builds the settings snapshot and applies validated results through the
 * existing stores (`saveRules`/`saveAccess`/`saveCategories`, `setAutostart`,
 * `setAutoUpdate`, broker `decide`). The retired C# `Settings.exe` form used
 * to consume this same snapshot; the browser web panel is the settings
 * frontend now (see `web-panel.js` + the lifecycle `panelAction`).
 * Nothing is persisted without re-validation here.
 *
 * No network, no hosted transport, no shell interpolation.
 */

import { realpath } from "node:fs/promises";
import {
  type Access,
  clearSessionGrants,
  type Decision,
  loadAccess,
  loadCategories,
  loadReadConsents,
  loadRules,
  normalizeCategories,
  normalizeRules,
  prunePermissionPolicyRoots,
  type ReadConsentRecord,
  saveAccess,
  saveCategories,
  saveRules,
} from "@cynrath/ackit-local-tools";
import { setAutostart } from "./autostart.js";
import { readAuditFile } from "./broker.js";
import { type DesktopPaths, type DesktopTransport, status } from "./lifecycle.js";
import { detectLocale, languageNames, refreshSystemUi, uiFor } from "./locale.js";
import type { ApprovalChoice } from "./native-approval.js";
import { installedProductVersion } from "./product-update/version.js";
import { loadTunnelProfile, resolveTunnelProfile, saveTunnelProfile } from "./tunnel-profile.js";
import { loadUiPrefs, normalizeUiPrefs, saveUiPrefs } from "./ui-prefs.js";
import { autoUpdateEnabled, setAutoUpdate } from "./update-state.js";
import {
  canonicalWorkspaceDir,
  dedupeOrdered,
  loadWorkspaceCwd,
  resolveDefaultCwd,
  resolveRecentCwds,
  resolveStartDirectory,
  saveWorkspaceCwd,
} from "./workspace-prefs.js";

export type SettingsTab = "settings" | "permissions" | "approvals" | "audit";

export type SettingsSnapshot = {
  product: string;
  productVersion: string;
  stateDir: string;
  brokerDir: string;
  /** Approval presenter engine (unified WebView; the C# helper is retired). */
  approvalEngine: "webview";
  running: boolean;
  ready: boolean;
  pending: number;
  autostart: boolean;
  autoUpdate: boolean;
  language: string;
  /** Stored language setting: `"system"` follows the OS, otherwise a catalog code. */
  languageSetting: string;
  /** Effective theme for the form (`"System"` follows the OS registry). */
  theme: string;
  approvalSound?: string;
  alertSound?: boolean;
  /** Display time format: `"system"` follows the language default (TR/DE 24h, en-US 12h/en-GB 24h). */
  timeFormat: string;
  /** Authorized workspace roots in stored order (first valid root = start directory). */
  workspaces: string[];
  /** Single default: first valid workspace root (null = none set/valid). */
  startDir: string | null;
  /** False when no workspace root currently validates (empty or all invalid). */
  startDirValid: boolean;
  /** Fallback decision for tools without an exact rule. */
  unknownDecision: string;
  externalApproval: boolean;
  /** Per-category decisions. */
  categories: Record<string, string>;
  /** Default working directory (null = none set). */
  defaultCwd: string | null;
  /** False when the stored default no longer resolves inside authorized roots. */
  defaultCwdValid: boolean;
  recentCwds?: string[];
  /** Stored tunnel connection profile (null = none set; never connects by itself). */
  tunnelProfile: {
    profile: string;
    root: string | null;
    cwd: string | null;
    tunnelId?: string | null;
  } | null;
  /** False when the stored profile no longer validates against current roots. */
  tunnelProfileValid: boolean;
  /** Explicit opt-in transport state; never inferred from broker readiness. */
  transport: DesktopTransport;
  accessText: string;
  categoriesText: string;
  rules: {
    id: string;
    pattern: string;
    decision: string;
    enabled: boolean;
    exe?: string;
    cwd?: string;
    scope?: string;
    expiresAt?: number;
    lastUsedAt?: number;
  }[];
  readConsents: { persistent: ReadConsentRecord[]; blocked: ReadConsentRecord[] };
  approvals: {
    id: string;
    action: string;
    target: string;
    preview: string;
    expiresInSec: number;
  }[];
  audit: string[];
  initialTab: SettingsTab;
  ui: {
    brand: string;
    language: string;
    strings: Record<string, string>;
    languages: Record<string, string>;
  };
};

export type SettingsDecision = { id: string; choice: ApprovalChoice };

export type SettingsResult =
  | {
      action: "save";
      autostart?: boolean;
      autoUpdate?: boolean;
      rules?: unknown;
      decisions?: SettingsDecision[];
      /** Absent fields (older helper) keep their current values. */
      language?: unknown;
      theme?: unknown;
      approvalSound?: unknown;
      alertSound?: unknown;
      timeFormat?: unknown;
      workspaces?: unknown;
      /** Reject stale editor state rather than overwriting newer authorization. */
      expectedWorkspaces?: unknown;
      expectedRules?: unknown;
      unknownDecision?: unknown;
      externalApproval?: unknown;
      categories?: unknown;
      defaultCwd?: unknown;
      tunnelProfile?: unknown;
      /** Must be exactly true to add a root that was not authorized before. */
      newRootsConfirmed?: unknown;
    }
  | { action: "cancel" };

export type PendingSummary = {
  id: string;
  action: string;
  target: string;
  preview: string;
  expires: number;
};

/** Lifecycle ops the open form may request; dispatched to the same controller as tray actions. */
export type FormLifecycleOp =
  | "start"
  | "stop"
  | "restart"
  | "quit"
  | "refresh"
  | "tunnel-connect"
  | "tunnel-disconnect"
  | "revoke-read-grants"
  | "revoke-all-read-grants"
  | "remove-read-consent";

export type FormLifecycleState = {
  running: boolean;
  ready: boolean;
  pending: number;
  transport: DesktopTransport;
};

function productVersion(): string {
  return installedProductVersion();
}

/** Collect the verified snapshot shown by the native form. Nothing is written. */
export async function settingsSnapshot(
  p: DesktopPaths,
  env: NodeJS.ProcessEnv,
  options: {
    initialTab: SettingsTab;
    pending: () => Promise<PendingSummary[]>;
  },
): Promise<SettingsSnapshot> {
  const s = await status(p, env);
  // Owned UI preferences are read directly from the state dir (never from
  // the cached global), so the snapshot is correct in every context. The
  // stored setting selects the language; "system" follows OS detection.
  const stored = loadUiPrefs(p.stateDir);
  const ui = uiFor(detectLocale(env, stored.language === "system" ? undefined : stored));
  const [rules, access, categories, pending, audit, consents] = await Promise.all([
    loadRules(env),
    loadAccess(env),
    loadCategories(env),
    options.pending().catch(() => [] as PendingSummary[]),
    readAuditFile(p.brokerDir, 50).catch(() => [] as string[]),
    loadReadConsents(env).catch(() => ({ persistent: [], blocked: [] })),
  ]);
  const storedCwd = loadWorkspaceCwd(p.stateDir);
  const resolvedCwd = await resolveDefaultCwd(
    env,
    access ?? { version: 1, unknown: "ask", workspaces: [], external_approval: true },
    storedCwd,
  ).catch(() => ({ cwd: storedCwd, valid: storedCwd === null }));
  // Single shared default: first valid workspace root in stored order.
  // Legacy defaultCwd/recentCwds stay readable above but never change this.
  const start = await resolveStartDirectory(
    env,
    access === null ? [] : [...access.workspaces],
  ).catch(() => ({ dir: null, valid: false }));
  const storedProfile = loadTunnelProfile(p.stateDir);
  const resolvedProfile = await resolveTunnelProfile(
    env,
    access ?? { version: 1, unknown: "ask", workspaces: [], external_approval: true },
    storedProfile,
  ).catch(() => ({ profile: storedProfile, valid: storedProfile === null }));
  const categoryMap: Record<string, string> =
    categories !== null && typeof categories === "object" && !Array.isArray(categories)
      ? Object.fromEntries(
          Object.entries(
            (categories as { categories?: Record<string, unknown> }).categories ?? {},
          ).map(([k, v]) => [k, typeof v === "string" ? v : "ask"]),
        )
      : {};
  const now = Date.now();
  return {
    product: "ACKit Desktop",
    productVersion: productVersion(),
    stateDir: p.stateDir,
    brokerDir: p.brokerDir,
    approvalEngine: "webview" as const,
    running: s.running,
    ready: s.ready,
    pending: s.pending,
    transport: s.ui.transport,
    autostart: s.autostart,
    autoUpdate: s.updateEnabled,
    // Locale code (tr/en/de), never the localized display word. The display
    // word lives in ui.strings["language"] ("Dil"/"Language"/"Sprache") and
    // must stay a label; using it as the value rendered "Dil" as the value.
    language: ui.language,
    languageSetting: stored.language,
    theme: stored.theme,
    approvalSound: stored.approvalSound ?? "chime",
    alertSound: stored.alertSound !== false,
    timeFormat: stored.timeFormat ?? "system",
    accessText: `access: ${access === null ? "default" : "configured"}`,
    categoriesText: `categories: ${Array.isArray(categories) ? categories.length : 0} configured`,
    workspaces: access === null ? [] : [...access.workspaces],
    startDir: start.dir,
    startDirValid: start.valid,
    unknownDecision: access === null ? "ask" : access.unknown,
    externalApproval: access === null ? true : access.external_approval,
    categories: categoryMap,
    defaultCwd: resolvedCwd.cwd,
    defaultCwdValid: resolvedCwd.valid,
    recentCwds: access === null ? [] : await resolveRecentCwds(p.stateDir, env, access),
    tunnelProfile: resolvedProfile.profile,
    tunnelProfileValid: resolvedProfile.valid,
    rules: rules.map((r) => ({
      id: r.id,
      pattern: r.pattern,
      decision: r.decision,
      enabled: r.enabled,
      ...(r.exe === undefined ? {} : { exe: r.exe }),
      ...(r.cwd === undefined ? {} : { cwd: r.cwd }),
      ...(r.scope === undefined ? {} : { scope: r.scope }),
      ...(r.expiresAt === undefined ? {} : { expiresAt: r.expiresAt }),
      ...(r.lastUsedAt === undefined ? {} : { lastUsedAt: r.lastUsedAt }),
    })),
    readConsents: {
      persistent: consents.persistent,
      blocked: consents.blocked,
    },
    approvals: pending.slice(0, 20).map((r) => ({
      id: r.id,
      action: r.action,
      target: r.target,
      preview: String(r.preview ?? "").slice(0, 2000),
      expiresInSec: Math.max(0, Math.round((r.expires - now) / 1000)),
    })),
    audit,
    initialTab: options.initialTab,
    ui: {
      brand: ui.brand,
      language: ui.language,
      strings: { ...ui.strings },
      languages: languageNames(),
    },
  };
}

/** Validate + persist one settings result. Returns human-readable problems. */
export async function applySettingsResult(
  p: DesktopPaths,
  env: NodeJS.ProcessEnv,
  result: SettingsResult,
  options: { decide: (id: string, choice: ApprovalChoice) => Promise<void> },
): Promise<string[]> {
  const problems: string[] = [];
  if (result.action !== "save") return problems;
  // Validate submitted stores before mutation. A failed permission read is
  // never an empty list that may overwrite the user\u0027s settings.
  try {
    if (result.autostart !== undefined && typeof result.autostart !== "boolean") {
      throw new Error("Invalid autostart preference");
    }
    if (result.autoUpdate !== undefined && typeof result.autoUpdate !== "boolean") {
      throw new Error("Invalid auto-update preference");
    }
    if (result.rules !== undefined) {
      try {
        const current = await loadRules(env);
        normalizeRules(result.rules);
        if (
          result.expectedRules !== undefined &&
          JSON.stringify(normalizeRules(result.expectedRules)) !== JSON.stringify(current)
        ) {
          throw new Error("Command rules changed since this window opened; refresh before editing");
        }
      } catch (error) {
        return [`rules: ${(error as Error).message}`.slice(0, 180)];
      }
    }
    if (result.categories !== undefined) {
      try {
        await loadCategories(env);
        normalizeCategories({ version: 1, categories: result.categories });
      } catch (error) {
        return [`categories: ${(error as Error).message}`.slice(0, 180)];
      }
    }
  } catch (error) {
    return [`settings: ${(error as Error).message}`.slice(0, 180)];
  }
  // Authoritative workspace roots + unknown decision + external approval.
  // Everything is validated before anything is written; the single
  // saveAccess call keeps the store atomic. Roots that were not authorized
  // before require explicit confirmation (no silent grants).
  try {
    if (
      result.workspaces !== undefined ||
      result.unknownDecision !== undefined ||
      result.externalApproval !== undefined
    ) {
      const current = await loadAccess(env);
      if (
        result.expectedWorkspaces !== undefined &&
        JSON.stringify(result.expectedWorkspaces) !== JSON.stringify(current.workspaces)
      ) {
        throw new Error("Workspaces changed since this window opened; refresh before editing");
      }
      const unknown: Decision =
        result.unknownDecision === undefined
          ? current.unknown
          : (result.unknownDecision as Decision);
      if (unknown !== "allow" && unknown !== "ask" && unknown !== "deny") {
        throw new Error("Unknown fallback decision");
      }
      const externalApproval =
        result.externalApproval === undefined ? current.external_approval : result.externalApproval;
      if (typeof externalApproval !== "boolean") throw new Error("Invalid external approval flag");
      let workspaces = current.workspaces;
      if (result.workspaces !== undefined) {
        if (!Array.isArray(result.workspaces)) throw new Error("Invalid workspaces list");
        const canonical: string[] = [];
        for (let i = 0; i < result.workspaces.length; i++) {
          try {
            canonical.push(await canonicalWorkspaceDir(env, result.workspaces[i]));
          } catch {
            throw new Error(`Invalid workspace entry ${i}`);
          }
        }
        const known = new Set<string>();
        for (const w of current.workspaces) {
          try {
            const c = await realpath(w as string);
            known.add(process.platform === "win32" ? c.toLowerCase() : c);
          } catch {
            // Unresolvable stored roots stay comparable by their raw form.
            known.add(process.platform === "win32" ? String(w).toLowerCase() : String(w));
          }
        }
        const fresh = canonical.filter((c) => {
          const key = process.platform === "win32" ? c.toLowerCase() : c;
          if (known.has(key)) return false;
          known.add(key);
          return true;
        });
        if (fresh.length > 0 && result.newRootsConfirmed !== true) {
          throw new Error("New workspaces need explicit confirmation");
        }
        // Stored order is authoritative: the first valid root is the start
        // directory. Preserve the submitted order exactly (no sorting);
        // collapse duplicates to their first occurrence (case-insensitive
        // on Windows). Reorder-only patches carry no fresh roots, so they
        // never need confirmation; stale expectedWorkspaces above already
        // guards the read-modify-write race.
        workspaces = dedupeOrdered(canonical);
        // TASK-0152: a removed root loses its per-root permission overrides
        // now, before the workspace list is saved — pruned overrides never
        // auto-return, and re-adding the root starts from global defaults.
        // Prune failure aborts the removal (fail closed, retryable).
        const gone = current.workspaces.filter((w) => {
          const key = process.platform === "win32" ? String(w).toLowerCase() : String(w);
          return !workspaces.some((k) => {
            const have = process.platform === "win32" ? String(k).toLowerCase() : String(k);
            return have === key;
          });
        });
        await prunePermissionPolicyRoots(env, gone);
      }
      await saveAccess(env, {
        version: 1,
        unknown,
        workspaces,
        external_approval: externalApproval,
      });
      // Best-effort: drop live transient grants for removed roots. Without a
      // live approval dir this is a no-op; the workspace-membership check in
      // the authorizer already denies removed roots regardless.
      if (result.workspaces !== undefined) {
        const before: string[] = Array.isArray(result.expectedWorkspaces)
          ? (result.expectedWorkspaces as string[])
          : [];
        const after: string[] = Array.isArray(result.workspaces)
          ? (result.workspaces as string[])
          : workspaces;
        const goneAfter = before.filter((w) => {
          const key = process.platform === "win32" ? String(w).toLowerCase() : String(w);
          return !after.some((k) => {
            const have = process.platform === "win32" ? String(k).toLowerCase() : String(k);
            return have === key;
          });
        });
        for (const root of goneAfter) {
          try {
            await clearSessionGrants(env, { root });
          } catch {
            // Transient state dies with disconnect anyway; nothing to roll back.
          }
        }
      }
    }
  } catch (error) {
    return [`workspaces: ${(error as Error).message}`.slice(0, 180)];
  }
  try {
    if (result.autostart !== undefined) {
      const desired = result.autostart;
      const { autostartStatus } = await import("./autostart.js");
      if ((await autostartStatus().catch(() => desired)) !== desired) {
        await setAutostart(desired);
      }
    }
  } catch (error) {
    problems.push(`autostart: ${(error as Error).message}`.slice(0, 180));
  }
  try {
    if (
      result.autoUpdate !== undefined &&
      (await autoUpdateEnabled(p.stateDir)) !== result.autoUpdate
    ) {
      await setAutoUpdate(p.stateDir, result.autoUpdate);
    }
  } catch (error) {
    problems.push(`auto-update: ${(error as Error).message}`.slice(0, 180));
  }
  // Owned language/theme/sound/time preferences. Absent fields (older
  // helper) keep the current values; unknown selections are reported and
  // never persisted. `timeFormat` mirrors `approvalSound`: validated via
  // normalizeUiPrefs, persisted only on change, then refreshSystemUi.
  try {
    if (
      result.language !== undefined ||
      result.theme !== undefined ||
      result.approvalSound !== undefined ||
      result.alertSound !== undefined ||
      result.timeFormat !== undefined
    ) {
      const current = loadUiPrefs(p.stateDir);
      const candidate = {
        language: result.language === undefined ? current.language : result.language,
        theme: result.theme === undefined ? current.theme : result.theme,
        approvalSound:
          result.approvalSound === undefined ? current.approvalSound : result.approvalSound,
        alertSound: result.alertSound === undefined ? current.alertSound : result.alertSound,
        timeFormat: result.timeFormat === undefined ? current.timeFormat : result.timeFormat,
      };
      const valid = normalizeUiPrefs(candidate);
      if (!valid) {
        problems.push("preferences: invalid language, theme, sound or time selection");
      } else {
        if (
          valid.language !== current.language ||
          valid.theme !== current.theme ||
          valid.approvalSound !== current.approvalSound ||
          valid.alertSound !== current.alertSound ||
          valid.timeFormat !== current.timeFormat
        ) {
          await saveUiPrefs(p.stateDir, valid);
          // Tray, approval and localized reports follow immediately; the next
          // form open renders the new preference with no resident restart.
          refreshSystemUi(valid, env);
        }
      }
    }
  } catch (error) {
    problems.push(`preferences: ${(error as Error).message}`.slice(0, 180));
  }
  const decisions = Array.isArray(result.decisions) ? result.decisions : [];
  try {
    if (result.rules !== undefined) await saveRules(env, result.rules);
  } catch (error) {
    problems.push(`rules: ${(error as Error).message}`.slice(0, 180));
  }
  // Category presets/decisions ride on the validated store; one atomic save.
  try {
    if (result.categories !== undefined) {
      await saveCategories(env, { version: 1, categories: result.categories });
    }
  } catch (error) {
    problems.push(`categories: ${(error as Error).message}`.slice(0, 180));
  }
  // Obsolete default-cwd field (read-compatible only): must resolve inside
  // the CURRENT authorized roots (after any workspace change above); null
  // clears it. Outside roots is always refused. Never auto-adds a workspace
  // root: a sub-directory value stays a legacy hint, it never becomes a
  // root. New clients order `workspaces` and use the first valid root.
  try {
    if (result.defaultCwd !== undefined) {
      const effective = await loadAccess(env);
      const raw = result.defaultCwd === "" ? null : result.defaultCwd;
      if (raw !== null && typeof raw !== "string")
        throw new Error("Invalid default working directory");
      await saveWorkspaceCwd(p.stateDir, env, effective, raw as string | null);
    }
  } catch (error) {
    problems.push(`default cwd: ${(error as Error).message}`.slice(0, 180));
  }
  // Tunnel connection profile: validated against the CURRENT authorized
  // roots (after any workspace change above); an unauthorized root is
  // refused outright, never auto-granted. Stores no secret (see
  // tunnel-profile.ts); the key stays memory-only per explicit connect.
  try {
    if (result.tunnelProfile !== undefined) {
      const effective = await loadAccess(env);
      await saveTunnelProfile(p.stateDir, env, effective, result.tunnelProfile);
    }
  } catch (error) {
    problems.push(`tunnel profile: ${(error as Error).message}`.slice(0, 180));
  }
  if (problems.length > 0) return problems;
  for (const d of decisions) {
    try {
      if (typeof d?.id !== "string" || typeof d?.choice !== "string") {
        throw new Error("Invalid decision entry");
      }
      await options.decide(d.id, d.choice as ApprovalChoice);
    } catch (error) {
      problems.push(
        `approval ${String(d?.id ?? "?").slice(0, 8)}: ${(error as Error).message}`.slice(0, 180),
      );
    }
  }
  return problems;
}

/**
 * Connect using the stored tunnel connection profile. Reads and re-validates
 * the profile against the CURRENT authorized roots, then hands the explicit
 * parameters to the caller's connect (the resident controller). Throws with
 * an actionable message when no profile is stored, it no longer validates,
 * or it names no authorized root. Never connects without a stored profile;
 * nothing auto-reconnects.
 */
export async function connectStoredProfile(options: {
  stateDir: string;
  env: NodeJS.ProcessEnv;
  connect: (opts: {
    profile: string;
    cwd: string;
    root: string;
    enableWrite?: boolean;
    enableSearch?: boolean;
  }) => Promise<void>;
}): Promise<{ message: string }> {
  const stored = loadTunnelProfile(options.stateDir);
  const access =
    (await loadAccess(options.env).catch(() => null)) ??
    ({ version: 1, unknown: "ask", workspaces: [], external_approval: true } as Access);
  const resolved = await resolveTunnelProfile(options.env, access, stored).catch(() => ({
    profile: stored,
    valid: stored === null,
  }));
  if (resolved.profile === null) {
    throw new Error("No tunnel profile stored; save one in settings first");
  }
  // Empty workspace list blocks connect with a visible error: no home or
  // system fallback is ever used as a silent start directory.
  if (access.workspaces.length === 0) {
    throw new Error("No authorized workspace; stored tunnel profile is no longer valid");
  }
  if (!resolved.valid) {
    throw new Error("Stored tunnel profile is no longer valid; review roots first");
  }
  const profile = resolved.profile;
  if (profile.root === null) {
    throw new Error("Tunnel profile has no authorized root; pick one first");
  }
  await options.connect({
    profile: profile.profile,
    cwd: profile.cwd ?? profile.root,
    root: profile.root,
    ...(profile.enableWrite === true ? { enableWrite: true } : {}),
    ...(profile.enableSearch === true ? { enableSearch: true } : {}),
  });
  return { message: "" };
}
