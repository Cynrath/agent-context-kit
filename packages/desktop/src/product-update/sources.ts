/**
 * Distribution sources for the shared product updater (TASK-0129, ADR-0039).
 *
 * Reads release metadata and artifact bytes through an injected
 * {@link ReleaseTransport} (fake in tests, real HTTPS in production).
 * The real transport is the single narrow network exception for the
 * updater: canonical GitHub API + release-asset hosts and the trusted npm
 * registry, redirect/host allowlist, TLS validation, bounded timeout/size,
 * no ambient credentials (no Authorization header is ever sent), and
 * redacted errors (query strings such as signed-URL tokens never logged).
 */

import { request as httpsRequest } from "node:https";
import { MAX_ARTIFACT_BYTES } from "./verify.js";

/** Minimal structural types so this module never imports `node:http`. */
interface HttpsRequestOptions {
  headers?: Record<string, string>;
  timeout?: number;
}
interface IncomingStream {
  statusCode?: number;
  headers: Record<string, string | string[] | undefined>;
  on(event: "data", listener: (chunk: Buffer) => void): void;
  on(event: "end", listener: () => void): void;
  on(event: "error", listener: (error: Error) => void): void;
  destroy(error?: Error): void;
}

import { ProductUpdateFault } from "./types.js";

/** Release metadata as observed from the canonical GitHub API (or fixtures). */
export interface ObservedAsset {
  name: string;
  os: string;
  arch: string;
  size: number;
  url: string;
}

export interface ObservedRelease {
  tag: string;
  draft: boolean;
  prerelease: boolean;
  /** Exact SHA the tag resolves to (empty when unknown). */
  commit: string;
  assets: ObservedAsset[];
  /** Plain-text release notes (rendered as text only, never HTML). */
  notes: string;
  publishedAt: string;
}

export type CiStatus = "success" | "failure" | "queued" | "unknown" | "missing";

export interface ReleaseTransport {
  listReleases(): Promise<ObservedRelease[]>;
  /** Resolve an exact tag to its immutable commit SHA (null when unknown). */
  resolveTagCommit(tag: string): Promise<string | null>;
  fetchBytes(url: string): Promise<Uint8Array>;
  fetchNpmVersion(): Promise<string | null>;
  checkCi(sha: string): Promise<{ status: CiStatus; rateLimited: boolean }>;
}

/** Hosts the updater may contact; redirects outside this set are refused. */
export const UPDATER_HOST_ALLOWLIST = [
  "api.github.com",
  "objects.githubusercontent.com",
  "registry.npmjs.org",
] as const;

const GITHUB_OWNER = "Cynrath";
const GITHUB_REPO = "agent-context-kit";
const NPM_PACKAGE = "@cynrath/agent-context-kit";
const USER_AGENT = "ackit-updater (explicit-user-check)";
const MAX_REDIRECTS = 3;
export const RELEASE_LIST_LIMIT = 1024 * 1024;
export const RELEASE_TIMEOUT_MS = 15000;

function fail(code: string, message: string): never {
  throw new ProductUpdateFault(code, message);
}

function hostOf(url: string): string {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    fail("source-url", "Distribution URL is not a valid HTTPS URL");
  }
  if (parsed.protocol !== "https:") fail("source-url", "Distribution URL must be HTTPS");
  return parsed.hostname.toLowerCase();
}

function assertAllowedHost(url: string): void {
  const host = hostOf(url);
  if (!(UPDATER_HOST_ALLOWLIST as readonly string[]).includes(host)) {
    fail("source-host", `Distribution host '${host}' is outside the updater allowlist`);
  }
}

/** Strip query strings (signed-URL tokens) before any error/log surface. */
export function redactUrl(url: string): string {
  const cut = url.indexOf("?");
  return (cut === -1 ? url : url.slice(0, cut)).slice(0, 256);
}

function readBounded(res: IncomingStream, limit: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    res.on("data", (chunk: Buffer) => {
      total += chunk.length;
      if (total > limit) {
        res.destroy();
        reject(new ProductUpdateFault("source-oversize", "Remote response exceeds the size bound"));
        return;
      }
      chunks.push(chunk);
    });
    res.on("end", () => resolve(Buffer.concat(chunks)));
    res.on("error", (error: Error) => reject(error));
  });
}

