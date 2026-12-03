/**
 * ACKit local-tools process authorization (exact argv, deny/ask/allow).
 *
 * Ported from reviewed `chatgpt-local-mcp` `mcp/src/policy/commands.ts`
 * (MIT, Eduard Ruzga and Desktop Commander Contributors).
 *
 * Deliberate tightening (ADR-0036): the generic `ackit` CLI bridge is NOT
 * provided here. Arbitrary `ackit ...` argv would bypass typed task/evidence/
 * workflow gates. Typed ACKit state transitions are exposed only through the
 * canonical core stores in `src/mcp/managed` with exact schemas and no
 * `force`/shell wrapping. `resolveProgram` therefore denies the bare `ackit`
 * token; use the managed profile tools instead.
 */

import { execFile } from "node:child_process";
import { constants } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import {
  type Args,
  denied,
  type Env,
  equal,
  invalid,
  isObject,
  keys,
  type LocalCore,
  noLinks,
  PolicyFault,
  rel,
  sensitivePattern,
  within,
} from "./core.js";
import type { Rule } from "./settings.js";
import { addExactRule, permission, resolveCwd, showCommand, validateTokens } from "./settings.js";

function sameRule(a: Rule | undefined, b: Rule | undefined): boolean {
  if (a === undefined) return b === undefined;
  if (b === undefined) return false;
  return (
    a.id === b.id &&
    a.pattern === b.pattern &&
    a.decision === b.decision &&
    a.enabled === b.enabled &&
    a.exe === b.exe &&
    a.cwd === b.cwd &&
    a.scope === b.scope &&
    a.expiresAt === b.expiresAt &&
    a.lastUsedAt === b.lastUsedAt
  );
}

export function childEnv(env: Env): Env {
  const allowed = new Set(
    "SYSTEMROOT WINDIR SYSTEMDRIVE COMSPEC PATH PATHEXT TEMP TMP USERPROFILE HOMEDRIVE HOMEPATH HOME APPDATA PROGRAMDATA LANG LC_ALL".split(
      " ",
    ),
  );
  return Object.fromEntries(Object.entries(env).filter(([k]) => allowed.has(k.toUpperCase())));
}

export async function which(name: string, env: Env): Promise<string | null> {
  if (!/^[A-Za-z][A-Za-z0-9_.-]{0,63}$/.test(name)) return null;
  const search = Object.entries(env).find(([k]) => k.toUpperCase() === "PATH")?.[1] ?? "";
  const win = process.platform === "win32";
  const file = win && !/\.exe$/i.test(name) ? `${name}.exe` : name;
  for (const directory of search.split(path.delimiter)) {
    if (!path.isAbsolute(directory)) continue;
    try {
      const p = await fs.realpath(path.join(directory, file));
      if ((await fs.stat(p)).isFile()) {
        await fs.access(p, win ? constants.F_OK : constants.X_OK);
        return p;
      }
    } catch {
      // try next PATH entry
    }
  }
  return null;
}

async function resolveProgram(core: LocalCore, tokens: string[]): Promise<string[]> {
  const head = tokens[0] ?? "";
  if (head.toLowerCase() === "ackit") {
    // No generic CLI bridge: typed managed transitions only.
    denied();
  }
  const exe = await which(head, core.env);
  if (!exe) return invalid();
  if (process.platform === "win32" && !/\.exe$/i.test(exe)) return invalid();
  return [exe, ...tokens.slice(1)];
}

async function operationConsent(
  core: LocalCore,
  action: string,
  cwd: string,
  target: string,
  preview: string,
): Promise<void> {
  await core.audit(action, target, "requested");
  if ((await core.consent("operation", action, cwd, preview, ["deny", "once"])) !== "once") {
    await core.audit(action, target, "denied");
    throw new PolicyFault("APPROVAL_DENIED");
  }
  await core.requireSession();
  await core.audit(action, target, "approved");
}

