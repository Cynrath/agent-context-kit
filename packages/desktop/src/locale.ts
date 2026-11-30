/**
 * ACKit desktop locale catalog (offline, provider-neutral).
 *
 * Ported from reviewed `chatgpt-local-mcp` `control/i18n.mjs` +LC
 * `control/locales/catalog.json` (MIT, Eduard Ruzga and Desktop Commander
 * Contributors). Deliberate differences (ADR-0036):
 * - brand is `ACKit`;
 * - 26 tunnel/hosted-transport/provider-credential preview labels are
 *   excluded (their features do not exist in the offline profile; see
 *   THIRD-PARTY-NOTICES.md). `t()` falls back to the key for unknown labels.
 * - `localizeAction`/`localizePreview` tunnel templates are not ported; the
 *   managed approval previews are provider-neutral by construction and paths,
 *   commands, diffs, hashes and file text are never transformed.
 */

import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import type { UiPrefs } from "./ui-prefs.js";

type Catalog = {
  brand: string;
  defaultLanguage: string;
  languages: Record<string, string>;
  strings: Record<string, Record<string, string>>;
};

function loadCatalog(): Catalog {
  const file = new URL("../assets/locales/catalog.json", import.meta.url);
  return JSON.parse(readFileSync(file, "utf8")) as Catalog;
}

const catalog: Catalog = loadCatalog();

export const brand: string = catalog.brand;

export function normalizeLocale(value: unknown): string {
  const base = String(value ?? "")
    .trim()
    .toLowerCase()
    .split(/[-_.@]/)[0];
  return Object.hasOwn(catalog.languages, base ?? "") ? (base as string) : catalog.defaultLanguage;
}

export function detectLocale(env: NodeJS.ProcessEnv = process.env, prefs?: UiPrefs): string {
  // Explicit override wins when it names a known catalog language
  // (`ACKIT_DESKTOP_UI_LANGUAGE=tr`, also `tr-TR`/`TR` form). Unknown or empty
  // values are rejected by falling through to the stored preference and then
  // system detection, and the choice is read once at startup (systemUi caches
  // per process; refreshSystemUi re-resolves after a preference save).
  const override = env["ACKIT_DESKTOP_UI_LANGUAGE"];
  if (typeof override === "string" && override.trim() !== "") {
    const base = override
      .trim()
      .toLowerCase()
      .split(/[-_.@]/)[0];
    if (base !== undefined && Object.hasOwn(catalog.languages, base)) return base;
  }
  // Stored user choice (explicit Settings selection) beats OS detection but
  // never the explicit environment override above. Unknown stored codes fall
  // through fail-closed; "system" means follow the OS.
  if (prefs && prefs.language !== "system") {
    const code = prefs.language
      .trim()
      .toLowerCase()
      .split(/[-_.@]/)[0];
    if (code !== undefined && code !== "" && Object.hasOwn(catalog.languages, code)) return code;
  }
  if (process.platform === "win32") {
    try {
      const win = env["SystemRoot"] ?? env["SYSTEMROOT"] ?? "C:\\Windows";
      const r = spawnSync(
        path.join(win, "System32", "reg.exe"),
        ["query", "HKCU\\Control Panel\\Desktop", "/v", "PreferredUILanguages"],
        {
          encoding: "utf8",
          windowsHide: true,
          timeout: 3000,
        },
      );
      const match = r.stdout?.match(/REG_MULTI_SZ\s+([a-z]{2,3}(?:-[a-z0-9]+)*)/i);
      if (match?.[1]) return normalizeLocale(match[1]);
    } catch {
      // fall through to env/Intl detection
    }
  }
  if (process.platform === "darwin") {
    try {
      const r = spawnSync("/usr/bin/defaults", ["read", "-g", "AppleLanguages"], {
        encoding: "utf8",
        timeout: 3000,
      });
      const match = r.stdout?.match(/\(\s*"?([a-z]{2,3}(?:[-_][a-z0-9]+)*)/i);
      if (match?.[1]) return normalizeLocale(match[1]);
    } catch {
      // fall through
    }
  }
  return normalizeLocale(
    env["LC_ALL"] ??
      env["LC_MESSAGES"] ??
      env["LANG"] ??
      Intl.DateTimeFormat().resolvedOptions().locale,
  );
}

export function uiFor(locale: string = detectLocale()): {
  brand: string;
  language: string;
  strings: Record<string, string>;
} {
  const language = normalizeLocale(locale);
  return { brand, language, strings: catalog.strings[language] ?? {} };
}

let current: ReturnType<typeof uiFor> | undefined;
export function systemUi(): ReturnType<typeof uiFor> {
  current ??= uiFor();
  return current;
}

/**
 * Re-resolve the cached UI after a preference save (or at resident startup
 * from the owned state dir). All tray/form/approval/report strings follow on
 * the next use with no resident restart.
 */
export function refreshSystemUi(
  prefs?: UiPrefs,
  env: NodeJS.ProcessEnv = process.env,
): ReturnType<typeof uiFor> {
  current = uiFor(detectLocale(env, prefs));
  return current;
}

export function t(key: string, ui: ReturnType<typeof uiFor> = systemUi()): string {
  return Object.hasOwn(ui.strings, key) ? (ui.strings[key] as string) : key;
}

export function catalogLanguages(): string[] {
  return Object.keys(catalog.languages).sort();
}

export function languageNames(): Record<string, string> {
  return { ...catalog.languages };
}

export type ApprovalPreview = {
  action: string;
  preview: string;
};

/**
 * Localize an approval action title through the catalog (TR/EN/DE fall back
 * to the raw action key). Only exact catalog keys are translated; operation
 * names themselves are never rewritten.
 */
export function localizeAction(action: string, ui: ReturnType<typeof uiFor> = systemUi()): string {
  return t(action, ui);
}

/**
 * Localize an approval preview. Only exact known ACKit-generated templates
 * are translated; paths, commands, diffs, hashes and arbitrary file text are
 * never transformed. Unknown content passes through byte-identical.
 */
export function localizePreview(
  item: ApprovalPreview,
  _ui: ReturnType<typeof uiFor> = systemUi(),
): string {
  return String(item.preview ?? "");
}

export function catalogSize(): number {
  return Object.keys(catalog.strings[catalog.defaultLanguage] ?? {}).length;
}
