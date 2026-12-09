/**
 * ACKit local-tools policy core (permission boundary).
 *
 * Ported from reviewed `chatgpt-local-mcp` `mcp/src/policy/core.ts`
 * (MIT, Eduard Ruzga and Desktop Commander Contributors; see LICENSE).
 * ackit-ignore:ACKIT005 reviewed upstream revision pin, not a credential
 * Reviewed revision: c399fd38b19b280acf375387ec8448e648e650a3.
 *
 * Deliberate ACKit differences (ADR-0036):
 * - ACKit brand/state roots (`ACKit/local-tools`); canonical env prefix
 *   `ACKIT_LOCAL_*` with `LOCAL_MCP_*` fallback for migration review.
 * - No hosted transport, remote telemetry, or provider-specific wording;
 *   approval previews are provider-neutral ("managed profile").
 * - Tmp prefix `.ackit-`; audit action names preserved where canonical.
 * - `protectedWrite` guards ACKit install/state/task/config paths and allows
 *   only flat document examples outside the guarded set.
 */

import { createHash, randomBytes, randomUUID } from "node:crypto";
import { constants, type Stats } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

export type Args = Record<string, unknown>;
export type Env = NodeJS.ProcessEnv;

export class PolicyFault extends Error {
  constructor(public readonly code: string) {
    super(code);
  }
}

export const invalid = (): never => {
  throw new PolicyFault("INVALID_ARGUMENT");
};

export const denied = (): never => {
  throw new PolicyFault("POLICY_DENIED");
};

/** Standalone audit append with the same hardening as LocalCore.audit, for
 * resident-side events (grant auto-apply, revocation) that have no LocalCore. */
export async function auditEvent(
  env: Env,
  action: string,
  target: string,
  outcome: string,
  detail = "",
): Promise<void> {
  const base = stateBase(env, true);
  await fs.mkdir(base, { recursive: true, mode: 0o700 });
  await noLinks(base);
  const file = path.join(base, "audit.jsonl");
  const st = await statMaybe(file);
  if (st && (!st.isFile() || st.isSymbolicLink() || st.nlink !== 1)) denied();
  const h = await fs.open(
    file,
    constants.O_APPEND | constants.O_CREAT | constants.O_WRONLY | constants.O_NOFOLLOW || 0,
    0o600,
  );
  try {
    const actual = await h.stat();
    if (!actual.isFile() || actual.nlink !== 1) denied();
    await h.appendFile(
      `${JSON.stringify({
        utc: new Date().toISOString(),
        id: randomBytes(16).toString("hex"),
        action,
        path: target,
        outcome,
        detail: detail.slice(0, 160),
      })}\n`,
      "utf8",
    );
  } finally {
    await h.close();
  }
}

export const sensitivePattern =
  /-----BEGIN (?:[A-Z ]*PRIVATE KEY|OPENSSH PRIVATE KEY)-----|\bsk-(?:proj-)?[A-Za-z0-9_-]{20,}/i;

export const MAX_TEXT = 100_000;
export const MAX_DOC = 20 * 1024 * 1024;

/**
 * Upper bound for an explicit session read grant timestamp
 * (`ACKIT_LOCAL_AUTO_READ_UNTIL`). Covers the 15-minute / 1-hour / 24-hour
 * duration presets (TASK-0135): the grant is always an explicit opt-in with
 * per-operation revalidation, never ambient. The resident keeps issuing its
 * 30-minute default; longer presets arrive only through explicit caller
 * options (tunnel/panel) and fail closed beyond this bound.
 */
export const MAX_AUTO_READ_GRANT_MS = 24 * 60 * 60_000;

export const BLOCKED_DIRS = new Set(
  "node_modules __pycache__ secrets credentials private vendor dist build".split(" "),
);

const BLOCKED_EXT = new Set(
  ".pem .key .p12 .pfx .kdbx .sqlite .db .bak .zip .tar .gz .7z .rar".split(" "),
);

export const READ_EXT = new Set(
  ".txt .md .json .jsonc .yml .yaml .toml .xml .html .css .js .mjs .cjs .jsx .ts .mts .cts .tsx .py .cs .csproj .sln .razor .sql .ps1 .sh .config .svg .gitignore-example".split(
    " ",
  ),
);

const WRITE_EXT = new Set(
  ".txt .md .json .jsonc .yml .yaml .toml .xml .html .css .js .mjs .cjs .jsx .ts .mts .cts .tsx .py .cs .csproj .razor .sql .ps1 .sh".split(
    " ",
  ),
);

const SENSITIVE_NAMES = new Set(
  "id_rsa id_ed25519 id_ecdsa authorized_keys known_hosts credentials config.json token.json secrets.json settings.local.json".split(
    " ",
  ),
);

const PROTECTED_SEGMENTS = new Set([
  "windows",
  "system32",
  "syswow64",
  "program files",
  "program files (x86)",
  "programdata",
  "system volume information",
  "$recycle.bin",
  "recovery",
  "boot",
  "efi",
  "appdata",
  "microsoft",
  "windowsapps",
  "application data",
  "documents and settings",
]);

