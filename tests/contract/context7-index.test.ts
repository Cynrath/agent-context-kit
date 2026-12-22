/**
 * Context7 + Docs7 index integrity (TASK-0160 area E/G).
 *
 * Pins the official selection semantics (Library Owners docs, read
 * 2026-12-22) against the repository `context7.json`: excludeFolders wins
 * over folders, bare names match at any depth, folders are full rooted
 * paths, root READMEs are always included, excludeFiles are basenames.
 * Includes a characterization of the pre-fix bug: the old config listed
 * `docs/benchmarks` in folders AND bare `benchmarks` in excludeFolders, so
 * the public benchmark evidence page was silently excluded.
 *
 * Also validates Docs7 navigation (`docs/docs.json`) target existence and
 * repo-relative link/anchor integrity over the Context7 corpus (offline;
 * remote URLs are never fetched).
 */
import { promises as fsp } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  type Context7Config,
  collectIndexedFiles,
  isContext7Included,
} from "../eval/context7-model.js";

const repoRoot = path.resolve(process.cwd());

async function repoConfig(): Promise<Context7Config> {
  return JSON.parse(
    await fsp.readFile(path.join(repoRoot, "context7.json"), "utf8"),
  ) as Context7Config;
}

/** The pre-fix configuration (starting tree), kept as a regression fixture. */
const OLD_CONFIG: Context7Config = {
  folders: [
    "docs/guides",
    "docs/reference",
    "docs/concepts",
    "docs/architecture",
    "docs/decisions",
    "docs/security",
    "docs/benchmarks",
  ],
  excludeFolders: [
    "docs/tasks",
    "docs/history",
    "docs/rebuild",
    "docs/v0.2.0",
    "docs/evidence",
    "node_modules",
    "dist",
    "fixtures",
    "tests",
    "benchmarks",
    "specs",
    "src",
    ".agents",
    ".specify",
    ".ackit-spec-kit",
  ],
  excludeFiles: ["ADR-0015-v0.2.0-consolidated-release-architecture.md", "CHANGELOG.md"],
};

describe("context7.json schema shape (official schema constraints)", () => {
  it("stays within documented limits and uses only supported fields", async () => {
    const cfg = await repoConfig();
    const allowed = new Set([
      "$schema",
      "projectTitle",
      "description",
      "branch",
      "folders",
      "excludeFolders",
      "excludeFiles",
      "includeExtensions",
      "rules",
      "disallow",
      "redirect",
      "previousVersions",
      "url",
      "public_key",
    ]);
    for (const key of Object.keys(cfg)) expect(allowed.has(key), key).toBe(true);
    expect(cfg.folders?.length).toBeLessThanOrEqual(50);
    expect(cfg.excludeFolders?.length).toBeLessThanOrEqual(50);
    expect(cfg.excludeFiles?.length).toBeLessThanOrEqual(100);
    expect(cfg.projectTitle?.length).toBeLessThanOrEqual(100);
    expect(cfg.description?.length).toBeGreaterThanOrEqual(10);
    expect(cfg.description?.length).toBeLessThanOrEqual(500);
    for (const rule of cfg.rules ?? []) {
      expect(rule.length).toBeGreaterThan(0);
      expect(rule.length).toBeLessThanOrEqual(255);
    }
    for (const f of cfg.excludeFiles ?? []) expect(f).not.toMatch(/[/\\]/);
    // No ownership material is invented or committed.
    expect(cfg["public_key"]).toBeUndefined();
    expect(cfg["url"]).toBeUndefined();
    expect(cfg.branch).toBe("master");
  });
});

