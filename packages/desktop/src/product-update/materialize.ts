/**
 * Production dependency materializer (TASK-0133, ADR-0039 addendum).
 *
 * Makes staged slots independently bootable: copies the exact production
 * closure (transitive, lockfile-pinned, no dev packages, no symlinks) as
 * real files into the slot payload. Inputs are explicit (staged tree +
 * lockfile text), exact argv (no child process, no shell), bounded outputs,
 * no network beyond the already-authorized frozen install that produced the
 * staging tree.
 *
 * Strategy (filesystem-following, lockfile-verified):
 * - The staging tree was produced by `frozenBuildSteps`
 *   (`pnpm install --frozen-lockfile --ignore-scripts` + `build`), so its
 *   `node_modules/.pnpm` layout IS the lockfile-pinned closure. We follow
 *   its junctions (realpath) to enumerate the exact closure, then copy real
 *   file bytes. This handles pnpm's peer-hash dir encoding (`@scope+pkg@1_hash`)
 *   and multi-version groups without string-building store paths.
 * - Every visited package is verified: `package.json` name/version matches,
 *   `name@bareVersion` exists in the lockfile `packages:` section
 *   (lockfile-pinned), top-level versions match `importers:` prod deps,
 *   dev-only exact versions fail closed.
 * - Output preserves the isolated layout as real directories
 *   (`node_modules/.pnpm/...` + `node_modules/<name>` real copies) so Node
 *   resolution is unchanged (links were only pnpm's dedup).
 * - Workspace links (`link:packages/*`) resolve outside the store to
 *   first-party trees already in the payload: skipped here (no duplication
 *   hazard), recorded in provenance.
 */

import { createHash } from "node:crypto";
import { lstat, readdir, readFile, realpath } from "node:fs/promises";
import path from "node:path";
import { ProductUpdateFault } from "./types.js";
import { assertSafeArchiveEntry } from "./verify.js";

export const MAX_MATERIALIZED_FILES = 50000;
export const MAX_MATERIALIZED_BYTES = 512 * 1024 * 1024;
export const MAX_LOCKFILE_BYTES = 4 * 1024 * 1024;

/** Dev-only exact versions that must never enter a slot (name@version exact). */
const DEV_EXACT_DENY = new Set([
  "vitest@4.1.11",
  "vite@8.2.2",
  "@biomejs/biome@2.5.10",
  "typescript@7.0.2",
  "mocha@10.8.2",
  "esbuild@0.23.1",
  "glob@10.5.0",
]);

function fail(code: string, message: string): never {
  throw new ProductUpdateFault(code, message);
}

/**
 * True when `target` (already canonical via realpath) lies outside the
 * canonical staging root. Case-insensitive on Windows, where the filesystem
 * is case-preserving but not case-sensitive.
 */
function outsideDir(root: string, target: string): boolean {
  const rel = path.relative(root, target);
  if (rel === "") return false;
  if (path.isAbsolute(rel)) return true;
  const norm = process.platform === "win32" ? rel.toLowerCase() : rel;
  return norm === ".." || norm.startsWith(`..${path.sep}`);
}

export interface MaterializedFile {
  relative: string;
  bytes: Uint8Array;
}

export interface MaterializeOptions {
  /** Staging root (contains package.json, pnpm-lock.yaml, node_modules). */
  stagedDir: string;
  /** Bounded lockfile text (read by caller, max 4 MiB). */
  lockfileText: string;
  /** OS/arch for provenance + optional-platform filtering (informational). */
  os?: string;
  arch?: string;
  /** Extra top-level prod names to include (defaults from importers). */
  extraTopNames?: readonly string[];
}

export interface MaterializeResult {
  files: MaterializedFile[];
  /** Package count (distinct name@version). */
  packages: number;
  /** Top-level prod names resolved. */
  topNames: string[];
  /** Excluded optional/platform entries (informational). */
  excluded: string[];
  /** Lockfile sha256 (provenance). */
  lockfileDigest: string;
}

