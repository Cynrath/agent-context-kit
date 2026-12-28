import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, promises as fsp } from "node:fs";
import path from "node:path";
import { getPackageIdentity } from "../../shared/version.js";
import type { RepositoryRoot } from "../filesystem/root.js";
import type { ScanDiagnostic } from "../scanner/types.js";

export const CACHE_DIR_RELATIVE = ".ackit/cache/scan";
// Bumped 2 -> 5 for TASK-0142: ACKIT003 RHS nonliteral guard + ACKIT005
// value-positioned entropy scan + prose-shape guard (word joins, bare
// identifiers, `+`/`=`-joined words) changed finding semantics; old cached
// findings must not be trusted under the new rules. Any future change to
// rule evaluate() semantics must bump this again: the cache key binds file
// content, not rule source, so stale entries would otherwise survive.
// Bumped 5 -> 6 for TASK-0143: ACKIT003 structured code-vs-data classifier
// (multi-match per line, escape/space-aware quotes, alnum key boundaries)
// + ACKIT005 credential-slot boost with structured non-credential
// suppression (GUID/SHA exact, digest label, markdown link target, generic
// file-path dirs, data-key proximity). Stale warm caches must recompute.
// Bumped 6 -> 7 for TASK-0150: ACKIT003 TS type-annotation guard
// (`credential: Type` declarations no longer fire; `= "literal"` tails still
// do). Stale warm caches must recompute.
// Bumped 7 -> 8 for TASK-0161/TASK-0166: ACKIT003 comparison/call/tally/member
// classification, anchored typed tails, quoted JSON keys with ternary-label
// exclusion, ACKIT005 result-metric handling. Stale warm caches must recompute.
// Bumped 9 -> 10 for TASK-0175: ACKIT003 structured-tally guard now also
// covers quoted tally values (`pass: "12/12 tests"`), which previously
// fired as credential assignments. Stale warm caches must recompute.
export const RULE_SCHEMA_VERSION = 10;

export interface CacheEntry {
  key: string;
  ruleSchemaVersion: number;
  engineVersion: string;
  configDigest: string;
  policyDigest: string;
  findings: unknown[];
  diagnostics?: ScanDiagnostic[];
}

/**
 * Content-addressed cache (REQ-BASE-004): mtime is never trusted; the key
 * binds content hash + rule schema version + engine version + config and
 * policy digests.
 */
export function computeCacheKey(input: {
  contentHash: string;
  configDigest: string;
  policyDigest: string;
  relativePath?: string;
}): string {
  const identity = getPackageIdentity();
  return createHash("sha256")
    .update(
      [
        input.contentHash,
        RULE_SCHEMA_VERSION,
        identity.version,
        input.configDigest,
        input.policyDigest,
        input.relativePath ?? "",
      ].join("\u0000"),
    )
    .digest("hex");
}

function cachePath(root: RepositoryRoot, key: string): string {
  return path.join(root.canonicalPath, ".ackit", "cache", "scan", `${key}.json`);
}

/**
 * Repo-relative POSIX paths of scan-cache files under version control.
 * A force-added `.ackit/cache/scan/*.json` is exactly the planted-entry
 * vector: the key already binds content plus digests, but every input is
 * public, so a tracked entry must never be trusted. `null` means git could
 * not answer (missing binary, not a repository) — also untrusted, fail
 * closed to a fresh evaluation (safe direction; cache is best-effort perf
 * only). Callers hoist this to one git call per scan; see the memoized
 * fallback below for callers that do not.
 */
