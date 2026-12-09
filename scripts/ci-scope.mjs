#!/usr/bin/env node
/**
 * CI scope classifier (TASK-0136).
 *
 * Decides whether a change set needs the FULL CI matrix or qualifies for the
 * lightweight DOCS_ONLY path. Conservative by design: unknown, empty,
 * ambiguous, oversized, or any executable/config/packaging/instruction input
 * forces FULL. Only provably non-executable prose under the safe prose set
 * yields DOCS_ONLY.
 *
 * Pure function `classifyScope` is imported by `tests/unit/ci-scope.test.ts`.
 * The CLI reads a NUL-separated file list from stdin (as produced by
 * `git diff --no-renames --name-only -z <base> <head>`) so paths stay
 * NUL-safe and no PR title/branch/path is ever interpolated into a shell.
 *
 * Usage:
 *   git diff --no-renames --name-only -z <base> <head> \
 *     | node scripts/ci-scope.mjs --stdin [--github-output]
 *   node scripts/ci-scope.mjs --help
 *
 * Exit codes: 0 classification printed, 2 usage/IO error.
 * Prints `SCOPE=FULL|DOCS_ONLY` plus `REASON=<token>` on stdout; with
 * `--github-output` also appends `scope=` / `reason=` to $GITHUB_OUTPUT.
 * No dependencies, no network.
 */

import { appendFileSync } from "node:fs";

export const SCOPE_FULL = "FULL";
export const SCOPE_DOCS_ONLY = "DOCS_ONLY";

/** Hard bounds: anything bigger is FULL (truncation risk). */
export const MAX_FILES = 500;
export const MAX_LIST_BYTES = 1024 * 1024;

/**
 * Prose-only prefixes eligible for DOCS_ONLY. Every file in the diff must
 * live under one of these AND satisfy the extension allowlist. All other
 * locations (product docs consumed by version-parity/packaging, instruction
 * roots, locales catalog, roles/intent, examples fixtures, etc.) force FULL.
 */
export const SAFE_PROSE_PREFIXES = Object.freeze([
  "docs/tasks/",
  "docs/evidence/",
  "docs/decisions/",
  "docs/v0.2.0/",
  "docs/rebuild/",
  "docs/history/",
  "docs/plans/",
  "docs/benchmarks/",
  "docs/security/",
]);

/** Only these extensions are non-executable prose. */
const PROSE_EXTENSIONS = new Set([".md", ".markdown", ".mdx", ".txt"]);

/** Exact repo-root files that always force FULL. */
const FULL_EXACT = new Set([
  "AGENTS.md",
  "CLAUDE.md",
  "GEMINI.md",
  "README.md",
  "CHANGELOG.md",
  "package.json",
  "pnpm-lock.yaml",
  "pnpm-workspace.yaml",
  "biome.json",
  "biome.jsonc",
  "vitest.config.ts",
  "vitest.config.mts",
  "tsconfig.json",
  "docs.json",
]);

/** Prefixes that always force FULL (code/config/packaging/instructions). */
const FULL_PREFIXES = [
  "src/",
  "packages/",
  "extensions/",
  "tests/",
  "schemas/",
  "templates/",
  "scripts/",
  ".github/",
  ".agents/",
  ".vscode/",
  "docs/reference/",
  "docs/guides/",
  "docs/concepts/",
  "docs/architecture/",
  "docs/roles/",
  "docs/intent/",
  "examples/",
  "patches/",
  "docs/index.",
  "docs/MAINTENANCE_MODE.md",
  "docs/v0.5.0-readiness.md",
  "packages/desktop/assets/locales/",
];

/** Executable/config suffixes that force FULL anywhere outside prose. */
const FULL_SUFFIXES = [
  ".ts",
  ".tsx",
  ".mts",
  ".cts",
  ".js",
  ".mjs",
  ".cjs",
  ".json",
  ".jsonc",
  ".yaml",
  ".yml",
  ".toml",
  ".lock",
  ".cs",
  ".csproj",
  ".sln",
  ".ps1",
  ".psm1",
  ".cmd",
  ".bat",
  ".node",
  ".exe",
  ".dll",
];

