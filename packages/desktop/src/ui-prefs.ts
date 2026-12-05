/**
 * ACKit Desktop owned UI preferences (language + theme).
 *
 * Stored as `ui-prefs.json` under the Desktop state dir (0600, atomic
 * tmp+rename, symlink- and size-checked reads, 0700 dir). Language
 * `"system"` follows OS detection; any other value must be a known catalog
 * code or it is rejected on save and ignored on read (fail-closed to
 * defaults). Nothing here touches the network; the form only collects
 * explicit user input and `settings-ui.ts` re-validates before persisting.
 */

import { randomBytes } from "node:crypto";
import { lstatSync, readFileSync } from "node:fs";
import { mkdir, rename, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { normalizeLocale } from "./locale.js";

export type UiTheme = "System" | "Light" | "Dark";
export type ApprovalSound = "chime" | "soft" | "single" | "off" | "custom";
/** Display time format: `"system"` follows the language default (TR/DE 24h, en-US 12h/en-GB 24h). Absent means system. */
export type TimeFormat = "system" | "12h" | "24h";

export type UiPrefs = {
  /** `"system"` follows the OS; otherwise a catalog language code (`tr`). */
  language: string;
  theme: UiTheme;
  approvalSound?: ApprovalSound;
  /** Panel warning/error sound; absent means enabled. */
  alertSound?: boolean;
  timeFormat?: TimeFormat;
};

export const DEFAULT_UI_PREFS: UiPrefs = { language: "system", theme: "System" };

export const UI_PREFS_FILE = "ui-prefs.json";

const MAX_PREFS_BYTES = 8192;

/** Strict validator: unknown theme or language codes are rejected (null). */
export function normalizeUiPrefs(value: unknown): UiPrefs | null {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
  const v = value as Record<string, unknown>;
  const theme = v["theme"];
  if (theme !== "System" && theme !== "Light" && theme !== "Dark") return null;
  const sound = v["approvalSound"];
  if (
    sound !== undefined &&
    sound !== "chime" &&
    sound !== "soft" &&
    sound !== "single" &&
    sound !== "off" &&
    sound !== "custom"
  ) {
    return null;
  }
  const soundPreference: Pick<UiPrefs, "approvalSound"> =
    sound === undefined || sound === "chime" ? {} : { approvalSound: sound };
  const alertSound = v["alertSound"];
  if (alertSound !== undefined && typeof alertSound !== "boolean") return null;
  const alertPreference: Pick<UiPrefs, "alertSound"> =
    alertSound === false ? { alertSound: false } : {};
  const timeFormat = v["timeFormat"];
  if (
    timeFormat !== undefined &&
    timeFormat !== "system" &&
    timeFormat !== "12h" &&
    timeFormat !== "24h"
  ) {
    return null;
  }
  // Absent or "system" both mean the language default; only an explicit
  // 12h/24h choice is persisted (backward-compatible: older files without
  // the field keep validating and loading exactly as before).
  const timePreference: Pick<UiPrefs, "timeFormat"> =
    timeFormat === undefined || timeFormat === "system" ? {} : { timeFormat };
  const language = v["language"];
  if (language === "system")
    return { language: "system", theme, ...soundPreference, ...alertPreference, ...timePreference };
  if (typeof language !== "string") return null;
  const code =
    language
      .trim()
      .toLowerCase()
      .split(/[-_.@]/)[0] ?? "";
  if (code === "" || normalizeLocale(code) !== code) return null;
  return { language: code, theme, ...soundPreference, ...alertPreference, ...timePreference };
}

function prefsFile(dir: string): string {
  return path.join(dir, UI_PREFS_FILE);
}

/**
 * Synchronous read for startup/launch paths (mirrors the catalog
 * `readFileSync` precedent). Never throws: any problem yields defaults.
 */
export function loadUiPrefs(dir: string): UiPrefs {
  try {
    const file = prefsFile(dir);
    const st = lstatSync(file);
    if (!st.isFile() || st.isSymbolicLink() || st.size > MAX_PREFS_BYTES) {
      return { ...DEFAULT_UI_PREFS };
    }
    return normalizeUiPrefs(JSON.parse(readFileSync(file, "utf8"))) ?? { ...DEFAULT_UI_PREFS };
  } catch {
    return { ...DEFAULT_UI_PREFS };
  }
}

/** Validated atomic persist. Throws on invalid prefs; never writes partial state. */
export async function saveUiPrefs(dir: string, prefs: UiPrefs): Promise<void> {
  const valid = normalizeUiPrefs(prefs);
  if (!valid) throw new Error("Invalid UI preferences");
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const file = prefsFile(dir);
  const tmp = `${file}.tmp-${randomBytes(6).toString("hex")}`;
  try {
    await writeFile(tmp, JSON.stringify(valid), { flag: "wx", mode: 0o600 });
    await rename(tmp, file);
  } finally {
    await unlink(tmp).catch(() => {});
  }
}
