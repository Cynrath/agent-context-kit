/**
 * Exact-SHA git staging for the development channel (TASK-0129).
 *
 * No shell interpolation: argv is always exact; mutations target an owned
 * staging clone only, while branch inventory reads the product checkout.
 * The environment is minimal, and
 * subprocesses carry bounded timeouts. Production callers inject
 * {@link GitRunner}; tests inject a fake. The offline-egress gate carries a
 * narrow ADR-0039 exception for exactly this file (clone/fetch of the
 * canonical origin plus exact-SHA checkout — never pull/push).
 */

import { spawn } from "node:child_process";
import { ProductUpdateFault } from "./types.js";

export const CANONICAL_ORIGIN = "https://github.com/Cynrath/agent-context-kit.git";
export const GIT_TIMEOUT_MS = 120000;

export interface GitRunOptions {
  dir: string;
  args: readonly string[];
  timeoutMs?: number;
}

export type GitRunner = (
  options: GitRunOptions,
) => Promise<{ code: number; stdout: string; stderr: string }>;

function fail(code: string, message: string): never {
  throw new ProductUpdateFault(code, message);
}

/** Production runner: exact argv, no shell, minimal env, bounded time. */
export function runGit(
  options: GitRunOptions,
): Promise<{ code: number; stdout: string; stderr: string }> {
  const timeoutMs = options.timeoutMs ?? GIT_TIMEOUT_MS;
  return new Promise((resolve) => {
    const child = spawn("git", ["-C", options.dir, ...options.args], {
      shell: false,
      windowsHide: true,
      timeout: timeoutMs,
      env: {
        PATH: process.env["PATH"] ?? "",
        SYSTEMROOT: process.env["SYSTEMROOT"] ?? "",
        HOME: process.env["HOME"] ?? "",
        USERPROFILE: process.env["USERPROFILE"] ?? "",
        GIT_TERMINAL_PROMPT: "0",
        GIT_CONFIG_NOSYSTEM: "1",
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout?.on("data", (chunk: Buffer) => {
      stdout += chunk.toString("utf8").slice(0, 65536 - stdout.length);
    });
    child.stderr?.on("data", (chunk: Buffer) => {
      stderr += chunk.toString("utf8").slice(0, 8192 - stderr.length);
    });
    child.on("error", () => resolve({ code: 127, stdout, stderr: "git spawn failed" }));
    child.on("close", (code) => resolve({ code: code ?? 1, stdout, stderr }));
  });
}

function assertSha(sha: string): void {
  if (!/^[a-f0-9]{40}$/.test(sha)) fail("git-sha", "Git staging needs an exact 40-hex SHA");
}

function assertOrigin(origin: string): void {
  if (origin !== CANONICAL_ORIGIN) {
    fail("git-origin", "Development staging accepts only the canonical repository origin");
  }
}

export interface DevelopmentBranches {
  current: string | null;
  branches: string[];
  remoteFailed: boolean;
}

function selectableBranch(value: string): boolean {
  return (
    /^[A-Za-z0-9][A-Za-z0-9._/-]{0,127}$/.test(value) &&
    !value.includes("..") &&
    !value.includes("//") &&
    value !== "HEAD" &&
    value
      .split("/")
      .every(
        (part) =>
          part !== "" && !part.startsWith(".") && !part.endsWith(".") && !part.endsWith(".lock"),
      )
  );
}

/** Read local refs and optionally canonical remote heads; never mutate a checkout. */
export async function listDevelopmentBranches(
  run: GitRunner,
  options: { stateDir: string; checkoutDir: string | null; remote: boolean },
): Promise<DevelopmentBranches> {
  const branches = new Set<string>();
  let current: string | null = null;
  const add = (branch: string) => {
    if (selectableBranch(branch) && branches.size < 256) branches.add(branch);
  };
  if (options.checkoutDir) {
    const dir = options.checkoutDir;
    const head = await run({
      dir,
      args: ["symbolic-ref", "--quiet", "--short", "HEAD"],
      timeoutMs: 5000,
    });
    const name = head.stdout.trim();
    if (head.code === 0 && selectableBranch(name)) {
      current = name;
      add(name);
    }
    const refs = await run({
      dir,
      args: ["for-each-ref", "--format=%(refname)", "refs/heads", "refs/remotes/origin"],
      timeoutMs: 5000,
    });
    if (refs.code === 0) {
      for (const ref of refs.stdout.split(/\r?\n/)) {
        const match = /^refs\/(?:heads|remotes\/origin)\/(.+)$/.exec(ref);
        if (match?.[1]) add(match[1]);
      }
    }
  }
  let remoteFailed = false;
  if (options.remote) {
    try {
      const refs = await run({
        dir: options.stateDir,
        args: ["ls-remote", "--heads", CANONICAL_ORIGIN],
        timeoutMs: 15000,
      });
      if (refs.code !== 0) remoteFailed = true;
      else {
        for (const line of refs.stdout.split(/\r?\n/)) {
          const match = /^[a-f0-9]{40}\trefs\/heads\/(.+)$/.exec(line);
          if (match?.[1]) add(match[1]);
        }
      }
    } catch {
      remoteFailed = true;
    }
  }
  return { current, branches: [...branches].sort(), remoteFailed };
}

/**
 * Resolve a branch ref to its exact commit SHA against the canonical
 * origin (read-only `ls-remote`). Returns null when the branch is unknown.
 * Used only by explicit development-channel checks; never implicit.
 */
export async function resolveBranchSha(
  run: GitRunner,
  options: { dir: string; origin: string; branch: string },
): Promise<string | null> {
  assertOrigin(options.origin);
  if (
    options.branch === "" ||
    options.branch.length > 128 ||
    /[~^:?*\\[\s$`'";&|<>]/.test(options.branch)
  ) {
    fail("git-branch", "Branch ref is missing or unsafe");
  }
  const result = await run({
    dir: options.dir,
    args: ["ls-remote", options.origin, options.branch],
  });
  if (result.code !== 0) fail("git-ls-remote", "Branch resolution failed");
  for (const line of result.stdout.split("\n")) {
    const m = /^([a-f0-9]{40})\trefs\/heads\/(.+)$/.exec(line.trim());
    if (m?.[1] && m[2] === options.branch) return m[1];
  }
  return null;
}

/**
 * Stage an exact commit into an owned directory: init, origin pin, fetch
 * the single SHA, checkout detached. The target dir must be an owned
 * staging path, never a live checkout (callers enforce; this function
 * refuses to run inside a path holding user work markers is out of scope —
 * pass only owned staging dirs).
 */
export async function stageExactSha(
  run: GitRunner,
  options: { dir: string; origin: string; sha: string; branch: string },
): Promise<void> {
  assertOrigin(options.origin);
  assertSha(options.sha);
  if (
    options.branch === "" ||
    options.branch.length > 128 ||
    /[~^:?*\\[\s$`'";&|<>]/.test(options.branch)
  ) {
    fail("git-branch", "Branch ref is missing or unsafe");
  }
  const steps: readonly (readonly string[])[] = [
    ["init"],
    ["remote", "add", "origin", options.origin],
    ["fetch", "--depth", "1", "origin", options.sha],
    ["checkout", "--detach", options.sha],
    ["log", "-1", "--format=%H"],
  ];
  for (const args of steps) {
    const result = await run({ dir: options.dir, args });
    if (result.code !== 0) {
      fail("git-stage", `Git staging step failed: ${args[0] ?? ""} (exit ${String(result.code)})`);
    }
    if (args[0] === "log" && result.stdout.trim() !== options.sha) {
      fail("git-sha", "Checked-out commit does not match the pinned SHA");
    }
  }
}
