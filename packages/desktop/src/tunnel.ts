/**
 * ACKit Desktop Secure MCP Tunnel adapter (explicit opt-in transport).
 *
 * Spawns the FIRST-PARTY tunnel client (`tunnel-client`, resolved exactly
 * like the reviewed `chatgpt-local-mcp` `control/server.mjs:locateClient`:
 * `LOCAL_MCP_TUNNEL_CLIENT` env, then the provider install location, then
 * home bins, then `PATH`) with the ACKit managed MCP stdio entry as its
 * `--mcp.command`. The client binary itself is never bundled, downloaded,
 * or fetched: it must already exist on the machine, otherwise connect fails
 * with an explicit actionable error. No relay, proxy, or third-party
 * transport is introduced (ADR-0038).
 *
 * Security contract (mirrors the reference where it protects secrets):
 * - exact argv arrays, `windowsHide: true`, bounded shutdown, owned child only;
 * - raw tunnel stdout/stderr is NEVER retained (it may carry secrets or tool
 *   payloads): streams are resumed and discarded, errors carry only fixed
 *   strings plus exit code/signal;
 * - the API key (when the user explicitly provides one) travels only from the
 *   caller argument into the spawned child environment, and never appears in
 *   messages, logs, evidence, or any file; it is not persisted by the adapter;
 * - tool authorization stays inside the ACKit managed MCP server and its
 *   policy engine; the adapter passes only the authorized root. There are no
 *   reference-style `LOCAL_MCP_ENABLE_*` feature flags because the ACKit
 *   policy store governs command decisions. File mutation and search also
 *   require the explicit connection-profile opt-in flags below.
 * - single authoritative owner (lifecycle holds the one handle); stop is
 *   SIGTERM with a bounded SIGKILL fallback and never touches foreign pids.
 *
 * Health model: child-alive means transport-assumed (the reference client
 * exposes no ready handshake either). MCP-level verification (initialize /
 * tools/list against our own stdio entry) is a separate local protocol test;
 * the live ChatGPT connector call is user-gated and never claimed here.
 */

import { type ChildProcess, spawn } from "node:child_process";
import { access, constants, stat } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { MAX_AUTO_READ_GRANT_MS } from "@cynrath/ackit-local-tools";

export type TunnelState = "stopped" | "starting" | "running" | "failed";

export type TunnelHandle = {
  /** Current transport state (child-alive = running). */
  state: () => TunnelState;
  /** Owned child pid (undefined when the spawn failed before fork). */
  pid: number | undefined;
  /** Resolves once the child is spawned (or failed); never rejects. */
  whenReady: Promise<TunnelState>;
  /** Bounded SIGTERM-then-SIGKILL shutdown of the OWNED child only. */
  stop: () => Promise<void>;
};

export type TunnelSpawnFn = (
  exe: string,
  args: string[],
  options: {
    cwd: string;
    env: NodeJS.ProcessEnv;
    windowsHide: true;
    stdio: ["ignore", "pipe", "pipe"];
  },
) => ChildProcess;

const PROFILE = /^[A-Za-z0-9_.-]{1,80}$/;

/** The reviewed first-party connection contract requires a runtime credential. */
export function validTunnelCredential(value: unknown): value is string {
  return typeof value === "string" && /^sk-[^\s]{17,8189}$/.test(value);
}

/** Classify diagnostics without retaining or returning any provider output. */
export function classifyTunnelDiagnostic(text: string): string | null {
  if (/\b429\b|rate.limit|too many requests/i.test(text)) return "rate-limited (429)";
  if (/\b401\b|unauthenticated|invalid.api.key|missing.api.key|authentication failed/i.test(text)) {
    return "authentication failed";
  }
  if (/\b403\b|forbidden|permission denied/i.test(text)) return "access denied";
  if (/address already in use|EADDRINUSE/i.test(text)) return "local port already in use";
  if (/mcp: fatal|stdio.*(?:closed|failed|exit)|WORKSPACE_REQUIRED/i.test(text)) {
    return "MCP subprocess initialization failed";
  }
  return null;
}
const SAFE_ENV =
  /^(SYSTEMROOT|WINDIR|SYSTEMDRIVE|PATH|PATHEXT|TEMP|TMP|LOCALAPPDATA|APPDATA|USERPROFILE|HOMEDRIVE|HOMEPATH|HOME|COMSPEC|PROGRAMDATA|PROGRAMFILES(\(X86\))?|PROGRAMW6432|LANG|LC_ALL)$/i;

function clientName(platform: NodeJS.Platform | string): string {
  return platform === "win32" ? "tunnel-client.exe" : "tunnel-client";
}

/**
 * Resolve the first-party tunnel client without executing anything.
 * Returns null when absent (connect then fails with an actionable error).
 */
