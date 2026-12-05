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
/** Consent class that created the rule. Display + panel filtering only: it
 * never widens matching (see evaluate). `session` rules are re-confirmed
 * per session by the consent flow; `persistent` rules survive restarts until
 * revoked from the panel. Both classes are revocable and audited. */
export type RuleScope = "session" | "persistent";
export type Rule = {
  id: string;
  pattern: string;
  decision: Decision;
  enabled: boolean;
  /** Resolved executable identity the consent was granted for (absolute path). */
  exe?: string;
  /** Working directory the consent was granted for (absolute path). */
  cwd?: string;
  scope?: RuleScope;
  /** Epoch ms after which the rule no longer matches (fail closed). */
  expiresAt?: number;
  /** Epoch ms of the last explicit consent that created or edited the rule. */
  lastUsedAt?: number;
};
/** Narrowing context for scoped rules. Absent fields mean "unscoped caller":
 * rules carrying that field do NOT match (fail closed). Rules without the
 * field match exactly as before (no silent widening, no behavior change). */
export type RuleMatchContext = { exe?: string; cwd?: string; now?: number };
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

const scopes = new Set(["session", "persistent"]);
function ruleScope(value: unknown): RuleScope {
  if (typeof value !== "string" || !scopes.has(value)) return invalid();
  return value as RuleScope;
}
function boundedPath(value: unknown, max: number): string {
  if (typeof value !== "string" || value.length < 1 || value.length > max || value.includes("\0")) {
    return invalid();
  }
  return value;
}
function boundedExe(value: unknown): string {
  const p = boundedPath(value, 512);
  if (!path.isAbsolute(p) || hasShellMeta(p)) return invalid();
  return p;
}
function boundedCwd(value: unknown): string {
  const p = boundedPath(value, 512);
  if (!path.isAbsolute(p)) return invalid();
  return p;
}
function epochMs(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) return invalid();
  return value;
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

