import { describe, expect, it } from "vitest";
import {
  catalogLanguages,
  catalogSize,
  detectSystemLocale,
  formatBytes,
  formatHours,
  formatMinutes,
  formatSeconds,
  formatTimestamp,
  resolveDateTimeLocale,
  resolveHourCycle,
  uiFor,
} from "../../../packages/desktop/src/index.js";

const LOCALES = ["tr-TR", "en-US", "en-GB", "de-DE"] as const;
const MIDNIGHT_UTC = "2026-01-15T00:00:00.000Z";
const NOON_UTC = "2026-01-15T12:00:00.000Z";
const WINTER_NOON_UTC = "2026-01-15T12:00:00.000Z";
const SUMMER_NOON_UTC = "2026-07-15T12:00:00.000Z";

describe("ackit desktop locale/time catalog + formatting (TASK-0132 Phase-4)", () => {
  it("covers every catalog key in tr/en/de with no untranslated Settings-saved", () => {
    expect(catalogLanguages()).toEqual(["de", "en", "tr"]);
    expect(catalogSize()).toBeGreaterThan(100);
    for (const lang of catalogLanguages()) {
      const ui = uiFor(lang);
      expect(Object.keys(ui.strings)).toHaveLength(catalogSize());
    }
    // "Ayarlar kaydedildi." must never render untranslated in EN.
    expect(uiFor("tr").strings["Ayarlar kaydedildi."]).toBe("Ayarlar kaydedildi.");
    expect(uiFor("en").strings["Ayarlar kaydedildi."]).toBe("Settings saved.");
    expect(uiFor("de").strings["Ayarlar kaydedildi."]).toBe("Einstellungen gespeichert.");
    expect(uiFor("en").strings["Ayarlar kaydedildi."]).not.toBe("Ayarlar kaydedildi.");
  });

  it("keeps check-only vs check+apply labels distinct (no misleading merge)", () => {
    for (const lang of catalogLanguages()) {
      const strings = uiFor(lang).strings;
      expect(strings["Otomatik güncelleme kontrolü"]).toBeDefined();
      expect(strings["Otomatik güncelleme"]).toBeDefined();
      expect(strings["Otomatik güncelleme kontrolü"]).not.toBe(strings["Otomatik güncelleme"]);
      expect(strings["Güncellemeleri kontrol et"]).toBeDefined();
      expect(strings["Güncelle ve yeniden başlat"]).toBeDefined();
      expect(strings["Önceki sürüme dön"]).toBeDefined();
    }
    // EN contract wording: check-only stays a check, never check+apply.
    expect(uiFor("en").strings["Otomatik güncelleme kontrolü"]).toBe("Automatic update check");
    expect(uiFor("en").strings["Otomatik güncelleme"]).toBe("Automatic update");
  });

  it("localizes time-format labels in all catalog languages", () => {
    expect(uiFor("tr").strings["Saat biçimi"]).toBe("Saat biçimi");
    expect(uiFor("en").strings["Saat biçimi"]).toBe("Time format");
    expect(uiFor("de").strings["Saat biçimi"]).toBe("Zeitformat");
    expect(uiFor("en").strings["Sistem (dil varsayılanı)"]).toBe("System (language default)");
    expect(uiFor("de").strings["Sistem (dil varsayılanı)"]).toBe("System (Sprachstandard)");
    expect(uiFor("en").strings["12 saat"]).toBe("12-hour");
    expect(uiFor("en").strings["24 saat"]).toBe("24-hour");
    expect(uiFor("de").strings["12 saat"]).toBe("12 Stunden");
  });

  it("localizes durations without ever emitting `1h`", () => {
    expect(formatHours(1, "tr")).toBe("1 saat");
    expect(formatHours(1, "en")).toBe("1 hour");
    expect(formatHours(6, "en")).toBe("6 hours");
    expect(formatHours(1, "de")).toBe("1 Stunde");
    expect(formatHours(3, "de")).toContain("Stunden");
    expect(formatMinutes(1, "tr")).toBe("1 dakika");
    expect(formatMinutes(2, "en")).toBe("2 minutes");
    expect(formatSeconds(1, "tr")).toBe("1 saniye");
    expect(formatSeconds(2, "en")).toBe("2 seconds");
    for (const lang of ["tr", "en", "de"]) {
      for (const hours of [1, 6, 12, 24]) {
        const rendered = formatHours(hours, lang);
        expect(rendered).not.toMatch(/(^|\s)1h(\s|$)/);
        expect(rendered).not.toContain("1h");
        expect(rendered).toContain(String(hours));
      }
      for (const minutes of [1, 5, 30]) {
        expect(formatMinutes(minutes, lang)).toContain(String(minutes));
      }
    }
    // Byte helper stays locale-formatted with universal units.
    expect(formatBytes(2048, "en")).toContain("KiB");
  });

  it("preserves region in date locales (never collapses `en` losing GB vs US)", () => {
    expect(resolveDateTimeLocale("system", "en-US")).toBe("en-US");
    expect(resolveDateTimeLocale("system", "en-GB")).toBe("en-GB");
    expect(resolveDateTimeLocale("en", "en-GB")).toBe("en-GB");
    expect(resolveDateTimeLocale("en", "en-US")).toBe("en-US");
    expect(resolveDateTimeLocale("en", "en-AU")).toBe("en-AU");
    expect(resolveDateTimeLocale("tr", "en-GB")).toBe("tr-TR");
    expect(resolveDateTimeLocale("de", "en-US")).toBe("de-DE");
    expect(resolveDateTimeLocale("system", "tr-TR")).toBe("tr-TR");
    expect(resolveDateTimeLocale("system", "de-DE")).toBe("de-DE");
    expect(resolveDateTimeLocale("xx", "en-GB")).toBe("en-US");
    expect(resolveDateTimeLocale("system", "xx-YY")).not.toBe("");
  });

  it("resolves the hour cycle from an explicit pref or the locale default", () => {
    expect(resolveHourCycle("12h", "tr-TR")).toBe("h12");
    expect(resolveHourCycle("24h", "en-US")).toBe("h23");
    expect(resolveHourCycle(undefined, "tr-TR")).toBe("h23");
    expect(resolveHourCycle(undefined, "de-DE")).toBe("h23");
    expect(resolveHourCycle(undefined, "en-US")).toBe("h12");
    expect(resolveHourCycle(undefined, "en-GB")).toBe("h23");
    expect(resolveHourCycle("system", "en-US")).toBe("h12");
    expect(resolveHourCycle("system", "en-GB")).toBe("h23");
    expect(resolveHourCycle("system", "tr-TR")).toBe("h23");
  });

  it("canonicalizes system locales without throwing", () => {
    expect(detectSystemLocale({ LANG: "tr_TR.UTF-8" })).toBe("tr-TR");
    expect(detectSystemLocale({ LANG: "en_US.UTF-8" })).toBe("en-US");
    expect(detectSystemLocale({ LANG: "de_DE.UTF-8" })).toBe("de-DE");
    expect(detectSystemLocale({ LANG: "en_GB.UTF-8" })).toBe("en-GB");
    expect(typeof detectSystemLocale({})).toBe("string");
    expect(detectSystemLocale({ LANG: "C" })).not.toBe("");
  });

  it("formats midnight/noon distinctly in tr-TR/en-US/en-GB/de-DE (UTC pinned)", () => {
    for (const locale of LOCALES) {
      const cycle = resolveHourCycle(undefined, locale);
      const midnight = formatTimestamp(MIDNIGHT_UTC, { locale, hourCycle: cycle, timeZone: "UTC" });
      const noon = formatTimestamp(NOON_UTC, { locale, hourCycle: cycle, timeZone: "UTC" });
      expect(midnight).not.toBe(MIDNIGHT_UTC);
      expect(noon).not.toBe(NOON_UTC);
      expect(midnight).not.toBe(noon);
    }
    // en-US 12h midnight is 12 AM, 24h midnight is 00 — never the same string.
    const midnight12 = formatTimestamp(MIDNIGHT_UTC, {
      locale: "en-US",
      hourCycle: "h12",
      timeZone: "UTC",
    });
    const midnight24 = formatTimestamp(MIDNIGHT_UTC, {
      locale: "en-US",
      hourCycle: "h23",
      timeZone: "UTC",
    });
    expect(midnight12).toContain("12");
    expect(midnight12).toMatch(/AM/i);
    expect(midnight24).toContain("00");
    expect(midnight24).not.toMatch(/AM|PM/i);
    const noon12 = formatTimestamp(NOON_UTC, {
      locale: "en-US",
      hourCycle: "h12",
      timeZone: "UTC",
    });
    const noon24 = formatTimestamp(NOON_UTC, {
      locale: "en-US",
      hourCycle: "h23",
      timeZone: "UTC",
    });
    expect(noon12).toMatch(/PM/i);
    expect(noon24).not.toMatch(/AM|PM/i);
    expect(noon12).not.toBe(noon24);
  });

  it("observes DST via Intl (winter vs summer local hours differ, UTC stored)", () => {
    // Same UTC noon renders to different local wall times across DST.
    const winterNY = formatTimestamp(WINTER_NOON_UTC, {
      locale: "en-US",
      hourCycle: "h12",
      timeZone: "America/New_York",
    });
    const summerNY = formatTimestamp(SUMMER_NOON_UTC, {
      locale: "en-US",
      hourCycle: "h12",
      timeZone: "America/New_York",
    });
    expect(winterNY).not.toBe(SUMMER_NOON_UTC);
    expect(summerNY).not.toBe(SUMMER_NOON_UTC);
    expect(winterNY).not.toBe(summerNY);
    const winterBerlin = formatTimestamp(WINTER_NOON_UTC, {
      locale: "de-DE",
      hourCycle: "h23",
      timeZone: "Europe/Berlin",
    });
    const summerBerlin = formatTimestamp(SUMMER_NOON_UTC, {
      locale: "de-DE",
      hourCycle: "h23",
      timeZone: "Europe/Berlin",
    });
    expect(winterBerlin).not.toBe(summerBerlin);
    // tr-TR (no DST since 2016) stays stable for the same zone mapping check.
    const winterIstanbul = formatTimestamp(WINTER_NOON_UTC, {
      locale: "tr-TR",
      hourCycle: "h23",
      timeZone: "Europe/Istanbul",
    });
    const summerIstanbul = formatTimestamp(SUMMER_NOON_UTC, {
      locale: "tr-TR",
      hourCycle: "h23",
      timeZone: "Europe/Istanbul",
    });
    expect(winterIstanbul).not.toBe(WINTER_NOON_UTC);
    expect(summerIstanbul).not.toBe(SUMMER_NOON_UTC);
  });

  it("fails closed on unparsable input without throwing", () => {
    expect(formatTimestamp("not-a-date", { locale: "en-US", hourCycle: "h12" })).toBe("not-a-date");
    expect(formatTimestamp("", { locale: "tr-TR", hourCycle: "h23" })).toBe("");
  });
});