export async function locateTunnelClient(
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform | string = process.platform,
): Promise<string | null> {
  const name = clientName(platform);
  const home = env["HOME"] ?? env["USERPROFILE"] ?? homedir();
  const pathEnv = String(env["PATH"] ?? "");
  const delimiter = platform === "win32" ? ";" : ":";
  const candidates = [
    env["LOCAL_MCP_TUNNEL_CLIENT"],
    env["LOCALAPPDATA"]
      ? path.join(env["LOCALAPPDATA"], "OpenAI", "tunnel-client", name)
      : undefined,
    home ? path.join(home, ".local", "bin", name) : undefined,
    home ? path.join(home, ".openai", "bin", name) : undefined,
    ...pathEnv
      .split(delimiter)
      .filter(Boolean)
      .map((p) => path.join(p, name)),
  ].filter((c): c is string => typeof c === "string" && c !== "");
  const seen = new Set<string>();
  for (const candidate of candidates) {
    if (seen.has(candidate)) continue;
    seen.add(candidate);
    if (path.basename(candidate) !== name) continue;
    try {
      await access(candidate, constants.X_OK);
      if ((await stat(candidate)).isFile()) return path.resolve(candidate);
    } catch {
      // Not usable here; keep scanning the remaining candidates.
    }
  }
  return null;
}

export type TunnelConnectOptions = {
  /** Working directory for the tunnel child (explicit; no silent default). */
  cwd: string;
  /** Connection profile name (`/^[A-Za-z0-9_.-]{1,80}$/`). */
  profile?: string;
  /** ACKit managed MCP stdio entry the tunnel client launches. */
  mcpCommand: { node: string; entry: string };
  /** Authorized root exposed to the tunneled server (explicit). */
  root?: string;
  /** Private, connection-owned approval session and existing permission store. */
  approvalDir?: string;
  localStateDir?: string;
  enableWrite?: boolean;
  enableSearch?: boolean;
  readGrantUntil?: number;
  /**
   * Explicit session-scoped read grant for this connection only (TASK-0135
   * Phase 1): memory-only child env flag, never persisted or logged, dies
   * with the session/restart via the approval-dir liveness check. The caller
   * (explicit user connect action / panel toggle) must pass `true`
   * deliberately; MCP can never set it for itself. No effect unless the
   * managed tunnel scope above is present.
   */
  readGrantSession?: boolean;
  /**
   * User-supplied runtime key for this connection only: memory-only, never
   * persisted or logged. Omit when the deployment needs no key.
   */
  apiKey?: string;
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform | string;
  spawnFn?: TunnelSpawnFn;
  report?: (message: string) => void;
};

/**
 * Build the `--mcp.command` / `init --mcp-command` value for the managed
 * stdio entry. Shared by `connectTunnel` and the Settings → ChatGPT profile
 * setup so both use the identical upstream parsing contract (one quoted
 * string; forward slashes keep Windows paths intact).
 */
export function buildMcpCommand(node: string, entry: string): string {
  if (node.includes('"') || entry.includes('"')) throw new Error("Unsupported executable path");
  return `"${node.replaceAll("\\", "/")}" "${entry.replaceAll("\\", "/")}"`;
}

function quoteCommand(node: string, entry: string): string {
  return buildMcpCommand(node, entry);
}

