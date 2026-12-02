/**
 * Managed installation slots: immutable version/commit installs plus a
 * small fixed launcher and an atomic active pointer (ADR-0039).
 *
 * Layout under `<stateDir>/product-slots/`:
 * - `slots/<slotId>/manifest.json`, `slots/<slotId>/payload/...`
 * - `active` — file holding the active slot id (tmp+rename swap)
 * - `pending-activation` — staged slot id awaiting restart handoff
 * - `staging/<id>/` — scratch for in-progress stage operations
 *
 * The previous-good slot is retained; cleanup is explicit (`pruneSlots`,
 * retention-scoped, owned slots only). Nothing here touches user repos,
 * global packages, or the live checkout. Activation never overwrites a
 * running process's files: the pointer swaps, then the new slot launches
 * and proves health before the old process exits.
 */

import { createHash, randomBytes } from "node:crypto";
import { lstat, mkdir, readdir, readFile, rename, rm, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { extractTarGzip } from "./archive.js";
import { parseManifestBytes, produceManifest } from "./manifest.js";
import type { UpdateManifest } from "./types.js";
import { ProductUpdateFault } from "./types.js";
import { assertDigest, assertSafeArchiveEntry } from "./verify.js";

export const SLOTS_ROOT = "product-slots";

/**
 * v1 slot layout contract: the payload tree must contain the built Desktop
 * CLI at this relative path (checkout builds and release tarballs share
 * the same install tree). Staging refuses layouts without it, so restart
 * handoff never launches a missing entry.
 */
export const SLOT_ENTRY_REL = "packages/desktop/dist/cli.js";

function fail(code: string, message: string): never {
  throw new ProductUpdateFault(code, message);
}

export function slotsDir(stateDir: string): string {
  return path.join(stateDir, SLOTS_ROOT, "slots");
}

function fileOf(stateDir: string, name: string): string {
  return path.join(stateDir, SLOTS_ROOT, name);
}

export function isSlotId(value: string): boolean {
  return /^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/.test(value);
}

/** Slot id for an install: version + short commit + platform (no secrets). */
export function slotIdFor(manifest: UpdateManifest): string {
  const safeVersion = manifest.version.replace(/[^A-Za-z0-9_.-]/g, "-");
  return `${safeVersion}-${manifest.commit.slice(0, 12)}-${manifest.os}-${manifest.arch}`;
}

async function readPointer(stateDir: string, name: string): Promise<string | null> {
  try {
    const file = fileOf(stateDir, name);
    const st = await lstat(file);
    if (!st.isFile() || st.isSymbolicLink() || st.size > 256) return null;
    const value = (await readFile(file, "utf8")).trim();
    return isSlotId(value) ? value : null;
  } catch {
    return null;
  }
}

async function writePointer(stateDir: string, name: string, slotId: string): Promise<void> {
  if (!isSlotId(slotId)) fail("slot-id", "Refusing to write an unsafe slot id");
  await mkdir(path.join(stateDir, SLOTS_ROOT), { recursive: true, mode: 0o700 });
  const file = fileOf(stateDir, name);
  const tmp = `${file}.tmp-${randomBytes(6).toString("hex")}`;
  try {
    await writeFile(tmp, slotId, { flag: "wx", mode: 0o600 });
    await rename(tmp, file);
  } finally {
    await unlink(tmp).catch(() => {});
  }
}

async function slotManifest(stateDir: string, slotId: string): Promise<UpdateManifest | null> {
  try {
    const file = path.join(slotsDir(stateDir), slotId, "manifest.json");
    const st = await lstat(file);
    if (!st.isFile() || st.isSymbolicLink() || st.size > 64 * 1024) return null;
    return parseManifestBytes(new Uint8Array(await readFile(file)));
  } catch {
    return null;
  }
}

/**
 * Stage a verified artifact into a new immutable slot. The caller supplies
 * digest-verified bytes; extraction and manifest cross-checks happen here.
 * Returns the slot id. Throws (leaving no half-written slot) on any failure.
 */
export async function stageArtifactSlot(
  stateDir: string,
  artifact: Uint8Array,
  manifest: UpdateManifest,
  slotId?: string,
): Promise<string> {
  assertDigest(artifact, manifest.artifact.digest);
  if (manifest.artifact.size !== artifact.length) {
    fail("slot-size", "Artifact byte length does not match the manifest");
  }
  const id = slotId ?? slotIdFor(manifest);
  if (!isSlotId(id)) fail("slot-id", "Refusing to stage an unsafe slot id");
  const dest = path.join(slotsDir(stateDir), id);
  try {
    const st = await lstat(dest);
    if (st.isSymbolicLink()) fail("slot-symlink", "Staging target is a symlink; refusing");
    if (st.isDirectory()) fail("slot-exists", `Slot '${id}' already staged`);
    fail("slot-target", "Staging target exists and is not a directory; refusing");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  const scratch = path.join(
    stateDir,
    SLOTS_ROOT,
    "staging",
    `${id}.${randomBytes(4).toString("hex")}`,
  );
  await mkdir(scratch, { recursive: true, mode: 0o700 });
  try {
    await writeFile(path.join(scratch, "manifest.json"), JSON.stringify(manifest), {
      flag: "wx",
      mode: 0o600,
    });
    const payload = path.join(scratch, "payload");
    const files = await extractTarGzip(artifact, payload);
    if (files === 0) fail("slot-empty", "Artifact payload is empty; refusing to stage");
    await requireSlotEntry(payload);
    // Chain of custody: the tarball was digest-verified above; record the
    // extracted payload digest so later verification detects any drift.
    // (Adopted slots store the payload digest directly in the manifest.)
    const { digest: payloadDigest } = payloadDigestOf(
      await collectPayloadFiles(path.join(scratch, "payload")),
    );
    await writeFile(path.join(scratch, "payload-digest.txt"), payloadDigest, {
      flag: "wx",
      mode: 0o600,
    });
    await mkdir(slotsDir(stateDir), { recursive: true, mode: 0o700 });
    await rename(scratch, dest);
    return id;
  } catch (error) {
    await rm(scratch, { recursive: true, force: true }).catch(() => {});
    throw error;
  }
}

/** Enforce the v1 slot entry contract; refuse layouts without a CLI entry. */
export async function requireSlotEntry(payloadRoot: string): Promise<string> {
  const entry = path.join(payloadRoot, SLOT_ENTRY_REL);
  try {
    const st = await lstat(entry);
    if (!st.isFile() || st.isSymbolicLink())
      fail("slot-entry", "Slot payload has no usable product entry");
  } catch {
    fail("slot-entry", "Slot payload layout is unsupported (missing product entry)");
  }
  return entry;
}

/**
 * Restart into a verified slot: verify, ask the caller-supplied spawner to
 * launch the new slot entry, prove its health, and only then swap the active
 * pointer. On spawn/health failure the pointer is untouched (a slot that
 * never boots never becomes active) and the error propagates; the caller
 * keeps the old process running. No running process's files are ever
 * overwritten. First activation without a previous slot resolves with
 * `previous: null`; there is nothing to roll back to.
 */
export async function restartIntoSlot(
  stateDir: string,
  slotId: string,
  options: {
    spawnDetached: (entry: string) => Promise<void>;
    awaitReady: () => Promise<void>;
  },
): Promise<{ active: string; previous: string | null }> {
  const manifest = await verifySlot(stateDir, slotId);
  void manifest;
  const entry = await requireSlotEntry(path.join(slotsDir(stateDir), slotId, "payload"));
  await options.spawnDetached(entry);
  await options.awaitReady();
  const { active, previous } = await activateSlot(stateDir, slotId);
  await setPendingActivation(stateDir, null).catch(() => {});
  return { active, previous };
}

async function collectPayloadFiles(
  payloadRoot: string,
): Promise<{ relative: string; bytes: Uint8Array }[]> {
  const files: { relative: string; bytes: Uint8Array }[] = [];
  async function walk(current: string, relative: string): Promise<void> {
    const st = await lstat(current);
    if (st.isSymbolicLink()) fail("slot-symlink", "Slot payload contains a symlink; refusing");
    if (st.isDirectory()) {
      const names = (await readdir(current)).sort();
      for (const name of names) {
        await walk(path.join(current, name), relative === "" ? name : `${relative}/${name}`);
      }
      return;
    }
    if (st.isFile()) {
      files.push({ relative, bytes: new Uint8Array(await readFile(current)) });
      return;
    }
    fail("slot-corrupt", "Slot payload contains a non-regular entry");
  }
  await walk(payloadRoot, "");
  return files;
}

export interface AdoptBase {
  version: string;
  commit: string;
  tag: string;
  channel: "stable" | "preview" | "development";
  os: string;
  arch: string;
  minimumRuntime: string;
  components: { cli: string; desktop: string; mcp: string; helper: string };
  stateSchema: { min: number; max: number };
}

/** Deterministic payload digest: sha256 over sorted (name, NUL, bytes). */
export function payloadDigestOf(payloadFiles: { relative: string; bytes: Uint8Array }[]): {
  digest: string;
  size: number;
} {
  const hash = createHash("sha256");
  let size = 0;
  const sorted = [...payloadFiles].sort((a, b) => (a.relative < b.relative ? -1 : 1));
  for (const f of sorted) {
    hash.update(f.relative, "utf8");
    hash.update(Buffer.from([0]));
    hash.update(f.bytes);
    size += f.bytes.length;
  }
  return { digest: hash.digest("hex"), size };
}

/**
 * Adopt a payload tree as a new immutable slot (bootstrap or isolated
 * development build). The manifest is produced here with the computed
 * payload digest, so adopted slots verify exactly like staged artifacts.
 * Copy sources are explicit caller paths, never guessed.
 */
export async function adoptCurrentSlot(
  stateDir: string,
  base: AdoptBase,
  payloadFiles: { relative: string; bytes: Uint8Array }[],
  slotId?: string,
): Promise<string> {
  // TASK-0133: materialized production closure raises the file count well
  // beyond the original 4096 first-party cap (measured 37011 files / 267
  // packages / ~193MB on Windows 2026-12-02; isolated .pnpm tree duplicated
  // as real dirs + top-level copies). Total stays under the shared 512 MiB
  // byte bound; count cap is materializer-aware (60000) with growth headroom.
  if (payloadFiles.length === 0 || payloadFiles.length > 60000) {
    fail("slot-payload", "Adopted payload is empty or too large");
  }
  const names = new Set<string>();
  let total = 0;
  for (const f of payloadFiles) {
    if (f.relative === "" || f.relative.length > 512) fail("slot-payload", "Bad payload name");
    assertSafeArchiveEntry(f.relative);
    if (names.has(f.relative)) fail("slot-payload", "Duplicate payload name");
    names.add(f.relative);
    total += f.bytes.length;
    if (total > 512 * 1024 * 1024) fail("slot-payload", "Adopted payload exceeds the size bound");
  }
  if (!names.has(SLOT_ENTRY_REL)) {
    fail("slot-entry", "Adopted payload layout is unsupported (missing product entry)");
  }
  const { digest, size } = payloadDigestOf(payloadFiles);
  const manifest = produceManifest({
    ...base,
    artifactFilename: "payload",
    artifactSize: size,
    artifactDigest: digest,
  });
  const id = slotId ?? slotIdFor(manifest);
  if (!isSlotId(id)) fail("slot-id", "Refusing to adopt an unsafe slot id");
  const dest = path.join(slotsDir(stateDir), id);
  try {
    await lstat(dest);
    fail("slot-exists", `Slot '${id}' already exists`);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  await mkdir(dest, { recursive: true, mode: 0o700 });
  try {
    await writeFile(path.join(dest, "manifest.json"), JSON.stringify(manifest), {
      flag: "wx",
      mode: 0o600,
    });
    for (const f of payloadFiles) {
      const target = path.join(dest, "payload", f.relative);
      await mkdir(path.dirname(target), { recursive: true, mode: 0o700 });
      await writeFile(target, f.bytes, { flag: "wx", mode: 0o600 });
    }
    return id;
  } catch (error) {
    await rm(dest, { recursive: true, force: true }).catch(() => {});
    throw error;
  }
}

/**
 * Recompute and compare a slot's payload digest; throws when corrupt.
 * Artifact-staged slots compare against the payload digest recorded at
 * stage time (the tarball digest in the manifest covers the download);
 * adopted slots compare against the manifest's payload digest directly.
 */
export async function verifySlot(stateDir: string, slotId: string): Promise<UpdateManifest> {
  if (!isSlotId(slotId)) fail("slot-id", "Refusing to verify an unsafe slot id");
  const manifest = await slotManifest(stateDir, slotId);
  if (!manifest) fail("slot-missing", "Slot is not a verified slot");
  const manifestValue = manifest as UpdateManifest;
  const payloadRoot = path.join(slotsDir(stateDir), slotId, "payload");
  const root = await lstat(payloadRoot).catch(() => null);
  if (root?.isDirectory() !== true || root.isSymbolicLink())
    fail("slot-corrupt", "Slot payload is missing");
  const files = await collectPayloadFiles(payloadRoot);
  const { digest, size } = payloadDigestOf(files);
  let expectedDigest: string | null = null;
  try {
    const recorded = path.join(slotsDir(stateDir), slotId, "payload-digest.txt");
    const st = await lstat(recorded);
    if (st.isFile() && !st.isSymbolicLink() && st.size <= 128) {
      expectedDigest = (await readFile(recorded, "utf8")).trim();
    }
  } catch {
    expectedDigest = null;
  }
  const expected = expectedDigest ?? manifestValue.artifact.digest;
  if (!/^[a-f0-9]{64}$/.test(expected) || expected !== digest) {
    fail("slot-corrupt", "Slot payload does not match its manifest; refusing");
  }
  if (expectedDigest === null && manifestValue.artifact.size !== size) {
    fail("slot-corrupt", "Slot payload size does not match its manifest; refusing");
  }
  return manifestValue;
}

/**
 * Directory names that are never part of a runtime slot payload, at any
 * depth. Version-control internals must never enter an immutable slot: they
 * bloat the payload, break build determinism, and can leak checkout history
 * into the running product. Dependency trees (`node_modules`) are
 * intentionally NOT silently adopted: raw installs contain symlinks (refused
 * below) and dev-only packages, so production dependency materialization is
 * a separate explicit step, never an accidental whole-tree copy.
 */
const ADOPT_EXCLUDED_DIRS = new Set([".git"]);

/**
 * Adopt an already-built payload directory as a slot. Walks `payloadDir`
 * (refusing symlinks anywhere, skipping version-control internals), bounds
 * entries/size, and delegates to {@link adoptCurrentSlot}. Used for isolated
 * development builds.
 */
export async function adoptSlotDir(
  stateDir: string,
  base: AdoptBase,
  payloadDir: string,
  slotId?: string,
): Promise<string> {
  const files: { relative: string; bytes: Uint8Array }[] = [];
  async function walk(current: string, relative: string): Promise<void> {
    const st = await lstat(current);
    if (st.isSymbolicLink()) fail("slot-symlink", "Payload tree contains a symlink; refusing");
    if (st.isDirectory()) {
      const names = (await readdir(current)).sort();
      if (names.length > 4096) fail("slot-payload", "Payload directory has too many entries");
      for (const name of names) {
        if (name === "" || name === "." || name === "..") fail("slot-payload", "Bad payload name");
        if (ADOPT_EXCLUDED_DIRS.has(name)) continue;
        await walk(path.join(current, name), relative === "" ? name : `${relative}/${name}`);
        if (files.length > 4096) fail("slot-payload", "Adopted payload has too many files");
      }
      return;
    }
    if (st.isFile()) {
      if (st.size > 512 * 1024 * 1024) fail("slot-payload", "Payload file exceeds the size bound");
      files.push({ relative, bytes: new Uint8Array(await readFile(current)) });
      return;
    }
    fail("slot-payload", "Payload tree contains a non-regular entry; refusing");
  }
  await walk(payloadDir, "");
  return adoptCurrentSlot(stateDir, base, files, slotId);
}

/** Read-only slot inventory: id + manifest (null when the slot is corrupt). */
export async function listSlots(
  stateDir: string,
): Promise<{ id: string; manifest: UpdateManifest | null; active: boolean }[]> {
  let names: string[] = [];
  try {
    names = await readdir(slotsDir(stateDir));
  } catch {
    return [];
  }
  const active = await readPointer(stateDir, "active");
  const out: { id: string; manifest: UpdateManifest | null; active: boolean }[] = [];
  for (const name of names.sort()) {
    if (!isSlotId(name)) continue;
    try {
      const st = await lstat(path.join(slotsDir(stateDir), name));
      if (!st.isDirectory() || st.isSymbolicLink()) continue;
    } catch {
      continue;
    }
    out.push({ id: name, manifest: await slotManifest(stateDir, name), active: name === active });
  }
  return out;
}

export async function activeSlotId(stateDir: string): Promise<string | null> {
  const active = await readPointer(stateDir, "active");
  if (!active) return null;
  const manifest = await slotManifest(stateDir, active);
  return manifest ? active : null;
}

export async function pendingActivationId(stateDir: string): Promise<string | null> {
  const pending = await readPointer(stateDir, "pending-activation");
  if (!pending) return null;
  const manifest = await slotManifest(stateDir, pending);
  return manifest ? pending : null;
}

export async function setPendingActivation(stateDir: string, slotId: string | null): Promise<void> {
  if (slotId === null) {
    await unlink(fileOf(stateDir, "pending-activation")).catch(() => {});
    return;
  }
  if (!isSlotId(slotId)) fail("slot-id", "Refusing a pending activation with an unsafe slot id");
  const manifest = await slotManifest(stateDir, slotId);
  if (!manifest) fail("slot-missing", "Pending activation target is not a verified slot");
  await writePointer(stateDir, "pending-activation", slotId);
}

/**
 * Atomically switch the active pointer to a verified slot, retaining the
 * previous slot id. Returns `{ active, previous }`.
 */
export async function activateSlot(
  stateDir: string,
  slotId: string,
): Promise<{ active: string; previous: string | null }> {
  if (!isSlotId(slotId)) fail("slot-id", "Refusing to activate an unsafe slot id");
  await verifySlot(stateDir, slotId);
  const previous = await activeSlotId(stateDir);
  if (previous === slotId) return { active: slotId, previous };
  await writePointer(stateDir, "active", slotId);
  if (previous) {
    await writePointer(stateDir, "previous", previous);
  } else {
    await unlink(fileOf(stateDir, "previous")).catch(() => {});
  }
  return { active: slotId, previous };
}

/** Roll back to the owned previous-good slot; errors when none exists. */
export async function rollbackSlot(
  stateDir: string,
): Promise<{ active: string; previous: string | null }> {
  let previous: string | null = null;
  try {
    const file = fileOf(stateDir, "previous");
    const st = await lstat(file);
    if (st.isFile() && !st.isSymbolicLink() && st.size <= 256) {
      const value = (await readFile(file, "utf8")).trim();
      previous = isSlotId(value) ? value : null;
    }
  } catch {
    previous = null;
  }
  if (!previous) fail("slot-no-previous", "No owned previous-good slot to restore");
  const manifest = await slotManifest(stateDir, previous);
  if (!manifest) fail("slot-missing", "Previous-good slot is no longer a verified slot");
  const current = await activeSlotId(stateDir);
  await writePointer(stateDir, "active", previous);
  if (current && current !== previous) {
    await writePointer(stateDir, "previous", current);
  }
  return { active: previous, previous: current };
}

/**
 * Explicit cleanup of owned slots only. Active, previous-good, and pending
 * slots are never removed. Returns the removed ids.
 */
export async function pruneSlots(stateDir: string, retain: string[]): Promise<string[]> {
  const active = await readPointer(stateDir, "active");
  const previous = await readPointer(stateDir, "previous");
  const pending = await readPointer(stateDir, "pending-activation");
  const keep = new Set([
    ...retain,
    ...(active ? [active] : []),
    ...(previous ? [previous] : []),
    ...(pending ? [pending] : []),
  ]);
  const removed: string[] = [];
  for (const slot of await listSlots(stateDir)) {
    if (keep.has(slot.id)) continue;
    if (!isSlotId(slot.id)) continue;
    await rm(path.join(slotsDir(stateDir), slot.id), { recursive: true, force: true });
    removed.push(slot.id);
  }
  return removed;
}