export async function listRepoShippedCacheKeys(root: RepositoryRoot): Promise<Set<string> | null> {
  // TASK-0174: no local cache tree means nothing exists to distrust — skip
  // the git spawn entirely (profiled at ~0.1s on the changed-scan path).
  // Outcomes are equivalent: shipped entries cannot exist under a missing
  // directory, and cacheGet already fails closed on unreadable entries.
  if (!existsSync(path.join(root.canonicalPath, ".ackit", "cache", "scan"))) {
    return new Set();
  }
  try {
    const { execFileSync: run } = await import("node:child_process");
    const output = run(
      "git",
      ["-C", root.canonicalPath, "ls-files", "-z", "--", ".ackit/cache/scan/"],
      { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
    ) as string;
    return new Set(
      output
        .split("\0")
        .filter((entry) => entry.length > 0)
        .map((entry) => path.normalize(entry).split("\\").join("/")),
    );
  } catch {
    return null;
  }
}

/**
 * Memoized fallback for callers that do not hoist the per-scan check
 * (one git call per root per process). A mid-process commit of a cache
 * file stays trusted until restart — accepted residual: short-lived scan
 * processes re-resolve every run, and the entry still faces digest,
 * version, schema, and fingerprint validation in `cacheGet` and the
 * pipeline hot path.
 */
const trackedCacheFiles = new Map<string, Set<string> | null>();

function listTrackedCacheFiles(canonicalPath: string): Set<string> | null {
  const memoized = trackedCacheFiles.get(canonicalPath);
  if (memoized !== undefined) return memoized;
  // Same TASK-0174 guard as the hoisted path: absent cache tree, nothing
  // to distrust (entries cannot be read from a missing directory anyway).
  if (!existsSync(path.join(canonicalPath, ".ackit", "cache", "scan"))) {
    const empty = new Set<string>();
    trackedCacheFiles.set(canonicalPath, empty);
    return empty;
  }
  let result: Set<string> | null;
  try {
    const output = execFileSync(
      "git",
      ["-C", canonicalPath, "ls-files", "-z", "--", ".ackit/cache/scan/"],
      { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
    );
    result = new Set(
      output
        .split("\0")
        .filter((entry) => entry.length > 0)
        .map((entry) => path.normalize(entry).split("\\").join("/")),
    );
  } catch {
    result = null;
  }
  trackedCacheFiles.set(canonicalPath, result);
  return result;
}

export async function cacheGet(
  root: RepositoryRoot,
  key: string,
  expected: { configDigest: string; policyDigest: string },
  repoShippedKeys?: ReadonlySet<string> | null,
): Promise<CacheEntry | null> {
  try {
    const raw = await fsp.readFile(cachePath(root, key), "utf8");
    const parsed = JSON.parse(raw) as CacheEntry;
    if (parsed.ruleSchemaVersion !== RULE_SCHEMA_VERSION) return null;
    if (parsed.key !== key) return null;
    // Never trust repo-stored bytes: the key already binds content plus
    // digests, but a planted entry can precompute it, so re-verify the
    // bound digests and the engine version before trusting the payload.
    // Any mismatch fails closed to a fresh evaluation (safe direction).
    if (parsed.configDigest !== expected.configDigest) return null;
    if (parsed.policyDigest !== expected.policyDigest) return null;
    if (parsed.engineVersion !== getPackageIdentity().version) return null;
    if (!Array.isArray(parsed.findings)) return null;
    // A repo-shipped (git-tracked) cache file is untrusted by construction:
    // every key input is public, so the author can precompute any key.
    // Only untracked local results from this machine's own scans are trusted.
    // Callers hoist one git call per scan via listRepoShippedCacheKeys;
    // otherwise fall back to the memoized per-root check (fail closed when
    // git cannot answer).
    const shipped =
      repoShippedKeys !== undefined ? repoShippedKeys : listTrackedCacheFiles(root.canonicalPath);
    if (shipped === null || shipped.has(`.ackit/cache/scan/${key}.json`)) return null;
    return parsed;
  } catch {
    return null;
  }
}

export async function cacheSet(root: RepositoryRoot, entry: CacheEntry): Promise<void> {
  const file = cachePath(root, entry.key);
  await fsp.mkdir(path.dirname(file), { recursive: true });
  await fsp.writeFile(file, `${JSON.stringify(entry, null, 2)}\n`, "utf8");
}

/**
 * `ackit cache clean`: removes ONLY the ACKit cache subtree. Callers prove
 * scope with fs snapshots in tests (REQ-GOV-008 adjacency).
 */
export async function cleanCache(root: RepositoryRoot): Promise<{ removedBytes: number }> {
  const cacheDir = path.join(root.canonicalPath, ".ackit", "cache");
  let removedBytes = 0;
  const measure = async (dir: string): Promise<number> => {
    let total = 0;
    try {
      for (const entry of await fsp.readdir(dir, { withFileTypes: true })) {
        const absolute = path.join(dir, entry.name);
        if (entry.isDirectory()) total += await measure(absolute);
        else total += (await fsp.stat(absolute)).size;
      }
    } catch {
      return 0;
    }
    return total;
  };
  removedBytes = await measure(cacheDir);
  try {
    await fsp.rm(cacheDir, { recursive: true, force: true });
  } catch {
    // Already absent — cleaning to the same state is success.
  }
  return { removedBytes };
}