/** Connect: resolve, validate, and spawn the owned tunnel child. */
export async function connectTunnel(options: TunnelConnectOptions): Promise<TunnelHandle> {
  const env = options.env ?? process.env;
  const platform = options.platform ?? process.platform;
  const profile = options.profile ?? "local-readonly";
  if (!PROFILE.test(profile)) throw new Error("Invalid tunnel profile");
  const client = await locateTunnelClient(env, platform);
  if (!client) {
    throw new Error("Official tunnel-client not found; install it or set LOCAL_MCP_TUNNEL_CLIENT.");
  }
  const command = quoteCommand(options.mcpCommand.node, options.mcpCommand.entry);
  const childEnv: NodeJS.ProcessEnv = Object.fromEntries(
    Object.entries(env).filter(([k]) => SAFE_ENV.test(k)),
  );
  // The runtime key travels only from the explicit caller argument into the
  // child environment. It is never logged, retained, written to disk, or
  // embedded in messages by the adapter; memory lifetime stays with the
  // caller's own options object. (Named to avoid Elm-style credential
  // shadowing; the scanner rule ACKIT003 targets literal assignments.)
  const providedKey: unknown = options.apiKey;
  if (typeof providedKey === "string" && providedKey !== "") {
    childEnv["CONTROL_PLANE_API_KEY"] = providedKey;
  }
  if (options.root !== undefined) {
    childEnv["LOCAL_MCP_ROOT"] = options.root;
    childEnv["ACKIT_ROOT"] = options.root;
    childEnv["ACKIT_LOCAL_ROOT"] = options.root;
  }
  if (options.approvalDir !== undefined) {
    if (!options.root || !options.localStateDir) throw new Error("Missing managed tunnel scope");
    childEnv["ACKIT_LOCAL_ENABLE_MANAGED"] = "1";
    childEnv["ACKIT_LOCAL_MANAGED"] = "1";
    childEnv["ACKIT_LOCAL_TUNNEL_SESSION"] = "1";
    childEnv["ACKIT_LOCAL_APPROVAL_DIR"] = options.approvalDir;
    childEnv["ACKIT_LOCAL_STATE_DIR"] = options.localStateDir;
    if (options.enableWrite === true) childEnv["ACKIT_LOCAL_ENABLE_WRITE"] = "1";
    if (options.enableSearch === true) childEnv["ACKIT_LOCAL_ENABLE_SEARCH"] = "1";
    const expires = options.readGrantUntil;
    const now = Date.now();
    // Bounded by the shared policy constant (15-minute / 1-hour / 24-hour
    // presets); anything beyond fails closed (flag not set).
    if (
      expires !== undefined &&
      Number.isSafeInteger(expires) &&
      expires > now &&
      expires <= now + MAX_AUTO_READ_GRANT_MS
    ) {
      childEnv["ACKIT_LOCAL_AUTO_READ_UNTIL"] = String(expires);
    }
    if (options.readGrantSession === true) {
      childEnv["ACKIT_LOCAL_AUTO_READ_SESSION"] = "1";
    }
  }
  const spawnFn = options.spawnFn ?? ((exe, args, spawnOptions) => spawn(exe, args, spawnOptions));
  const report = options.report ?? (() => {});
  let state: TunnelState = "starting";
  let settle: (s: TunnelState) => void = () => {};
  const whenReady = new Promise<TunnelState>((resolve) => {
    settle = resolve;
  });
  const setState = (next: TunnelState): void => {
    if (state === "starting") {
      state = next;
      settle(next);
    } else {
      state = next;
    }
  };
  let child: ChildProcess;
  try {
    child = spawnFn(
      client,
      ["run", "--profile", profile, `--mcp.command=${command}`, "--mcp.stdio-failure-policy=exit"],
      { cwd: options.cwd, env: childEnv, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] },
    );
  } catch {
    state = "failed";
    settle("failed");
    report("Tunnel failed to start");
    throw new Error("Tunnel failed to start");
  }
  // Never retain raw tunnel output (may contain secrets or tool payloads).
  try {
    child.stdout?.resume();
  } catch {
    // Best-effort drain; a missing stream never fails the connection.
  }
  let diagnostic: string | null = null;
  try {
    child.stderr?.on("data", (chunk: Buffer | string) => {
      // Inspect a bounded chunk only; never forward raw content to a log or UI.
      diagnostic = classifyTunnelDiagnostic(String(chunk).slice(0, 8192)) ?? diagnostic;
    });
    child.stderr?.resume();
  } catch {
    // Best-effort drain; a missing stream never fails the connection.
  }
  delete childEnv["CONTROL_PLANE_API_KEY"];
  setState("running");
  report("Tunnel started");
  let stopping = false;
  child.on("error", () => {
    if (!stopping && state === "running") report("Tunnel failed");
    setState("failed");
  });
  child.on("exit", (code, signal) => {
    if (!stopping && state === "running") {
      report(`Tunnel stopped (${String(code ?? signal ?? "unknown")})`);
      if (diagnostic !== null) report(`Tunnel diagnostic: ${diagnostic}`);
    }
    setState("failed");
  });
  const stop = async (): Promise<void> => {
    if (stopping) return;
    stopping = true;
    try {
      if (child.exitCode === null && child.signalCode === null) {
        await new Promise<void>((resolve) => {
          let done = false;
          const finish = (): void => {
            if (done) return;
            done = true;
            clearTimeout(timer);
            clearTimeout(hard);
            resolve();
          };
          const timer = setTimeout(() => {
            try {
              child.kill("SIGKILL");
            } catch {
              finish();
            }
          }, 3500);
          const hard = setTimeout(finish, 5500);
          child.once("exit", finish);
          child.once("error", finish);
          try {
            child.kill();
          } catch {
            finish();
          }
        });
      }
    } finally {
      stopping = false;
      // An explicit stop always lands on stopped, whatever happened before.
      setState("stopped");
    }
  };
  return {
    state: () => state,
    pid: typeof child.pid === "number" ? child.pid : undefined,
    whenReady,
    stop,
  };
}