function posix(p) {
  return p.replace(/\\/g, "/").replace(/^\.\//, "");
}

function extOf(p) {
  const base = p.slice(p.lastIndexOf("/") + 1);
  const dot = base.lastIndexOf(".");
  return dot < 0 ? "" : base.slice(dot).toLowerCase();
}

/**
 * @param {string[]} files raw diff paths (posix or win)
 * @param {{ truncated?: boolean, uncertain?: boolean }} [opts]
 * @returns {{ scope: "FULL"|"DOCS_ONLY", reason: string, files: number }}
 */
export function classifyScope(files, opts = {}) {
  if (opts.uncertain) return { scope: SCOPE_FULL, reason: "uncertain-base", files: files.length };
  if (opts.truncated) return { scope: SCOPE_FULL, reason: "truncated-list", files: files.length };
  if (!Array.isArray(files) || files.length === 0)
    return { scope: SCOPE_FULL, reason: "empty-diff", files: 0 };
  if (files.length > MAX_FILES)
    return { scope: SCOPE_FULL, reason: "too-many-files", files: files.length };

  const normed = [];
  for (const raw of files) {
    if (typeof raw !== "string" || raw.length === 0)
      return { scope: SCOPE_FULL, reason: "empty-path", files: files.length };
    if (raw.includes("\0")) return { scope: SCOPE_FULL, reason: "nul-path", files: files.length };
    if (raw.includes("\\"))
      return { scope: SCOPE_FULL, reason: "backslash-path", files: files.length };
    const p = posix(raw);
    if (p === "" || p.startsWith("/") || p.split("/").includes(".."))
      return { scope: SCOPE_FULL, reason: "unsafe-path", files: files.length };
    normed.push(p);
  }

  // Case-only ambiguity (Windows/macOS checkouts can mask it).
  const lowered = new Set(normed.map((p) => p.toLowerCase()));
  if (lowered.size !== normed.length)
    return { scope: SCOPE_FULL, reason: "case-collision", files: files.length };

  for (const p of normed) {
    if (FULL_EXACT.has(p))
      return { scope: SCOPE_FULL, reason: `root-input:${p}`, files: files.length };
    for (const pre of FULL_PREFIXES) {
      if (p === pre.slice(0, -1) || p.startsWith(pre))
        return { scope: SCOPE_FULL, reason: `full-prefix:${pre}`, files: files.length };
    }
    const inProse = SAFE_PROSE_PREFIXES.some((pre) => p.startsWith(pre));
    if (!inProse) return { scope: SCOPE_FULL, reason: `outside-prose:${p}`, files: files.length };
    const ext = extOf(p);
    if (!PROSE_EXTENSIONS.has(ext))
      return { scope: SCOPE_FULL, reason: `non-prose-ext:${ext || "(none)"}`, files: files.length };
    const lower = p.toLowerCase();
    for (const s of FULL_SUFFIXES) {
      if (lower.endsWith(s))
        return { scope: SCOPE_FULL, reason: `executable-suffix:${s}`, files: files.length };
    }
  }
  return { scope: SCOPE_DOCS_ONLY, reason: "prose-only", files: files.length };
}

/** Split a raw NUL-separated buffer into paths (trailing NUL tolerated). */
export function splitNulList(buf) {
  const parts = buf.toString("utf8").split("\0");
  // git -z output ends with a trailing NUL; drop the single terminal empty.
  if (parts.length > 0 && parts[parts.length - 1] === "") parts.pop();
  return parts;
}

function printHelp() {
  console.log(
    [
      "ci-scope — classify a change set as FULL or DOCS_ONLY",
      "",
      "  git diff --no-renames --name-only -z <base> <head> | node scripts/ci-scope.mjs --stdin [--github-output]",
      "",
      "Reads a NUL-separated path list from stdin. Prints SCOPE=... and REASON=....",
      `Bounds: >${MAX_FILES} files or >${MAX_LIST_BYTES} bytes forces FULL.`,
      "Exit 0 on classification, 2 on usage/IO.",
    ].join("\n"),
  );
}

async function readStdin(limit) {
  const chunks = [];
  let total = 0;
  let truncated = false;
  for await (const chunk of process.stdin) {
    total += chunk.length;
    if (total > limit) {
      truncated = true;
      break;
    }
    chunks.push(chunk);
  }
  return { buf: Buffer.concat(chunks), truncated, total };
}

async function main() {
  const args = process.argv.slice(2);
  if (args.includes("--help") || args.includes("-h")) {
    printHelp();
    return 0;
  }
  const useStdin = args.includes("--stdin");
  const githubOutput = args.includes("--github-output");
  if (!useStdin) {
    console.error(
      "usage: node scripts/ci-scope.mjs --stdin [--github-output] < NUL-separated-paths",
    );
    return 2;
  }
  const { buf, truncated, total } = await readStdin(MAX_LIST_BYTES + 65536);
  let files;
  let result;
  if (truncated || total > MAX_LIST_BYTES) {
    files = [];
    result = classifyScope([], { truncated: true });
  } else {
    files = splitNulList(buf);
    result = classifyScope(files);
  }
  console.log(`SCOPE=${result.scope}`);
  console.log(`REASON=${result.reason}`);
  console.log(`FILES=${result.files}`);
  if (githubOutput) {
    const out = process.env.GITHUB_OUTPUT;
    if (!out) {
      console.error("ci-scope: GITHUB_OUTPUT is not set");
      return 2;
    }
    appendFileSync(out, `scope=${result.scope}\n`, "utf8");
    appendFileSync(out, `reason=${result.reason}\n`, "utf8");
  }
  return 0;
}

const invoked = process.argv[1]?.replace(/\\/g, "/").endsWith("scripts/ci-scope.mjs") ?? false;
if (invoked) {
  const code = await main();
  process.exit(code);
}
