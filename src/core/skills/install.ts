import { type Dirent, promises as fsp } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { RepositoryRoot } from "../filesystem/root.js";
import { checksumContent } from "../instructions/references.js";
import { isValidKebabName } from "./types.js";

export const SKILLS_LOCK_SCHEMA_VERSION = 1;
export const LOCK_FILE_RELATIVE = ".ackit/skills.lock.json";
const _BUILTIN_MARKER = "ackit-workflow";

export interface LockEntry {
  name: string;
  version: string;
  /** sha256 of the builtin SKILL.md content at the last install/sync. */
  checksum: string;
  /** Per-file ownership proof, absent on legacy locks. */
  checksums?: Record<string, string>;
  /** Repository-relative paths managed by ACKit. */
  files: string[];
}

export interface SkillsLock {
  schemaVersion: number;
  generatedBy: string;
  skills: LockEntry[];
}

export interface BuiltinSkill {
  name: string;
  sourceDir: string;
  files: string[];
}

export type InstallStatus =
  | "installed"
  | "up-to-date"
  | "updated"
  | "conflict-user-modified"
  | "refused-third-party"
  | "reinstalled";

export interface InstallOutcome {
  skill: string;
  status: InstallStatus;
  message: string;
}

export interface InstallOptions {
  /** Overrides builtin template discovery (test seam / packaged fallback). */
  builtinsDir?: string | undefined;
  /** Acknowledge user modifications on OWNED skills (still refuses third-party). */
  force?: boolean | undefined;
  version?: string | undefined;
  dryRun?: boolean | undefined;
}

// ---------------------------------------------------------------------------
// Lock handling
// ---------------------------------------------------------------------------

export async function readSkillsLock(root: RepositoryRoot): Promise<SkillsLock> {
  try {
    const raw = await fsp.readFile(
      path.join(root.canonicalPath, ...LOCK_FILE_RELATIVE.split("/")),
      "utf8",
    );
    const parsed = JSON.parse(raw) as Partial<SkillsLock>;
    return {
      schemaVersion: SKILLS_LOCK_SCHEMA_VERSION,
      generatedBy: typeof parsed.generatedBy === "string" ? parsed.generatedBy : "ackit",
      skills: Array.isArray(parsed.skills) ? parsed.skills : [],
    };
  } catch {
    return { schemaVersion: SKILLS_LOCK_SCHEMA_VERSION, generatedBy: "ackit", skills: [] };
  }
}

export async function writeSkillsLock(root: RepositoryRoot, lock: SkillsLock): Promise<void> {
  const lockDir = path.join(root.canonicalPath, ".ackit");
  await fsp.mkdir(lockDir, { recursive: true });
  await fsp.writeFile(
    path.join(lockDir, "skills.lock.json"),
    `${JSON.stringify(lock, null, 2)}\n`,
    "utf8",
  );
}

/** Contract helper (REQ-SKILL-004): lock entries must never contain absolute paths. */
export function lockHasAbsolutePaths(lock: SkillsLock): boolean {
  for (const entry of lock.skills) {
    for (const file of entry.files) {
      if (path.isAbsolute(file) || /^[A-Za-z]:/.test(file) || file.includes("\\")) {
        return true;
      }
    }
  }
  return false;
}

// ---------------------------------------------------------------------------
// Builtin discovery
// ---------------------------------------------------------------------------

export async function discoverBuiltinSkills(builtinsDir?: string | undefined): Promise<{
  dir: string;
  skills: BuiltinSkill[];
}> {
  const dir =
    builtinsDir !== undefined
      ? builtinsDir
      : ((await findTemplatesSkillsDir()) ?? "templates/skills");
  const skills: BuiltinSkill[] = [];
  let entries: Dirent[];
  try {
    entries = await fsp.readdir(dir, { withFileTypes: true });
  } catch {
    return { dir, skills };
  }
  for (const entry of entries) {
    if (!entry.isDirectory() || !isValidKebabName(entry.name)) continue;
    const sourceDir = path.join(dir, entry.name);
    try {
      await fsp.access(path.join(sourceDir, "SKILL.md"));
    } catch {
      continue;
    }
    skills.push({
      name: entry.name,
      sourceDir,
      files: await listRelativeFiles(sourceDir, sourceDir),
    });
  }
  skills.sort((a, b) => (a.name < b.name ? -1 : 1));
  return { dir, skills };
}

async function findTemplatesSkillsDir(): Promise<string | null> {
  let current = path.dirname(fileURLToPath(import.meta.url));
  for (let depth = 0; depth < 8; depth += 1) {
    const candidate =
      path.basename(current) === "templates" ? current : path.join(current, "templates");
    if (path.basename(current) === "templates" || (await isDir(path.join(candidate, "skills")))) {
      const withSkills = path.basename(current) === "templates" ? current : candidate;
      if (await isDir(path.join(withSkills, "skills"))) return path.join(withSkills, "skills");
    }
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }
  void process;
  return null;
}

async function isDir(candidate: string): Promise<boolean> {
  try {
    return (await fsp.stat(candidate)).isDirectory();
  } catch {
    return false;
  }
}

