#!/usr/bin/env node
/**
 * Context-corpus measurement for TASK-0113 (repeatable, offline).
 *
 * Repeats the TASK-0108 baseline with the same deterministic estimator and
 * fixed input methodology, then measures the revised index corpus:
 *  1. Tracked README + Markdown/MDX under the context7.json included
 *     folders, applying its folder/basename exclusions, CRLF -> LF.
 *  2. UTF-8 bytes + estimateTokens() from dist/shared/tokens.js per file.
 *  3. Cross-file paragraph duplicates: split on blank lines, collapse
 *     whitespace, count blocks >= 120 chars appearing in >= 2 files.
 *  4. Six factual anchor lookups (setup, scan threshold, task start,
 *     suppression, MCP launch, workspace security).
 *  5. Budgeted pack at 3200 tokens (JSON): included tokens, manifest
 *     entries, serialized bytes.
 *  6. MCP tools/list payloads over real dist stdio: direct (22) + managed.
 *
 * Writes benchmarks/results/context-<date>.json. No network, no uploads.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync, readFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const { estimateTokens } = await import("../dist/shared/tokens.js");

const ctx = JSON.parse(readFileSync(path.join(repoRoot, "context7.json"), "utf8"));
const includeFolders = ctx.folders;
const excludeFolders = new Set(ctx.excludeFolders ?? []);
const excludeFiles = new Set(ctx.excludeFiles ?? []);

function included(relative) {
  const posix = relative.split(path.sep).join("/");
  const base = posix.slice(posix.lastIndexOf("/") + 1);
  if (excludeFiles.has(base)) return false;
  if (posix === "README.md") return true;
  for (const folder of includeFolders) {
    if (posix === folder || posix.startsWith(`${folder}/`)) {
      const top = posix.split("/")[0];
      if (excludeFolders.has(top)) return false;
      if ([...excludeFolders].some((x) => posix === x || posix.startsWith(`${x}/`))) return false;
      return /\.(md|mdx)$/.test(posix);
    }
  }
  return false;
}

const tracked = execFileSync("git", ["ls-files"], { cwd: repoRoot, encoding: "utf8" })
  .split("\n")
  .map((s) => s.trim())
  .filter(Boolean)
  .filter(included);

let bytes = 0;
let tokens = 0;
const blockOwners = new Map();
for (const relative of tracked) {
  const raw = readFileSync(path.join(repoRoot, relative), "utf8").replace(/\r\n/g, "\n");
  bytes += Buffer.byteLength(raw, "utf8");
  tokens += estimateTokens(raw);
  const blocks = new Set();
  for (const para of raw.split(/\n\s*\n/)) {
    const norm = para.replace(/\s+/g, " ").trim();
    if (norm.length >= 120) blocks.add(norm);
  }
  for (const block of blocks) {
    if (!blockOwners.has(block)) blockOwners.set(block, new Set());
    blockOwners.get(block).add(relative);
  }
}
let duplicateTokens = 0;
for (const [block, owners] of blockOwners) {
  if (owners.size >= 2) duplicateTokens += estimateTokens(block);
}

const corpus = tracked.map((f) => readFileSync(path.join(repoRoot, f), "utf8").replace(/\r\n/g, "\n").toLowerCase()).join("\n");
const anchors = {
  "client setup (ackit mcp setup)": "ackit mcp setup",
  "scan threshold (severitythreshold)": "severitythreshold",
  "task start (ackit task start)": "ackit task start",
  "suppression (ackit-ignore)": "ackit-ignore",
  "mcp launch (ackit mcp serve)": "ackit mcp serve",
  "workspace security (mcp roots)": "mcp roots",
  // Desktop facts added with the real native port (TASK-0116+). Needles
  // stay lowercase: the corpus is lowercased before matching.
  "desktop install (ackit-desktop prepare)": "ackit-desktop",
  "desktop approval (60-second expiry)": "60-second expiry",
  "desktop state dir (ACKIT_DESKTOP_STATE_DIR)": "ackit_desktop_state_dir",
  "desktop rollback (rollback restores)": "rollback",
  "desktop vault (DPAPI vault)": "dpapi",
};
const anchorResults = Object.fromEntries(
  Object.entries(anchors).map(([name, needle]) => [name, corpus.includes(needle)]),
);

function runCli(args, cwd = repoRoot) {
  const res = spawnSync(process.execPath, [path.join(repoRoot, "dist", "cli", "index.js"), ...args], {
    cwd,
    encoding: "utf8",
    timeout: 120000,
  });
  if (res.status !== 0) throw new Error(`ackit ${args.join(" ")} exited ${res.status}: ${res.stderr?.slice(0, 300)}`);
  return res.stdout;
}

const packJson = runCli(["pack", "--max-tokens", "3200", "--format", "json"]);
const pack = JSON.parse(packJson);
// Compact manifest drill-down: same budget and coverage, identity-only
// entries plus a digest bound to the canonical full manifest.
const packCompactJson = runCli([
  "pack",
  "--max-tokens",
  "3200",
  "--format",
  "json",
  "--manifest",
  "compact",
]);
const packCompact = JSON.parse(packCompactJson);
const packResult = {
  maxTokens: 3200,
  includedTokens: pack.budget?.totalIncludedTokens ?? null,
  includedFiles: Array.isArray(pack.files) ? pack.files.length : null,
  manifestEntries: pack.manifest?.length ?? 0,
  jsonBytes: Buffer.byteLength(packJson, "utf8"),
  compactJsonBytes: Buffer.byteLength(packCompactJson, "utf8"),
  compactManifestEntries: packCompact.manifest?.entries?.length ?? 0,
  compactManifestDigest: packCompact.manifest?.digest ?? null,
};

async function stdioTools(env) {
  const { Client } = await import("@modelcontextprotocol/sdk/client/index.js");
  const { StdioClientTransport } = await import("@modelcontextprotocol/sdk/client/stdio.js");
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [path.join(repoRoot, "dist", "mcp", "stdio.js")],
    env: { ...process.env, ...env },
    stderr: "pipe",
  });
  const client = new Client({ name: "measure", version: "0" }, { capabilities: {} });
  await client.connect(transport);
  try {
    const list = await client.listTools();
    const names = list.tools.map((t) => t.name).sort();
    const full = JSON.stringify(list);
    const compact = JSON.stringify(names);
    return { count: list.tools.length, bytes: Buffer.byteLength(full, "utf8"), namesBytes: Buffer.byteLength(compact, "utf8"), names };
  } finally {
    await client.close();
  }
}

const approval = mkdtempSync(path.join(tmpdir(), "ackit-measure-approval-"));
mkdirSync(path.join(repoRoot, ".ackit-measure-state"), { recursive: true });
writeFileSync(path.join(approval, "active"), "ok");
const direct = await stdioTools({ ACKIT_ROOT: repoRoot });
const managed = await stdioTools({
  ACKIT_ROOT: repoRoot,
  ACKIT_LOCAL_ENABLE_MANAGED: "1",
  ACKIT_LOCAL_ENABLE_WRITE: "1",
  ACKIT_LOCAL_ENABLE_SEARCH: "1",
  ACKIT_LOCAL_APPROVAL_DIR: approval,
  ACKIT_LOCAL_STATE_DIR: path.join(repoRoot, ".ackit-measure-state"),
});
rmSync(approval, { recursive: true, force: true });
rmSync(path.join(repoRoot, ".ackit-measure-state"), { recursive: true, force: true });

const result = {
  schemaVersion: "ackit.context-measure.v1",
  date: new Date().toISOString().slice(0, 10),
  platform: process.platform,
  node: process.version,
  corpus: { files: tracked.length, bytes, estimatedTokens: tokens, duplicateTokens },
  anchors: anchorResults,
  pack3200: packResult,
  mcpToolsList: {
    direct: { count: direct.count, bytes: direct.bytes, namesBytes: direct.namesBytes },
    managed: { count: managed.count, bytes: managed.bytes, namesBytes: managed.namesBytes },
  },
};

const outDir = path.join(repoRoot, "benchmarks", "results");
mkdirSync(outDir, { recursive: true });
const outPath = path.join(outDir, `context-${result.date}.json`);
writeFileSync(outPath, `${JSON.stringify(result, null, 2)}\n`);
console.log(JSON.stringify(result, null, 2));
console.log(`wrote ${outPath}`);