describe("context7 selection model", () => {
  it("reproduces the pre-fix benchmarks exclusion bug (regression characterization)", () => {
    expect(isContext7Included("docs/benchmarks/public-evidence.md", OLD_CONFIG)).toBe(false);
    expect(isContext7Included("benchmarks/run.mjs", OLD_CONFIG)).toBe(false);
    expect(
      isContext7Included(
        "docs/decisions/ADR-0025-workflow-profiles-and-stage-contract.md",
        OLD_CONFIG,
      ),
    ).toBe(true);
  });

  it("includes the public benchmark evidence and every maintained folder", async () => {
    const cfg = await repoConfig();
    for (const rel of [
      "docs/benchmarks/public-evidence.md",
      "docs/guides/getting-started.md",
      "docs/guides/feature-index.md",
      "docs/reference/cli.md",
      "docs/reference/config.md",
      "docs/concepts/context-budget.md",
      "docs/concepts/evidence-verification.md",
      "docs/architecture/overview.md",
      "docs/security/SECURITY_MODEL.md",
      "docs/security/THREAT_MODEL.md",
      "README.md",
    ]) {
      expect(isContext7Included(rel, cfg), rel).toBe(true);
    }
  });

  it("excludes history, tasks, fixtures and decisions by path", async () => {
    const cfg = await repoConfig();
    for (const rel of [
      "docs/decisions/ADR-0025-workflow-profiles-and-stage-contract.md",
      "docs/decisions/ADR-0015-v0.2.0-consolidated-release-architecture.md",
      "docs/tasks/active/TASK-0160-documentation-and-context7-index-quality-pass-to.md",
      "docs/tasks/archive/example.md",
      "docs/rebuild/decisions/ADR-0015-v0.2.0-consolidated-release-architecture.md",
      "docs/v0.2.0/config-v2-design.md",
      "docs/evidence/example.md",
      "docs/history/example.md",
      "benchmarks/run.mjs",
      "benchmarks/public-evidence.json",
      "src/index.ts",
      "tests/contract/cli-parity.test.ts",
      "node_modules/some-pkg/README.md",
      "docs/index.mdx",
      "docs/intent/INTENT-0001-example.md",
      "docs/plans/example.md",
      "AGENTS.md",
      "CHANGELOG.md",
      "CODE_OF_CONDUCT.md",
      "SECURITY.md",
    ]) {
      expect(isContext7Included(rel, cfg), rel).toBe(false);
    }
  });

  it("excludeFolders priority and basename rules hold in both directions", async () => {
    const cfg = await repoConfig();
    // Widening folders must not resurrect excluded trees.
    const widened: Context7Config = { ...cfg, folders: ["docs"] };
    expect(
      isContext7Included("docs/decisions/ADR-0030-verification-state-binding.md", widened),
    ).toBe(false);
    expect(isContext7Included("docs/tasks/active/x.md", widened)).toBe(false);
    expect(isContext7Included("docs/guides/getting-started.md", widened)).toBe(true);
    // excludeFiles are basenames: a nested namesake is excluded too.
    expect(isContext7Included("docs/guides/CHANGELOG.md", cfg)).toBe(false);
  });

  it("no included-folder file collides with an excludeFiles basename", async () => {
    const cfg = await repoConfig();
    const excluded = new Set(cfg.excludeFiles);
    // Every file under an INCLUDED folder must actually be included: a
    // basename collision (e.g. a future docs/guides/SECURITY.md) would
    // silently drop a maintained page from the index.
    for (const folder of cfg.folders ?? []) {
      const tracked = (await fsp.readdir(path.join(repoRoot, folder), {
        recursive: true,
      })) as string[];
      for (const rel of tracked) {
        if (!rel.endsWith(".md") && !rel.endsWith(".mdx")) continue;
        const posix = `${folder}/${rel.split(path.sep).join("/")}`;
        expect(excluded.has(path.basename(posix)), posix).toBe(false);
        expect(isContext7Included(posix, cfg), posix).toBe(true);
      }
    }
  });

  it("collects a corpus containing benchmarks and README but no decisions/tasks", async () => {
    const cfg = await repoConfig();
    const files = await collectIndexedFiles(repoRoot, cfg);
    const rels = files.map((f) => f.relPath);
    expect(rels).toContain("docs/benchmarks/public-evidence.md");
    expect(rels).toContain("README.md");
    expect(rels).toContain("docs/guides/getting-started.md");
    expect(rels.some((r) => r.startsWith("docs/decisions/"))).toBe(false);
    expect(rels.some((r) => r.startsWith("docs/tasks/"))).toBe(false);
    expect(rels.some((r) => r.startsWith("benchmarks/"))).toBe(false);
    expect(rels.some((r) => r.startsWith("temp/"))).toBe(false);
    expect(files.length).toBeGreaterThanOrEqual(30);
  });
});

