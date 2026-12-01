/**
 * ACKit Desktop explicit opt-in migration from the standalone
 * `chatgpt-local-mcp` state (reference revision, read-only source).
 *
 * What it does: reads the OLD state directory (default `%LOCALAPPDATA%`
 * `\ChatGPTLocalMCP`, `~/.config/ChatGPTLocalMCP` elsewhere) and plans an
 * additive, deny-preserving import into the CURRENT ACKit stores:
 * workspaces (validated roots), command rules (validated, deduped by id and
 * by content), unknown/external tightening only, and categories only with
 * `--include-categories` and never silently widened.
 *
 * What it never does:
 * - never writes to the old directory (read-only source);
 * - never migrates secrets: `tunnel-key.dpapi`, session files, the legacy
 *   `preferences.ini` credentials surface and the ChatGPT-side connector
 *   registration stay behind (re-binding needs explicit user consent);
 * - never migrates the legacy boolean tool switches or the legacy root-only
 *   preferences model beyond the validated root candidate: they have no
 *   equivalent in the rule/category model and are reported, never invented;
 * - never prints absolute local paths: every preview/report line passes
 *   through path redaction (`<root-N>` tokens), so terminal output and
 *   evidence stay free of machine paths (REQ-GOV-004/005);
 * - never widens permissions silently: category/unknown/external changes
 *   that widen require `--allow-widen`, everything else fails closed with
 *   a reason per skipped item.
 *
 * Apply is backup-first: current target stores are copied to
 * `migration-backup-<utc>-<rand>` under the tools state base before any
 * write; `rollbackMigration` restores the newest backup. A second apply of
 * an already-imported state plans zero steps (idempotent).
 */

import { randomBytes } from "node:crypto";
import { lstatSync, readFileSync } from "node:fs";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import {
  type Access,
  atomicWrite,
  type Decision,
  loadAccess,
  loadCategories,
  loadRules,
  normalizeCategories,
  normalizeRules,
  type Rule,
  saveAccess,
  saveCategories,
  saveRules,
  stateBase,
} from "@cynrath/ackit-local-tools";
import { canonicalWorkspaceDir, insideRoots } from "./workspace-prefs.js";

export const OLD_STORE_FILES = {
  access: "command-settings.json",
  rules: "command-rules.json",
  categories: "command-categories.json",
  prefs: "web-preferences.json",
} as const;

const MAX_OLD_STORE_BYTES = 128 * 1024;
const BACKUP_PREFIX = "migration-backup-";

/** Default old state dir, mirroring the reference `stateBase` (never executed). */
export function defaultOldStateDir(env: NodeJS.ProcessEnv = process.env): string {
  if (process.platform === "win32") {
    const base = env["LOCALAPPDATA"] ?? path.join(homedir(), "AppData", "Local");
    return path.join(base, "ChatGPTLocalMCP");
  }
  return path.join(homedir(), ".config", "ChatGPTLocalMCP");
}

function oldStoreFile(dir: string, file: string): string {
  return path.join(dir, file);
}

/** Read one old store (null when absent). Thrown messages never echo values. */
export function readOldStore(dir: string, file: string): unknown {
  try {
    const full = oldStoreFile(dir, file);
    const st = lstatSync(full);
    if (!st.isFile() || st.isSymbolicLink() || st.size > MAX_OLD_STORE_BYTES) {
      throw new Error("Invalid old store");
    }
    return JSON.parse(readFileSync(full, "utf8")) as unknown;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw new Error("Invalid old store");
  }
}

export type MigrationStep =
  | { kind: "add-workspace"; token: string; canonical: string }
  | { kind: "add-rule"; rule: Rule }
  | { kind: "set-unknown"; from: Decision; to: Decision }
  | { kind: "set-external"; from: boolean; to: boolean }
  | { kind: "set-categories"; categories: Record<string, Decision>; widens: boolean };