export async function authorizeCommand(
  core: LocalCore,
  a: Args,
): Promise<{ argv: string[]; cwd: string; target: string }> {
  keys(a, ["command", "cwd"], ["command"]);
  const tokens = validateTokens(a["command"]);
  const shown = showCommand(tokens);
  const raw = a["cwd"] ?? ".";
  if (sensitivePattern.test(shown) || shown.length > 2800) return invalid();
  const before = await permission(core.env, tokens);
  const loc = await resolveCwd(core, raw, before.access);
  const argv = await resolveProgram(core, tokens);
  // Scoped re-evaluation with the exact resolved executable + CWD: rules
  // carrying exe/cwd/scope metadata only match here (fail closed without
  // this context). Legacy rules without metadata behave exactly as before.
  const ctx = { exe: argv[0] ?? "", cwd: loc.cwd };
  const scoped = await permission(core.env, tokens, ctx);
  let choice: string | undefined;
  if (scoped.decision === "deny") {
    await core.audit("RUN COMMAND", loc.target, "denied");
    denied();
  }
  if (scoped.decision === "ask") {
    if (!scoped.rule) {
      await core.audit("RUN COMMAND", loc.target, "requested");
      choice = await core.consent("command", "RUN COMMAND", loc.cwd, shown, [
        "deny",
        "once",
        "ask",
        "always",
        "block",
      ]);
      if (choice === "block") {
        await addExactRule(core.env, tokens, "deny", {
          exe: argv[0] ?? "",
          cwd: loc.cwd,
          scope: "persistent",
        });
        await core.audit("RUN COMMAND", loc.target, "denied");
        denied();
      }
      if (choice === "deny") {
        await core.audit("RUN COMMAND", loc.target, "denied");
        throw new PolicyFault("APPROVAL_DENIED");
      }
      if (choice === "ask" || choice === "always") {
        await addExactRule(core.env, tokens, choice === "always" ? "allow" : "ask", {
          exe: argv[0] ?? "",
          cwd: loc.cwd,
          scope: choice === "always" ? "persistent" : "session",
        });
      }
      await core.audit("RUN COMMAND", loc.target, "approved");
    } else {
      await operationConsent(
        core,
        "RUN COMMAND",
        loc.cwd,
        loc.target,
        `Command: ${shown}\nWorking directory: ${loc.cwd}\nThis program may write files or access the network.\nCommand output stays in the local managed profile.`,
      );
    }
  } else {
    if (loc.external && before.access.external_approval) {
      await operationConsent(
        core,
        "WORKSPACE COMMAND",
        loc.cwd,
        loc.target,
        `Command: ${shown}\nAuthorized workspace: ${loc.cwd}\nAutomatic command approval is enabled, but the external workspace still requires a separate one-time confirmation.\nExecutable may write outside CWD or access the network.`,
      );
    } else {
      await core.audit("RUN COMMAND", loc.target, "approved", "central command rule");
    }
  }
  const after = await permission(core.env, tokens, ctx);
  const current = await resolveCwd(core, raw, after.access);
  if (
    !equal(loc.cwd, current.cwd) ||
    loc.target !== current.target ||
    loc.external !== current.external ||
    before.access.external_approval !== after.access.external_approval ||
    after.decision === "deny"
  ) {
    denied();
  }
  if (choice === "always" || choice === "ask") {
    // The rule was just persisted above for this exact shown command. Verify
    // the persisted rule is the one this consent granted: a concurrent rule
    // change, revocation, disablement or a failed persist must deny rather
    // than run under a different permission than the user approved.
    const expected = choice === "always" ? "allow" : "ask";
    const expectedScope = choice === "always" ? "persistent" : "session";
    if (
      after.rule?.decision !== expected ||
      after.rule.pattern !== shown ||
      after.rule.scope !== expectedScope
    )
      denied();
  } else if (scoped.decision !== after.decision || !sameRule(scoped.rule, after.rule)) {
    denied();
  }
  const checked = await resolveProgram(core, tokens);
  if (
    checked.length !== argv.length ||
    checked.some((x, i) => (i === 0 ? !equal(x, argv[i] ?? "") : x !== argv[i]))
  ) {
    denied();
  }
  await core.requireSession();
  return { argv: checked, cwd: loc.cwd, target: loc.target };
}

export type ProcessResult = { exit_code: number; stdout: string; stderr: string };

