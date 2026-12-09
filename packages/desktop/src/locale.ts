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

/**
 * Phase-1 i18n date/time + duration helpers (TASK-0132).
 *
 * UI strings keep using `normalizeLocale` (region-collapsed `tr`/`en`/`de`
 * catalog lookup). Date/time formatting is separate: it preserves the real
 * region (`en-US` vs `en-GB`) so the system default picks 12h vs 24h
 * correctly, formats with `Intl.DateTimeFormat` + explicit `hourCycle`,
 * and displays UTC-stored instants in the local timezone (never hardcoded).
 * Durations keep stored numeric hours unchanged; only the display string is
 * localized (`1 saat`/`1 hour`/`1 Stunde`, never `1h`).
 */

export type TimeFormatPref = "system" | "12h" | "24h";
export type HourCycle = "h12" | "h23";

/** Canonicalize a locale-ish string to BCP47 (`tr_TR.UTF-8` → `tr-TR`); null when unusable. */
function canonicalBcp47(raw: string): string | null {
  const trimmed = raw.trim();
  if (trimmed === "" || trimmed === "C" || trimmed === "POSIX") return null;
  const withoutEncoding = (trimmed.split(/[.@]/)[0] ?? "").replace(/_/g, "-");
  const parts = withoutEncoding.split("-").filter((p) => p !== "");
  if (parts.length === 0) return null;
  const lang = (parts[0] ?? "").toLowerCase();
  if (!/^[a-z]{2,3}$/.test(lang)) return null;
  if (parts.length === 1) return lang;
  const rest = parts.slice(1).map((p, i) => {
    if (i === 0 && /^[a-zA-Z]{2}$/.test(p)) return p.toUpperCase();
    if (i === 0 && /^[0-9]{3}$/.test(p)) return p;
    return p.toLowerCase();
  });
  if (rest.some((p) => !/^[a-zA-Z0-9]{2,8}$/.test(p))) return null;
  return [lang, ...rest].join("-");
}

/**
 * Full BCP47 system locale for date/time (region preserved).
 * Never throws; fail-closed to `en-US`.
 */
export function detectSystemLocale(env: NodeJS.ProcessEnv = process.env): string {
  const fromEnv = env["LC_ALL"] ?? env["LC_MESSAGES"] ?? env["LANG"] ?? env["LANGUAGE"] ?? "";
  const parsed = canonicalBcp47(fromEnv);
  if (parsed) return parsed;
  try {
    const resolved = Intl.DateTimeFormat().resolvedOptions().locale;
    return canonicalBcp47(resolved) ?? "en-US";
  } catch {
    return "en-US";
  }
}

/**
 * Resolve the Intl locale for date/time display.
 *
 * - Explicit `tr`/`de` map to `tr-TR`/`de-DE` (24h by default).
 * - Explicit `en` preserves a real `en-*` system region when present
 *   (`en-GB` stays `en-GB`); otherwise `en-US`. The region is never
 *   collapsed: `en-US` formats 12h, `en-GB` formats 24h by default.
 * - `"system"` (or unknown) follows the OS locale; unparsable input
 *   fails closed to `en-US`.
 */
export function resolveDateTimeLocale(languageSetting: string, systemLocale?: string): string {
  const setting =
    (languageSetting ?? "system")
      .trim()
      .toLowerCase()
      .split(/[-_.@]/)[0] ?? "";
  const sys = canonicalBcp47(systemLocale ?? detectSystemLocale()) ?? "en-US";
  const sysLower = sys.toLowerCase();
  if (setting !== "" && setting !== "system") {
    if (setting === "tr") return "tr-TR";
    if (setting === "de") return "de-DE";
    if (setting === "en") {
      if (sysLower.startsWith("en-")) {
        const region = sys.split("-")[1] ?? "US";
        return `en-${region.toUpperCase()}`;
      }
      if (sysLower === "en") return "en-US";
      return "en-US";
    }
    return "en-US";
  }
  const base = sysLower.split("-")[0] ?? "";
  if (base === "tr") return "tr-TR";
  if (base === "de") return "de-DE";
  if (base === "en") {
    const region = sys.split("-")[1] ?? "US";
    return `en-${region.toUpperCase()}`;
  }
  return sys;
}

/** Probe the Intl default hour cycle for locales without an explicit rule. */
function probeHourCycle(dateTimeLocale: string): HourCycle {
  try {
    const resolved = new Intl.DateTimeFormat(dateTimeLocale, { hour: "numeric" }).resolvedOptions()
      .hourCycle;
    return resolved === "h11" || resolved === "h12" ? "h12" : "h23";
  } catch {
    return "h23";
  }
}

/**
 * Resolve the display hour cycle.
 *
 * Explicit `12h`/`24h` prefs always win. The `system` default is
 * locale-driven and deterministic for the supported locales: `tr`/`de`
 * default to 24h; `en-US` defaults to 12h and `en-GB` to 24h. Other
 * locales fall back to the Intl default, then fail closed to 24h.
 */