const ruleKeys = ["id", "pattern", "decision", "enabled"];
const ruleOptionalKeys = ["exe", "cwd", "scope", "expiresAt", "lastUsedAt"];
export function normalizeRules(value: unknown): Rule[] {
  if (!Array.isArray(value) || value.length > 200) return invalid();
  const result = value.map((v: unknown): Rule => {
    if (!isObject(v)) return invalid();
    keys(v, [...ruleKeys, ...ruleOptionalKeys], ruleKeys);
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
    const rule: Rule = {
      id: v["id"] as string,
      pattern,
      decision: decision(v["decision"]),
      enabled: v["enabled"] as boolean,
    };
    // Narrowing-only metadata: absent fields keep the exact legacy shape so
    // previously stored rules behave byte-identically (migration-safe).
    if (v["exe"] !== undefined) rule.exe = boundedExe(v["exe"]);
    if (v["cwd"] !== undefined) rule.cwd = boundedCwd(v["cwd"]);
    if (v["scope"] !== undefined) rule.scope = ruleScope(v["scope"]);
    if (v["expiresAt"] !== undefined) rule.expiresAt = epochMs(v["expiresAt"]);
    if (v["lastUsedAt"] !== undefined) rule.lastUsedAt = epochMs(v["lastUsedAt"]);
    return rule;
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

function ruleApplies(r: Rule, ctx: RuleMatchContext | undefined, now: number): boolean {
  // Every present narrowing field must hold; a field present on the rule but
  // missing from the caller context fails closed (no match).
  if (r.exe !== undefined) {
    if (ctx?.exe === undefined) return false;
    const want = win ? r.exe.toLowerCase() : r.exe;
    const got = win ? ctx.exe.toLowerCase() : ctx.exe;
    if (want !== got) return false;
  }
  if (r.cwd !== undefined) {
    if (ctx?.cwd === undefined) return false;
    const want = win ? r.cwd.toLowerCase() : r.cwd;
    const got = win ? ctx.cwd.toLowerCase() : ctx.cwd;
    if (want !== got) return false;
  }
  if (r.expiresAt !== undefined && !(now < r.expiresAt)) return false;
  return true;
}

export function evaluate(
  tokens: string[],
  rules: Rule[],
  ctx?: RuleMatchContext,
): Rule | undefined {
  const command = validateTokens(tokens);
  const now = ctx?.now ?? Date.now();
  const matches = rules.filter((r) => {
    if (!r.enabled) return false;
    if (!ruleApplies(r, ctx, now)) return false;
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

export async function withRuleLock<T>(
  env: Env,
  fn: () => Promise<T>,
  lockFile = "command-rules.lock",
): Promise<T> {
  const base = stateBase(env);
  await fs.mkdir(base, { recursive: true, mode: 0o700 });
  const lock = path.join(base, lockFile);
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

export type ExactRuleOptions = {
  exe?: string;
  cwd?: string;
  scope?: RuleScope;
  expiresAt?: number;
};
export async function addExactRule(
  env: Env,
  tokens: string[],
  desired: Decision,
  opts?: ExactRuleOptions,
): Promise<void> {
  if (tokens.some((x) => /[*?]/.test(x))) return invalid();
  if (opts !== undefined && (typeof opts !== "object" || opts === null || Array.isArray(opts))) {
    return invalid();
  }
  const meta: Pick<Rule, "exe" | "cwd" | "scope" | "expiresAt" | "lastUsedAt"> = {};
  if (opts?.exe !== undefined) meta.exe = boundedExe(opts.exe);
  if (opts?.cwd !== undefined) meta.cwd = boundedCwd(opts.cwd);
  if (opts?.scope !== undefined) meta.scope = ruleScope(opts.scope);
  if (opts?.expiresAt !== undefined) meta.expiresAt = epochMs(opts.expiresAt);
  const rows = await loadRules(env);
  // Duplicate check WITH the new scope context: an identical scoped grant is
  // denied, while the same pattern under a different scope stays allowed.
  const checkCtx: RuleMatchContext =
    meta.exe !== undefined || meta.cwd !== undefined
      ? { exe: meta.exe, cwd: meta.cwd, now: Date.now() }
      : {};
  if (evaluate(tokens, rows, checkCtx)) denied();
  const row: Rule = {
    id: randomBytes(16).toString("hex"),
    pattern: showCommand(tokens),
    decision: desired,
    enabled: true,
    ...meta,
    lastUsedAt: Date.now(),
  };
  await withRuleLock(env, async () => {
    const current = await loadRules(env);
    if (evaluate(tokens, current, checkCtx)) denied();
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
  ctx?: RuleMatchContext,
): Promise<{ decision: Decision; rule: Rule | undefined; access: Access }> {
  const rules = await loadRules(env);
  const access = await loadAccess(env);
  const rule = evaluate(tokens, rules, ctx);
  if (rule) return { decision: rule.decision, rule, access };
  return { decision: access.unknown, rule: undefined, access };
}

/** Durable read consents for managed-tunnel roots (TASK-0135 Phase 2/3).
 * `persistent` records a per-root session-class auto-apply preference: it is
 * created only from an explicit native/panel decision, is listed (and
 * revocable) in the Permissions panel, is audited on every application, and
 * the live grant it applies still dies with session/disconnect. `blocked`
 * records a per-root persistent deny: eligible read prompts for that root
 * auto-deny without a popup (audited), until removed from the panel. */
export type ReadConsentRecord = { id: string; root: string; grantedAt: number };
export type ReadConsentStore = {
  version: 1;
  persistent: ReadConsentRecord[];
  blocked: ReadConsentRecord[];
};

const MAX_CONSENTS = 64;
const READ_CONSENTS_FILE = "read-consents.json";
const READ_CONSENTS_LOCK = "read-consents.lock";

function consentRoot(value: unknown): string {
  const p = boundedPath(value, 512);
  if (!path.isAbsolute(p)) return invalid();
  return p;
}
function consentId(value: unknown): string {
  if (typeof value !== "string" || !/^[a-f0-9]{32}$/.test(value)) return invalid();
  return value;
}
function normalizeConsentList(value: unknown): ReadConsentRecord[] {
  if (!Array.isArray(value) || value.length > MAX_CONSENTS) return invalid();
  const out = value.map((v: unknown): ReadConsentRecord => {
    if (!isObject(v)) return invalid();
    keys(v, ["id", "root", "grantedAt"], ["id", "root", "grantedAt"]);
    return {
      id: consentId(v["id"]),
      root: consentRoot(v["root"]),
      grantedAt: epochMs(v["grantedAt"]),
    };
  });
  if (new Set(out.map((r) => r.id)).size !== out.length) return invalid();
  return out;
}
function sameRoot(a: string, b: string): boolean {
  return win ? a.toLowerCase() === b.toLowerCase() : a === b;
}

export async function loadReadConsents(env: Env): Promise<ReadConsentStore> {
  const v = await readState(env, READ_CONSENTS_FILE, 64 * 1024);
  if (v === null) return { version: 1, persistent: [], blocked: [] };
  if (!isObject(v) || v["version"] !== 1) return invalid();
  keys(v, ["version", "persistent", "blocked"], ["version", "persistent", "blocked"]);
  return {
    version: 1,
    persistent: normalizeConsentList(v["persistent"]),
    blocked: normalizeConsentList(v["blocked"]),
  };
}

async function saveReadConsents(env: Env, store: ReadConsentStore): Promise<ReadConsentStore> {
  const normalized: ReadConsentStore = {
    version: 1,
    persistent: normalizeConsentList(store.persistent),
    blocked: normalizeConsentList(store.blocked),
  };
  await writeState(env, READ_CONSENTS_FILE, normalized, 64 * 1024);
  return normalized;
}

export function isReadBlocked(store: ReadConsentStore, root: string): boolean {
  return store.blocked.some((r) => sameRoot(r.root, root));
}

export function persistentReadGrant(
  store: ReadConsentStore,
  root: string,
): ReadConsentRecord | undefined {
  return store.persistent.find((r) => sameRoot(r.root, root));
}

export async function addPersistentReadGrant(env: Env, root: string): Promise<ReadConsentRecord> {
  const clean = consentRoot(root);
  return withRuleLock(
    env,
    async () => {
      const store = await loadReadConsents(env);
      const kept = store.persistent.filter((r) => !sameRoot(r.root, clean));
      if (kept.length >= MAX_CONSENTS) return invalid();
      const record: ReadConsentRecord = {
        id: randomBytes(16).toString("hex"),
        root: clean,
        grantedAt: Date.now(),
      };
      await saveReadConsents(env, { ...store, persistent: [...kept, record] });
      return record;
    },
    READ_CONSENTS_LOCK,
  );
}

export async function removePersistentReadGrant(env: Env, id: string): Promise<boolean> {
  const clean = consentId(id);
  return withRuleLock(
    env,
    async () => {
      const store = await loadReadConsents(env);
      const kept = store.persistent.filter((r) => r.id !== clean);
      if (kept.length === store.persistent.length) return false;
      await saveReadConsents(env, { ...store, persistent: kept });
      return true;
    },
    READ_CONSENTS_LOCK,
  );
}

export async function clearPersistentReadGrants(env: Env): Promise<number> {
  return withRuleLock(
    env,
    async () => {
      const store = await loadReadConsents(env);
      const n = store.persistent.length;
      if (n > 0) await saveReadConsents(env, { ...store, persistent: [] });
      return n;
    },
    READ_CONSENTS_LOCK,
  );
}

export async function addReadBlock(env: Env, root: string): Promise<ReadConsentRecord> {
  const clean = consentRoot(root);
  return withRuleLock(
    env,
    async () => {
      const store = await loadReadConsents(env);
      const kept = store.blocked.filter((r) => !sameRoot(r.root, clean));
      if (kept.length >= MAX_CONSENTS) return invalid();
      const record: ReadConsentRecord = {
        id: randomBytes(16).toString("hex"),
        root: clean,
        grantedAt: Date.now(),
      };
      await saveReadConsents(env, { ...store, blocked: [...kept, record] });
      return record;
    },
    READ_CONSENTS_LOCK,
  );
}

export async function removeReadBlock(env: Env, id: string): Promise<boolean> {
  const clean = consentId(id);
  return withRuleLock(
    env,
    async () => {
      const store = await loadReadConsents(env);
      const kept = store.blocked.filter((r) => r.id !== clean);
      if (kept.length === store.blocked.length) return false;
      await saveReadConsents(env, { ...store, blocked: kept });
      return true;
    },
    READ_CONSENTS_LOCK,
  );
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
