/**
 * ACKit Desktop native settings UI (Windows GUI-subsystem helper).
 *
 * Builds the snapshot for the digest-pinned `Settings.exe` WinForms form
 * (`native/Settings.cs`), launches it detached without any console window,
 * and applies the validated result through the existing stores
 * (`saveRules`/`saveAccess`/`saveCategories`, `setAutostart`,
 * `setAutoUpdate`, broker `decide`). Nothing is persisted by the form
 * itself; every change is re-validated here and failures are reported
 * without partial silent application where the store allows it.
 *
 * No network, no hosted transport, no shell interpolation: exact argv,
 * `windowsHide: false`, bounded piped stdio, a single `shown` visibility
 * handshake line, owned child only.
 */

import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { realpath } from "node:fs/promises";
import path from "node:path";
import {
  type Access,
  type Decision,
  loadAccess,
  loadCategories,
  loadReadConsents,
  loadRules,
  normalizeCategories,
  normalizeRules,
  type ReadConsentRecord,
  saveAccess,
  saveCategories,
  saveRules,
} from "@cynrath/ackit-local-tools";
import { setAutostart } from "./autostart.js";
import { readAuditFile } from "./broker.js";
import { type DesktopPaths, type DesktopTransport, status } from "./lifecycle.js";
import { detectLocale, languageNames, refreshSystemUi, t, uiFor } from "./locale.js";
import type { ApprovalChoice } from "./native-approval.js";
import { isGuiExecutable, safeNativeEnv, settingsExecutable } from "./native-build.js";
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
  nativeDigest: string | null;
  nativeValid: boolean;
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
  tunnelProfile: { profile: string; root: string | null; cwd: string | null } | null;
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
  try {
    const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as {
      version?: unknown;
    };
    return typeof pkg.version === "string" ? pkg.version : "0.0.0";
  } catch {
    return "0.0.0";
  }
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
    nativeDigest: s.native.digest,
    nativeValid: s.native.valid,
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
      }
      await saveAccess(env, {
        version: 1,
        unknown,
        workspaces,
        external_approval: externalApproval,
      });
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

export type SettingsActive = { current: ChildProcess | null; tab?: SettingsTab };

export type LaunchSettingsOptions = {
  paths: DesktopPaths;
  env?: NodeJS.ProcessEnv;
  /** Injectable for unit tests; production defaults to the real platform. */
  platform?: NodeJS.Platform | string;
  /** Injectable GUI-exe resolution for unit tests; production resolves and validates the real helper. */
  exe?: string;
  isGuiExecutable?: (file: string) => boolean;
  tab: SettingsTab;
  /** Native theme override; defaults to System (OS registry). Light/Dark are honored by the form. */
  theme?: "System" | "Light" | "Dark";
  /**
   * Bounded wait for the form's `shown` handshake line before a silent child
   * is treated as never-visible and killed. Defaults to 30000; tests inject less.
   */
  startupTimeoutMs?: number;
  pending: () => Promise<PendingSummary[]>;
  decide: (id: string, choice: ApprovalChoice) => Promise<void>;
  report: (message: string) => void;
  /**
   * Lifecycle dispatcher for the open form's Start/Stop/Restart/Quit
   * buttons. Lifecycle.ts wires the same controller the tray uses; Refresh
   * is answered locally with a fresh snapshot and never reaches this
   * dispatcher. When absent, requests are answered unsupported.
   */
  act?: (
    op: Exclude<FormLifecycleOp, "refresh">,
    target?: string,
  ) => Promise<{
    message: string;
    state: FormLifecycleState;
  }>;
  spawnFn?: (
    exe: string,
    args: string[],
    options: { env: NodeJS.ProcessEnv; windowsHide: boolean; stdio: ["pipe", "pipe", "pipe"] },
  ) => ChildProcess;
  active?: SettingsActive;
  /** Injectable focus probe; production brings the owned window to the front. */
  focusFn?: (child: ChildProcess) => boolean;
};

const sharedActive: SettingsActive = { current: null };

