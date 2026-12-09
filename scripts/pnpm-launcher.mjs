/**
 * Shared development/verification-only pnpm launcher resolver/executor.
 *
 * Problem it fixes: `process.env.npm_execpath` under `pnpm run` on Windows is
 * the NATIVE pnpm executable (`.../@pnpm/exe/.../pnpm.exe`), not a JS file.
 * Passing that path to `process.execPath` makes Node try to load a native
 * binary as JavaScript (`ERR_UNKNOWN_FILE_EXTENSION ".exe"`). PATH probing
 * (`where pnpm`) can also return `.exe`, `.cmd`, `.ps1` or extensionless
 * shell shims that must never be routed through Node.
 *
 * Contract:
 * - Exact argument arrays only; never `shell: true`, never string
 *   concatenation, never `Invoke-Expression`, never executing shim content.
 * - Native entrypoints (`.exe`, POSIX executable) are launched DIRECTLY.
 * - JS entrypoints (`.mjs`/`.cjs`/`.js`) are launched via `process.execPath`.
 * - `.cmd`/`.ps1`/extensionless shims are never executed; they are only used
 *   as hints to locate a real verified executable or JS entrypoint.
 * - Expected version comes from the checkout's `packageManager` pin
 *   (currently `pnpm@11.22.0`); the actual launcher is verified with a bounded
 *   `--version` call. Mismatch/missing/unsupported throws; no silent fallback
 *   to a wrong major, no implicit download, no global mutation.
 * - Lifecycle (`npm_config_user_agent`) is checked separately where the
 *   contract requires `pnpm run` (vs bare `pnpm exec` which lacks lifecycle
 *   metadata). This module never fabricates env evidence.
 * - Errors never include absolute local paths (redacted kinds/versions only).
 * - Product runtime stays offline; this file is dev/verification-only and is
 *   never imported by shipped core (`src/`).
 */
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { runConsumerCommand } from "./consumer-command.mjs";

const VERSION_TIMEOUT_MS = 15_000;
const RUN_TIMEOUT_MS = 300_000;

function repoRootFromHere() {
  return path.resolve(
    path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")),
    "..",
  );
}

function getExpectedSync(repoRoot) {
  const root = repoRoot ?? repoRootFromHere();
  const manifest = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8"));
  const pin = String(manifest.packageManager ?? "");
  const match = /^pnpm@(\d+\.\d+\.\d+)$/.exec(pin);
  if (!match) throw new Error("unsupported packageManager pin (expected pnpm@x.y.z)");
  return { expected: match[1], agentPrefix: `pnpm/${match[1]} `, root };
}

function collectCandidates() {
  const candidates = [];
  const direct = process.env["npm_execpath"];
  if (typeof direct === "string" && direct.length > 0) {
    candidates.push({ raw: direct, source: "npm_execpath" });
  }
  try {
    const probe = process.platform === "win32" ? "where" : "which";
    const r = spawnSync(probe, ["pnpm"], {
      encoding: "utf8",
      windowsHide: true,
      timeout: VERSION_TIMEOUT_MS,
      shell: false,
    });
    for (const line of (r.stdout ?? "").split(/\r?\n/)) {
      const trimmed = line.trim();
      if (trimmed) candidates.push({ raw: trimmed, source: "PATH" });
    }
  } catch {
    // PATH probing is best-effort; npm_execpath may still resolve.
  }
  // De-duplicate while preserving order.
  const seen = new Set();
  return candidates.filter((c) => {
    if (seen.has(c.raw)) return false;
    seen.add(c.raw);
    return true;
  });
}