/** Parse importer prod deps: `.`, `packages/desktop`, `packages/local-tools` only. */
function parseImporterProdDeps(lockfileText: string): Map<string, string> {
  // Minimal line-based parser for pnpm-lock v9 importers section.
  // Fail closed on unexpected shape; handles quoted scoped keys.
  const out = new Map<string, string>();
  const lines = lockfileText.split("\n");
  let inImporters = false;
  let currentImporter: string | null = null;
  let inDeps = false;
  let currentPkg: string | null = null;
  let depsIndent = -1;
  for (const raw of lines) {
    const line = raw.replace(/\r$/, "");
    if (/^importers:\s*$/.test(line)) {
      inImporters = true;
      continue;
    }
    if (inImporters && /^[a-zA-Z]/.test(line) && !line.startsWith(" ")) {
      // Next top-level section ends importers.
      break;
    }
    if (!inImporters) continue;
    const indent = line.length - line.trimStart().length;
    const content = line.trim();
    if (indent === 2 && content.endsWith(":")) {
      const name = content
        .slice(0, -1)
        .trim()
        .replace(/^['"]|['"]$/g, "");
      currentImporter =
        name === "." || name === "packages/desktop" || name === "packages/local-tools"
          ? name
          : null;
      inDeps = false;
      currentPkg = null;
      continue;
    }
    if (currentImporter === null) continue;
    if (indent === 4 && (content === "dependencies:" || content === "devDependencies:")) {
      inDeps = content === "dependencies:";
      depsIndent = 4;
      currentPkg = null;
      continue;
    }
    if (!inDeps) continue;
    // Package name under dependencies (6 spaces).
    if (indent === 6 && content.endsWith(":")) {
      const pkgName = content
        .slice(0, -1)
        .trim()
        .replace(/^['"]|['"]$/g, "");
      // Skip devDependencies section already filtered by inDeps.
      currentPkg = pkgName;
      continue;
    }
    if (currentPkg !== null && indent === 8 && content.startsWith("version:")) {
      const version = content
        .slice("version:".length)
        .trim()
        .replace(/^['"]|['"]$/g, "");
      if (version.startsWith("link:")) {
        // Workspace first-party: handled by allowlist, not materialized.
        currentPkg = null;
        continue;
      }
      // Strip peer suffix for bare version key, keep full for provenance.
      const bare = version.split("(")[0] ?? version;
      if (!/^\d+\.\d+\.\d+[^ ]*$/.test(bare)) {
        fail("materialize-lockfile", `Unpinned importer version for '${currentPkg}'`);
      }
      // Keep first occurrence (root wins; desktop/local-tools add more).
      if (!out.has(currentPkg)) out.set(currentPkg, bare);
      currentPkg = null;
      continue;
    }
    void depsIndent;
  }
  if (out.size === 0) fail("materialize-lockfile", "No production importer deps found");
  return out;
}

/** Parse packages section into allowed name@bareVersion set. */
function parseAllowedPackages(lockfileText: string): Set<string> {
  const allowed = new Set<string>();
  const lines = lockfileText.split("\n");
  let inPackages = false;
  for (const raw of lines) {
    const line = raw.replace(/\r$/, "");
    if (/^packages:\s*$/.test(line)) {
      inPackages = true;
      continue;
    }
    if (inPackages && /^[a-zA-Z]/.test(line) && !line.startsWith(" ")) {
      break;
    }
    if (!inPackages) continue;
    // Keys are exactly 2-space indented: `  commander@15.0.0:` or `  'scoped@x(y)':`.
    // Deeper lines (4-space `    resolution:`) must not match.
    const indent = line.length - line.trimStart().length;
    if (indent !== 2) continue;
    const m = /^ {2}('[^']+'|"[^"]+"|[^:]+):\s*$/.exec(line);
    if (!m) continue;
    let key = (m[1] ?? "").trim();
    if ((key.startsWith("'") && key.endsWith("'")) || (key.startsWith('"') && key.endsWith('"'))) {
      key = key.slice(1, -1);
    }
    // Key form: name@version or name@version(peer...). Split at last @ before version digit.
    const at = key.lastIndexOf("@");
    if (at <= 0) continue;
    const name = key.slice(0, at);
    const verPart = key.slice(at + 1);
    const bare = verPart.split("(")[0] ?? verPart;
    if (/^\d+\.\d+\.\d+/.test(bare)) {
      allowed.add(`${name}@${bare}`);
    }
  }
  return allowed;
}

function lockfileDigestOf(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

async function copyRealTree(
  realDir: string,
  stagedDir: string,
  prefix: string,
  out: MaterializedFile[],
  budget: { bytes: number },
  seen: Set<string>,
): Promise<void> {
  const entries = (await readdir(realDir)).sort();
  for (const name of entries) {
    if (name === "" || name === "." || name === "..") {
      fail("materialize-entry", "Bad payload name");
    }
    const rel = `${prefix}/${name}`;
    assertSafeArchiveEntry(rel);
    if (seen.has(rel)) continue;
    const full = path.join(realDir, name);
    let st: Awaited<ReturnType<typeof lstat>>;
    try {
      st = await lstat(full);
    } catch {
      fail("materialize-missing", `Payload source vanished at '${rel}'`);
    }
    if (st.isSymbolicLink()) {
      // Dereference: never emit a link. Realpath must stay inside stagedDir.
      let target: string;
      try {
        target = await realpath(full);
      } catch {
        fail("materialize-link", `Unresolvable link at '${rel}'`);
      }
      if (outsideDir(stagedDir, target)) {
        fail("materialize-escape", `Link escapes staging at '${rel}'`);
      }
      let tst: Awaited<ReturnType<typeof lstat>>;
      try {
        tst = await lstat(target);
      } catch {
        fail("materialize-missing", `Link target missing at '${rel}'`);
      }
      if (tst.isDirectory()) {
        await copyRealTree(target, stagedDir, rel, out, budget, seen);
      } else if (tst.isFile()) {
        if (tst.size > MAX_MATERIALIZED_BYTES) {
          fail("materialize-oversize", `File too large at '${rel}'`);
        }
        const bytes = new Uint8Array(await readFile(target));
        budget.bytes += bytes.length;
        if (budget.bytes > MAX_MATERIALIZED_BYTES) {
          fail("materialize-oversize", "Materialized closure exceeds the size bound");
        }
        seen.add(rel);
        out.push({ relative: rel, bytes });
        if (out.length > MAX_MATERIALIZED_FILES) {
          fail("materialize-oversize", "Materialized closure has too many files");
        }
      } else {
        fail("materialize-entry", `Non-regular link target at '${rel}'`);
      }
      continue;
    }
    if (st.isDirectory()) {
      await copyRealTree(full, stagedDir, rel, out, budget, seen);
      continue;
    }
    if (st.isFile()) {
      if (st.size > MAX_MATERIALIZED_BYTES) {
        fail("materialize-oversize", `File too large at '${rel}'`);
      }
      const bytes = new Uint8Array(await readFile(full));
      budget.bytes += bytes.length;
      if (budget.bytes > MAX_MATERIALIZED_BYTES) {
        fail("materialize-oversize", "Materialized closure exceeds the size bound");
      }
      seen.add(rel);
      out.push({ relative: rel, bytes });
      if (out.length > MAX_MATERIALIZED_FILES) {
        fail("materialize-oversize", "Materialized closure has too many files");
      }
      continue;
    }
    fail("materialize-entry", `Non-regular entry at '${rel}'`);
  }
}

/**
 * Materialize the production closure as symlink-free real files.
 * Throws ProductUpdateFault fail-closed on drift, escape, dev leakage,
 * traversal, oversize, or unpinned versions.
 */
export async function materializeProductionDeps(
  options: MaterializeOptions,
): Promise<MaterializeResult> {
  // Canonicalize the staging root FIRST: temp dirs routinely contain
  // non-canonical segments (Windows 8.3 short names like `RUNNER~1`,
  // macOS `/var` → `/private/var` symlinks). Every link target below is
  // resolved via realpath (canonical), so comparing against a non-canonical
  // root miscomputes `path.relative` as `..` and false-positives the escape
  // guard — exactly the Windows/macOS CI failure, while local machines with
  // already-canonical temp paths stayed green.
  let stagedDir: string;
  try {
    stagedDir = await realpath(path.resolve(options.stagedDir));
  } catch {
    stagedDir = path.resolve(options.stagedDir);
  }
  const lockfileText = options.lockfileText;
  if (lockfileText.length === 0 || lockfileText.length > MAX_LOCKFILE_BYTES) {
    fail("materialize-lockfile", "Lockfile text missing or oversized");
  }
  const topMap = parseImporterProdDeps(lockfileText);
  const allowed = parseAllowedPackages(lockfileText);
  if (allowed.size === 0) {
    fail("materialize-lockfile", "No lockfile packages found");
  }
  const extra = options.extraTopNames ?? [];
  for (const name of extra) {
    if (!topMap.has(name)) topMap.set(name, "");
  }
  const topRoots = [
    path.join(stagedDir, "node_modules"),
    path.join(stagedDir, "packages", "desktop", "node_modules"),
    path.join(stagedDir, "packages", "local-tools", "node_modules"),
  ];
  const storeRoot = path.join(stagedDir, "node_modules", ".pnpm");
  const topSt = await lstat(topRoots[0] as string).catch(() => null);
  if (!topSt?.isDirectory() || topSt.isSymbolicLink()) {
    fail("materialize-layout", "Staging node_modules missing; run frozen install first");
  }
  const out: MaterializedFile[] = [];
  const budget = { bytes: 0 };
  const seen = new Set<string>();
  const visitedReal = new Set<string>();
  const queue: string[] = [];
  const topNames = [...topMap.keys()].sort();
  const excluded: string[] = [];
  let packageCount = 0;

  // For each top-level prod name, resolve junction -> real store dir, verify,
  // then copy both the store subtree (preserving .pnpm isolation as real
  // dirs) and the top-level real copy.
  for (const name of topNames) {
    const expectedBare = topMap.get(name) ?? "";
    // pnpm workspaces: root importer uses stagedDir/node_modules, but
    // packages/desktop and packages/local-tools prod deps live in their own
    // node_modules (junctions to the shared root store). Try each root.
    let topPath: string | null = null;
    let tst: Awaited<ReturnType<typeof lstat>> | null = null;
    for (const root of topRoots) {
      const candidate = path.join(root, ...name.split("/"));
      const st = await lstat(candidate).catch(() => null);
      if (st) {
        topPath = candidate;
        tst = st;
        break;
      }
    }
    if (!topPath || !tst) {
      // Optional/platform dep may be absent: record exclusion, do not fail.
      // Strictness comes from required entries (SLOT_ENTRY_REL + CLI entry)
      // checked by the caller; here we only materialize what frozen install
      // actually placed.
      excluded.push(name);
      continue;
    }
    let realTop = topPath;
    if (tst.isSymbolicLink()) {
      try {
        realTop = await realpath(topPath);
      } catch {
        fail("materialize-link", `Unresolvable top-level link for '${name}'`);
      }
      if (outsideDir(stagedDir, realTop)) {
        fail("materialize-escape", `Top-level link escapes staging for '${name}'`);
      }
      // Workspace first-party links resolve outside .pnpm into packages/*:
      // skip here (allowlist already carries them), record provenance.
      if (outsideDir(storeRoot, realTop)) {
        // Realpath inside stagedDir but outside store: must be first-party.
        // Verify it looks like a workspace package, else fail.
        const pkgFile = path.join(realTop, "package.json");
        let pkgName = "";
        try {
          const raw = JSON.parse(await readFile(pkgFile, "utf8")) as { name?: unknown };
          pkgName = typeof raw.name === "string" ? raw.name : "";
        } catch {
          fail("materialize-workspace", `Unreadable workspace target for '${name}'`);
        }
        if (pkgName !== name) {
          fail("materialize-escape", `Workspace link identity drift for '${name}'`);
        }
        excluded.push(`${name} (workspace first-party)`);
        continue;
      }
    } else if (!tst.isDirectory()) {
      fail("materialize-layout", `Top-level entry not a directory for '${name}'`);
    } else {
      // Real directory (hoisted layout): use directly.
      realTop = topPath;
    }
    // Verify package.json identity + lockfile pin + dev deny.
    let pkg: { name?: unknown; version?: unknown };
    try {
      const raw = await readFile(path.join(realTop, "package.json"), "utf8");
      if (raw.length > 256 * 1024) fail("materialize-package", `Oversize manifest for '${name}'`);
      pkg = JSON.parse(raw.slice(0, 262144)) as { name?: unknown; version?: unknown };
    } catch (error) {
      if (error instanceof ProductUpdateFault) throw error;
      fail("materialize-package", `Unreadable manifest for '${name}'`);
    }
    if (pkg.name !== name) {
      fail("materialize-drift", `Name drift for '${name}'`);
    }
    if (typeof pkg.version !== "string" || !/^\d+\.\d+\.\d+/.test(pkg.version)) {
      fail("materialize-drift", `Version drift for '${name}'`);
    }
    const bare = pkg.version as string;
    if (expectedBare !== "" && bare !== expectedBare) {
      fail("materialize-drift", `Top-level version drift for '${name}'`);
    }
    if (DEV_EXACT_DENY.has(`${name}@${bare}`)) {
      fail("materialize-dev", `Dev package in production closure: '${name}@${bare}'`);
    }
    if (!allowed.has(`${name}@${bare}`)) {
      fail("materialize-unpinned", `Package not pinned by lockfile: '${name}@${bare}'`);
    }
    // Copy store subtree as real dirs under node_modules/.pnpm/... when the
    // real path lives under the store (isolated layout). Derive the store
    // relative prefix for output.
    if (!outsideDir(storeRoot, realTop)) {
      // Find the store top dir (first segment) to copy whole isolated unit.
      // realTop is .../.pnpm/<storeDir>/node_modules/<pkg...>; copy the
      // <storeDir> unit once.
      const storeRel = path.relative(storeRoot, realTop);
      const segs = storeRel.split(path.sep);
      // Locate "node_modules" segment: unit is everything before it + pkg path.
      const nmIdx = segs.indexOf("node_modules");
      const unitRel = nmIdx > 0 ? segs.slice(0, nmIdx).join("/") : (segs[0] ?? "");
      const unitReal = path.join(storeRoot, ...unitRel.split("/"));
      const unitOutPrefix = `node_modules/.pnpm/${unitRel}`;
      const unitKey = unitReal.toLowerCase();
      if (!visitedReal.has(unitKey)) {
        visitedReal.add(unitKey);
        await copyRealTree(unitReal, stagedDir, unitOutPrefix, out, budget, seen);
        packageCount += 1;
        queue.push(unitReal);
      }
      // Also emit the top-level real copy (Node resolves top-level first).
      const topOutPrefix = `node_modules/${name}`;
      if (!seen.has(`${topOutPrefix}/package.json`)) {
        await copyRealTree(realTop, stagedDir, topOutPrefix, out, budget, seen);
      }
    } else {
      // Hoisted real dir: copy directly.
      const topOutPrefix = `node_modules/${name}`;
      await copyRealTree(realTop, stagedDir, topOutPrefix, out, budget, seen);
      packageCount += 1;
    }
    // Transitive deps are enqueued via queue (BFS over store units below);
    // nothing more to do here for this top-level package.
  }
  const followDepLink = async (linkPath: string, display: string): Promise<void> => {
    const lst = await lstat(linkPath).catch(() => null);
    if (!lst?.isSymbolicLink()) return;
    let realDep: string;
    try {
      realDep = await realpath(linkPath);
    } catch {
      fail("materialize-link", `Unresolvable transitive link for '${display}'`);
    }
    if (outsideDir(stagedDir, realDep)) {
      fail("materialize-escape", `Transitive link escapes staging at '${display}'`);
    }
    if (outsideDir(storeRoot, realDep)) return;
    const depStoreRel = path.relative(storeRoot, realDep);
    const depSegs = depStoreRel.split(path.sep);
    const depNmIdx = depSegs.indexOf("node_modules");
    const depUnit = depNmIdx > 0 ? depSegs.slice(0, depNmIdx).join("/") : (depSegs[0] ?? "");
    const depReal = path.join(storeRoot, ...depUnit.split("/"));
    const depKey = depReal.toLowerCase();
    if (visitedReal.has(depKey)) return;
    visitedReal.add(depKey);
    const depPkgDir = path.join(
      depReal,
      "node_modules",
      ...depStoreRel.split(path.sep).slice(depNmIdx >= 0 ? depNmIdx + 1 : 1),
    );
    let depManifest: { name?: unknown; version?: unknown } | null = null;
    try {
      const rawDep = await readFile(path.join(depPkgDir, "package.json"), "utf8");
      depManifest = JSON.parse(rawDep.slice(0, 262144)) as {
        name?: unknown;
        version?: unknown;
      };
    } catch {
      try {
        const rawAlt = await readFile(path.join(depReal, "package.json"), "utf8");
        depManifest = JSON.parse(rawAlt.slice(0, 262144)) as {
          name?: unknown;
          version?: unknown;
        };
      } catch {
        fail("materialize-package", `Unreadable transitive manifest near '${display}'`);
      }
    }
    if (
      depManifest &&
      typeof depManifest.name === "string" &&
      typeof depManifest.version === "string"
    ) {
      const depBare = depManifest.version as string;
      if (DEV_EXACT_DENY.has(`${depManifest.name}@${depBare}`)) {
        fail("materialize-dev", `Dev package in closure: '${depManifest.name}@${depBare}'`);
      }
      if (!allowed.has(`${depManifest.name}@${depBare}`)) {
        fail("materialize-unpinned", `Transitive not pinned: '${depManifest.name}@${depBare}'`);
      }
    }
    await copyRealTree(depReal, stagedDir, `node_modules/.pnpm/${depUnit}`, out, budget, seen);
    packageCount += 1;
    queue.push(depReal);
  };
  const processUnitDeps = async (unitReal: string): Promise<void> => {
    const unitNm = path.join(unitReal, "node_modules");
    const unitSt = await lstat(unitNm).catch(() => null);
    if (!unitSt?.isDirectory() || unitSt.isSymbolicLink()) return;
    const entries = (await readdir(unitNm)).sort();
    for (const entry of entries) {
      if (entry === "" || entry === "." || entry === "..") continue;
      const entryPath = path.join(unitNm, entry);
      const est = await lstat(entryPath).catch(() => null);
      if (!est) continue;
      if (est.isDirectory() && !est.isSymbolicLink() && entry.startsWith("@")) {
        const scoped = (await readdir(entryPath)).sort();
        for (const sub of scoped) {
          if (sub === "" || sub === "." || sub === "..") continue;
          await followDepLink(path.join(entryPath, sub), `${entry}/${sub}`);
        }
        continue;
      }
      await followDepLink(entryPath, entry);
    }
  };
  while (queue.length > 0) {
    const unit = queue.shift() as string;
    await processUnitDeps(unit);
  }
  // Deterministic ordering for digest stability.
  out.sort((a, b) => (a.relative < b.relative ? -1 : a.relative > b.relative ? 1 : 0));
  // Provenance record (redacted: no secrets, no absolute paths).
  const provenance = JSON.stringify({
    lockfile: lockfileDigestOf(lockfileText),
    os: options.os ?? process.platform,
    arch: options.arch ?? process.arch,
    packages: packageCount,
    files: out.length,
    top: topNames,
    excluded,
  });
  const provBytes = new TextEncoder().encode(provenance);
  budget.bytes += provBytes.length;
  if (budget.bytes > MAX_MATERIALIZED_BYTES) {
    fail("materialize-oversize", "Materialized closure exceeds the size bound");
  }
  out.push({ relative: "node_modules/.ackit-material.json", bytes: provBytes });
  if (out.length > MAX_MATERIALIZED_FILES + 1) {
    fail("materialize-oversize", "Materialized closure has too many files");
  }
  return {
    files: out,
    packages: packageCount,
    topNames,
    excluded,
    lockfileDigest: lockfileDigestOf(lockfileText),
  };
}
