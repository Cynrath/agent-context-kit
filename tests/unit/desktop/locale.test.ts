import { describe, expect, it } from "vitest";
import {
  brand,
  brokerSkippedReason,
  catalogLanguages,
  catalogSize,
  describeBroker,
  detectLocale,
  normalizeLocale,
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

  it("translates known labels and falls back to the key", () => {
    expect(t("Başlat", uiFor("tr"))).toBe("Başlat");
    expect(t("no.such.key", uiFor("en"))).toBe("no.such.key");
    expect(systemUi().brand).toBe("ACKit");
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
});
