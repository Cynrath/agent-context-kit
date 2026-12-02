/**
 * ACKit local-tools command permission store (deny/ask/allow precedence).
 *
 * Ported from reviewed `chatgpt-local-mcp` `mcp/src/policy/settings.ts`
 * (MIT, Eduard Ruzga and Desktop Commander Contributors).
 *
 * Deliberate differences: ACKit state roots, `ACKIT_LOCAL_*` env names with
 * `LOCAL_MCP_*` fallback, no hosted wording. Precedence semantics preserved:
 * deny wins, otherwise last matching enabled rule wins, unknown defaults ask.
 */

import { randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import {
  type Args,
  atomicWrite,
  boundedBytes,
  denied,
  type Env,
  equal,
  invalid,
  isObject,
  keys,
  type LocalCore,
  noLinks,
  stateBase,
  statMaybe,
  validateRoot,
  within,
} from "./core.js";

export type Decision = "allow" | "ask" | "deny";
export type Rule = { id: string; pattern: string; decision: Decision; enabled: boolean };
export type Access = {
  version: 1;
  unknown: Decision;
  workspaces: string[];
  external_approval: boolean;
};

const decisions = new Set(["allow", "ask", "deny"]);
const program = /^[A-Za-z][A-Za-z0-9_.-]{0,63}$/;
const SHELL_PUNCT = new Set(["|", ";", "&", "<", ">", "`"]);
function hasShellMeta(s: string): boolean {
  for (const ch of s) {
    if (SHELL_PUNCT.has(ch)) return true;
    const code = ch.codePointAt(0) ?? 0;
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}
const win = process.platform === "win32";

export const categories = ["read", "write", "network", "danger", "other"] as const;
type Category = (typeof categories)[number];
type CategoryPolicy = { version: 1; categories: Record<Category, Decision> };

const presets: Record<string, Record<Category, Decision>> = {
  ask: { read: "ask", write: "ask", network: "ask", danger: "deny", other: "ask" },
  balanced: { read: "allow", write: "ask", network: "ask", danger: "deny", other: "ask" },
  auto: { read: "allow", write: "allow", network: "ask", danger: "deny", other: "ask" },
  deny: { read: "deny", write: "deny", network: "deny", danger: "deny", other: "deny" },
};

function decision(value: unknown): Decision {
  if (typeof value !== "string" || !decisions.has(value)) return invalid();
  return value as Decision;
}

export function validateTokens(value: unknown): string[] {
  if (
    !Array.isArray(value) ||
    value.length < 1 ||
    value.length > 48 ||
    value.some((x) => typeof x !== "string" || !x || x.length > 256 || hasShellMeta(x as string)) ||
    !program.test(String((value as unknown[])[0]))
  ) {
    return invalid();
  }
  return [...(value as string[])];
}

export function parsePattern(value: unknown): string[] {
  if (typeof value !== "string" || !value.trim() || value.length > 2048 || /[\r\n\t]/.test(value)) {
    return invalid();
  }
  const words: string[] = [];
  let word = "";
  let quote = "";
  let started = false;
  for (let i = 0; i < value.length; i++) {
    const c = value[i] ?? "";
    if (quote) {
      if (c === quote) {
        quote = "";
        continue;
      }
      if (quote === '"' && c === "\\") {
        i++;
        if (i === value.length) return invalid();
        const next = value[i] ?? "";
        word += (next === '"' || next === "\\" ? "" : "\\") + next;
        continue;
      }
      word += c;
      continue;
    }
    if (c === " ") {
      if (started) {
        words.push(word);
        word = "";
        started = false;
      }
      continue;
    }
    started = true;
    if (c === '"' || c === "'") {
      quote = c;
      continue;
    }
    if (c === "\\") {
      i++;
      if (i === value.length) return invalid();
      word += value[i] ?? "";
      continue;
    }
    word += c;
  }
  if (quote) return invalid();
  if (started) words.push(word);
  const tokens = validateTokens(words);
  if (
    tokens.some(
      (x, i) => x.includes("?") || (x.includes("*") && (x !== "*" || i !== tokens.length - 1)),
    )
  ) {
    return invalid();
  }
  return tokens;
}

const quoteWord = (s: string): string =>
  /^[A-Za-z0-9_@%+=:,./-]+$/.test(s) ? s : `'${s.replace(/'/g, `'"'"'`)}'`;

export function showCommand(tokens: string[]): string {
  return tokens.map(quoteWord).join(" ");
}

export function normalizeRules(value: unknown): Rule[] {
  if (!Array.isArray(value) || value.length > 200) return invalid();
  const result = value.map((v: unknown): Rule => {
    if (!isObject(v)) return invalid();
    keys(v, ["id", "pattern", "decision", "enabled"], ["id", "pattern", "decision", "enabled"]);
    if (
      typeof v["id"] !== "string" ||
      !/^[a-f0-9]{32}$/.test(v["id"] as string) ||
      typeof v["enabled"] !== "boolean"
    ) {
      return invalid();
    }
    const words = parsePattern(v["pattern"]);
    const last = words[words.length - 1] ?? "";
    const pattern = last === "*" ? `${showCommand(words.slice(0, -1))} *` : showCommand(words);
    return {
      id: v["id"] as string,
      pattern,
      decision: decision(v["decision"]),
      enabled: v["enabled"] as boolean,
    };
  });
  if (new Set(result.map((r) => r.id)).size !== result.length) return invalid();
  return result;
}

export async function readState(env: Env, name: string, limit: number): Promise<unknown | null> {
  const base = stateBase(env);
  const file = path.join(base, name);
  await noLinks(base);
  await noLinks(file);
  if (!(await statMaybe(file))) return null;
  try {
    const raw = await boundedBytes(file, limit);
    const value: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(raw));
    if (!isObject(value)) return invalid();
    return value;
  } catch {
    return invalid();
  }
}

export async function writeState(
  env: Env,
  name: string,
  value: unknown,
  limit: number,
): Promise<void> {
  const base = stateBase(env);
  const file = path.join(base, name);
  await noLinks(base);
  await noLinks(file);
  await fs.mkdir(base, { recursive: true, mode: 0o700 });
  await noLinks(base);
  const data = `${JSON.stringify(value, null, 2)}\n`;
  if (Buffer.byteLength(data) > limit) invalid();
  await atomicWrite(file, data);
}

export async function loadRules(env: Env): Promise<Rule[]> {
  const v = await readState(env, "command-rules.json", 128 * 1024);
  if (v === null) return [];
  if (!isObject(v) || v["version"] !== 1) return invalid();
  keys(v, ["version", "rules"], ["version", "rules"]);
  return normalizeRules(v["rules"]);
}

export async function saveRules(env: Env, value: unknown): Promise<Rule[]> {
  const rules = normalizeRules(value);
  await writeState(env, "command-rules.json", { version: 1, rules }, 128 * 1024);
  return rules;
}

export function evaluate(tokens: string[], rules: Rule[]): Rule | undefined {
  const command = validateTokens(tokens);
  const matches = rules.filter((r) => {
    if (!r.enabled) return false;
    const words = parsePattern(r.pattern);
    const wild = words[words.length - 1] === "*";
    const n = words.length - (wild ? 1 : 0);
    return (
      command.length >= n &&
      (wild || command.length === n) &&
      words
        .slice(0, n)
        .every((x, i) =>
          win ? x.toLowerCase() === (command[i] ?? "").toLowerCase() : x === command[i],
        )
    );
  });
  return matches.filter((r) => r.decision === "deny").slice(-1)[0] ?? matches.slice(-1)[0];
}

export async function withRuleLock<T>(env: Env, fn: () => Promise<T>): Promise<T> {
  const base = stateBase(env);
  await fs.mkdir(base, { recursive: true, mode: 0o700 });
  const lock = path.join(base, "command-rules.lock");
  // Owner identity written at acquire time so stale recovery can probe the
  // owning PID and release only ever removes the lock this holder created.
  // A holder that never acquired ownership must never delete the lock.
  const owner = `${process.pid}:${randomBytes(8).toString("hex")}`;
  let handle: fs.FileHandle | null = null;
  let owned = false;
  const liveOwner = (pid: number): boolean => {
    try {
      process.kill(pid, 0);
      return true;
    } catch (error) {
      // ESRCH: no such process (stale). Any other outcome (EPERM, live owner
      // that denied the signal, or an unmapped platform error) is treated as
      // live: fail closed instead of reclaiming a possibly live owner's lock.
      if ((error as NodeJS.ErrnoException).code === "ESRCH") return false;
      return true;
    }
  };
  const parseOwnerPid = (raw: string): number | null => {
    const pid = Number.parseInt(raw.split(":")[0]?.trim() ?? "", 10);
    return Number.isSafeInteger(pid) && pid > 0 ? pid : null;
  };
  try {
    handle = await fs.open(lock, "wx", 0o600).catch(() => null);
    if (handle) {
      await handle.writeFile(owner, "utf8");
      owned = true;
    } else {
      const raw = await fs.readFile(lock, "utf8").catch(() => null);
      if (raw === null) invalid();
      const pid = parseOwnerPid(raw as string);
      if (pid === null) {
        // Unparseable owner (legacy empty lock or foreign content): fail
        // closed without deleting. The lock may belong to a live holder.
        denied();
      }
      if (liveOwner(pid as number)) denied();
      // Dead owner: reclaim only if the lock did not change underneath us.
      const again = await fs.readFile(lock, "utf8").catch(() => null);
      if (again !== raw) denied();
      await fs.unlink(lock).catch(() => undefined);
      handle = await fs.open(lock, "wx", 0o600).catch(() => null);
      if (!handle) denied();
      await (handle as fs.FileHandle).writeFile(owner, "utf8");
      owned = true;
    }
    if (!handle) denied();
    const result = await fn();
    return result as T;
  } finally {
    if (owned && handle) {
      await handle.close().catch(() => undefined);
      // Remove only the lock this holder created; a changed lock belongs to
      // someone else (or a recovery) and must be left alone.
      const current = await fs.readFile(lock, "utf8").catch(() => null);
      if (current === owner) await fs.unlink(lock).catch(() => undefined);
    } else {
      await handle?.close().catch(() => undefined);
    }
  }
}

export async function addExactRule(env: Env, tokens: string[], desired: Decision): Promise<void> {
  if (tokens.some((x) => /[*?]/.test(x))) return invalid();
  const rows = await loadRules(env);
  if (evaluate(tokens, rows)) denied();
  const row = {
    id: randomBytes(16).toString("hex"),
    pattern: showCommand(tokens),
    decision: desired,
    enabled: true,
  };
  await withRuleLock(env, async () => {
    const current = await loadRules(env);
    if (evaluate(tokens, current)) denied();
    await saveRules(env, [...current, row]);
  });
}

export async function absoluteDirectory(core: LocalCore, value: unknown): Promise<string> {
  const p = await core.safePath(value, { absolute: true, allowRoot: true });
  let st: Awaited<ReturnType<typeof statMaybe>>;
  try {
    st = await statMaybe(p);
  } catch {
    return invalid();
  }
  if (!st?.isDirectory()) invalid();
  return p;
}

export function normalizeAccess(value: unknown): Access {
  if (!isObject(value)) return invalid();
  keys(
    value,
    ["version", "unknown", "workspaces", "external_approval"],
    ["version", "unknown", "workspaces", "external_approval"],
  );
  if (value["version"] !== 1) invalid();
  if (!Array.isArray(value["workspaces"])) invalid();
  for (const w of value["workspaces"] as unknown[]) {
    if (typeof w !== "string" || !path.isAbsolute(w as string)) invalid();
  }
  if (typeof value["external_approval"] !== "boolean") invalid();
  return {
    version: 1,
    unknown: decision(value["unknown"]),
    workspaces: [...(value["workspaces"] as string[])],
    external_approval: value["external_approval"] as boolean,
  };
}

export async function loadAccess(env: Env): Promise<Access> {
  const v = await readState(env, "access.json", 64 * 1024);
  if (v === null) {
    return { version: 1, unknown: "ask", workspaces: [], external_approval: true };
  }
  return normalizeAccess(v);
}

export async function saveAccess(env: Env, value: unknown): Promise<Access> {
  const access = normalizeAccess(value);
  await writeState(env, "access.json", access, 64 * 1024);
  return access;
}

export async function resolveCwd(
  core: LocalCore,
  raw: unknown,
  access: Access,
): Promise<{ cwd: string; target: string; external: boolean }> {
  if (typeof raw !== "string" || !raw.trim()) return invalid();
  const p = await core.safePath(raw, { absolute: true, allowRoot: true });
  const st = await statMaybe(p);
  if (!st?.isDirectory()) invalid();
  const target = p;
  const inside = access.workspaces.some((w) => within(w, p) || equal(w, p));
  if (!inside && access.unknown === "deny") denied();
  return { cwd: p, target, external: !inside };
}

export async function permission(
  env: Env,
  tokens: string[],
): Promise<{ decision: Decision; rule: Rule | undefined; access: Access }> {
  const rules = await loadRules(env);
  const access = await loadAccess(env);
  const rule = evaluate(tokens, rules);
  if (rule) return { decision: rule.decision, rule, access };
  return { decision: access.unknown, rule: undefined, access };
}

export function normalizeCategories(value: unknown): CategoryPolicy {
  if (!isObject(value)) return invalid();
  keys(value, ["version", "categories"], ["version", "categories"]);
  if (value["version"] !== 1 || !isObject(value["categories"] as unknown)) invalid();
  const cats = value["categories"] as Args;
  const out = {} as Record<Category, Decision>;
  for (const c of categories) {
    if (!(c in cats)) return invalid();
    out[c] = decision(cats[c]);
  }
  return { version: 1, categories: out };
}

export async function loadCategories(env: Env): Promise<CategoryPolicy> {
  const v = await readState(env, "categories.json", 16 * 1024);
  if (v === null) {
    return { version: 1, categories: { ...presets["balanced"] } as Record<Category, Decision> };
  }
  return normalizeCategories(v);
}

export async function saveCategories(env: Env, value: unknown): Promise<CategoryPolicy> {
  const cats = normalizeCategories(value);
  await writeState(env, "categories.json", cats, 16 * 1024);
  return cats;
}

export function classify(tokens: string[]): Category {
  const head = (tokens[0] ?? "").toLowerCase();
  if (["rm", "del", "format", "mkfs", "shutdown", "reboot"].includes(head)) return "danger";
  if (["curl", "wget", "ssh", "ftp", "nc", "telnet"].includes(head)) return "network";
  if (["node", "python", "pwsh", "powershell", "bash", "sh", "cmd"].includes(head)) return "write";
  return "other";
}

export async function validateWorkspace(env: Env, dir: string): Promise<void> {
  const root = await fs.realpath(dir).catch(() => dir);
  await validateRoot(root, env);
  const access = await loadAccess(env);
  void access;
}

export type { Args, Env };
export { presets };
