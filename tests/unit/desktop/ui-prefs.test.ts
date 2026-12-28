import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  DEFAULT_UI_PREFS,
  loadUiPrefs,
  normalizeUiPrefs,
  saveUiPrefs,
} from "../../../packages/desktop/src/ui-prefs.js";

describe("ackit desktop owned UI preferences", () => {
  let dir = "";
  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "ackit-ui-prefs-"));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });

  it("falls back to defaults when no preference file exists", () => {
    expect(loadUiPrefs(dir)).toEqual(DEFAULT_UI_PREFS);
    expect(DEFAULT_UI_PREFS).toEqual({ language: "system", theme: "System" });
  });

  it("round-trips a validated save and load", async () => {
    await saveUiPrefs(dir, { language: "tr", theme: "Dark" });
    expect(loadUiPrefs(dir)).toEqual({ language: "tr", theme: "Dark" });
  });

  it("preserves custom and muted notification preferences", async () => {
    for (const approvalSound of ["custom", "off", "single", "soft"] as const) {
      await saveUiPrefs(dir, { language: "tr", theme: "Dark", approvalSound });
      expect(loadUiPrefs(dir).approvalSound).toBe(approvalSound);
    }
    expect(normalizeUiPrefs({ language: "tr", theme: "Dark", approvalSound: "bad" })).toBeNull();
  });

  it("persists a muted alert sound independently of the native approval sound", async () => {
    await saveUiPrefs(dir, {
      language: "tr",
      theme: "Dark",
      approvalSound: "soft",
      alertSound: false,
    });
    expect(loadUiPrefs(dir).alertSound).toBe(false);
    expect(loadUiPrefs(dir).approvalSound).toBe("soft");
    expect(normalizeUiPrefs({ language: "tr", theme: "Dark", alertSound: "false" })).toBeNull();
  });

  it("round-trips the timeFormat display preference (system default stays absent)", async () => {
    // Absent and "system" both mean the language default and are not persisted.
    expect(loadUiPrefs(dir).timeFormat).toBeUndefined();
    await saveUiPrefs(dir, { language: "tr", theme: "Dark", timeFormat: "12h" });
    expect(loadUiPrefs(dir)).toEqual({ language: "tr", theme: "Dark", timeFormat: "12h" });
    await saveUiPrefs(dir, { language: "tr", theme: "Dark", timeFormat: "24h" });
    expect(loadUiPrefs(dir).timeFormat).toBe("24h");
    await saveUiPrefs(dir, { language: "tr", theme: "Dark", timeFormat: "system" });
    expect(loadUiPrefs(dir)).toEqual({ language: "tr", theme: "Dark" });
    await saveUiPrefs(dir, { language: "en", theme: "System" });
    expect(loadUiPrefs(dir).timeFormat).toBeUndefined();
  });

  it("rejects unknown timeFormat values without writing", async () => {
    await saveUiPrefs(dir, { language: "tr", theme: "Dark", timeFormat: "12h" });
    expect(normalizeUiPrefs({ language: "tr", theme: "Dark", timeFormat: "13h" })).toBeNull();
    expect(normalizeUiPrefs({ language: "tr", theme: "Dark", timeFormat: "" })).toBeNull();
    expect(normalizeUiPrefs({ language: "tr", theme: "Dark", timeFormat: 12 })).toBeNull();
    await expect(
      saveUiPrefs(dir, { language: "tr", theme: "Dark", timeFormat: "13h" as never }),
    ).rejects.toThrow("Invalid UI preferences");
    // Failed save never mutates the stored preference.
    expect(loadUiPrefs(dir).timeFormat).toBe("12h");
  });

  it("normalizes region and case forms on save", async () => {
    await saveUiPrefs(dir, { language: "TR", theme: "Light" });
    expect(loadUiPrefs(dir)).toEqual({ language: "tr", theme: "Light" });
  });

  it("rejects unknown languages and themes without writing", async () => {
    await expect(saveUiPrefs(dir, { language: "xx", theme: "System" })).rejects.toThrow(
      "Invalid UI preferences",
    );
    await expect(saveUiPrefs(dir, { language: "tr", theme: "Neon" as never })).rejects.toThrow(
      "Invalid UI preferences",
    );
    expect(loadUiPrefs(dir)).toEqual(DEFAULT_UI_PREFS);
  });

  it("treats corrupt, oversize or non-file preferences as defaults", async () => {
    const file = path.join(dir, "ui-prefs.json");
    await writeFile(file, "{not json", "utf8");
    expect(loadUiPrefs(dir)).toEqual(DEFAULT_UI_PREFS);
    await writeFile(
      file,
      JSON.stringify({ language: "tr", theme: "Dark" }) + "x".repeat(9000),
      "utf8",
    );
    expect(loadUiPrefs(dir)).toEqual(DEFAULT_UI_PREFS);
    await rm(file, { force: true });
    await mkdir(file);
    expect(loadUiPrefs(dir)).toEqual(DEFAULT_UI_PREFS);
  });

  it("validates preference shapes without touching disk", () => {
    expect(normalizeUiPrefs({ language: "system", theme: "System" })).toEqual({
      language: "system",
      theme: "System",
    });
    expect(normalizeUiPrefs({ language: "de", theme: "Light" })).toEqual({
      language: "de",
      theme: "Light",
    });
    expect(normalizeUiPrefs({ language: "xx", theme: "System" })).toBeNull();
    expect(normalizeUiPrefs({ language: "", theme: "System" })).toBeNull();
    expect(normalizeUiPrefs({ language: "tr", theme: "neon" })).toBeNull();
    expect(normalizeUiPrefs({ theme: "System" })).toBeNull();
    expect(normalizeUiPrefs(null)).toBeNull();
    expect(normalizeUiPrefs("tr")).toBeNull();
  });
});