export type MigrationSkip = { item: string; reason: string };

export type MigrationPlan = {
  steps: MigrationStep[];
  skipped: MigrationSkip[];
  warnings: string[];
};

export type PlanOptions = {
  includeCategories?: boolean;
  allowWiden?: boolean;
};

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function samePath(a: string, b: string): boolean {
  if (process.platform === "win32") return a.toLowerCase() === b.toLowerCase();
  return a === b;
}

/** Redact every absolute path in a line via the token table (longest first). */
export function redactLine(line: string, table: Map<string, string>): string {
  let out = line;
  const entries = [...table.entries()].sort((x, y) => y[0].length - x[0].length);
  for (const [raw, token] of entries) {
    if (raw !== "" && out.includes(raw)) out = out.split(raw).join(token);
  }
  return out
    .replace(/[A-Za-z]:\\[^\s"']*/g, "<path>")
    .replace(/(?<![\w/.-])\/[^\s"']*/g, (m) => (m === "/" ? m : "<path>"));
}

function tokenFor(table: Map<string, string>, raw: string): string {
  const hit = table.get(raw);
  if (hit) return hit;
  const token = `<root-${table.size + 1}>`;
  table.set(raw, token);
  return token;
}

type OldStores = {
  access: unknown;
  rules: unknown;
  categories: unknown;
  prefs: unknown;
};

/**
 * Plan the import. Pure except for store reads and path validation; never
 * writes. Returned steps carry real values (for apply); use
 * `previewMigration` for redacted human output.
 */
export async function planMigration(
  oldDir: string,
  env: NodeJS.ProcessEnv,
  options: PlanOptions = {},
): Promise<{ plan: MigrationPlan; tokens: Map<string, string> }> {
  const tokens = new Map<string, string>();
  const plan: MigrationPlan = { steps: [], skipped: [], warnings: [] };
  const old: OldStores = {
    access: readOldStore(oldDir, OLD_STORE_FILES.access),
    rules: readOldStore(oldDir, OLD_STORE_FILES.rules),
    categories: readOldStore(oldDir, OLD_STORE_FILES.categories),
    prefs: readOldStore(oldDir, OLD_STORE_FILES.prefs),
  };
  const currentAccess: Access =
    (await loadAccess(env).catch(() => null)) ??
    ({ version: 1, unknown: "ask", workspaces: [], external_approval: true } as Access);
  const currentRules = await loadRules(env).catch(() => [] as Rule[]);
  const currentCats = await loadCategories(env).catch(() => null);

  if (old.access !== null && (!isObject(old.access) || !Array.isArray(old.access["workspaces"]))) {
    plan.skipped.push({ item: "access", reason: "unreadable access document" });
  }
  const oldWorkspaces: unknown[] =
    isObject(old.access) && Array.isArray(old.access["workspaces"])
      ? (old.access["workspaces"] as unknown[])
      : [];
  // Workspaces: validate each old root individually; invalid or duplicate
  // entries are skipped with a reason, never aborting the whole import.
  for (const raw of oldWorkspaces) {
    let canonical: string;
    try {
      canonical = await canonicalWorkspaceDir(env, raw);
    } catch {
      plan.skipped.push({ item: "workspace", reason: "invalid or denied path" });
      continue;
    }
    if (insideRoots(canonical, currentAccess.workspaces)) {
      plan.skipped.push({ item: "workspace", reason: "already authorized" });
      continue;
    }
    if (plan.steps.some((s) => s.kind === "add-workspace" && samePath(s.canonical, canonical))) {
      plan.skipped.push({ item: "workspace", reason: "duplicate entry" });
      continue;
    }
    plan.steps.push({ kind: "add-workspace", token: tokenFor(tokens, canonical), canonical });
  }

  // Rules: validate per rule; duplicates (by id or by content) are skipped.
  if (old.rules !== null) {
    if (!Array.isArray(old.rules)) {
      plan.skipped.push({ item: "rules", reason: "unreadable rules document" });
    } else {
      const seenIds = new Set(currentRules.map((r) => r.id));
      const seenContent = new Set(
        currentRules.map((r) => `${r.pattern}\n${r.decision}\n${r.enabled}`),
      );
      for (const raw of old.rules) {
        let rule: Rule;
        try {
          const valid = normalizeRules([raw]);
          const first = valid[0];
          if (!first) throw new Error("Invalid old rule");
          rule = first;
        } catch {
          plan.skipped.push({ item: "rule", reason: "invalid rule entry" });
          continue;
        }
        if (seenIds.has(rule.id)) {
          plan.skipped.push({ item: "rule", reason: "duplicate id" });
          continue;
        }
        if (seenContent.has(`${rule.pattern}\n${rule.decision}\n${rule.enabled}`)) {
          plan.skipped.push({ item: "rule", reason: "already present" });
          continue;
        }
        seenIds.add(rule.id);
        plan.steps.push({ kind: "add-rule", rule });
      }
    }
  }

  // Unknown/external: adopt only tightening changes (deny wins); anything
  // that widens needs --allow-widen.
  if (isObject(old.access)) {
    const rawUnknown = old.access["unknown"];
    if (
      (rawUnknown === "allow" || rawUnknown === "ask" || rawUnknown === "deny") &&
      rawUnknown !== currentAccess.unknown
    ) {
      if (rawUnknown === "deny" || options.allowWiden) {
        plan.steps.push({ kind: "set-unknown", from: currentAccess.unknown, to: rawUnknown });
      } else {
        plan.skipped.push({ item: "unknown", reason: "widening needs --allow-widen" });
      }
    }
    const rawExternal = old.access["external_approval"];
    const external = rawExternal === undefined ? true : rawExternal;
    if (typeof external === "boolean" && external !== currentAccess.external_approval) {
      if (external === false || options.allowWiden) {
        plan.steps.push({
          kind: "set-external",
          from: currentAccess.external_approval,
          to: external,
        });
      } else {
        plan.skipped.push({ item: "external approval", reason: "widening needs --allow-widen" });
      }
    }
  }

  // Categories: explicit opt-in; widening flagged and gated on --allow-widen.
  if (old.categories !== null) {
    if (!options.includeCategories) {
      plan.skipped.push({ item: "categories", reason: "needs --include-categories" });
    } else {
      try {
        const cats = normalizeCategories(old.categories).categories as Record<string, Decision>;
        const current: Record<string, Decision> =
          (currentCats as { categories?: Record<string, Decision> } | null)?.categories ?? {};
        const order = ["read", "write", "network", "danger", "other"] as const;
        const rank = { deny: 0, ask: 1, allow: 2 } as const;
        const incoming = (k: (typeof order)[number]): Decision => cats[k] ?? "ask";
        const existing = (k: (typeof order)[number]): Decision => current[k] ?? "ask";
        const widens = order.some((k) => rank[incoming(k)] > rank[existing(k)]);
        const differs = order.some((k) => existing(k) !== incoming(k));
        if (!differs) {
          plan.skipped.push({ item: "categories", reason: "already matching" });
        } else if (widens && !options.allowWiden) {
          plan.warnings.push("category import widens a deny; rerun with --allow-widen to adopt");
          plan.skipped.push({ item: "categories", reason: "widening needs --allow-widen" });
        } else {
          plan.steps.push({ kind: "set-categories", categories: { ...cats }, widens });
        }
      } catch {
        plan.skipped.push({ item: "categories", reason: "unreadable categories document" });
      }
    }
  }

  // Legacy web preferences: only the root maps to a workspace candidate;
  // the old boolean tool switches have no equivalent in the rule/category
  // model and are reported, never invented.
  if (isObject(old.prefs)) {
    const root = old.prefs["root"];
    if (typeof root === "string" && root.trim() !== "") {
      try {
        const canonical = await canonicalWorkspaceDir(env, root);
        if (insideRoots(canonical, currentAccess.workspaces)) {
          plan.skipped.push({ item: "legacy root", reason: "already authorized" });
        } else if (
          plan.steps.some((s) => s.kind === "add-workspace" && samePath(s.canonical, canonical))
        ) {
          plan.skipped.push({ item: "legacy root", reason: "duplicate entry" });
        } else {
          plan.steps.push({ kind: "add-workspace", token: tokenFor(tokens, canonical), canonical });
        }
      } catch {
        plan.skipped.push({ item: "legacy root", reason: "invalid or denied path" });
      }
    }
    for (const key of ["search", "write", "powershell", "ackit", "ackitMode", "ackitSelected"]) {
      if (old.prefs[key] !== undefined) {
        plan.skipped.push({
          item: `legacy ${key}`,
          reason: "no equivalent; configure rules explicitly",
        });
      }
    }
  } else if (old.prefs !== null) {
    plan.skipped.push({ item: "preferences", reason: "unreadable preferences document" });
  }

  return { plan, tokens };
}

/** Redacted human-readable preview lines (no absolute paths, no secrets). */
export function previewMigration(plan: MigrationPlan, tokens: Map<string, string>): string[] {
  const lines = [
    `Migration preview (<old-state>, ${plan.steps.length} steps, ${plan.skipped.length} skipped):`,
  ];
  for (const step of plan.steps) {
    switch (step.kind) {
      case "add-workspace":
        lines.push(`  + workspace ${step.token}`);
        break;
      case "add-rule":
        lines.push(`  + rule ${step.rule.decision} ${redactLine(step.rule.pattern, tokens)}`);
        break;
      case "set-unknown":
        lines.push(`  ~ unknown: ${step.from} -> ${step.to}`);
        break;
      case "set-external":
        lines.push(`  ~ external approval: ${String(step.from)} -> ${String(step.to)}`);
        break;
      case "set-categories":
        lines.push(
          `  ~ categories: ${["read", "write", "network", "danger", "other"].map((k) => `${k}=${(step.categories as Record<string, string>)[k]}`).join(" ")}${step.widens ? " (widens)" : ""}`,
        );
        break;
    }
  }
  for (const skip of plan.skipped) {
    lines.push(`  ! skipped ${redactLine(skip.item, tokens)}: ${skip.reason}`);
  }
  for (const warning of plan.warnings) {
    lines.push(`  ! warning: ${redactLine(warning, tokens)}`);
  }
  return lines;
}

const BACKUP_FILES = ["access.json", "command-rules.json", "categories.json"] as const;

function backupDirFor(base: string): string {
  const stamp = new Date().toISOString().replace(/[-:.]/g, "").slice(0, 15);
  return path.join(base, `${BACKUP_PREFIX}${stamp}-${randomBytes(3).toString("hex")}`);
}

async function newestBackupDir(base: string): Promise<string | null> {
  let names: string[];
  try {
    names = await readdir(base);
  } catch {
    return null;
  }
  const hits = names.filter((n) => n.startsWith(BACKUP_PREFIX)).sort();
  return hits.length > 0 ? path.join(base, hits[hits.length - 1] as string) : null;
}

/**
 * Apply a fresh plan (recomputed inside, never a stale caller plan):
 * backup current target stores, then save the merged result. Fails closed:
 * any save error restores the backup before throwing.
 */
export async function applyMigration(
  oldDir: string,
  env: NodeJS.ProcessEnv,
  options: PlanOptions = {},
): Promise<{ applied: string[]; backupDir: string }> {
  const { plan, tokens } = await planMigration(oldDir, env, options);
  if (plan.steps.length === 0) return { applied: [], backupDir: "" };
  const base = stateBase(env);
  await mkdir(base, { recursive: true, mode: 0o700 });
  const backupDir = backupDirFor(base);
  await mkdir(backupDir, { recursive: true, mode: 0o700 });
  for (const name of BACKUP_FILES) {
    try {
      const data = await readFile(path.join(base, name));
      await writeFile(path.join(backupDir, name), data, { flag: "wx", mode: 0o600 });
    } catch {
      // Absent store: nothing to back up; restore skips it symmetrically.
    }
  }
  const restore = async (): Promise<void> => {
    for (const name of BACKUP_FILES) {
      try {
        const data = await readFile(path.join(backupDir, name));
        await atomicWrite(path.join(base, name), data);
      } catch {
        // Best-effort restore of a present backup; missing stays missing.
      }
    }
  };
  try {
    let access: Access =
      (await loadAccess(env).catch(() => null)) ??
      ({ version: 1, unknown: "ask", workspaces: [], external_approval: true } as Access);
    let rules = await loadRules(env).catch(() => [] as Rule[]);
    for (const step of plan.steps) {
      switch (step.kind) {
        case "add-workspace":
          access = { ...access, workspaces: [...access.workspaces, step.canonical] };
          break;
        case "add-rule":
          rules = [...rules, step.rule];
          break;
        case "set-unknown":
          access = { ...access, unknown: step.to };
          break;
        case "set-external":
          access = { ...access, external_approval: step.to };
          break;
        case "set-categories":
          await saveCategories(env, { version: 1, categories: step.categories });
          break;
      }
    }
    if (plan.steps.some((s) => s.kind !== "set-categories")) {
      await saveAccess(env, access);
    }
    if (plan.steps.some((s) => s.kind === "add-rule")) {
      await saveRules(env, rules);
    }
  } catch (error) {
    await restore();
    throw error instanceof Error ? error : new Error("Migration apply failed");
  }
  return { applied: previewMigration(plan, tokens), backupDir };
}

/** Restore the newest migration backup. Throws when no backup exists. */
export async function rollbackMigration(env: NodeJS.ProcessEnv): Promise<{ restored: string[] }> {
  const base = stateBase(env);
  const backupDir = await newestBackupDir(base);
  if (backupDir === null) throw new Error("No migration backup to restore");
  const restored: string[] = [];
  for (const name of BACKUP_FILES) {
    try {
      const data = await readFile(path.join(backupDir, name));
      await atomicWrite(path.join(base, name), data);
      restored.push(name);
    } catch {
      // A backup that lacks a file restores nothing for it; report the rest.
    }
  }
  // Verify the restored stores still load; a corrupt backup fails closed.
  await loadAccess(env);
  await loadRules(env);
  await loadCategories(env);
  return { restored };
}

export type RunMigrateOptions = PlanOptions & {
  from?: string;
  apply?: boolean;
  rollback?: boolean;
  out: (line: string) => void;
};

/**
 * CLI entry: dry-run preview by default; `--apply` writes (backup-first),
 * `--rollback` restores. Never throws redacted detail; resolves exit code.
 */
export async function runMigrate(
  env: NodeJS.ProcessEnv,
  options: RunMigrateOptions,
): Promise<number> {
  const out = options.out;
  if (options.rollback) {
    const { restored } = await rollbackMigration(env);
    out(
      `Migration rollback restored: ${restored.length > 0 ? restored.join(", ") : "nothing stored"}.`,
    );
    return 0;
  }
  const from = options.from ?? defaultOldStateDir(env);
  const { plan, tokens } = await planMigration(from, env, options);
  for (const line of previewMigration(plan, tokens)) out(line);
  if (plan.steps.length === 0) {
    out("Nothing to migrate.");
    return 0;
  }
  if (!options.apply) {
    out("Dry-run only; rerun with --apply to write (backup-first).");
    return 0;
  }
  const { backupDir } = await applyMigration(from, env, options);
  out(`Migration applied (backup ${path.basename(backupDir)}).`);
  return 0;
}
