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
 * `windowsHide: false`, bounded piped stdio, owned child only.
 */

import { type ChildProcess, spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { loadAccess, loadCategories, loadRules, saveRules } from "@cynrath/ackit-local-tools";
import { setAutostart } from "./autostart.js";
import { readAuditFile } from "./broker.js";
import { type DesktopPaths, status } from "./lifecycle.js";
import { systemUi, t } from "./locale.js";
import type { ApprovalChoice } from "./native-approval.js";
import { isGuiExecutable, safeNativeEnv, settingsExecutable } from "./native-build.js";
import { autoUpdateEnabled, setAutoUpdate } from "./update-state.js";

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
  accessText: string;
  categoriesText: string;
  rules: { id: string; pattern: string; decision: string; enabled: boolean }[];
  approvals: {
    id: string;
    action: string;
    target: string;
    preview: string;
    expiresInSec: number;
  }[];
  audit: string[];
  initialTab: SettingsTab;
  ui: { brand: string; language: string; strings: Record<string, string> };
};

export type SettingsDecision = { id: string; choice: ApprovalChoice };

export type SettingsResult =
  | {
      action: "save";
      autostart: boolean;
      autoUpdate: boolean;
      rules: unknown;
      decisions: SettingsDecision[];
    }
  | { action: "cancel" };

