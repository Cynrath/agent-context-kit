import { describe, expect, it } from "vitest";
import {
  brand,
  brokerSkippedReason,
  catalogLanguages,
  catalogSize,
  describeBroker,
  detectLocale,
  normalizeLocale,
  refreshSystemUi,
  systemUi,
  t,
  uiFor,
} from "../../../packages/desktop/src/index.js";

describe("ackit desktop locale catalog (offline, provider-neutral)", () => {
  it("ships the ACKit brand with three languages and no legacy transport labels", async () => {
    expect(brand).toBe("ACKit");
    expect(catalogLanguages()).toEqual(["de", "en", "tr"]);
    expect(catalogSize()).toBeGreaterThan(100);
    for (const lang of catalogLanguages()) {
      const ui = uiFor(lang);
      expect(ui.language).toBe(lang);
      expect(Object.keys(ui.strings)).toHaveLength(catalogSize());
      const blob = JSON.stringify(ui.strings);
      expect(blob).not.toMatch(/chatgpt|openai|tünel|tunnel/i);
    }
  });

  it("negotiates locales with a safe default", () => {
    expect(normalizeLocale("tr-TR")).toBe("tr");
    expect(normalizeLocale("de_AT.UTF-8")).toBe("de");
    expect(normalizeLocale("xx")).toBe("en");
    expect(normalizeLocale("")).toBe("en");
    expect(typeof detectLocale()).toBe("string");
  });

  it("honors ACKIT_DESKTOP_UI_LANGUAGE and rejects unknown overrides", () => {
    expect(detectLocale({ ACKIT_DESKTOP_UI_LANGUAGE: "tr" })).toBe("tr");
    expect(detectLocale({ ACKIT_DESKTOP_UI_LANGUAGE: "tr-TR" })).toBe("tr");
    expect(detectLocale({ ACKIT_DESKTOP_UI_LANGUAGE: "DE" })).toBe("de");
    expect(detectLocale({ ACKIT_DESKTOP_UI_LANGUAGE: "en_US.UTF-8" })).toBe("en");
    const baseline = detectLocale({});
    // Unknown or blank overrides fall through to system detection unchanged.
    expect(detectLocale({ ACKIT_DESKTOP_UI_LANGUAGE: "xx" })).toBe(baseline);
    expect(detectLocale({ ACKIT_DESKTOP_UI_LANGUAGE: "" })).toBe(baseline);
    expect(detectLocale({ ACKIT_DESKTOP_UI_LANGUAGE: "   " })).toBe(baseline);
    // The override reaches form, tray and approval strings via systemUi/uiFor.
    expect(uiFor(detectLocale({ ACKIT_DESKTOP_UI_LANGUAGE: "tr" })).strings["Ayarlar"]).toBe(
      "Ayarlar",
    );
  });

  it("translates known labels and falls back to the key", () => {
    expect(t("Başlat", uiFor("tr"))).toBe("Başlat");
    expect(t("no.such.key", uiFor("en"))).toBe("no.such.key");
    expect(systemUi().brand).toBe("ACKit");
  });

  it("renders WinForms tray strings without mojibake in tr/en/de", () => {
    const menuKeys = [
      "Bağlantı",
      "Hazır",
      "Kapalı",
      "Başlatılıyor",
      "Güncelleniyor",
      "Ayarlar",
      "Başlat",
      "Durdur",
      "Yeniden başlat",
      "Bekleyen onaylar",
      "İzinler",
      "Denetim kayıtları",
      "Oturum açıldığında başlat",
      "Güncelle",
      "Otomatik güncelle (boştayken)",
      "Tamamen çık",
    ];
    for (const key of menuKeys) {
      const tr = t(key, uiFor("tr"));
      const en = t(key, uiFor("en"));
      const de = t(key, uiFor("de"));
      for (const value of [tr, en, de]) {
        expect(value).not.toContain("�");
        expect(value).not.toMatch(/BaÄ|Ã§|Ä°|ÅŸ|GÃ¼/);
      }
      // Turkish source keys must resolve (never fall back to a mojibake key).
      expect(tr).toBe(key);
      expect(en).not.toBe(key);
    }
  });

  it("states offline-local data sharing in the approval notice", () => {
    for (const lang of catalogLanguages()) {
      const notice = t("ackitApprovalNotice", uiFor(lang));
      expect(notice).not.toBe("ackitApprovalNotice");
      expect(notice).not.toMatch(/chatgpt|openai|tunnel/i);
    }
  });

  it("broker contract stays headless-safe", () => {
    expect(
      describeBroker({ approvalDir: "C:\\ackit-test", active: false, platform: "win32" }),
    ).toContain("inactive");
    expect(brokerSkippedReason("win32", false)).toContain("headless");
    expect(brokerSkippedReason("win32", true)).toBe("");
  });

  it("prefers the stored UI language over OS detection but not over the env override", () => {
    const baseline = detectLocale({});
    expect(detectLocale({}, { language: "de", theme: "System" })).toBe("de");
    expect(
      detectLocale({ ACKIT_DESKTOP_UI_LANGUAGE: "en" }, { language: "de", theme: "System" }),
    ).toBe("en");
    expect(detectLocale({}, { language: "system", theme: "Dark" })).toBe(baseline);
    // Hand-edited unknown codes fail closed to OS detection, never to a guess.
    expect(
      detectLocale({}, { language: "xx", theme: "System" } as {
        language: string;
        theme: "System";
      }),
    ).toBe(baseline);
  });

  it("refreshes the cached UI from stored preferences without a restart", () => {
    try {
      expect(refreshSystemUi({ language: "de", theme: "System" }).language).toBe("de");
      expect(systemUi().language).toBe("de");
    } finally {
      refreshSystemUi(undefined);
    }
  });
});