/**
 * Bring an owned settings window to the front (Windows only, best-effort).
 * Exact argv, no shell, bounded timeout, owned pid only; never touches
 * foreign processes. Returns true only when the OS reports success.
 */
function defaultFocus(child: ChildProcess): boolean {
  try {
    if (process.platform !== "win32") return false;
    const pid = child.pid;
    if (!Number.isSafeInteger(pid) || (pid as number) < 1) return false;
    const root = process.env["SystemRoot"] ?? process.env["SYSTEMROOT"] ?? "C:\\Windows";
    const ps = path.win32.join(root, "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
    const script =
      `try { Add-Type -Namespace Ackit -Name Focus -MemberDefinition ` +
      `' [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd); ` +
      `[DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);' ` +
      `-ErrorAction Stop; $p = Get-Process -Id ${pid as number} -ErrorAction Stop; ` +
      `$h = $p.MainWindowHandle; if ($h -eq 0) { exit 2 }; ` +
      `[void][Ackit.Focus]::ShowWindow($h, 9); ` +
      `if ([Ackit.Focus]::SetForegroundWindow($h)) { exit 0 } else { exit 1 } } catch { exit 3 }`;
    const r = spawnSync(ps, ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", script], {
      windowsHide: true,
      timeout: 5000,
      encoding: "utf8",
    });
    return r.status === 0;
  } catch {
    return false;
  }
}