export type PendingSummary = {
  id: string;
  action: string;
  target: string;
  preview: string;
  expires: number;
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
  const ui = systemUi();
  const [rules, access, categories, pending, audit] = await Promise.all([
    loadRules(env).catch(() => []),
    loadAccess(env).catch(() => null),
    loadCategories(env).catch(() => [] as unknown[]),
    options.pending().catch(() => [] as PendingSummary[]),
    readAuditFile(p.brokerDir, 50).catch(() => [] as string[]),
  ]);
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
    autostart: s.autostart,
    autoUpdate: s.updateEnabled,
    language: ui.strings["language"] ?? ui.language,
    accessText: `access: ${access === null ? "default" : "configured"}`,
    categoriesText: `categories: ${Array.isArray(categories) ? categories.length : 0} configured`,
    rules: rules.map((r) => ({
      id: r.id,
      pattern: r.pattern,
      decision: r.decision,
      enabled: r.enabled,
    })),
    approvals: pending.slice(0, 20).map((r) => ({
      id: r.id,
      action: r.action,
      target: r.target,
      preview: String(r.preview ?? "").slice(0, 2000),
      expiresInSec: Math.max(0, Math.round((r.expires - now) / 1000)),
    })),
    audit,
    initialTab: options.initialTab,
    ui: { brand: ui.brand, language: ui.language, strings: { ...ui.strings } },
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
  try {
    const { autostartStatus } = await import("./autostart.js");
    if ((await autostartStatus().catch(() => result.autostart)) !== result.autostart) {
      await setAutostart(result.autostart);
    }
  } catch (error) {
    problems.push(`autostart: ${(error as Error).message}`.slice(0, 180));
  }
  try {
    if (
      (await autoUpdateEnabled(p.stateDir).catch(() => result.autoUpdate)) !== result.autoUpdate
    ) {
      await setAutoUpdate(p.stateDir, result.autoUpdate);
    }
  } catch (error) {
    problems.push(`auto-update: ${(error as Error).message}`.slice(0, 180));
  }
  const decisions = Array.isArray(result.decisions) ? result.decisions : [];
  try {
    await saveRules(env, result.rules);
  } catch (error) {
    problems.push(`rules: ${(error as Error).message}`.slice(0, 180));
  }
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

export type LaunchSettingsOptions = {
  paths: DesktopPaths;
  env?: NodeJS.ProcessEnv;
  /** Injectable for unit tests; production defaults to the real platform. */
  platform?: NodeJS.Platform | string;
  /** Injectable GUI-exe resolution for unit tests; production resolves and validates the real helper. */
  exe?: string;
  isGuiExecutable?: (file: string) => boolean;
  tab: SettingsTab;
  pending: () => Promise<PendingSummary[]>;
  decide: (id: string, choice: ApprovalChoice) => Promise<void>;
  report: (message: string) => void;
  spawnFn?: (
    exe: string,
    args: string[],
    options: { env: NodeJS.ProcessEnv; windowsHide: boolean; stdio: ["pipe", "pipe", "pipe"] },
  ) => ChildProcess;
  active?: { current: ChildProcess | null };
};

const sharedActive: { current: ChildProcess | null } = { current: null };

function asciiJson(value: unknown): string {
  // ASCII JSON keeps the redirected GUI process protocol independent of console encoding.
  return JSON.stringify(value).replace(
    /[\u007f-\uffff]/g,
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
  if (
    active.current !== null &&
    active.current.exitCode === null &&
    active.current.signalCode === null
  ) {
    options.report(t("Ayarlar zaten açık."));
    return { opened: false };
  }
  if (platform !== "win32") {
    options.report(t("Yalnızca Windows."));
    return { opened: false };
  }
  const exe = options.exe ?? settingsExecutable();
  const guiCheck = options.isGuiExecutable ?? isGuiExecutable;
  if (!guiCheck(exe)) {
    options.report(t("Yerel işlem başarısız"));
    return { opened: false };
  }
  const spawnFn =
    options.spawnFn ??
    ((runExe: string, args: string[], spawnOptions) => spawn(runExe, args, spawnOptions));
  let child: ChildProcess;
  try {
    child = spawnFn(exe, ["--theme", "System", "--tab", options.tab], {
      env: safeNativeEnv(),
      windowsHide: false,
      stdio: ["pipe", "pipe", "pipe"],
    });
  } catch {
    options.report(t("Yerel işlem başarısız"));
    return { opened: false };
  }
  active.current = child;
  let output = "";
  let outputTooLarge = false;
  child.stdout?.setEncoding("utf8");
  child.stdout?.on("data", (chunk: string) => {
    output += chunk;
    if (output.length > 65536) {
      outputTooLarge = true;
      try {
        child.kill();
      } catch {
        // Owned child cleanup is best-effort.
      }
    }
  });
  const paths = options.paths;
  const decide = options.decide;
  const report = options.report;
  void settingsSnapshot(paths, env, { initialTab: options.tab, pending: options.pending })
    .then((snapshot) => {
      try {
        child.stdin?.end(asciiJson(snapshot), "utf8");
      } catch {
        try {
          child.kill();
        } catch {
          // Owned child cleanup is best-effort.
        }
      }
    })
    .catch(() => {
      try {
        child.kill();
      } catch {
        // Owned child cleanup is best-effort.
      }
    });
  child.on("error", () => {
    if (active.current === child) active.current = null;
    report(t("Yerel işlem başarısız"));
  });
  child.on("close", () => {
    if (active.current === child) active.current = null;
    void (async () => {
      if (outputTooLarge) {
        report(t("Yerel işlem başarısız"));
        return;
      }
      let result: SettingsResult;
      try {
        result = JSON.parse(output.trim()) as SettingsResult;
      } catch {
        report(t("Yerel işlem başarısız"));
        return;
      }
      if (
        result === null ||
        typeof result !== "object" ||
        (result.action !== "save" && result.action !== "cancel")
      ) {
        report(t("Yerel işlem başarısız"));
        return;
      }
      if (result.action === "cancel") return;
      const problems = await applySettingsResult(paths, env, result, { decide }).catch(
        (error: unknown) => [`save: ${(error as Error).message}`.slice(0, 180)],
      );
      if (problems.length > 0) {
        report(`${t("Yerel işlem başarısız")}: ${problems[0]}`);
        return;
      }
      report(t("Ayarlar kaydedildi."));
    })();
  });
  return { opened: true };
}
