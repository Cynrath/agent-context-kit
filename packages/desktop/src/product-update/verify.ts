/**
 * Artifact identity, integrity, and archive-safety verification (TASK-0128).
 *
 * Pure functions (plus one bounded digest over caller-supplied bytes): no
 * network, no filesystem, no clock. SHA-256 over the same manifest source
 * proves integrity, never authenticity on its own — origin, HTTPS, exact
 * release/commit identity, and provenance checks stay separate duties of the
 * distribution layer (TASK-0129).
 */

import { createHash } from "node:crypto";
import { parseSemver } from "./semver.js";
import type { UpdateManifest } from "./types.js";
import { isProductChannel, ProductUpdateFault } from "./types.js";

/** Refuse artifacts larger than 512 MiB before any staging. */
export const MAX_ARTIFACT_BYTES = 512 * 1024 * 1024;
/** Refuse manifests larger than 64 KiB. */
export const MAX_MANIFEST_BYTES = 64 * 1024;

const SHA40 = /^[a-f0-9]{40}$/;
const SHA256 = /^[a-f0-9]{64}$/;
const SAFE_COMPONENT = /^[0-9A-Za-z][0-9A-Za-z.+-]*$/;

function fail(code: string, message: string): never {
  throw new ProductUpdateFault(code, message);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/**
 * Validate an offline-imported or fetched manifest. Returns the typed
 * manifest or throws `ProductUpdateFault` with a redacted reason.
 */
export function validateManifest(input: unknown): UpdateManifest {
  if (!isRecord(input)) fail("manifest-not-object", "Update manifest must be a JSON object");
  const v = input as Record<string, unknown>;
  if (v["schemaVersion"] !== 1)
    fail("manifest-schema-unsupported", "Unsupported manifest schema version");
  if (v["product"] !== "agent-context-kit")
    fail("manifest-product", "Manifest product identity mismatch");
  if (typeof v["version"] !== "string" || parseSemver(v["version"]) === null) {
    fail("manifest-version", "Manifest version is not valid SemVer");
  }
  if (typeof v["commit"] !== "string" || !SHA40.test(v["commit"])) {
    fail("manifest-commit", "Manifest commit is not an exact 40-hex SHA");
  }
  if (typeof v["tag"] !== "string" || v["tag"].length === 0 || v["tag"].length > 128) {
    fail("manifest-tag", "Manifest tag is missing or oversized");
  }
  if (!isProductChannel(v["channel"])) fail("manifest-channel", "Manifest channel is invalid");
  for (const field of ["os", "arch", "minimumRuntime"] as const) {
    if (typeof v[field] !== "string" || (v[field] as string).length === 0) {
      fail("manifest-platform", `Manifest field '${field}' is missing`);
    }
  }
  if (!isRecord(v["artifact"])) fail("manifest-artifact", "Manifest artifact block is missing");
  const artifact = v["artifact"] as Record<string, unknown>;
  if (typeof artifact["filename"] !== "string" || artifact["filename"].length === 0) {
    fail("manifest-artifact", "Manifest artifact filename is missing");
  }
  assertSafeArchiveEntry(artifact["filename"] as string);
  if (
    typeof artifact["size"] !== "number" ||
    !Number.isSafeInteger(artifact["size"]) ||
    (artifact["size"] as number) <= 0 ||
    (artifact["size"] as number) > MAX_ARTIFACT_BYTES
  ) {
    fail("manifest-artifact-size", "Manifest artifact size is out of bounds");
  }
  if (typeof artifact["digest"] !== "string" || !SHA256.test(artifact["digest"] as string)) {
    fail("manifest-artifact-digest", "Manifest artifact digest is not a 64-hex SHA-256");
  }
  if (!isRecord(v["components"]))
    fail("manifest-components", "Manifest components block is missing");
  const components = v["components"] as Record<string, unknown>;
  for (const field of ["cli", "desktop", "mcp", "helper"] as const) {
    const c = components[field];
    if (typeof c !== "string" || c.length === 0 || c.length > 64 || !SAFE_COMPONENT.test(c)) {
      fail("manifest-components", `Manifest component '${field}' is missing or unsafe`);
    }
  }
  if (!isRecord(v["stateSchema"]))
    fail("manifest-state-schema", "Manifest state-schema block is missing");
  const schema = v["stateSchema"] as Record<string, unknown>;
  if (
    typeof schema["min"] !== "number" ||
    typeof schema["max"] !== "number" ||
    !Number.isSafeInteger(schema["min"]) ||
    !Number.isSafeInteger(schema["max"]) ||
    (schema["min"] as number) < 1 ||
    (schema["max"] as number) < (schema["min"] as number)
  ) {
    fail("manifest-state-schema", "Manifest state-schema range is invalid");
  }
  return input as unknown as UpdateManifest;
}

/** SHA-256 hex digest over caller-supplied bytes (integrity only). */
export function sha256Hex(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

/** Throw unless `bytes` match the manifest digest (constant-shape error). */
export function assertDigest(bytes: Uint8Array, expected: string): void {
  if (!SHA256.test(expected)) fail("digest-format", "Expected digest is not a 64-hex SHA-256");
  if (bytes.length > MAX_ARTIFACT_BYTES)
    fail("artifact-oversize", "Artifact exceeds the size limit");
  const actual = sha256Hex(bytes);
  if (actual !== expected) fail("digest-mismatch", "Artifact digest does not match the manifest");
}

/**
 * Refuse archive entry names that escape staging: absolute paths,
 * parent traversal, drive letters, backslash separators, empty names,
 * and overlong names. Symlink/hardlink/reparse handling stays with the
 * extractor (TASK-0129), which must never materialize them as links.
 */
export function assertSafeArchiveEntry(name: string): void {
  if (typeof name !== "string" || name.length === 0 || name.length > 512) {
    fail("archive-entry", "Archive entry name is missing or oversized");
  }
  const n = name as string;
  if (
    n.startsWith("/") ||
    n.startsWith("\\") ||
    /^[A-Za-z]:/.test(n) ||
    n.includes("\\") ||
    n.split("/").some((part) => part === "" || part === "." || part === "..")
  ) {
    fail("archive-entry-unsafe", `Unsafe archive entry refused: '${n.slice(0, 80)}'`);
  }
}

/** Refuse duplicate archive entry names (case-sensitive exact match). */
export function assertNoDuplicateEntries(names: readonly string[]): void {
  const seen = new Set<string>();
  for (const name of names) {
    if (seen.has(name))
      fail("archive-duplicate", `Duplicate archive entry refused: '${name.slice(0, 80)}'`);
    seen.add(name);
  }
}

/** Refuse extraction when the total unpacked size exceeds the bound. */
export function assertTotalSizeWithin(
  totalBytes: number,
  limit: number = MAX_ARTIFACT_BYTES,
): void {
  if (!Number.isSafeInteger(totalBytes) || totalBytes < 0 || totalBytes > limit) {
    fail("archive-oversize", "Archive total size exceeds the allowed bound");
  }
}