export function runCaptured(
  argv: string[],
  cwd: string,
  env: Env,
  timeout: number,
): Promise<ProcessResult> {
  return new Promise((resolve, reject) => {
    const head = argv[0];
    if (!head) {
      reject(new PolicyFault("INVALID_ARGUMENT"));
      return;
    }
    execFile(
      head,
      argv.slice(1),
      {
        cwd,
        env: childEnv(env),
        shell: false,
        windowsHide: true,
        encoding: "utf8",
        timeout,
        maxBuffer: 2 * 1024 * 1024,
      },
      (error, stdout, stderr) => {
        if (
          error &&
          (typeof (error as NodeJS.ErrnoException).code !== "number" ||
            (error as unknown as { killed?: boolean }).killed)
        ) {
          reject(new PolicyFault("LOCAL_IO_ERROR"));
          return;
        }
        if (sensitivePattern.test(stdout) || sensitivePattern.test(stderr)) {
          reject(new PolicyFault("POLICY_DENIED"));
          return;
        }
        const code =
          error && typeof (error as NodeJS.ErrnoException).code === "number"
            ? Number((error as NodeJS.ErrnoException).code)
            : 0;
        resolve({ exit_code: code, stdout, stderr });
      },
    );
  });
}

export async function runCommand(
  core: LocalCore,
  a: Args,
): Promise<{ exit_code: number; stdout: string; stderr: string; truncated: boolean }> {
  const { argv, cwd, target } = await authorizeCommand(core, a);
  try {
    const result = await runCaptured(argv, cwd, core.env, 45000);
    const stdout = result.stdout.slice(0, 30000);
    const stderr = result.stderr.slice(0, 4000);
    await core.audit(
      "RUN COMMAND",
      target,
      result.exit_code === 0 ? "success" : "failed",
      `exit=${result.exit_code}`,
    );
    return {
      exit_code: result.exit_code,
      stdout,
      stderr,
      truncated: stdout.length !== result.stdout.length || stderr.length !== result.stderr.length,
    };
  } catch (e) {
    await core.audit(
      "RUN COMMAND",
      target,
      e instanceof PolicyFault && e.code === "POLICY_DENIED" ? "denied" : "failed",
    );
    throw e;
  }
}

export async function sessionPolicy(core: LocalCore, request: Args): Promise<true> {
  if (!isObject(request["arguments"] as unknown)) return invalid();
  const a = request["arguments"] as Args;
  const name = String(request["name"]);
  if (name === "list_sessions") {
    keys(a, []);
    await core.authorize("LIST SESSIONS", core.root, "List local managed-profile processes.");
    return true;
  }
  if (
    !["read_process_output", "force_terminate", "interact_with_process"].includes(name) ||
    typeof a["pid"] !== "number" ||
    !Number.isSafeInteger(a["pid"]) ||
    (a["pid"] as number) <= 0
  ) {
    denied();
  }
  let preview = `Local managed-profile process PID ${String(a["pid"])}: ${name}`;
  const check = async (): Promise<void> => {
    if (!isObject(request["original"] as unknown)) return denied();
    const original = request["original"] as Args;
    const tokens = validateTokens(original["command"]);
    const auth = await permission(core.env, tokens);
    await resolveCwd(core, original["cwd"] ?? ".", auth.access);
    if (auth.decision === "deny") denied();
  };
  if (name === "interact_with_process") {
    await check();
    if (
      typeof a["input"] !== "string" ||
      (a["input"] as string).length > 1200 ||
      sensitivePattern.test(a["input"] as string)
    ) {
      return invalid();
    }
    const shown = JSON.stringify(a["input"]);
    if (shown.length > 2000) invalid();
    preview += `\nInput can execute code, change files or access the network.\n${shown}`;
  } else {
    preview += "\nProcess output stays in the local managed profile.";
  }
  await core.authorize("ACKIT SESSION", core.root, preview);
  if (name === "interact_with_process") await check();
  return true;
}

export async function authorizeFixed(
  core: LocalCore,
  args: string[],
  target: string,
  action: string,
  preview: string,
): Promise<void> {
  // Typed managed transitions only; no arbitrary argv passthrough.
  // Callers must use exact schemas in src/mcp/managed (no `ackit ...` bridge).
  const tokens = validateTokens(["ackit-managed", ...args]);
  void tokens;
  const before = await permission(core.env, ["ackit-managed", ...args].slice(0, 1));
  void before;
  if (sensitivePattern.test(preview)) denied();
  const where = rel(core.root, target);
  await core.authorize(action, target, preview);
  await core.requireSession();
  void where;
  void noLinks;
  void within;
}
