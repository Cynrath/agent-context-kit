import { describe, expect, it } from "vitest";
import type { ProductCandidate } from "../../../packages/desktop/src/product-update/index.js";
import {
  compareSemver,
  excludedLegacyTag,
  isDowngradeVersion,
  isPreviewTag,
  isStableTag,
  parseSemver,
  resolveChannelCandidate,
  resolveDevelopmentCandidate,
} from "../../../packages/desktop/src/product-update/index.js";

function candidate(over: Partial<ProductCandidate> = {}): ProductCandidate {
  return {
    channel: "stable",
    version: "0.5.6",
    tag: "v0.5.6",
    commit: "a".repeat(40),
    draft: false,
    prerelease: false,
    os: "win32",
    arch: "x64",
    ...over,
  };
}

const PLATFORM = { os: "win32", arch: "x64" };

describe("product-update semver (numeric ordering)", () => {
  it("orders 0.10 above 0.9 numerically", () => {
    expect(compareSemver("0.10.0", "0.9.0")).toBeGreaterThan(0);
    expect(compareSemver("0.9.0", "0.10.0")).toBeLessThan(0);
    expect(compareSemver("0.5.5", "0.5.5")).toBe(0);
  });

  it("ranks stable above the same-core prerelease", () => {
    expect(compareSemver("0.6.0", "0.6.0-beta.1")).toBeGreaterThan(0);
    expect(compareSemver("0.6.0-alpha.1", "0.6.0-alpha.2")).toBeLessThan(0);
    expect(compareSemver("0.6.0-alpha.2", "0.6.0-beta.1")).toBeLessThan(0);
  });

  it("rejects non-semver input", () => {
    expect(parseSemver("v0.5.6")).toBeNull();
    expect(parseSemver("0.5")).toBeNull();
    expect(parseSemver("")).toBeNull();
    expect(compareSemver("0.5.6", "nope")).toBeNull();
  });

  it("classifies stable vs preview tags", () => {
    expect(isStableTag("v0.5.6")).toBe(true);
    expect(isStableTag("v0.5.6-beta.1")).toBe(false);
    expect(isPreviewTag("v0.6.0-beta.1")).toBe(true);
    expect(isPreviewTag("v0.6.0-rc.1")).toBe(true);
    expect(isPreviewTag("v0.6.0")).toBe(false);
    expect(isPreviewTag("v0.6.0-nightly")).toBe(false);
  });

  it("excludes frozen legacy tags", () => {
    expect(excludedLegacyTag("v1.0.0-rc.1")).toBe(true);
    expect(excludedLegacyTag("v0.1.0")).toBe(true);
    expect(excludedLegacyTag("v0.5.6")).toBe(false);
    expect(excludedLegacyTag("v0.6.0-beta.1")).toBe(false);
  });
});

describe("product-update stable resolution (NO-GO, never fallback)", () => {
  it("selects the highest stable version with aligned identity", () => {
    const r = resolveChannelCandidate(
      "stable",
      [
        candidate({ version: "0.5.6", tag: "v0.5.6" }),
        candidate({ version: "0.5.7", tag: "v0.5.7" }),
      ],
      { version: "0.5.5", commit: "b".repeat(40) },
      PLATFORM,
    );
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.candidate.version).toBe("0.5.7");
  });

  it("reports NO-GO when only a draft exists", () => {
    const r = resolveChannelCandidate("stable", [candidate({ draft: true })], null, PLATFORM);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe("no-stable-artifact");
  });

  it("reports NO-GO when only a prerelease exists (no silent channel switch)", () => {
    const r = resolveChannelCandidate(
      "stable",
      [
        candidate({
          version: "0.6.0-beta.1",
          tag: "v0.6.0-beta.1",
          prerelease: true,
          channel: "preview",
        }),
      ],
      null,
      PLATFORM,
    );
    expect(r.ok).toBe(false);
  });

  it("excludes legacy tags and mismatched tag/version identity", () => {
    const legacy: ProductCandidate = candidate({
      version: "1.0.0-rc.1",
      tag: "v1.0.0-rc.1",
      prerelease: true,
    });
    const mismatched = candidate({ version: "0.5.6", tag: "v0.5.7" });
    const r = resolveChannelCandidate("stable", [legacy, mismatched], null, PLATFORM);
    expect(r.ok).toBe(false);
  });

  it("excludes wrong-platform artifacts", () => {
    const r = resolveChannelCandidate(
      "stable",
      [candidate({ os: "linux", arch: "x64" })],
      null,
      PLATFORM,
    );
    expect(r.ok).toBe(false);
  });

  it("flags an explicit downgrade without applying it", () => {
    const r = resolveChannelCandidate(
      "stable",
      [candidate({ version: "0.5.4", tag: "v0.5.4" })],
      { version: "0.5.5", commit: "b".repeat(40) },
      PLATFORM,
    );
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.downgrade).toBe(true);
  });

  it("treats same-version new SHA as a lateral update, not a downgrade", () => {
    const next = candidate({ version: "0.5.5", tag: "v0.5.5", commit: "c".repeat(40) });
    expect(isDowngradeVersion({ version: "0.5.5", commit: "b".repeat(40) }, next)).toBe(false);
  });
});

describe("product-update preview resolution", () => {
  it("selects the highest valid prerelease and ignores stable", () => {
    const r = resolveChannelCandidate(
      "preview",
      [
        candidate({ version: "0.6.0", tag: "v0.6.0" }),
        candidate({
          version: "0.6.0-alpha.1",
          tag: "v0.6.0-alpha.1",
          prerelease: true,
          channel: "preview",
        }),
        candidate({
          version: "0.6.0-beta.1",
          tag: "v0.6.0-beta.1",
          prerelease: true,
          channel: "preview",
        }),
      ],
      null,
      PLATFORM,
    );
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.candidate.version).toBe("0.6.0-beta.1");
  });

  it("reports NO-GO on an empty preview channel", () => {
    const r = resolveChannelCandidate("preview", [candidate()], null, PLATFORM);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe("no-preview-artifact");
  });
});

describe("product-update development resolution (exact SHA, CI-gated)", () => {
  const base = {
    branch: "feat/unified-local-toolkit",
    sha: "d".repeat(40),
    version: "0.5.5",
    os: "win32",
    arch: "x64",
    canonicalOrigin: true,
    ciStatus: "success" as const,
  };

  it("resolves an exact SHA with green CI", () => {
    const r = resolveDevelopmentCandidate(base);
    expect(r.ok).toBe(true);
  });

  it("refuses arbitrary origins", () => {
    const r = resolveDevelopmentCandidate({ ...base, canonicalOrigin: false });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe("development-origin-refused");
  });

  it("refuses unsafe branch refs and non-SHA input", () => {
    expect(resolveDevelopmentCandidate({ ...base, branch: "feat;x" }).ok).toBe(false);
    expect(resolveDevelopmentCandidate({ ...base, sha: "HEAD" }).ok).toBe(false);
  });

  it("defers when CI is not green", () => {
    for (const ciStatus of ["failure", "queued", "unknown", "missing"] as const) {
      const r = resolveDevelopmentCandidate({ ...base, ciStatus });
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.code).toBe("development-ci-not-green");
    }
  });

  it("never resolves development from release metadata", () => {
    const r = resolveChannelCandidate("development", [candidate()], null, PLATFORM);
    expect(r.ok).toBe(false);
  });
});
