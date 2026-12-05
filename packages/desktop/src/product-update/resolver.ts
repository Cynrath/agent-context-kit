/**
 * Pure channel resolution for the shared product updater (TASK-0128).
 *
 * No network, no filesystem, no clock: callers supply observed release
 * metadata and the current identity; the resolver selects the exact
 * candidate or returns an explanatory NO-GO. Distribution fetchers
 * (TASK-0129) and the CLI/panel (TASK-0130) share these rules.
 */

import { compareSemver, isPreviewTag, isStableTag, parseSemver } from "./semver.js";
import type { ChannelResolution, ProductCandidate, ProductChannel } from "./types.js";

const SHA40 = /^[a-f0-9]{40}$/;

function validCandidateShape(c: ProductCandidate): string | null {
  if (parseSemver(c.version) === null) return `unparsable version '${c.version}'`;
  if (c.tag.length === 0 || c.tag.length > 128) return "tag missing or oversized";
  if (!SHA40.test(c.commit)) return "commit is not an exact 40-hex SHA";
  if (c.os.length === 0 || c.arch.length === 0) return "platform identity missing";
  return null;
}

/**
 * Legacy tags that must never resolve on any channel: frozen pre-release
 * lines and anything that is not an exact `vX.Y.Z[-prerelease]` tag.
 */
export function excludedLegacyTag(tag: string): boolean {
  if (tag === "v1.0.0-rc.1") return true;
  if (/^v0\.[01]\./.test(tag)) return true;
  return !isStableTag(tag) && !isPreviewTag(tag);
}

function noGo(code: string, reason: string): ChannelResolution {
  return { ok: false, code, reason };
}

/** Current identity for downgrade comparison. */
export interface CurrentIdentity {
  version: string;
  commit: string;
}

/**
 * Explicit downgrade: the candidate's SemVer precedence is strictly below
 * the current version. A different commit on the same SemVer is a lateral
 * move (still an update), never a downgrade.
 */
export function isDowngradeVersion(current: CurrentIdentity, next: ProductCandidate): boolean {
  const cmp = compareSemver(current.version, next.version);
  if (cmp === null) return false;
  return cmp > 0;
}

/**
 * Resolve the best candidate for `channel` from observed releases.
 * `current` enables explicit downgrade flagging. Returns NO-GO (never
 * throws) when nothing suitable exists or identity checks fail.
 */
export function resolveChannelCandidate(
  channel: ProductChannel,
  observed: readonly ProductCandidate[],
  current: CurrentIdentity | null,
  platform: { os: string; arch: string },
): ChannelResolution {
  if (channel === "development") {
    return noGo(
      "development-needs-sha",
      "Development channel resolves from an exact commit SHA, not release metadata; supply the branch and pinned SHA",
    );
  }
  const viable: ProductCandidate[] = [];
  for (const c of observed) {
    const shape = validCandidateShape(c);
    if (shape !== null) continue;
    if (c.draft) continue;
    if (c.os !== platform.os || c.arch !== platform.arch) continue;
    if (excludedLegacyTag(c.tag)) continue;
    if (channel === "stable") {
      if (c.prerelease) continue;
      if (!isStableTag(c.tag)) continue;
      // Tag, version, and commit must agree: the tag core equals the
      // version and the commit is pinned (exact SHA enforced by shape).
      if (`v${c.version}` !== c.tag) continue;
    } else {
      if (!c.prerelease) continue;
      if (!isPreviewTag(c.tag)) continue;
      if (`v${c.version}` !== c.tag) continue;
    }
    viable.push(c);
  }
  if (viable.length === 0) {
    return channel === "stable"
      ? noGo(
          "no-stable-artifact",
          "No suitable stable artifact: need a published non-draft vX.Y.Z release with a matching platform artifact and aligned package/commit identity",
        )
      : noGo(
          "no-preview-artifact",
          "No suitable preview artifact on this channel; the channel is not switched silently",
        );
  }
  viable.sort(
    (a, b) => (compareSemver(a.version, b.version) ?? 0) * -1 || (a.commit < b.commit ? 1 : -1),
  );
  const best = viable[0];
  if (!best) return noGo("no-preview-artifact", "No suitable artifact");
  return {
    ok: true,
    candidate: best,
    downgrade: current ? isDowngradeVersion(current, best) : false,
  };
}

/**
 * Development-channel resolution: a branch plus an exact SHA observed from
 * the canonical repository. Any deviation is a NO-GO with a reason.
 */
export function resolveDevelopmentCandidate(input: {
  branch: string;
  sha: string;
  version: string;
  os: string;
  arch: string;
  canonicalOrigin: boolean;
  ciStatus: "success" | "failure" | "queued" | "unknown" | "missing";
}): ChannelResolution {
  if (!input.canonicalOrigin) {
    return noGo(
      "development-origin-refused",
      "Development builds accept only the canonical repository origin; arbitrary repos/URLs are refused",
    );
  }
  if (
    input.branch.length === 0 ||
    input.branch.length > 128 ||
    /[~^:?*\\[\s$`'";&|<>]/.test(input.branch)
  ) {
    return noGo("development-branch-invalid", "Development branch ref is missing or unsafe");
  }
  if (!SHA40.test(input.sha)) {
    return noGo(
      "development-sha-invalid",
      "Development requires an exact immutable 40-hex commit SHA",
    );
  }
  if (parseSemver(input.version) === null) {
    return noGo("development-version-invalid", "Development version is not valid SemVer");
  }
  if (input.ciStatus !== "success") {
    return noGo(
      "development-ci-not-green",
      `Development auto-apply deferred: exact-SHA CI status is '${input.ciStatus}', not 'success'`,
    );
  }
  return {
    ok: true,
    candidate: {
      channel: "development",
      version: input.version,
      tag: "",
      commit: input.sha,
      draft: false,
      prerelease: false,
      os: input.os,
      arch: input.arch,
    },
    downgrade: false,
  };
}