function expandCandidate(raw) {
  const outs = [];
  const dir = path.dirname(raw);
  const base = path.basename(raw);
  const lower = raw.toLowerCase();
  if (lower.endsWith(".exe")) {
    outs.push({ path: raw, kind: "native" });
    return outs;
  }
  if (lower.endsWith(".mjs") || lower.endsWith(".cjs") || lower.endsWith(".js")) {
    outs.push({ path: raw, kind: "js" });
    return outs;
  }
  if (lower.endsWith(".cmd") || lower.endsWith(".ps1")) {
    // Never execute the shim. Resolve sibling real entrypoints via known
    // npm/pnpm layouts (global `.../npm/` and isolated `.../.bin/`).
    const stem = base.replace(/\.(cmd|ps1)$/i, "");
    outs.push({ path: path.join(dir, "node_modules", "pnpm", "bin", "pnpm.mjs"), kind: "js" });
    outs.push({ path: path.join(dir, "..", "pnpm", "bin", "pnpm.mjs"), kind: "js" });
    outs.push({ path: path.join(dir, `${stem}.mjs`), kind: "js" });
    outs.push({ path: path.join(dir, `${stem}.cjs`), kind: "js" });
    outs.push({ path: path.join(dir, `${stem}.js`), kind: "js" });
    outs.push({ path: path.join(dir, `${stem}.exe`), kind: "native" });
    return outs;
  }
  // Extensionless: on Windows this is a POSIX shell script, not executable.
  // Try real siblings first; on POSIX also try direct execution.
  outs.push({ path: `${raw}.exe`, kind: "native" });
  outs.push({ path: path.join(dir, "node_modules", "pnpm", "bin", "pnpm.mjs"), kind: "js" });
  outs.push({ path: path.join(dir, "..", "pnpm", "bin", "pnpm.mjs"), kind: "js" });
  outs.push({ path: `${raw}.mjs`, kind: "js" });
  outs.push({ path: `${raw}.cjs`, kind: "js" });
  if (process.platform !== "win32") outs.push({ path: raw, kind: "native" });
  return outs;
}

function tryVersion(entry, expected) {
  try {
    if (!existsSync(entry.path)) return { ok: false, reason: "missing" };
    let st;
    try {
      st = statSync(entry.path);
    } catch {
      return { ok: false, reason: "stat-failed" };
    }
    if (!st.isFile()) return { ok: false, reason: "not-file" };
    const r =
      entry.kind === "native"
        ? spawnSync(entry.path, ["--version"], {
            encoding: "utf8",
            timeout: VERSION_TIMEOUT_MS,
            windowsHide: true,
            shell: false,
          })
        : spawnSync(process.execPath, [entry.path, "--version"], {
            encoding: "utf8",
            timeout: VERSION_TIMEOUT_MS,
            windowsHide: true,
            shell: false,
          });
    if (r.error || r.status !== 0) return { ok: false, reason: "version-call-failed" };
    const observed = String(r.stdout ?? "").trim();
    if (observed !== expected) return { ok: false, reason: "version-mismatch", observed };
    return { ok: true, version: observed };
  } catch {
    return { ok: false, reason: "version-call-failed" };
  }
}

/**
 * Resolve a verified pnpm invocation. Throws with redacted detail when no
 * candidate matches the pinned version.
 */
export function resolvePnpmInvocation(options = {}) {
  const { expected, root } = getExpectedSync(options.repoRoot);
  const candidates = collectCandidates();
  const mismatches = [];
  for (const { raw, source } of candidates) {
    for (const entry of expandCandidate(raw)) {
      const checked = tryVersion(entry, expected);
      if (checked.ok) {
        if (entry.kind === "native") {
          return {
            kind: "native",
            command: entry.path,
            prefixArgs: [],
            version: checked.version,
            source,
            repoRoot: root,
          };
        }
        return {
          kind: "js",
          command: process.execPath,
          prefixArgs: [entry.path],
          version: checked.version,
          source,
          repoRoot: root,
        };
      }
      if (checked.reason === "version-mismatch") mismatches.push(checked.observed);
    }
  }
  const probed = candidates.length;
  const seen =
    mismatches.length > 0
      ? `; versions seen: ${[...new Set(mismatches)].slice(0, 3).join(", ")}`
      : "";
  throw new Error(
    `pnpm launcher unavailable (expected pnpm@${expected} via ${probed} candidate(s) on ${process.platform}${seen}; run through the repository's pinned pnpm)`,
  );
}

/**
 * Require `pnpm run` lifecycle metadata (npm_execpath + user-agent pin).
 * Preserves the isolated-package contract: bare `pnpm exec` (no lifecycle)
 * is refused rather than fabricated.
 */
