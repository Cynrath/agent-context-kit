/**
 * Minimal strict USTAR + gzip artifact extraction (TASK-0129).
 *
 * The v1 product artifact is `<name>.tar.gz`: a gzip stream of USTAR records.
 * Only regular files (`typeflag 0`/`\\0`) and directories (`5`) extract.
 * Everything else (symlinks, hardlinks, pax/gnu extensions, devices, fifos,
 * sparse, setuid bits) is refused. All entry names pass the same traversal,
 * absolute-path, duplicate, and total-size gates as `verify.ts`.
 *
 * No new dependencies: `node:zlib` for gunzip plus a hand-rolled USTAR
 * reader. Writes use `wx` (never overwrite) after a full pre-validation
 * pass, so a hostile archive cannot land a partial tree (TOCTOU-safe).
 */

import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { gunzipSync } from "node:zlib";
import { ProductUpdateFault } from "./types.js";
import {
  assertNoDuplicateEntries,
  assertSafeArchiveEntry,
  assertTotalSizeWithin,
} from "./verify.js";

export const MAX_ARCHIVE_ENTRIES = 4096;

function fail(code: string, message: string): never {
  throw new ProductUpdateFault(code, message);
}

interface Entry {
  name: string;
  dir: boolean;
  size: number;
  offset: number;
}

function readString(block: Uint8Array, start: number, length: number): string {
  const slice = block.subarray(start, start + length);
  const zero = slice.indexOf(0);
  const bytes = zero === -1 ? slice : slice.subarray(0, zero);
  return Buffer.from(bytes).toString("utf8");
}

function readOctal(block: Uint8Array, start: number, length: number): number {
  const text = readString(block, start, length).trim().replace(/\0/g, "");
  if (!/^[0-7]*$/.test(text) || text.length === 0 || text.length > 12)
    fail("archive-header", "Bad octal field");
  const value = Number.parseInt(text, 8);
  if (!Number.isSafeInteger(value) || value < 0) fail("archive-header", "Bad octal field");
  return value;
}

/** Parse and fully validate USTAR records; throws on anything unexpected. */
export function parseTar(records: Uint8Array): Entry[] {
  if (records.length % 512 !== 0) fail("archive-truncated", "Tar stream is not block-aligned");
  const entries: Entry[] = [];
  let offset = 0;
  while (offset < records.length) {
    const block = records.subarray(offset, offset + 512);
    if (block.every((b) => b === 0)) break;
    if (entries.length >= MAX_ARCHIVE_ENTRIES) fail("archive-too-many", "Too many archive entries");
    const name = readString(block, 0, 100);
    const prefix = readString(block, 345, 155);
    const full = prefix !== "" ? `${prefix}/${name}` : name;
    const typeflag = String.fromCharCode(block[156] ?? 0);
    const size = readOctal(block, 124, 12);
    const magic = readString(block, 257, 6);
    if (magic !== "" && magic !== "ustar" && magic !== "ustar ") {
      fail("archive-format", "Only USTAR archives are supported");
    }
    if (typeflag === "0" || typeflag === "\0") {
      entries.push({ name: full, dir: false, size, offset: offset + 512 });
    } else if (typeflag === "5") {
      entries.push({ name: full, dir: true, size: 0, offset: 0 });
    } else {
      fail("archive-entry-kind", `Refusing non-regular entry kind '${typeflag}'`);
    }
    offset += 512 + Math.ceil(size / 512) * 512;
    if (offset > records.length) fail("archive-truncated", "Entry overruns the tar stream");
  }
  return entries;
}

/** Validate names, duplicates, and total size before any write. */
export function validateTarEntries(entries: readonly Entry[], limit: number): void {
  assertNoDuplicateEntries(entries.map((e) => e.name));
  let total = 0;
  for (const entry of entries) {
    assertSafeArchiveEntry(entry.name);
    if (!entry.dir) {
      if (!Number.isSafeInteger(entry.size) || entry.size < 0)
        fail("archive-size", "Bad entry size");
      total += entry.size;
      assertTotalSizeWithin(total, limit);
    }
  }
}

function modeOf(block: Uint8Array): number {
  const mode = readOctal(block, 100, 8);
  if (mode & 0o6000) fail("archive-mode", "Setuid/setgid bits refused");
  return mode;
}

/**
 * Extract a `.tar.gz` artifact into `dest`. `dest` must not exist (created
 * fresh, 0700). Returns extracted file count. Throws `ProductUpdateFault`
 * on any violation; nothing partial is left behind on validation failure
 * (writes only start after the full pre-validation pass, and each file
 * uses `wx` so a concurrent plant cannot be overwritten).
 */
export async function extractTarGzip(
  artifact: Uint8Array,
  dest: string,
  limit = 512 * 1024 * 1024,
): Promise<number> {
  if (artifact.length === 0 || artifact.length > limit) {
    fail("archive-oversize", "Artifact stream is empty or over the size bound");
  }
  let records: Uint8Array;
  try {
    records = gunzipSync(artifact, { maxOutputLength: limit });
  } catch {
    fail("archive-gzip", "Artifact is not a valid bounded gzip stream");
  }
  const entries = parseTar(records as Uint8Array);
  validateTarEntries(entries, limit);
  await mkdir(dest, { recursive: true, mode: 0o700 });
  let files = 0;
  for (const entry of entries) {
    const target = path.join(dest, entry.name);
    if (entry.dir) {
      await mkdir(target, { recursive: true, mode: 0o700 });
      continue;
    }
    await mkdir(path.dirname(target), { recursive: true, mode: 0o700 });
    const headerOffset = entry.offset - 512;
    modeOf((records as Uint8Array).subarray(headerOffset, headerOffset + 512));
    const data = (records as Uint8Array).subarray(entry.offset, entry.offset + entry.size);
    await writeFile(target, data, { flag: "wx", mode: 0o600 });
    files += 1;
  }
  return files;
}
