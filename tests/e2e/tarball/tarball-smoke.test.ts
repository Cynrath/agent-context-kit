import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { packIsolatedProject } from "../../../scripts/isolated-package.mjs";
import { renderMarkdownReport } from "../../../src/core/reporting/index.js";
import { getPackageIdentity } from "../../../src/shared/version.js";

const REPO_ROOT = process.cwd();

/** Packaging allowlist (REQ-PKG-001): everything in the tarball must fit these prefixes. */
const ALLOWED_PREFIXES = [
  "dist/",
  "templates/",
  "schemas/",
  "package.json",
  "README.md",
  "CHANGELOG.md",
  "LICENSE",
];

function listTarball(tarball: string): string[] {
  const out = execFileSync("tar", ["-tzf", tarball], { encoding: "utf8" });
  return out
    .split(/\r?\n/)
    .filter((line) => line.length > 0)
    .map((line) => line.replace(/^package\//, ""));
}

function checkoutBuildStamps() {
  return ["dist/core/policy/tiers.js", "schemas/ackit.schema.json"].map((file) => ({
    file,
    modified: statSync(path.join(REPO_ROOT, file)).mtimeMs,
  }));
}

describe("tarball contents inspection (REQ-PKG-001)", () => {
  it("packed tarball fits the files allowlist with no tests/cache/artifacts", () => {
    const work = mkdtempSync(path.join(tmpdir(), "ackit-inspect-"));
    const before = checkoutBuildStamps();
    try {
      const tarball = packIsolatedProject(REPO_ROOT, work);
      expect(
        checkoutBuildStamps(),
        "pack must not rewrite modules read by parallel CLI tests",
      ).toEqual(before);
      const files = listTarball(tarball);

      const violations = files.filter((file) => {
        if (file.endsWith("/")) return false;
        return !ALLOWED_PREFIXES.some((prefix) => file === prefix || file.startsWith(prefix));
      });
      expect(violations).toEqual([]);
      expect(files.some((file) => file.startsWith("tests/"))).toBe(false);
      expect(files.some((file) => file.includes(".ackit/"))).toBe(false);
      expect(files.some((file) => file.startsWith("artifacts/"))).toBe(false);
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  }, 180000);
});

describe("version identity triple-check (REQ-ARCH-009)", () => {
  it("CLI --version == single-source identity == report header == package.json", async () => {
    const pkgVersion = getPackageIdentity().version;
    void pkgVersion;

    const cliVersion = execFileSync(
      process.execPath,
      [path.join(REPO_ROOT, "dist", "cli", "index.js"), "--version"],
      { encoding: "utf8" },
    ).trim();
    expect(cliVersion).toBe(getPackageIdentity().version);

    const fsp = await import("node:fs/promises");
    const pkg = JSON.parse(await fsp.readFile(path.join(REPO_ROOT, "package.json"), "utf8")) as {
      version: string;
    };
    expect(pkg.version).toBe(pkgVersion);

    const markdown = renderMarkdownReport([], { filesScanned: 0 });
    expect(markdown).toContain(`ackit ${pkgVersion}`);
  });

  // NOTE (TASK-0152 follow-up, CI 48307865191): the in-suite duplicate of
  // `pnpm run smoke:package` (full pack + isolated install + CLI smoke, up
  // to 360s) was removed after it hit ETIMEDOUT on loaded Windows runners.
  // No coverage is lost: the exact same script runs as three dedicated
  // `package-smoke` CI jobs (ubuntu/windows/macos), which own the
  // install-consumer proof. The tarball-contents test above keeps the fast
  // in-suite check (pack output allowlist + no build-tree mutation).
});
