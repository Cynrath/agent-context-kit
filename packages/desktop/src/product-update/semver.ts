/**
 * Minimal numeric SemVer comparison for channel resolution (TASK-0128).
 *
 * Only the `X.Y.Z` core plus optional `-prerelease` suffix are supported;
 * anything else is rejected as non-resolvable. Ordering:
 * - numeric core comparison (`0.10.0` > `0.9.0`);
 * - a version without prerelease outranks the same core with one;
 * - prerelease identifiers compare numerically when both numeric,
 *   numerically < alphanumerically, otherwise lexically (ASCII).
 */

export interface ParsedVersion {
  readonly major: number;
  readonly minor: number;
  readonly patch: number;
  /** Null for stable versions; identifiers for pre-releases. */
  readonly prerelease: readonly string[] | null;
}

const CORE = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/;

function isSafeIntText(text: string): boolean {
  return /^(0|[1-9][0-9]*)$/.test(text) && text.length <= 15;
}

export function parseSemver(version: string): ParsedVersion | null {
  if (typeof version !== "string" || version.length === 0 || version.length > 128) return null;
  const m = CORE.exec(version);
  if (!m?.[1] || !m[2] || !m[3]) return null;
  if (!isSafeIntText(m[1]) || !isSafeIntText(m[2]) || !isSafeIntText(m[3])) return null;
  const major = Number(m[1]);
  const minor = Number(m[2]);
  const patch = Number(m[3]);
  if (
    !Number.isSafeInteger(major) ||
    !Number.isSafeInteger(minor) ||
    !Number.isSafeInteger(patch)
  ) {
    return null;
  }
  const pre = m[4];
  if (pre === undefined) return { major, minor, patch, prerelease: null };
  const ids = pre.split(".");
  if (ids.length === 0 || ids.some((id) => id.length === 0 || id.length > 32)) return null;
  if (ids.some((id) => !/^[0-9A-Za-z-]+$/.test(id))) return null;
  return { major, minor, patch, prerelease: ids };
}

function compareIdentifiers(a: string, b: string): number {
  const aNum = isSafeIntText(a) ? Number(a) : null;
  const bNum = isSafeIntText(b) ? Number(b) : null;
  if (aNum !== null && bNum !== null) return aNum < bNum ? -1 : aNum > bNum ? 1 : 0;
  if (aNum !== null) return -1;
  if (bNum !== null) return 1;
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Compare two valid SemVer strings. Returns negative / zero / positive.
 * Returns null when either side is not a supported SemVer.
 */
export function compareSemver(a: string, b: string): number | null {
  const left = parseSemver(a);
  const right = parseSemver(b);
  if (!left || !right) return null;
  if (left.major !== right.major) return left.major < right.major ? -1 : 1;
  if (left.minor !== right.minor) return left.minor < right.minor ? -1 : 1;
  if (left.patch !== right.patch) return left.patch < right.patch ? -1 : 1;
  if (left.prerelease === null && right.prerelease === null) return 0;
  if (left.prerelease === null) return 1;
  if (right.prerelease === null) return -1;
  const len = Math.max(left.prerelease.length, right.prerelease.length);
  for (let i = 0; i < len; i++) {
    const l = left.prerelease[i];
    const r = right.prerelease[i];
    if (l === undefined) return -1;
    if (r === undefined) return 1;
    const c = compareIdentifiers(l, r);
    if (c !== 0) return c;
  }
  return 0;
}

/** True for exact `vX.Y.Z` tags (no prerelease suffix). */
export function isStableTag(tag: string): boolean {
  if (!tag.startsWith("v") || tag.length > 64) return false;
  const parsed = parseSemver(tag.slice(1));
  return parsed !== null && parsed.prerelease === null;
}

/** True for exact `vX.Y.Z-<alpha|beta|rc...>` tags. */
export function isPreviewTag(tag: string): boolean {
  if (!tag.startsWith("v") || tag.length > 128) return false;
  const parsed = parseSemver(tag.slice(1));
  if (!parsed || parsed.prerelease === null || parsed.prerelease.length === 0) return false;
  const first = parsed.prerelease[0] ?? "";
  return first === "alpha" || first === "beta" || first === "rc";
}