export function asciiJson(value: unknown): string {
  // ASCII JSON keeps the redirected GUI process protocol independent of console encoding.
  // Shared by the snapshot, responses, and navigate lines: tab names are ASCII
  // today, but a single escaper prevents future non-ASCII regressions.
  return JSON.stringify(value).replace(
    /[^\u0020-\u007E]/g,
    (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`,
  );
}

/**
 * Open (or focus) the native settings form for one tab. Non-blocking: returns
 * once the form process is running; the validated result is applied when the
 * form closes. At most one form per resident.
 */
export function launchSettingsForm(options: LaunchSettingsOptions): { opened: boolean } {
  const env = options.env ?? process.env;
  const platform = options.platform ?? process.platform;
  const active = options.active ?? sharedActive;
  // Env-aware UI for all reports from this call (never the process-global
  // cached systemUi): tests pin ACKIT_DESKTOP_UI_LANGUAGE=tr while CI hosts
  // run en-US, and the cached global would make the same assertion pass on
  // TR hosts and fail on EN hosts. Stored prefs still win over OS detection
  // unless the explicit env override names a catalog language.
  const storedPrefs = loadUiPrefs(options.paths.stateDir);
  const ui = uiFor(detectLocale(env, storedPrefs.language === "system" ? undefined : storedPrefs));
  if (
    active.current !== null &&
    active.current.exitCode === null &&
    active.current.signalCode === null
  ) {
    // Single instance: focus the owned window, restore it, and keep the
    // requested tab visible in the report. Never claim success when focus
    // fails, and never silently drop unsaved content by force-switching tabs.
    let focused = false;
    try {
      focused = (options.focusFn ?? defaultFocus)(active.current);
    } catch {
      focused = false;
    }
    if (focused) {
      options.report(t("Ayarlar zaten açık.", ui));
    } else {
      options.report(`${t("Ayarlar zaten açık.", ui)}: ${t("Yerel işlem başarısız", ui)}`);
    }
    // Route the open form to the requested tab without touching its unsaved
    // content (same dialog, tab switch only). Old helpers ignore the line.
    try {
      active.current.stdin?.write(`${asciiJson({ navigate: { tab: options.tab } })}\n`);
    } catch {
      // Best-effort; focus already succeeded or failed loudly above.
    }
    return { opened: false };
  }
  if (platform !== "win32") {
    options.report(t("Yalnızca Windows.", ui));
    return { opened: false };
  }
  const exe = options.exe ?? settingsExecutable();
  const guiCheck = options.isGuiExecutable ?? isGuiExecutable;
  if (!guiCheck(exe)) {
    options.report(t("Yerel işlem başarısız", ui));
    return { opened: false };
  }
  const spawnFn =
    options.spawnFn ??
    ((runExe: string, args: string[], spawnOptions) => spawn(runExe, args, spawnOptions));
  let child: ChildProcess;
  // Stored theme wins over the built-in default unless the caller passes an
  // explicit override. The file read never throws; hand-edited garbage falls
  // back to defaults via loadUiPrefs validation.
  const storedTheme = loadUiPrefs(options.paths.stateDir).theme;
  const wantTheme = options.theme ?? storedTheme;
  const themeArg = wantTheme === "Light" || wantTheme === "Dark" ? wantTheme : "System";
  try {
    child = spawnFn(exe, ["--theme", themeArg, "--tab", options.tab], {
      env: safeNativeEnv(),
      windowsHide: false,
      stdio: ["pipe", "pipe", "pipe"],
    });
  } catch {
    options.report(t("Yerel işlem başarısız", ui));
    return { opened: false };
  }
  active.current = child;
  active.tab = options.tab;
  let output = "";
  let lineBuffer = "";
  let sawShown = false;
  let startupTimedOut = false;
  let outputTooLarge = false;
  let stderrTail = "";
  let snapshotError: string | null = null;
  let stdinError: string | null = null;
  const killOwned = (): void => {
    try {
      child.kill();
    } catch {
      // Owned child cleanup is best-effort.
    }
  };
  // The form proves visibility with one `shown` line; it is consumed here so
  // the result parser only ever sees the single-line JSON document. While open,
  // the form may also send `{"request":{...}}` lifecycle lines, which are
  // dispatched below and never appended to the result output.
  const respond = (payload: unknown): void => {
    try {
      if (active.current === child && child.exitCode === null && child.signalCode === null) {
        child.stdin?.write(`${asciiJson(payload)}\n`);
      }
    } catch {
      // The form may already be gone; lifecycle results were still applied.
    }
  };
  let saving = false;
  const handleFormRequest = (req: unknown): void => {
    void (async () => {
      const bad = (message: string, id: string | null): void => {
        if (id !== null) respond({ response: { id, ok: false, message } });
      };
      if (req === null || typeof req !== "object" || Array.isArray(req)) return;
      const { id, op, profile, patch, target } = req as {
        id?: unknown;
        op?: unknown;
        profile?: unknown;
        patch?: unknown;
        target?: unknown;
      };
      if (typeof id !== "string" || id.length === 0 || id.length > 64) return;
      if (saving) {
        bad("settings save in progress", id);
        return;
      }
      if (op === "save-settings") {
        if (patch === null || typeof patch !== "object" || Array.isArray(patch)) {
          bad("invalid settings patch", id);
          return;
        }
        saving = true;
        try {
          const result = { ...patch, action: "save" } as SettingsResult;
          const problems = await applySettingsResult(paths, env, result, { decide });
          if (problems.length > 0) {
            report(`${t("Yerel işlem başarısız", ui)}: ${problems[0]}`);
            bad(problems.join("; ").slice(0, 500), id);
            return;
          }
          const fresh = await settingsSnapshot(paths, env, {
            initialTab: active.tab ?? options.tab,
            pending: options.pending,
          });
          report(t("Ayarlar kaydedildi.", ui));
          respond({
            response: { id, ok: true, message: t("Ayarlar kaydedildi.", ui), snapshot: fresh },
          });
        } catch (error) {
          bad(((error as Error).message ?? "settings save failed").slice(0, 180), id);
        } finally {
          saving = false;
        }
        return;
      }
      if (
        op !== "start" &&
        op !== "stop" &&
        op !== "restart" &&
        op !== "quit" &&
        op !== "refresh" &&
        op !== "tunnel-connect" &&
        op !== "tunnel-disconnect" &&
        op !== "revoke-read-grants" &&
        op !== "revoke-all-read-grants" &&
        op !== "remove-read-consent"
      ) {
        bad("unknown lifecycle action", id);
        return;
      }
      // Per-item consent removal carries "persistent:<id>" / "block:<id>".
      if (op === "remove-read-consent") {
        if (typeof target !== "string" || !/^(persistent|block):[a-f0-9]{32}$/.test(target)) {
          bad("invalid consent reference", id);
          return;
        }
      }
      const act = options.act;
      if (!act) {
        bad("lifecycle actions unsupported", id);
        return;
      }
      try {
        if (op === "refresh") {
          const fresh = await settingsSnapshot(paths, env, {
            initialTab: active.tab ?? options.tab,
            pending: options.pending,
          });
          respond({ response: { id, ok: true, message: "", snapshot: fresh } });
          return;
        }
        if (
          op === "revoke-read-grants" ||
          op === "revoke-all-read-grants" ||
          op === "remove-read-consent"
        ) {
          const done = await act(op, op === "remove-read-consent" ? (target as string) : undefined);
          const fresh = await settingsSnapshot(paths, env, {
            initialTab: active.tab ?? options.tab,
            pending: options.pending,
          });
          respond({ response: { id, ok: true, message: done.message, snapshot: fresh } });
          return;
        }
        if (op === "tunnel-connect" && profile !== undefined) {
          // Connect uses the visible selection, but never grants a root.
          // Validate and persist only this profile before the controller
          // revalidates it against current authorization and connects.
          const access = await loadAccess(env);
          await saveTunnelProfile(paths.stateDir, env, access, profile);
        }
        const done = await act(op);
        respond({ response: { id, ok: true, message: done.message, state: done.state } });
      } catch (error) {
        const detail = ((error as Error).message ?? "").replace(/\s+/g, " ").slice(0, 120);
        bad(`lifecycle action failed${detail ? `: ${detail}` : ""}`, id);
      }
    })();
  };
  const noteLine = (line: string): void => {
    if (line === "shown") {
      sawShown = true;
      if (startupTimer !== null) {
        clearTimeout(startupTimer);
        startupTimer = null;
      }
      return;
    }
    if (line !== "") {
      if (line.startsWith("{")) {
        try {
          const doc = JSON.parse(line) as { request?: unknown };
          if (doc !== null && typeof doc === "object" && doc.request !== undefined) {
            handleFormRequest(doc.request);
            return;
          }
        } catch {
          // A torn protocol line is dropped: it must neither execute nor
          // poison the save/cancel result. Anything else falls through to
          // result parsing below, which reports malformed output honestly.
          if (line.trimStart().startsWith('{"request"')) return;
        }
      }
      output += `${line}\n`;
      if (output.length > 65536) {
        outputTooLarge = true;
        killOwned();
      }
    }
  };
  child.stdout?.setEncoding("utf8");
  child.stdout?.on("data", (chunk: string) => {
    lineBuffer += chunk;
    if (lineBuffer.length > 131072) {
      outputTooLarge = true;
      killOwned();
      return;
    }
    let newline = lineBuffer.indexOf("\n");
    while (newline >= 0) {
      noteLine(lineBuffer.slice(0, newline).trim());
      lineBuffer = lineBuffer.slice(newline + 1);
      newline = lineBuffer.indexOf("\n");
    }
  });
  // Process started != form shown: a GUI child that never proves visibility
  // is killed and reported instead of lingering as a headless zombie.
  const startupTimeoutMs = options.startupTimeoutMs ?? 30000;
  let startupTimer: ReturnType<typeof setTimeout> | null = setTimeout(() => {
    startupTimer = null;
    if (
      !sawShown &&
      active.current === child &&
      child.exitCode === null &&
      child.signalCode === null
    ) {
      startupTimedOut = true;
      killOwned();
    }
  }, startupTimeoutMs);
  if (typeof startupTimer.unref === "function") startupTimer.unref();
  child.stderr?.setEncoding("utf8");
  child.stderr?.on("data", (chunk: string) => {
    stderrTail = `${stderrTail}${chunk}`.slice(-2048);
  });
  const detailSuffix = (): string => {
    const raw = snapshotError ?? stdinError ?? stderrTail.trim();
    if (!raw) return "";
    // Bounded, single-line, no raw payload dumps.
    return `: ${raw.replace(/\s+/g, " ").slice(0, 160)}`;
  };
  const paths = options.paths;
  const decide = options.decide;
  const report = options.report;
  void settingsSnapshot(paths, env, { initialTab: options.tab, pending: options.pending })
    .then((snapshot) => {
      try {
        // The pipe stays open: the form reads the snapshot as its first
        // line, then keeps reading navigate/response lines while open.
        // Digest-pinned helpers are deployed as a pair, so ReadLine-based
        // readers are always on the other end (never legacy ReadToEnd).
        child.stdin?.write(`${asciiJson(snapshot)}\n`, "utf8");
      } catch (error) {
        stdinError = ((error as Error).message ?? "stdin failed").slice(0, 160);
        try {
          child.kill();
        } catch {
          // Owned child cleanup is best-effort.
        }
      }
    })
    .catch((error: unknown) => {
      snapshotError = (((error as Error).message ?? "snapshot failed") as string).slice(0, 160);
      try {
        child.kill();
      } catch {
        // Owned child cleanup is best-effort.
      }
    });
  child.on("error", (error: unknown) => {
    if (active.current === child) {
      active.current = null;
      delete active.tab;
    }
    const msg = ((error as Error).message ?? "").replace(/\s+/g, " ").slice(0, 160);
    report(msg ? `${t("Yerel işlem başarısız", ui)}: ${msg}` : t("Yerel işlem başarısız", ui));
  });
  child.on("close", () => {
    if (startupTimer !== null) {
      clearTimeout(startupTimer);
      startupTimer = null;
    }
    try {
      child.stdin?.end();
    } catch {
      // Pipe release is best-effort on a dead child.
    }
    if (active.current === child) {
      active.current = null;
      delete active.tab;
    }
    // A result written without a trailing newline still counts.
    const tail = lineBuffer.trim();
    lineBuffer = "";
    if (tail !== "" && tail !== "shown") output += tail;
    else if (tail === "shown") sawShown = true;
    const shownFallback = sawShown
      ? "settings window closed without a result"
      : "settings window never became visible";
    void (async () => {
      if (snapshotError) {
        report(`${t("Yerel işlem başarısız", ui)}: ${snapshotError}`.slice(0, 200));
        return;
      }
      if (stdinError) {
        report(`${t("Yerel işlem başarısız", ui)}: ${stdinError}`.slice(0, 200));
        return;
      }
      if (outputTooLarge) {
        report(`${t("Yerel işlem başarısız", ui)}${detailSuffix()}`.slice(0, 200));
        return;
      }
      if (startupTimedOut && output.trim() === "") {
        report(`${t("Yerel işlem başarısız", ui)}: settings window did not appear`.slice(0, 200));
        return;
      }
      let result: SettingsResult;
      try {
        result = JSON.parse(output.trim()) as SettingsResult;
      } catch {
        const suffix = detailSuffix() || `: ${shownFallback}`;
        report(`${t("Yerel işlem başarısız", ui)}${suffix}`.slice(0, 200));
        return;
      }
      if (
        result === null ||
        typeof result !== "object" ||
        (result.action !== "save" && result.action !== "cancel")
      ) {
        const suffix = detailSuffix() || `: ${shownFallback}`;
        report(`${t("Yerel işlem başarısız", ui)}${suffix}`.slice(0, 200));
        return;
      }
      if (result.action === "cancel") return;
      const problems = await applySettingsResult(paths, env, result, { decide }).catch(
        (error: unknown) => [`save: ${(error as Error).message}`.slice(0, 180)],
      );
      if (problems.length > 0) {
        report(`${t("Yerel işlem başarısız", ui)}: ${problems[0]}`);
        return;
      }
      report(t("Ayarlar kaydedildi.", ui));
    })();
  });
  return { opened: true };
}