describe("Docs7 configuration", () => {
  it("docs.json has the required fields and every navigation page exists", async () => {
    const docsJson = JSON.parse(
      await fsp.readFile(path.join(repoRoot, "docs", "docs.json"), "utf8"),
    ) as {
      name?: string;
      colors?: { primary?: string };
      navigation?: { groups?: { pages?: string[] }[] };
    };
    expect(docsJson.name).toBeTruthy();
    expect(docsJson.colors?.primary).toMatch(/^#[0-9A-Fa-f]{6}$/);
    const pages = docsJson.navigation?.groups?.flatMap((g) => g.pages ?? []) ?? [];
    expect(pages.length).toBeGreaterThan(10);
    for (const page of pages) {
      const candidates = [
        path.join(repoRoot, "docs", `${page}.md`),
        path.join(repoRoot, "docs", `${page}.mdx`),
        path.join(repoRoot, "docs", page, "index.md"),
        path.join(repoRoot, "docs", page, "index.mdx"),
      ];
      let found = false;
      for (const c of candidates) {
        try {
          await fsp.access(c);
          found = true;
          break;
        } catch {
          // try next candidate
        }
      }
      expect(found, page).toBe(true);
    }
    // The Context7-included benchmark page is also published by Docs7.
    expect(pages).toContain("benchmarks/public-evidence");
  });
});

function slugifyHeading(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/<[^>]+>/g, "")
    .replace(/[`*_~]/g, "")
    .replace(/[^\p{L}\p{N}\s-]/gu, "")
    .replace(/\s+/g, "-");
}

describe("corpus link and anchor integrity (offline)", () => {
  it("every relative link resolves on a case-sensitive basis and anchors exist", async () => {
    const cfg = await repoConfig();
    const files = await collectIndexedFiles(repoRoot, cfg);
    const byRel = new Map(files.map((f) => [f.relPath, f.absPath]));
    // Case-sensitive existence via directory listing (Windows FS is lenient).
    const listingCache = new Map<string, Set<string>>();
    async function existsCaseSensitive(abs: string): Promise<boolean> {
      const dir = path.dirname(abs);
      let names = listingCache.get(dir);
      if (!names) {
        names = new Set(await fsp.readdir(dir).catch(() => []));
        listingCache.set(dir, names);
      }
      return names.has(path.basename(abs));
    }
    const headingCache = new Map<string, Set<string>>();
    async function anchorsOf(rel: string): Promise<Set<string>> {
      let set = headingCache.get(rel);
      if (!set) {
        set = new Set();
        const abs = byRel.get(rel) ?? path.join(repoRoot, rel);
        const content = await fsp.readFile(abs, "utf8").catch(() => "");
        let inFence = false;
        const counts = new Map<string, number>();
        for (const line of content.split(/\r?\n/)) {
          if (/^\s*(```|~~~)/.test(line)) inFence = !inFence;
          if (inFence) continue;
          const m = /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line);
          if (!m) continue;
          const slug = slugifyHeading(m[2] as string);
          const seen = counts.get(slug) ?? 0;
          counts.set(slug, seen + 1);
          set.add(seen === 0 ? slug : `${slug}-${seen}`);
        }
        headingCache.set(rel, set);
      }
      return set;
    }

    const failures: string[] = [];
    const linkRe = /!?\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;
    for (const file of files) {
      const content = await fsp.readFile(file.absPath, "utf8");
      let inFence = false;
      for (const line of content.split(/\r?\n/)) {
        if (/^\s*(```|~~~)/.test(line)) inFence = !inFence;
        if (inFence) continue;
        for (const m of line.matchAll(linkRe)) {
          const target = (m[1] as string).trim();
          if (/^(https?:|mailto:|#)/.test(target)) {
            if (target.startsWith("#")) {
              const anchors = await anchorsOf(file.relPath);
              if (!anchors.has(decodeURIComponent(target.slice(1)))) {
                failures.push(`${file.relPath}: missing anchor ${target}`);
              }
            }
            continue;
          }
          const [rawPath, rawAnchor] = target.split("#");
          const decoded = decodeURIComponent(rawPath ?? "");
          const resolved = path.normalize(path.join(path.dirname(file.absPath), decoded));
          const relToRoot = path.relative(repoRoot, resolved).split(path.sep).join("/");
          if (!(await existsCaseSensitive(resolved))) {
            failures.push(`${file.relPath}: broken link ${target}`);
            continue;
          }
          if (rawAnchor) {
            const anchors = await anchorsOf(relToRoot);
            if (!anchors.has(decodeURIComponent(rawAnchor))) {
              failures.push(`${file.relPath}: missing anchor ${target}`);
            }
          }
        }
      }
    }
    expect(failures).toEqual([]);
  });

  it("no indexed file repeats a heading slug (ambiguous anchors)", async () => {
    const cfg = await repoConfig();
    const files = await collectIndexedFiles(repoRoot, cfg);
    const failures: string[] = [];
    for (const file of files) {
      const content = await fsp.readFile(file.absPath, "utf8");
      const seen = new Map<string, number>();
      let inFence = false;
      for (const line of content.split(/\r?\n/)) {
        if (/^\s*(```|~~~)/.test(line)) inFence = !inFence;
        if (inFence) continue;
        const m = /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line);
        if (!m) continue;
        const slug = slugifyHeading(m[2] as string);
        seen.set(slug, (seen.get(slug) ?? 0) + 1);
      }
      for (const [slug, count] of seen) {
        if (count > 1) failures.push(`${file.relPath}: duplicate heading slug "${slug}" x${count}`);
      }
    }
    expect(failures).toEqual([]);
  });
});