function getOnce(
  url: string,
  timeoutMs: number,
  limit: number,
): Promise<{
  status: number;
  headers: Record<string, string | string[] | undefined>;
  body: Buffer;
}> {
  assertAllowedHost(url);
  return new Promise((resolve, reject) => {
    const args: HttpsRequestOptions = {
      headers: { "User-Agent": USER_AGENT, Accept: "application/vnd.github+json" },
      timeout: timeoutMs,
    };
    const req = httpsRequest(url, args, (res) => {
      void readBounded(res, limit).then(
        (body) =>
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers as Record<string, string | string[] | undefined>,
            body,
          }),
        (error: unknown) => reject(error instanceof Error ? error : new Error(String(error))),
      );
    });
    req.on("timeout", () => {
      req.destroy(
        new ProductUpdateFault(
          "source-timeout",
          `Distribution request timed out: ${redactUrl(url)}`,
        ),
      );
    });
    req.on("error", (error: unknown) => {
      if (error instanceof ProductUpdateFault) {
        reject(error);
        return;
      }
      reject(
        new ProductUpdateFault("source-network", `Distribution request failed: ${redactUrl(url)}`),
      );
    });
    req.end();
  });
}

async function get(
  url: string,
  timeoutMs: number,
  limit: number,
): Promise<{ status: number; body: Buffer; rateLimited: boolean }> {
  let current = url;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const res = await getOnce(current, timeoutMs, limit);
    if (res.status === 429) return { status: 429, body: res.body, rateLimited: true };
    if (res.status >= 300 && res.status < 400) {
      const location = res.headers["location"];
      const next = Array.isArray(location) ? location[0] : location;
      if (typeof next !== "string" || next === "") {
        fail("source-redirect", `Redirect without location: ${redactUrl(current)}`);
      }
      assertAllowedHost(next as string);
      current = next as string;
      continue;
    }
    return { status: res.status, body: res.body, rateLimited: false };
  }
  fail("source-redirect", "Too many distribution redirects");
}

/**
 * Real network transport. Used only by explicit updater operations
 * (`check`/`apply`/development resolve); every other command path stays
 * offline. No credentials are attached; 429 is surfaced, never retried here.
 */