const EXAMPLE_EXT = new Set([".md", ".txt", ".xlsx", ".docx", ".pdf", ".pptx"]);
const DOC_NAMES = new Set([
  "AGENTS.md",
  "CLAUDE.md",
  "GEMINI.md",
  "README.md",
  "CHANGELOG.md",
  "CONTRIBUTING.md",
  "SECURITY.md",
]);

const win = process.platform === "win32";
const SERVICE_ROOT = fileURLToPath(new URL("../../", import.meta.url));

export const hash = (bytes: Buffer): string => createHash("sha256").update(bytes).digest("hex");

export const equal = (a: string, b: string): boolean =>
  win
    ? path.normalize(a).toLowerCase() === path.normalize(b).toLowerCase()
    : path.normalize(a) === path.normalize(b);

export function within(base: string, target: string): boolean {
  const rel = path.relative(base, target);
  return rel === "" || (!path.isAbsolute(rel) && rel !== ".." && !rel.startsWith(`..${path.sep}`));
}

export const rel = (root: string, p: string): string => path.relative(root, p) || ".";

export function isObject(v: unknown): v is Args {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

export function keys(a: Args, allowed: string[], required: string[] = []): void {
  if (
    Object.keys(a).some((k) => !allowed.includes(k)) ||
    required.some((k) => !Object.hasOwn(a, k))
  ) {
    invalid();
  }
}

export function string(v: unknown, max = 1024): string {
  if (typeof v !== "string" || v.length === 0 || v.length > max || v.includes("\0")) {
    return invalid();
  }
  return v;
}

export function integer(v: unknown, min: number, max: number): number {
  if (typeof v !== "number" || !Number.isSafeInteger(v) || v < min || v > max) {
    return invalid();
  }
  return v;
}

export async function statMaybe(p: string): Promise<Stats | null> {
  try {
    return await fs.lstat(p);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw e;
  }
}

export async function noLinks(p: string): Promise<void> {
  const st = await statMaybe(p);
  if (st?.isSymbolicLink()) invalid();
}

export function validateComponent(part: string): void {
  const lower = part.toLowerCase();
  if (
    PROTECTED_SEGMENTS.has(lower) ||
    /[ .]$/.test(part) ||
    part.includes(":") ||
    /^(CON|PRN|AUX|NUL|COM[1-9¹²³]|LPT[1-9¹²³])(?:\.|$)/i.test(part)
  ) {
    invalid();
  }
  if (
    part.startsWith(".") ||
    BLOCKED_DIRS.has(lower) ||
    SENSITIVE_NAMES.has(lower) ||
    /secret|credential|token/.test(lower) ||
    lower.endsWith(".env") ||
    lower.startsWith("id_")
  ) {
    invalid();
  }
}

function envOf(env: Env, name: string): string | undefined {
  const direct = env[name];
  if (typeof direct === "string" && direct.length > 0) return direct;
  const legacy = env[name.replace(/^ACKIT_LOCAL_/, "LOCAL_MCP_")];
  return typeof legacy === "string" && legacy.length > 0 ? legacy : undefined;
}

export function localFlag(env: Env, name: string): string | undefined {
  return envOf(env, name);
}

export async function validateRoot(root: string, env: Env): Promise<void> {
  if (!path.isAbsolute(root) || equal(root, path.parse(root).root)) invalid();
  let isDir = false;
  try {
    isDir = (await fs.stat(root)).isDirectory();
  } catch {
    isDir = false;
  }
  if (!isDir) invalid();
  const home = await fs.realpath(os.homedir()).catch(() => os.homedir());
  if (within(root, home)) invalid();
  if (win) {
    const segs = root.slice(path.parse(root).root.length).split(path.sep);
    if (segs.some((p) => PROTECTED_SEGMENTS.has(p.toLowerCase()))) invalid();
    for (const k of [
      "SYSTEMROOT",
      "WINDIR",
      "PROGRAMFILES",
      "PROGRAMFILES(X86)",
      "PROGRAMDATA",
      "APPDATA",
      "LOCALAPPDATA",
    ]) {
      const raw = env[k];
      if (!raw) continue;
      const resolved = await fs.realpath(raw).catch(() => path.resolve(raw));
      if (within(root, resolved) || within(resolved, root)) invalid();
    }
  } else {
    for (const p of [
      "/etc",
      "/usr",
      "/bin",
      "/sbin",
      "/dev",
      "/proc",
      "/sys",
      "/System",
      "/Library",
      "/private/etc",
    ]) {
      const resolved = await fs.realpath(p).catch(() => p);
      if (within(root, resolved) || within(resolved, root)) invalid();
    }
  }
}

export function stateBase(env: Env, audit = false): string {
  const legacy = envOf(env, "ACKIT_LOCAL_STATE_DIR");
  if (legacy !== undefined) return legacy;
  const base = env["LOCALAPPDATA"] ?? path.join(os.homedir(), audit ? ".local/state" : ".config");
  return path.join(base, "ACKit", "local-tools");
}

export async function boundedBytes(file: string, limit: number): Promise<Buffer> {
  const st = await fs.lstat(file);
  if (!st.isFile() || st.isSymbolicLink() || st.nlink !== 1 || st.size > limit) invalid();
  const handle = await fs.open(file, constants.O_RDONLY | constants.O_NOFOLLOW || 0);
  try {
    const before = await handle.stat();
    if (
      !before.isFile() ||
      before.nlink !== 1 ||
      before.size > limit ||
      before.dev !== st.dev ||
      before.ino !== st.ino
    ) {
      invalid();
    }
    const bytes = Buffer.alloc(limit + 1);
    let n = 0;
    while (n < bytes.length) {
      const { bytesRead } = await handle.read(bytes, n, bytes.length - n, n);
      if (!bytesRead) break;
      n += bytesRead;
    }
    if (n > limit) invalid();
    const after = await fs.lstat(file);
    if (
      !after.isFile() ||
      after.isSymbolicLink() ||
      after.dev !== before.dev ||
      after.ino !== before.ino ||
      after.nlink !== 1
    ) {
      invalid();
    }
    return bytes.subarray(0, n);
  } finally {
    await handle.close();
  }
}

/**
 * Unique same-directory staging path for gated writers. Timestamp plus
 * cryptographic randomness: concurrent writers never share a staging file,
 * and publication below uses exclusive create so a collision fails closed
 * instead of silently overwriting another writer's staging.
 */
export function uniqueStagePath(dir: string): string {
  return path.join(dir, `.ackit-stage-${Date.now()}-${randomBytes(8).toString("hex")}.tmp`);
}

export async function atomicWrite(
  file: string,
  data: string | Buffer,
  createOnly = false,
): Promise<void> {
  const tmp = path.join(path.dirname(file), `.ackit-${randomUUID()}.tmp`);
  let owned = false;
  try {
    const h = await fs.open(tmp, "wx", 0o600);
    owned = true;
    try {
      await h.writeFile(data);
      await h.sync();
    } finally {
      await h.close();
    }
    if (createOnly) {
      await fs.link(tmp, file);
      await fs.unlink(tmp);
    } else {
      await fs.rename(tmp, file);
    }
    owned = false;
  } finally {
    if (owned) await fs.unlink(tmp).catch(() => undefined);
  }
}

function decode(bytes: Buffer): string {
  if (bytes.includes(0)) return invalid();
  let result: string;
  try {
    result = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return invalid();
  }
  if (sensitivePattern.test(result)) return invalid();
  return result;
}

export class LocalCore {
  private constructor(
    public readonly root: string,
    public readonly env: Env,
  ) {}

  static async open(env: Env = process.env): Promise<LocalCore> {
    const raw = envOf(env, "ACKIT_LOCAL_ROOT");
    if (raw === undefined || !path.isAbsolute(raw)) invalid();
    const root = await fs.realpath(raw as string);
    await validateRoot(root, env);
    const core = new LocalCore(root, env);
    await core.requireSession();
    return core;
  }

  private async active(folder: string): Promise<boolean> {
    try {
      const st = await fs.lstat(folder);
      if (!st.isDirectory() || st.isSymbolicLink()) return false;
      const mark = await fs.lstat(path.join(folder, "active"));
      if (!mark.isFile() || mark.isSymbolicLink()) return false;
      const age = Date.now() - mark.mtimeMs;
      return (
        (envOf(this.env, "ACKIT_LOCAL_MANAGED") === "1" &&
          envOf(this.env, "ACKIT_LOCAL_TUNNEL_SESSION") !== "1") ||
        (age >= -2000 && age <= 12000)
      );
    } catch {
      return false;
    }
  }

  async requireSession(): Promise<void> {
    if (envOf(this.env, "ACKIT_LOCAL_MANAGED") === "1") {
      const folder = envOf(this.env, "ACKIT_LOCAL_APPROVAL_DIR");
      if (folder === undefined || !path.isAbsolute(folder) || !(await this.active(folder))) {
        denied();
      }
    }
  }

  /**
   * True when a generic file/document write must be refused.
   *
   * Protected: installation artefacts (the service package itself),
   * anything outside the authorized root, ACKit control paths (state, task,
   * evidence, decisions, source, tests, schemas, templates, scripts, build
   * output, dependencies) and control leaves (manifests, lockfiles, action,
   * repo config). Typed ACKit state transitions use the canonical core
   * stores instead and never pass through this gate.
   *
   * Writable (subject to extension/approval/digest gates): user project
   * files, flat `examples/` document fixtures and current prose docs outside
   * the guarded task/evidence/decision stores.
   */
  protectedWrite(p: string): boolean {
    if (within(SERVICE_ROOT, p)) return true;
    if (!within(this.root, p)) return true;
    const parts = path.relative(this.root, p).split(path.sep);
    const first = parts[0]?.toLowerCase() ?? "";
    const CONTROL_TOP = new Set([
      ".git",
      ".ackit",
      ".agents",
      "dist",
      "node_modules",
      "coverage",
      "artifacts",
      "packages",
      "extensions",
      "scripts",
      "src",
      "tests",
      "schemas",
      "templates",
      "benchmarks",
    ]);
    if (CONTROL_TOP.has(first)) return true;
    if (first === "docs") {
      const second = parts[1]?.toLowerCase() ?? "";
      // Task, evidence and decision stores bypass nothing via generic writes.
      if (second === "tasks" || second === "evidence" || second === "decisions") return true;
      if (parts.length >= 2 && path.extname(p).toLowerCase() === ".md") return false;
      return true;
    }
    if (parts[0] === "examples") {
      if (parts.length === 1) return true;
      if (
        parts.length === 2 &&
        EXAMPLE_EXT.has(path.extname(p).toLowerCase()) &&
        ![...DOC_NAMES].some((name) => name.toLowerCase() === parts[1]?.toLowerCase()) &&
        !/^instructions\.md$/i.test(parts[1] ?? "")
      ) {
        return false;
      }
      return true;
    }
    const leaf = parts[parts.length - 1]?.toLowerCase() ?? "";
    if (
      leaf === "package.json" ||
      leaf === "pnpm-lock.yaml" ||
      leaf === "pnpm-workspace.yaml" ||
      leaf === "action.yml" ||
      leaf === "ackit.yml"
    ) {
      return true;
    }
    if (parts.length === 1 && DOC_NAMES.has(parts[0] ?? "")) return false;
    // All other in-root user files are writable through the gated path.
    return false;
  }

  async safePath(
    value: unknown,
    options: { allowRoot?: boolean; write?: boolean; textWrite?: boolean; absolute?: boolean } = {},
  ): Promise<string> {
    if (
      typeof value !== "string" ||
      value.length > 1024 ||
      value.includes("\0") ||
      (!win && value.includes("\\"))
    ) {
      return invalid();
    }
    const raw = value.trim() ? value : ".";
    if (
      raw.startsWith("~") ||
      raw.startsWith("//") ||
      raw.startsWith("\\\\") ||
      raw.split(win ? /[\\/]/ : /\//).includes("..")
    ) {
      invalid();
    }
    let relPath: string;
    if (path.isAbsolute(raw)) {
      if (!options.absolute || !within(this.root, path.normalize(raw))) invalid();
      relPath = path.relative(this.root, raw) || ".";
    } else {
      if (path.parse(raw).root) invalid();
      relPath = raw;
    }
    let current = this.root;
    for (const part of relPath.split(win ? /[\\/]/ : /\//)) {
      if (!part || part === ".") continue;
      validateComponent(part);
      current = path.join(current, part);
      await noLinks(current);
    }
    if (
      !within(this.root, current) ||
      (!options.allowRoot && equal(current, this.root)) ||
      BLOCKED_EXT.has(path.extname(current).toLowerCase())
    ) {
      invalid();
    }
    const st = await statMaybe(current);
    if (st && !equal(await fs.realpath(current), current)) invalid();
    if (options.write !== undefined && options.write) {
      if (
        envOf(this.env, "ACKIT_LOCAL_ENABLE_WRITE") !== "1" ||
        equal(current, this.root) ||
        this.protectedWrite(current)
      ) {
        denied();
      }
      if (options.textWrite === true && !WRITE_EXT.has(path.extname(current).toLowerCase())) {
        invalid();
      }
    } else if (options.textWrite === true) {
      if (
        envOf(this.env, "ACKIT_LOCAL_ENABLE_WRITE") !== "1" ||
        equal(current, this.root) ||
        this.protectedWrite(current)
      ) {
        denied();
      }
      if (!WRITE_EXT.has(path.extname(current).toLowerCase())) invalid();
    }
    return current;
  }

  async approvedPath(value: unknown, directoryOK = false): Promise<string> {
    if (typeof value !== "string" || !value.trim()) invalid();
    const p = await this.safePath(value, { absolute: true, allowRoot: directoryOK });
    const st = await statMaybe(p);
    if (
      !st ||
      !(st.isFile() || (directoryOK && st.isDirectory())) ||
      (st.isFile() && (st.nlink !== 1 || st.size > MAX_DOC))
    ) {
      invalid();
    }
    return p;
  }

  async readText(file: string): Promise<string> {
    if (!READ_EXT.has(path.extname(file).toLowerCase())) invalid();
    return decode(await boundedBytes(file, MAX_TEXT));
  }

  async digest(file: string, max: number = MAX_DOC): Promise<string | null> {
    const st = await statMaybe(file);
    if (!st) return null;
    return hash(await boundedBytes(file, max));
  }

  async audit(action: string, target: string, outcome: string, detail = ""): Promise<void> {
    await auditEvent(this.env, action, target, outcome, detail);
  }

  async consent(
    kind: string,
    action: string,
    target: string,
    preview: string,
    choices: string[],
  ): Promise<string> {
    const folder = envOf(this.env, "ACKIT_LOCAL_APPROVAL_DIR");
    if (folder === undefined || !path.isAbsolute(folder) || !(await this.active(folder))) {
      return "deny";
    }
    const id = randomBytes(24).toString("hex");
    const pending = path.join(folder, `${id}.request.json`);
    const decision = path.join(folder, `${id}.decision.json`);
    const tmp = path.join(folder, `${id}.tmp`);
    const until = performance.now() + 60_000;
    const connected = envOf(this.env, "ACKIT_LOCAL_TUNNEL_SESSION") === "1";
    const visiblePreview = connected
      ? "Connected MCP: approved data and results may be transmitted to the connected client.\n" +
        preview
          .replaceAll("stays in the local managed profile.", "may reach the connected client.")
          .replaceAll("stay in the local managed profile.", "may reach the connected client.")
      : preview;
    const payload = JSON.stringify({
      id,
      kind,
      action,
      target,
      preview: visiblePreview,
      choices,
      expires: Date.now() + 60_000,
    });
    if (Buffer.byteLength(payload) > 100_000) return "deny";
    try {
      await fs.writeFile(tmp, payload, { flag: "wx", mode: 0o600 });
      await fs.rename(tmp, pending);
      let publicationSeen: number | undefined;
      while (performance.now() < until && (await this.active(folder))) {
        const decisionStat = await statMaybe(decision);
        if (decisionStat) {
          if (!decisionStat.isFile() || decisionStat.isSymbolicLink() || decisionStat.size > 4096) {
            return "deny";
          }
          // The broker publishes without overwrite via link(tmp, decision),
          // then removes tmp. Never consume a multiply linked decision.
          // Allow that short publication interval to settle, without
          // extending the original approval expiry or weakening boundedBytes.
          if (decisionStat.nlink === 2) {
            publicationSeen ??= performance.now();
            if (performance.now() - publicationSeen >= 1500) return "deny";
            await sleep(50);
            continue;
          }
          if (decisionStat.nlink !== 1) return "deny";
          const response: unknown = JSON.parse(
            (await boundedBytes(decision, 4096)).toString("utf8"),
          );
          if (
            isObject(response) &&
            response["id"] === id &&
            typeof response["choice"] === "string" &&
            choices.includes(response["choice"] as string) &&
            performance.now() < until &&
            (await this.active(folder))
          ) {
            return response["choice"] as string;
          }
          return "deny";
        }
        await sleep(100);
      }
      return "deny";
    } catch {
      return "deny";
    } finally {
      for (const p of [tmp, pending, decision]) await fs.unlink(p).catch(() => undefined);
    }
  }

  /**
   * Session vs timed grant kind for read auto-approval (TASK-0135 Phase 1).
   * `timed` = explicit `ACKIT_LOCAL_AUTO_READ_UNTIL` timestamp (bounded by
   * `MAX_AUTO_READ_GRANT_MS`, covering the 15-minute / 1-hour / 24-hour
   * presets; set by the tunnel adapter from an explicit caller arg, never by
   * MCP).
   * `session` = explicit `ACKIT_LOCAL_AUTO_READ_SESSION=1` (set by the tunnel
   * adapter from an explicit caller opt-in or a recorded explicit session
   * consent, never by MCP); dies with the session/restart via requireSession
   * + approval-dir liveness, never by clock. Both revalidate workspace,
   * categories, session, and path identity on EVERY operation; revocation of
   * the exact root or an explicit deny fails closed immediately.
   *
   * TASK-0149: the authoritative check moved to the shared session-grant
   * store (`session-grants.js`) so per-call env copies cannot lose or forge
   * grants. This legacy env path stays as a fallback for tunnel-seeded read
   * grants only; the store is checked first.
   */
  private async readGrantKind(action: string, p: string): Promise<"timed" | "session" | null> {
    if (
      (action !== "READ FILE" && action !== "LIST DIRECTORY") ||
      this.env["ACKIT_LOCAL_MANAGED"] !== "1" ||
      this.env["ACKIT_LOCAL_TUNNEL_SESSION"] !== "1"
    )
      return null;
    const session = this.env["ACKIT_LOCAL_AUTO_READ_SESSION"] === "1";
    const expires = Number(this.env["ACKIT_LOCAL_AUTO_READ_UNTIL"]);
    const now = Date.now();
    const timed =
      Number.isSafeInteger(expires) && expires > now && expires <= now + MAX_AUTO_READ_GRANT_MS;
    if (!session && !timed) return null;
    // Re-read authorization on every automatic operation. A grant never
    // survives revocation of its exact selected workspace or explicit deny.
    const { loadAccess, loadCategories } = await import("./settings.js");
    const access = await loadAccess(this.env);
    if (!access?.workspaces.some((root) => equal(root, this.root))) denied();
    if ((await loadCategories(this.env)).categories.read === "deny") denied();
    await this.requireSession();
    const checked = await this.safePath(p, {
      absolute: true,
      allowRoot: action === "LIST DIRECTORY",
    });
    if (!equal(checked, p)) denied();
    if (session) return "session";
    return Date.now() < expires ? "timed" : null;
  }

  /**
   * Canonical category grant check (TASK-0149).
   *
   * Maps the action to its canonical category (`read` / `file-write` /
   * `doc-write` / `search`), then checks the single authoritative session
   * store first and the legacy read env fallback second. Every hit is
   * revalidated (workspace, category policy, capability flags, session
   * liveness, path identity) and fail-closes on any mismatch. Returns the
   * category + kind, or null when no grant covers this operation.
   */
  private async sessionGrantKind(
    action: string,
    p: string,
  ): Promise<{ category: string; kind: "session" | "timed" | "persistent" } | null> {
    if (this.env["ACKIT_LOCAL_MANAGED"] !== "1" || this.env["ACKIT_LOCAL_TUNNEL_SESSION"] !== "1") {
      return null;
    }
    const grants = await import("./session-grants.js");
    const category = grants.categoryForAction(action);
    if (category === null) return null;
    const now = Date.now();
    // TASK-0152 connection-independent policy: an explicit deny in the
    // persistent policy wins over everything below, including live
    // transient grants (revocation applies without delay). Absent file =
    // no policy (legacy behavior); corrupt file = fail closed.
    try {
      const { loadPermissionPolicy, resolveEffectiveCategory, effectiveAllows } = await import(
        "./permission-policy.js"
      );
      const policy = await loadPermissionPolicy(this.env);
      if (policy !== null) {
        const effective = resolveEffectiveCategory(policy, this.root, category, now);
        if (effective.effective === "deny") {
          await this.audit(action, rel(this.root, p), "denied", "explicit permission-policy deny");
          throw new PolicyFault("APPROVAL_DENIED");
        }
        if (effective.effective === "allow" && effectiveAllows(effective)) {
          await this.revalidateGrant(action, p, category);
          const kind = effective.kind === "persistent" ? "persistent" : "timed";
          await this.audit(
            action,
            rel(this.root, p),
            "approved",
            `explicit ${kind} permission-policy grant`,
          );
          // Liveness recheck without recursion: reload and re-resolve; a
          // changed or vanished policy fails closed instead of serving.
          const fresh = await loadPermissionPolicy(this.env);
          if (fresh === null) {
            denied();
          } else {
            const again = resolveEffectiveCategory(fresh, this.root, category, Date.now());
            if (again.effective !== "allow" || !effectiveAllows(again)) denied();
          }
          return { category, kind };
        }
      }
    } catch (error) {
      if (error instanceof PolicyFault && error.code === "APPROVAL_DENIED") throw error;
      denied();
    }
    // Authoritative store first: survives per-call env copies and is shared
    // between the MCP child and the resident revoker.
    try {
      const store = await grants.loadSessionGrants(this.env);
      const active = grants.findActiveGrant(store, this.root, category, now);
      if (active !== undefined) {
        await this.revalidateGrant(action, p, category);
        return { category, kind: active.kind };
      }
    } catch {
      denied();
    }
    // Legacy read env fallback (tunnel-seeded + pre-store modal grants).
    // New categories (file-write/doc-write/search) have no env fallback:
    // only the store can authorize them.
    if (category === "read") {
      const legacy = await this.readGrantKind(action, p);
      if (legacy !== null) return { category, kind: legacy };
    }
    return null;
  }

  /** Revalidate a store grant hit against live policy. Fail-closed. */
  private async revalidateGrant(action: string, p: string, category: string): Promise<void> {
    const { loadAccess, loadCategories } = await import("./settings.js");
    const access = await loadAccess(this.env);
    if (!access?.workspaces.some((root) => equal(root, this.root))) denied();
    const cats = (await loadCategories(this.env)).categories;
    // TASK-0152: connect-time env capability flags (ACKIT_LOCAL_ENABLE_WRITE
    // / _SEARCH) are intentionally NOT rechecked here. They are immutable for
    // the life of the child process and every grant-creation path already
    // gates on them (popup modal gate, set-grant capability gate, explicit
    // tunnel-connect opts, policy activation from an explicit user choice),
    // so a request-time recheck adds no security — it only vetoes legitimate
    // live policy (e.g. session preferences activated after a flag-less
    // connect) and forces reconnects. Deny paths (categories deny, workspace
    // membership, path identity, session liveness) are all preserved below.
    if (category === "read") {
      if (cats.read === "deny") denied();
    } else if (category === "file-write" || category === "doc-write") {
      if (cats.write === "deny") denied();
    } else if (category !== "search") {
      denied();
    }
    await this.requireSession();
    const checked = await this.safePath(p, {
      absolute: true,
      allowRoot: action === "LIST DIRECTORY" || action === "SEARCH",
    });
    if (!equal(checked, p)) denied();
  }

  async authorize(action: string, p: string, preview: string): Promise<void> {
    if (!within(this.root, p)) denied();
    const target = rel(this.root, p);
    // Persistent read block (TASK-0135): a recorded block for this exact root
    // auto-denies eligible managed reads without a popup (audited). It never
    // widens anything: the default for unblocked roots is unchanged.
    if (action === "READ FILE" || action === "LIST DIRECTORY") {
      const { isReadBlocked, loadReadConsents } = await import("./settings.js");
      if (isReadBlocked(await loadReadConsents(this.env), this.root)) {
        await this.audit(action, target, "denied", "explicit persistent read block");
        throw new PolicyFault("APPROVAL_DENIED");
      }
    }
    // TASK-0149 canonical grant check: authoritative session store first,
    // legacy read env fallback second. A hit never widens: the category is
    // fixed by the action, and every operation revalidates.
    const grant = await this.sessionGrantKind(action, p);
    if (grant !== null) {
      const label =
        grant.category === "read"
          ? grant.kind === "session"
            ? "explicit session read grant"
            : "explicit expiring session read grant"
          : `explicit ${grant.kind} ${grant.category} grant`;
      await this.audit(action, target, "approved", label);
      if ((await this.sessionGrantKind(action, p)) === null) denied();
      return;
    }
    await this.audit(action, target, "requested");
    // Native consent choices (TASK-0135 Phase 1d + TASK-0149 categories):
    // deny/once for everything; session + 15m/1h/24h timed grants only for
    // genuinely eligible managed-tunnel canonical actions (READ FILE / LIST
    // DIRECTORY / WRITE FILE / DOCUMENT WRITE / SEARCH). Grants live in the
    // authoritative session store inside the owned approval dir (die with
    // disconnect) and are revalidated on EVERY operation. They can only be
    // created here — from a verified native/broker decision — or via the
    // explicit tunnel/panel opt-in; MCP tool arguments can never set them.
    //
    // TASK-0137 hardening preserved: an ineligible timed/session decision
    // never mutates grant state first (fail closed before touching store or
    // env). TASK-0135 `persistent`/`block` stay read-only: no new
    // write/search persistent default is created here.
    const grants = await import("./session-grants.js");
    const category = grants.categoryForAction(action);
    const managedTunnel =
      this.env["ACKIT_LOCAL_MANAGED"] === "1" && this.env["ACKIT_LOCAL_TUNNEL_SESSION"] === "1";
    const eligible = category !== null && grants.grantEligibleAction(action) && managedTunnel;
    const isRead = action === "READ FILE" || action === "LIST DIRECTORY";
    const choice = await this.consent(
      "operation",
      action,
      p,
      preview,
      eligible
        ? isRead
          ? ["deny", "once", "session", "15m", "1h", "24h", "persistent", "block"]
          : ["deny", "once", "session", "15m", "1h", "24h"]
        : ["deny", "once"],
    );
    if (choice === "block") {
      if (!eligible || !isRead || this.env["ACKIT_LOCAL_MANAGED"] !== "1") {
        await this.audit(action, target, "denied");
        throw new PolicyFault("APPROVAL_DENIED");
      }
      await this.requireSession();
      const { addReadBlock } = await import("./settings.js");
      await addReadBlock(this.env, this.root);
      await this.audit(action, target, "denied", "explicit persistent read block");
      throw new PolicyFault("APPROVAL_DENIED");
    }
    if (choice === "persistent") {
      if (!eligible || !isRead || this.env["ACKIT_LOCAL_MANAGED"] !== "1") {
        await this.audit(action, target, "denied");
        throw new PolicyFault("APPROVAL_DENIED");
      }
      await this.requireSession();
      const { addPersistentReadGrant } = await import("./settings.js");
      const record = await addPersistentReadGrant(this.env, this.root);
      try {
        this.env["ACKIT_LOCAL_AUTO_READ_SESSION"] = "1";
        await grants.addSessionGrant(this.env, this.root, "read", "session");
        await this.audit(action, target, "approved", "explicit persistent read grant");
        if ((await this.sessionGrantKind(action, p)) === null)
          throw new PolicyFault("APPROVAL_DENIED");
      } catch (error) {
        delete this.env["ACKIT_LOCAL_AUTO_READ_SESSION"];
        await grants
          .clearSessionGrants(this.env, { root: this.root, category: "read" })
          .catch(() => 0);
        const { removePersistentReadGrant } = await import("./settings.js");
        await removePersistentReadGrant(this.env, record.id).catch(() => false);
        throw error;
      }
      return;
    }
    if (choice === "session" || choice === "15m" || choice === "1h" || choice === "24h") {
      if (category === null) {
        await this.audit(action, target, "denied");
        denied();
      }
      if (!eligible || this.env["ACKIT_LOCAL_MANAGED"] !== "1") {
        await this.audit(action, target, "denied");
        denied();
      }
      const grantCategory = category as import("./session-grants.js").GrantCategory;
      await this.requireSession();
      // Capability gates: a grant never enables what policy forbids.
      // TASK-0152: the live permission policy is the authority — an explicit
      // deny here refuses creation (the request path would deny it anyway).
      // Connect-time env capability flags no longer veto an explicit per-call
      // popup approval; they remain only as the legacy connect-time seed.
      // Categories deny and every other revalidation still apply per request.
      {
        const { loadPermissionPolicy, resolveEffectiveCategory } = await import(
          "./permission-policy.js"
        );
        let policy: Awaited<ReturnType<typeof loadPermissionPolicy>> = null;
        try {
          policy = await loadPermissionPolicy(this.env);
        } catch {
          await this.audit(action, target, "denied");
          denied();
        }
        if (policy !== null) {
          const effective = resolveEffectiveCategory(policy, this.root, grantCategory, Date.now());
          if (effective.effective === "deny") {
            await this.audit(action, target, "denied", "explicit permission-policy deny");
            throw new PolicyFault("APPROVAL_DENIED");
          }
        }
      }
      const kind = choice === "session" ? "session" : "timed";
      let expiresAt: number | undefined;
      if (kind === "timed") {
        const ms =
          choice === "15m" ? 15 * 60_000 : choice === "1h" ? 60 * 60_000 : 24 * 60 * 60_000;
        if (!(ms > 0 && ms <= MAX_AUTO_READ_GRANT_MS)) denied();
        expiresAt = Date.now() + ms;
      }
      // Legacy read env mirror (backward compat for tunnel-seeded readers);
      // the store below is authoritative.
      if (grantCategory === "read") {
        if (kind === "session") {
          this.env["ACKIT_LOCAL_AUTO_READ_SESSION"] = "1";
        } else {
          this.env["ACKIT_LOCAL_AUTO_READ_UNTIL"] = String(expiresAt as number);
        }
      }
      try {
        await grants.addSessionGrant(
          this.env,
          this.root,
          grantCategory,
          kind,
          ...(kind === "timed" ? [expiresAt as number] : []),
        );
      } catch {
        if (grantCategory === "read") {
          delete this.env["ACKIT_LOCAL_AUTO_READ_SESSION"];
          delete this.env["ACKIT_LOCAL_AUTO_READ_UNTIL"];
        }
        await this.audit(action, target, "denied");
        denied();
      }
      const label =
        grantCategory === "read"
          ? kind === "session"
            ? "explicit session read grant"
            : "explicit expiring session read grant"
          : `explicit ${kind} ${grantCategory} grant`;
      await this.audit(action, target, "approved", label);
      if ((await this.sessionGrantKind(action, p)) === null) {
        if (grantCategory === "read") {
          delete this.env["ACKIT_LOCAL_AUTO_READ_SESSION"];
          delete this.env["ACKIT_LOCAL_AUTO_READ_UNTIL"];
        }
        await grants
          .clearSessionGrants(this.env, { root: this.root, category: grantCategory })
          .catch(() => 0);
        denied();
      }
      return;
    }
    if (choice !== "once") {
      await this.audit(action, target, "denied");
      throw new PolicyFault("APPROVAL_DENIED");
    }
    await this.requireSession();
    await this.audit(action, target, "approved");
  }

  async writeText(
    value: unknown,
    content: unknown,
    expected: unknown,
  ): Promise<{ path: string; sha256: string }> {
    const p = await this.safePath(value, { absolute: true, textWrite: true });
    if (
      typeof content !== "string" ||
      Buffer.byteLength(content) > MAX_TEXT ||
      content.includes("\0") ||
      sensitivePattern.test(content)
    ) {
      return invalid();
    }
    if (expected !== null && (typeof expected !== "string" || !/^[a-f0-9]{64}$/.test(expected))) {
      invalid();
    }
    let parentIsDir = false;
    try {
      parentIsDir = (await fs.stat(path.dirname(p))).isDirectory();
    } catch {
      parentIsDir = false;
    }
    if (!parentIsDir) invalid();
    const st = await statMaybe(p);
    const old = st ? await boundedBytes(p, MAX_TEXT) : null;
    const before = old ? hash(old) : null;
    if (before !== expected) invalid();
    const oldText = old ? decode(old) : "";
    const diff = boundedDiff(oldText, content);
    await this.authorize(
      "WRITE FILE",
      p,
      `Changes:\n${diff}\n\nExpected original SHA-256: ${before ?? "NEW FILE"}`,
    );
    const checked = await this.safePath(value, { absolute: true, textWrite: true });
    if (!equal(checked, p) || (await this.digest(p, MAX_TEXT)) !== before) invalid();
    const data = Buffer.from(content, "utf8");
    await atomicWrite(data ? p : p, data, before === null);
    const sha256 = hash(data);
    await this.audit("WRITE FILE", rel(this.root, p), "success", `sha256=${sha256}`);
    return { path: rel(this.root, p), sha256 };
  }
}

function boundedDiff(oldText: string, newText: string): string {
  const lines = (s: string): string[] => s.match(/[^\n]*\n|[^\n]+$/g) ?? [];
  const a = lines(oldText);
  const b = lines(newText);
  let first = 0;
  let last = 0;
  while (first < a.length && first < b.length && a[first] === b[first]) first++;
  while (
    last < a.length - first &&
    last < b.length - first &&
    a[a.length - 1 - last] === b[b.length - 1 - last]
  ) {
    last++;
  }
  if (first === a.length && first === b.length) return "(no content changes)";
  const show = (line: string, prefix: string): string =>
    prefix + line + (line.endsWith("\n") ? "" : "\n\\ No newline at end of file\n");
  const aSlice = a.slice(first, a.length - last);
  const bSlice = b.slice(first, b.length - last);
  const diff =
    `--- current\n+++ proposed\n@@ line ${first + 1} @@\n` +
    aSlice.map((x) => show(x, "-")).join("") +
    bSlice.map((x) => show(x, "+")).join("");
  if (diff.length > 10_000) invalid();
  return diff;
}