async function listRelativeFiles(base: string, dir: string): Promise<string[]> {
  const out: string[] = [];
  let entries: Dirent[];
  try {
    entries = await fsp.readdir(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const entry of entries) {
    if (entry.isDirectory()) {
      out.push(...(await listRelativeFiles(base, path.join(dir, entry.name))));
    } else if (entry.isFile()) {
      out.push(toPosix(path.relative(base, path.join(dir, entry.name))));
    }
  }
  return out.sort();
}

function toPosix(value: string): string {
  return value.split("\\").join("/");
}

// ---------------------------------------------------------------------------
// Install / sync
// ---------------------------------------------------------------------------

/**
 * Installs every builtin skill idempotently (REQ-SKILL-002/003):
 * - missing → installed
 * - identical → up-to-date (zero diff)
 * - differs but untracked in lock → refused-third-party (exit-class 4)
 * - differs and owned, user modified since last sync → conflict unless --force
 * - differs and owned, unchanged locally → updated
 */
export async function installSkills(
  root: RepositoryRoot,
  options: InstallOptions = {},
): Promise<InstallOutcome[]> {
  const { skills } = await discoverBuiltinSkills(options.builtinsDir);
  await checkSkillPath(root, LOCK_FILE_RELATIVE);
  const lock = await readSkillsLock(root);
  const outcomes: InstallOutcome[] = [];
  let lockDirty = false;

  for (const skill of skills) {
    const prefix = `.agents/skills/${skill.name}/`;
    const owned = lock.skills.find((entry) => entry.name === skill.name);
    const checksums: Record<string, string> = {};
    const changes: { file: string; source: Buffer; missing: boolean }[] = [];
    let conflict = false;
    let collision = false;
    let missingMain = false;

    // Plan the entire skill before touching any file. A changed reference
    // must block a simultaneous SKILL.md update too.
    for (const relative of skill.files) {
      const file = prefix + relative;
      const source = await fsp.readFile(path.join(skill.sourceDir, relative));
      const target = await checkSkillPath(root, file);
      const current = target === null ? null : checksumContent(await fsp.readFile(target));
      const canonical = checksumContent(source);
      checksums[file] = canonical;
      if (current === canonical) continue;
      const main = relative === "SKILL.md";
      if (main && current === null) missingMain = true;
      if (current !== null) {
        if (!owned?.files.includes(file)) collision = true;
        else if (current !== (main ? owned.checksum : owned.checksums?.[file])) conflict = true;
      }
      changes.push({ file, source, missing: current === null });
    }
    if (collision) {
      outcomes.push({
        skill: skill.name,
        status: "refused-third-party",
        message: "a destination file is not owned by ACKit; refusing to overwrite it",
      });
      continue;
    }
    if (conflict && !options.force) {
      outcomes.push({
        skill: skill.name,
        status: "conflict-user-modified",
        message: "local file differs from its last proven checksum; review before using --force",
      });
      continue;
    }

    const checksum = checksums[`${prefix}SKILL.md`];
    if (!checksum) throw new Error("builtin skill has no readable SKILL.md");
    if (!options.dryRun) {
      for (const { file, source, missing } of changes) {
        const target = path.join(root.canonicalPath, file);
        await fsp.mkdir(path.dirname(target), { recursive: true });
        await checkSkillPath(root, file);
        await fsp.writeFile(target, source, { flag: missing ? "wx" : "w" });
      }
      lockDirty =
        upsertLockEntry(lock, {
          name: skill.name,
          version: options.version ?? readOwnVersion(),
          checksum,
          checksums,
          files: Object.keys(checksums),
        }) || lockDirty;
    }
    const status = missingMain ? "installed" : changes.length ? "updated" : "up-to-date";
    outcomes.push({
      skill: skill.name,
      status,
      message: changes.length
        ? `${changes.length} builtin file(s) differ`
        : "already matches builtin",
    });
  }

  if (lockDirty) {
    await writeSkillsLock(root, lock);
  }
  return outcomes;
}

/** Upserts an entry; returns true when the lock content actually changed.
 * The `version` field is informational metadata recorded alongside genuine
 * syncs — a version-only difference never counts as a change (TASK-0072
 * rule H: version bumps must not rewrite repository files). */
function upsertLockEntry(lock: SkillsLock, entry: LockEntry): boolean {
  const index = lock.skills.findIndex((existing) => existing.name === entry.name);
  if (index >= 0) {
    const current = lock.skills[index];
    if (current === undefined) {
      lock.skills[index] = entry;
      lock.skills.sort((a, b) => (a.name < b.name ? -1 : 1));
      return true;
    }
    const materiallyUnchanged =
      current.checksum === entry.checksum &&
      current.files.length === entry.files.length &&
      current.files.every(
        (file, i) =>
          file === entry.files[i] && current.checksums?.[file] === entry.checksums?.[file],
      );
    if (materiallyUnchanged) return false;
    lock.skills[index] = entry;
    return true;
  }
  lock.skills.push(entry);
  lock.skills.sort((a, b) => (a.name < b.name ? -1 : 1));
  return true;
}

/** Refuse links and non-regular targets before reading or writing managed data. */
async function checkSkillPath(root: RepositoryRoot, file: string): Promise<string | null> {
  const segments = file.split("/");
  let target = root.canonicalPath;
  for (const [index, segment] of segments.entries()) {
    target = path.join(target, segment);
    try {
      const stat = await fsp.lstat(target);
      const leaf = index === segments.length - 1;
      if (
        stat.isSymbolicLink() ||
        (leaf ? !stat.isFile() || stat.nlink > 1 : !stat.isDirectory())
      ) {
        throw new Error("unsafe managed skill destination");
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw error;
    }
  }
  return target;
}

let cachedVersion: string | undefined;

function readOwnVersion(): string {
  if (cachedVersion === undefined) {
    try {
      // Works from src/ and dist/ alike; falls back gracefully when unpackaged.
      const require = createRequire(import.meta.url);
      const pkg = require("../../../package.json") as { version?: string };
      cachedVersion = typeof pkg.version === "string" ? pkg.version : "0.0.0-dev";
    } catch {
      cachedVersion = "0.0.0-dev";
    }
  }
  return cachedVersion;
}