export function assertPnpmLifecycle(repoRoot) {
  const { expected, agentPrefix } = getExpectedSync(repoRoot);
  const cli = process.env["npm_execpath"];
  const ua = process.env["npm_config_user_agent"] ?? "";
  if (typeof cli !== "string" || cli.length === 0 || !existsSync(cli)) {
    throw new Error("Run package validation through the repository's pinned pnpm");
  }
  if (!ua.startsWith(agentPrefix)) {
    throw new Error("Run package validation through the repository's pinned pnpm");
  }
  return { expected, cli };
}

/** Redacted launcher description for evidence (no absolute paths). */
export function describePnpmForEvidence(invocation) {
  return {
    version: invocation.version,
    kind: invocation.kind,
    source: invocation.source,
    platform: process.platform,
    node: process.version,
  };
}

/**
 * Run pnpm with exact argv (throwing, redacted, bounded). Uses the verified
 * launcher; never `shell: true`.
 */
export function runPnpm(args, options = {}, redactions = []) {
  const invocation = resolvePnpmInvocation({ repoRoot: options.repoRoot });
  return runConsumerCommand(
    invocation.command,
    [...invocation.prefixArgs, ...args],
    {
      encoding: "utf8",
      timeout: options.timeout ?? RUN_TIMEOUT_MS,
      windowsHide: true,
      ...options,
      // Never allow callers to re-enable a shell.
      shell: false,
    },
    redactions,
  );
}

/**
 * Spawn pnpm without throwing (status checks, e.g. Desktop consumer).
 * Returns `{ status, output }` with combined stdout+stderr.
 */
export function spawnPnpm(args, options = {}) {
  const invocation = resolvePnpmInvocation({ repoRoot: options.repoRoot });
  const r = spawnSync(invocation.command, [...invocation.prefixArgs, ...args], {
    encoding: "utf8",
    timeout: options.timeout ?? RUN_TIMEOUT_MS,
    windowsHide: true,
    shell: false,
    cwd: options.cwd,
    env: options.env ?? process.env,
  });
  return {
    status: r.status,
    output: `${r.stdout ?? ""}\n${r.stderr ?? ""}`,
    invocation: describePnpmForEvidence(invocation),
  };
}

/**
 * Resolve an npm CLI invocation without `shell: true` (for the npm-consumer
 * smoke that must prove `npm install` of the packed tarball). Prefers the real
 * `npm-cli.js` next to the running Node; falls back to PATH probing only to
 * locate a sibling `npm-cli.js`, never executing `.cmd`/`.ps1` shims.
 */
export function resolveNpmInvocation() {
  const viaNode = path.join(
    path.dirname(process.execPath),
    "node_modules",
    "npm",
    "bin",
    "npm-cli.js",
  );
  if (existsSync(viaNode)) {
    return { command: process.execPath, prefixArgs: [viaNode] };
  }
  try {
    const probe = process.platform === "win32" ? "where" : "which";
    const r = spawnSync(probe, ["npm"], {
      encoding: "utf8",
      windowsHide: true,
      timeout: VERSION_TIMEOUT_MS,
      shell: false,
    });
    for (const line of (r.stdout ?? "").split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      const dir = path.dirname(trimmed);
      for (const candidate of [
        path.join(dir, "node_modules", "npm", "bin", "npm-cli.js"),
        path.join(dir, "..", "npm", "bin", "npm-cli.js"),
        // Hosted-toolcache layout on Linux/macOS runners:
        // <root>/bin/npm -> <root>/lib/node_modules/npm/bin/npm-cli.js.
        path.join(dir, "..", "lib", "node_modules", "npm", "bin", "npm-cli.js"),
        path.join(dir, "npm-cli.js"),
      ]) {
        if (existsSync(candidate)) return { command: process.execPath, prefixArgs: [candidate] };
      }
    }
  } catch {
    // fall through to throw below
  }
  throw new Error("npm CLI unavailable for smoke (no verified npm-cli.js; no shell fallback)");
}