export function createGitHubTransport(options?: { timeoutMs?: number }): ReleaseTransport {
  const timeoutMs = options?.timeoutMs ?? RELEASE_TIMEOUT_MS;
  const api = `https://api.github.com/repos/${GITHUB_OWNER}/${GITHUB_REPO}`;
  return {
    async listReleases(): Promise<ObservedRelease[]> {
      const res = await get(`${api}/releases?per_page=50`, timeoutMs, RELEASE_LIST_LIMIT);
      if (res.rateLimited)
        fail("source-rate-limited", "Release listing hit GitHub rate limits; retry manually later");
      if (res.status !== 200) {
        fail("source-releases", `Release listing failed with status ${res.status}`);
      }
      let parsed: unknown;
      try {
        parsed = JSON.parse(res.body.toString("utf8"));
      } catch {
        fail("source-releases", "Release listing is not valid JSON");
      }
      if (!Array.isArray(parsed))
        fail("source-releases", "Release listing has an unexpected shape");
      const out: ObservedRelease[] = [];
      for (const item of parsed.slice(0, 50)) {
        if (item === null || typeof item !== "object") continue;
        const r = item as Record<string, unknown>;
        if (typeof r["tag_name"] !== "string") continue;
        const assets: ObservedAsset[] = [];
        if (Array.isArray(r["assets"])) {
          for (const a of (r["assets"] as unknown[]).slice(0, 32)) {
            if (a === null || typeof a !== "object") continue;
            const asset = a as Record<string, unknown>;
            if (
              typeof asset["name"] !== "string" ||
              typeof asset["browser_download_url"] !== "string"
            )
              continue;
            const parsedName = parseArtifactName(asset["name"] as string);
            if (!parsedName) continue;
            assets.push({
              name: asset["name"] as string,
              os: parsedName.os,
              arch: parsedName.arch,
              size: typeof asset["size"] === "number" ? (asset["size"] as number) : 0,
              url: asset["browser_download_url"] as string,
            });
          }
        }
        out.push({
          tag: r["tag_name"] as string,
          draft: r["draft"] === true,
          prerelease: r["prerelease"] === true,
          commit: "",
          assets,
          notes: typeof r["body"] === "string" ? (r["body"] as string).slice(0, 8000) : "",
          publishedAt: typeof r["published_at"] === "string" ? (r["published_at"] as string) : "",
        });
      }
      return out;
    },
    async resolveTagCommit(tag: string): Promise<string | null> {
      if (!/^v[0-9]+\.[0-9]+\.[0-9]+(?:-[0-9A-Za-z.-]+)?$/.test(tag)) return null;
      const res = await get(
        `${api}/git/matching-refs/tags/${encodeURIComponent(tag.slice(1))}`,
        timeoutMs,
        64 * 1024,
      );
      if (res.rateLimited || res.status !== 200) return null;
      try {
        const parsed = JSON.parse(res.body.toString("utf8")) as {
          ref?: unknown;
          object?: { type?: unknown; sha?: unknown };
        }[];
        if (!Array.isArray(parsed)) return null;
        for (const item of parsed) {
          if (item?.ref !== `refs/tags/${tag.slice(1)}`) continue;
          const object = item?.object;
          if (
            object?.type === "commit" &&
            typeof object.sha === "string" &&
            /^[a-f0-9]{40}$/.test(object.sha)
          ) {
            return object.sha;
          }
          // Annotated tags need peeling; refused in v1 rather than guessed.
          return null;
        }
        return null;
      } catch {
        return null;
      }
    },
    async fetchBytes(url: string): Promise<Uint8Array> {
      const res = await get(url, timeoutMs, MAX_ARTIFACT_BYTES);
      if (res.rateLimited)
        fail("source-rate-limited", "Artifact download hit rate limits; retry manually later");
      if (res.status !== 200)
        fail("source-artifact", `Artifact download failed with status ${res.status}`);
      return new Uint8Array(res.body);
    },
    async fetchNpmVersion(): Promise<string | null> {
      const res = await get(
        `https://registry.npmjs.org/${encodeURIComponent(NPM_PACKAGE)}/latest`,
        timeoutMs,
        64 * 1024,
      );
      if (res.rateLimited || res.status !== 200) return null;
      try {
        const parsed = JSON.parse(res.body.toString("utf8")) as { version?: unknown };
        return typeof parsed.version === "string" ? parsed.version : null;
      } catch {
        return null;
      }
    },
    async checkCi(sha: string): Promise<{ status: CiStatus; rateLimited: boolean }> {
      if (!/^[a-f0-9]{40}$/.test(sha)) fail("source-sha", "CI lookup needs an exact 40-hex SHA");
      const res = await get(`${api}/commits/${sha}/check-runs?per_page=50`, timeoutMs, 256 * 1024);
      if (res.rateLimited || res.status === 429) return { status: "unknown", rateLimited: true };
      if (res.status === 404 || res.status === 422)
        return { status: "missing", rateLimited: false };
      if (res.status !== 200) return { status: "unknown", rateLimited: false };
      try {
        const parsed = JSON.parse(res.body.toString("utf8")) as {
          check_runs?: { status?: unknown; conclusion?: unknown }[];
        };
        const runs = Array.isArray(parsed.check_runs) ? parsed.check_runs : [];
        if (runs.length === 0) return { status: "missing", rateLimited: false };
        if (runs.some((r) => r.status !== "completed"))
          return { status: "queued", rateLimited: false };
        if (runs.every((r) => r.conclusion === "success" || r.conclusion === "skipped")) {
          return { status: "success", rateLimited: false };
        }
        if (runs.some((r) => r.conclusion === "failure" || r.conclusion === "timed_out")) {
          return { status: "failure", rateLimited: false };
        }
        return { status: "unknown", rateLimited: false };
      } catch {
        return { status: "unknown", rateLimited: false };
      }
    },
  };
}

/** `ackit-<version>-<os>-<arch>.tar.gz` filename convention (v1 artifacts). */
export function parseArtifactName(
  name: string,
): { version: string; os: string; arch: string } | null {
  const m =
    /^ackit-([0-9]+\.[0-9]+\.[0-9]+(?:-[0-9A-Za-z.-]+)?)-([a-z0-9]+)-([a-z0-9]+)\.tar\.gz$/.exec(
      name,
    );
  if (!m?.[1] || !m[2] || !m[3]) return null;
  return { version: m[1], os: m[2], arch: m[3] };
}