export function resolveHourCycle(
  timeFormat: TimeFormatPref | undefined,
  dateTimeLocale: string,
): HourCycle {
  if (timeFormat === "12h") return "h12";
  if (timeFormat === "24h") return "h23";
  const lower = dateTimeLocale.toLowerCase();
  if (lower.startsWith("tr") || lower.startsWith("de")) return "h23";
  if (lower === "en-gb" || lower.startsWith("en-gb-")) return "h23";
  if (lower === "en-us" || lower.startsWith("en-us-")) return "h12";
  if (lower === "en" || lower.startsWith("en-") || lower.startsWith("en_")) {
    return probeHourCycle(dateTimeLocale);
  }
  return probeHourCycle(dateTimeLocale);
}

function durationBase(language: string): "tr" | "en" | "de" {
  const base =
    (language ?? "")
      .trim()
      .toLowerCase()
      .split(/[-_.@]/)[0] ?? "";
  return base === "tr" ? "tr" : base === "de" ? "de" : "en";
}

function localeForDuration(base: "tr" | "en" | "de"): string {
  return base === "tr" ? "tr-TR" : base === "de" ? "de-DE" : "en-US";
}

function pluralWord(
  base: "tr" | "en" | "de",
  value: number,
  forms: Record<"tr" | "en" | "de", { one: string; other: string }>,
): string {
  let rule = "other";
  try {
    rule = new Intl.PluralRules(localeForDuration(base)).select(value);
  } catch {
    rule = value === 1 ? "one" : "other";
  }
  return (rule === "one" ? forms[base].one : forms[base].other) ?? forms[base].other;
}

function formatCount(
  value: number,
  language: string,
  forms: Record<"tr" | "en" | "de", { one: string; other: string }>,
): string {
  const base = durationBase(language);
  let number = String(value);
  try {
    number = new Intl.NumberFormat(localeForDuration(base)).format(value);
  } catch {
    number = String(value);
  }
  return `${number} ${pluralWord(base, value, forms)}`;
}

/** Localized hours (`1 saat`/`6 hours`/`1 Stunde`); stored numbers unchanged, never `1h`. */
export function formatHours(hours: number, language = "en"): string {
  return formatCount(hours, language, {
    tr: { one: "saat", other: "saat" },
    en: { one: "hour", other: "hours" },
    de: { one: "Stunde", other: "Stunden" },
  });
}

/** Localized minutes (`1 dakika`/`2 minutes`/`2 Minuten`). */
export function formatMinutes(minutes: number, language = "en"): string {
  return formatCount(minutes, language, {
    tr: { one: "dakika", other: "dakika" },
    en: { one: "minute", other: "minutes" },
    de: { one: "Minute", other: "Minuten" },
  });
}

/** Localized seconds (`1 saniye`/`2 seconds`/`2 Sekunden`). */
export function formatSeconds(seconds: number, language = "en"): string {
  return formatCount(seconds, language, {
    tr: { one: "saniye", other: "saniye" },
    en: { one: "second", other: "seconds" },
    de: { one: "Sekunde", other: "Sekunden" },
  });
}

/** Localized byte size (universal KiB/MiB units, locale-formatted number). */
export function formatBytes(bytes: number, language = "en"): string {
  const base = durationBase(language);
  const locale = localeForDuration(base);
  const sign = bytes < 0 ? "-" : "";
  const abs = Math.abs(bytes);
  const units: Array<[number, string]> = [
    [1024 ** 3, "GiB"],
    [1024 ** 2, "MiB"],
    [1024, "KiB"],
  ];
  for (const [size, unit] of units) {
    if (abs >= size) {
      let number = `${abs / size}`;
      try {
        number = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(abs / size);
      } catch {
        number = `${abs / size}`;
      }
      return `${sign}${number} ${unit}`;
    }
  }
  let number = `${abs}`;
  try {
    number = new Intl.NumberFormat(locale).format(abs);
  } catch {
    number = `${abs}`;
  }
  return `${sign}${number} B`;
}

/**
 * Format a UTC-stored ISO instant for display in the local timezone.
 * Uses `Intl.DateTimeFormat` with the resolved locale + explicit
 * `hourCycle`; never hardcodes a timezone and never throws (unparsable
 * input passes through unchanged for fail-closed display).
 */
export function formatTimestamp(
  utcIso: string,
  opts: { locale: string; hourCycle: HourCycle; timeZone?: string },
): string {
  const time = Date.parse(utcIso);
  if (!Number.isSafeInteger(time)) return utcIso;
  let timeZone = opts.timeZone;
  if (!timeZone) {
    try {
      timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    } catch {
      timeZone = "UTC";
    }
  }
  try {
    return new Intl.DateTimeFormat(opts.locale, {
      dateStyle: "medium",
      timeStyle: "medium",
      hourCycle: opts.hourCycle,
      timeZone,
    }).format(new Date(time));
  } catch {
    return utcIso;
  }
}
