#!/usr/bin/env node
/**
 * ACKit Desktop command surface (optional, platform-isolated).
 *
 * Commands (all state under the ACKit-private state directory; the
 * standalone installation is never touched):
 *
 *   ackit-desktop status [--json]      broker/native/state report
 *   ackit-desktop prepare              build the digest-pinned native helper
 *   ackit-desktop launch [--no-tray]   run the resident approval producer
 *   ackit-desktop stop                 signal a resident launch to stop
 *   ackit-desktop settings             roots, permissions, update preferences
 *   ackit-desktop permissions          allow/ask/deny rule summary
 *   ackit-desktop audit [--limit N]    bounded broker audit tail
 *   ackit-desktop approvals            pending approval requests
 *   ackit-desktop autostart [on|off]   login startup (opt-in, owned entries)
 *   ackit-desktop update               re-prepare local artifacts (no network)
 *   ackit-desktop rollback             restore the previous preparation
 *   ackit-desktop approve-ui [--demo]  cross-platform approval window
 *                  (OS webview; default attaches to this state dir, --demo
 *                  runs a self-contained disposable round-trip)
 *   ackit-desktop auto-update [on|off] idle auto-prepare preference
 *   ackit-desktop migrate [--from DIR] [--apply] [--include-categories]
 *                  [--allow-widen] [--rollback]
 *                  explicit opt-in import from standalone state (dry-run;
 *                  read-only source, backup-first, redacted preview)
 */

import { readFile } from "node:fs/promises";
import path from "node:path";
import { autostartStatus, setAutostart } from "./autostart.js";
import { readAuditFile } from "./broker.js";
import {
  countPending,
  desktopPaths,
  desktopStateDir,
  launch,
  launchDetached,
  prepare,
  rollbackLocal,
  status,
  updateLocal,
} from "./lifecycle.js";
import { superviseHandoff } from "./product-update/handoff.js";
import { isSlotId } from "./product-update/slots.js";
import { appendProductJournal } from "./product-update/store.js";
import { autoUpdateEnabled, recoverUpdateLock } from "./update-state.js";

export type DesktopCliOptions = {
  env?: NodeJS.ProcessEnv;
  stateDir?: string;
  out?: (line: string) => void;
};

function usage(out: (line: string) => void): number {
  out(
    [
      "Usage: ackit-desktop <command> [options]",
      "",
      "Commands:",
      "  status [--json]      broker, native helper and state report",
      "  prepare              build the digest-pinned native helper",
      "  start [--no-tray] [--panel] start the detached resident and optionally open local management",
      "  launch [--detach] [--no-tray] run the resident approval producer",
      "                       (default foreground for debug; --detach = verified ready, no console)",
      "  stop                 signal a resident launch to stop",
      "  restart [--no-tray]  stop, then start a detached resident (verified ready)",
      "  settings             roots, permissions and update preferences",
      "  permissions          allow/ask/deny rule summary",
      "  audit [--limit N]    bounded broker audit tail (default 20)",
      "  approvals            pending approval requests",
      "  autostart [on|off]   login startup (opt-in, owned entries only)",
      "  approve-ui [--demo]  cross-platform approval window (OS webview)",
      "  update               re-prepare local artifacts (no network)",
      "  rollback             restore the previous preparation",
      "  auto-update [on|off] (legacy) idle local-prepare preference; product auto-checks: `ackit update auto` / local panel",
      "  migrate [--from DIR] [--apply] [--include-categories]",
      "                  [--allow-widen] [--rollback]",
      "                       explicit opt-in import from standalone state",
      "                       (dry-run; read-only source, redacted preview)",
      "",
      "Notes:",
      "  Tray Settings opens an authenticated, loopback-only browser panel.",
      "  Native tray and approval windows remain separate.",
    ].join("\n"),
  );
  return 0;
}

/** Run one desktop command; resolves to the process exit code. Never throws. */
export async function runDesktopCli(
  argv: string[],
  options: DesktopCliOptions = {},
): Promise<number> {
  const env = options.env ?? process.env;
  const out = options.out ?? ((line: string) => console.log(line));
  const err = (line: string) => console.error(line);
  try {
    const stateDir = options.stateDir ?? desktopStateDir(env);
    const paths = desktopPaths(stateDir, env);
    const [command, ...rest] = argv;
    switch (command) {
      case undefined:
      case "--help":
      case "help":
        return usage(out);
      case "status": {
        const s = await status(paths, env);
        if (rest.includes("--json")) {
          out(JSON.stringify(s, null, 2));
        } else {
          out(`ACKit Desktop status (state: ${paths.stateDir})`);
          out(
            `  prepared: ${s.prepared ? "yes" : "no"}${s.native.digest ? ` (${s.native.digest})` : ""}`,
          );
          if (s.stale !== "") out(`  stale: ${s.stale}`);
          out(
            `  running: ${s.running ? "yes" : "no"}  ready: ${s.ready ? "yes" : "no"}  pending: ${s.pending}`,
          );
          // Explicit UI field, distinct from broker readiness: never infer
          // tray-ready from broker-ready.
          out(`  tray: ${s.ui.tray}`);
          // Explicit Secure MCP Tunnel transport state (opt-in; stopped unless
          // connected through the resident). Never implies broker readiness.
          out(`  transport: ${s.ui.transport}`);
          out(
            `  native helper: ${s.native.exe ?? "(none, this platform)"} valid=${s.native.valid}`,
          );
          out(
            `  autostart: ${s.autostart ? "on" : "off"}  product auto-checks: ${s.updateEnabled ? "on" : "off"}`,
          );
          if (s.update) out(`  last local prepare: ${s.update.state} ${s.update.at}`);
          if (s.productUpdate) {
            out(
              `  product: ${s.productUpdate.version} ${s.productUpdate.channel} (${s.productUpdate.installationKind})`,
            );
            if (s.productUpdate.pendingActivation) {
              out(`  staged slot: ${s.productUpdate.pendingActivation} (restart to activate)`);
            }
            if (s.productUpdate.lastCheck) {
              out(
                `  last check: ${s.productUpdate.lastCheck.at} (${s.productUpdate.lastCheck.result})`,
              );
            }
          }
          if (s.session) out(`  session pid: ${s.session.pid} live=${s.session.live}`);
        }
        return 0;
      }
      case "prepare": {
        const r = await prepare(paths);
        out(
          `Prepared native helper ${r.digest} (${r.platform})${r.rebuilt ? "" : " (already current)"}`,
        );
        if (r.exe) out(`  executable: ${r.exe}`);
        else out("  no native executable on this platform; broker runs headless-capable");
        return 0;
      }
      case "start": {
        const noTray = rest.includes("--no-tray");
        const takeoverPid = parseTakeoverPid(rest);
        const resident = await launchDetached({
          stateDir: paths.stateDir,
          env,
          noTray,
          openPanel: rest.includes("--panel"),
          ...(takeoverPid === undefined ? {} : { takeoverPid }),
        });
        const tray = await status(paths, env)
          .then((s) => s.ui.tray)
          .catch(() => "unavailable" as const);
        out(
          `ACKit Desktop running (detached pid ${resident.pid}). Terminal can be closed. Tray: ${tray}.`,
        );
        return 0;
      }
      case "launch": {
        const noTray = rest.includes("--no-tray");
        const detach = rest.includes("--detach");
        const takeoverPid = parseTakeoverPid(rest);
        if (takeoverPid !== undefined) await waitForPidExit(takeoverPid);
        if (detach) {
          const resident = await launchDetached({
            stateDir: paths.stateDir,
            env,
            noTray,
            openPanel: rest.includes("--panel"),
          });
          const tray = await status(paths, env)
            .then((s) => s.ui.tray)
            .catch(() => "unavailable" as const);
          out(
            `ACKit Desktop running (detached pid ${resident.pid}). Terminal can be closed. Tray: ${tray}.`,
          );
          return 0;
        }
        const report =
          env["ACKIT_DESKTOP_LOG_FORMAT"] === "json"
            ? (message: string) =>
                out(
                  JSON.stringify({
                    utc: new Date().toISOString(),
                    level: /fail|error|başarısız/i.test(message) ? "warn" : "info",
                    source: "resident",
                    event: "resident.report",
                    message: message.split(paths.stateDir).join("[desktop-state]").slice(0, 2000),
                  }),
                )
            : out;
        const ctrl = await launch({
          stateDir: paths.stateDir,
          env,
          noTray,
          openPanel: rest.includes("--panel"),
          report,
        });
        report("ACKit Desktop running. Press Ctrl+C to stop.");
        await new Promise<void>((resolve) => {
          const shutdown = () => {
            void ctrl.stop().then(
              () => resolve(),
              () => resolve(),
            );
          };
          process.once("SIGINT", shutdown);
          process.once("SIGTERM", shutdown);
        });
        report("ACKit Desktop stopped.");
        return 0;
      }
      case "stop": {
        return (await stopResident(paths, out, err)) ? 0 : 1;
      }
      case "restart": {
        const noTray = rest.includes("--no-tray");
        if (!(await stopResident(paths, out, err))) return 1;
        const resident = await launchDetached({
          stateDir: paths.stateDir,
          env,
          noTray,
          openPanel: rest.includes("--panel"),
        });
        const tray = await status(paths, env)
          .then((s) => s.ui.tray)
          .catch(() => "unavailable" as const);
        out(
          `ACKit Desktop running (detached pid ${resident.pid}). Terminal can be closed. Tray: ${tray}.`,
        );
        return 0;
      }
      case "settings": {
        const s = await status(paths, env);
        out(`state directory: ${paths.stateDir}`);
        out(`broker directory: ${paths.brokerDir}`);
        out(`native: ${s.native.digest ?? "not prepared"} valid=${s.native.valid}`);
        out(
          `autostart: ${s.autostart ? "on" : "off"}  auto-update: ${s.updateEnabled ? "on" : "off"}`,
        );
        return 0;
      }
      case "permissions": {
        const { loadAccess, loadCategories, loadRules } = await import(
          "@cynrath/ackit-local-tools"
        );
        const [rules, access, categories] = await Promise.all([
          loadRules(env),
          loadAccess(env).catch(() => null),
          loadCategories(env).catch(() => []),
        ]);
        const enabled = rules.filter((r) => r.enabled).length;
        out(`command rules: ${enabled}/${rules.length} enabled`);
        for (const r of rules.slice(0, 20)) {
          out(`  [${r.enabled ? "x" : " "}] ${r.decision} ${r.pattern}`);
        }
        if (rules.length > 20) out(`  ... and ${rules.length - 20} more`);
        out(`access: ${access === null ? "default" : JSON.stringify(access)}`);
        out(`categories: ${Array.isArray(categories) ? categories.length : 0} configured`);
        return 0;
      }
      case "audit": {
        const limit = Number(rest[rest.indexOf("--limit") + 1] ?? 20);
        const lines = await readAuditFile(
          paths.brokerDir,
          Number.isSafeInteger(limit) ? Math.min(Math.max(limit, 1), 200) : 20,
        );
        if (lines.length === 0) out("No audit entries yet.");
        for (const line of lines) out(line);
        return 0;
      }
      case "approvals": {
        const n = await countPending(paths.brokerDir);
        out(n === 0 ? "No pending approvals." : `${n} approval(s) pending.`);
        return 0;
      }
      case "approve-ui": {
        if (rest.includes("--help") || rest.includes("-h")) {
          out("Usage: ackit-desktop approve-ui [--demo] [--dump-html <file>]");
          out("  default: serve this state dir's pending queue in one OS-webview window");
          out("  --demo:  self-contained disposable round-trip (temp dir, sample request)");
          out("  --dump-html <file>: write the sample approval document to a new file (no window)");
          return 0;
        }
        const dumpIndex = rest.indexOf("--dump-html");
        if (dumpIndex !== -1) {
          const target = rest[dumpIndex + 1];
          if (typeof target !== "string" || target === "" || target.startsWith("-")) {
            err("approve-ui needs a file path after --dump-html");
            return 2;
          }
          const { writeFile, stat } = await import("node:fs/promises");
          try {
            const st = await stat(target);
            if (st.isFile() || st.isDirectory()) {
              err("approve-ui refuses to overwrite an existing path (delete it first)");
              return 1;
            }
          } catch {
            // Missing path is the expected case; anything else also proceeds
            // to the write attempt, which reports its own error.
          }
          try {
            const { buildDemoHtml } = await import("./webview-approval.js");
            await writeFile(target, buildDemoHtml(), { encoding: "utf8", flag: "wx" });
          } catch (error) {
            err(
              `approve-ui could not write the sample document: ${error instanceof Error ? error.message : error}`,
            );
            return 1;
          }
          out(
            `Sample approval document written to ${target} (open it in a browser to inspect rendering).`,
          );
          return 0;
        }
        const { runWebviewApprovalLoop, runWebviewDemo } = await import("./webview-approval.js");
        if (rest.includes("--demo")) {
          const choice = await runWebviewDemo({ report: out });
          out(`Decision: ${choice}`);
          return 0;
        }
        out(`Opening the ACKit approval window for ${paths.brokerDir} ...`);
        out("Close this terminal (Ctrl+C) to stop; undecided requests fail closed.");
        const loop = await runWebviewApprovalLoop({ dir: paths.brokerDir, report: out });
        await new Promise<void>((resolve) => {
          const shutdown = () => {
            void loop.stop().then(
              () => resolve(),
              () => resolve(),
            );
          };
          process.once("SIGINT", shutdown);
          process.once("SIGTERM", shutdown);
        });
        out("Approval window stopped.");
        return 0;
      }
      case "autostart": {
        const mode = rest[0];
        if (mode === "on" || mode === "off") {
          await setAutostart(mode === "on");
          out(`Login startup: ${mode === "on" ? "enabled" : "disabled"}.`);
          return 0;
        }
        out(
          `Login startup: ${(await autostartStatus().catch(() => false)) ? "enabled" : "disabled"}.`,
        );
        return 0;
      }
      case "update": {
        const r = await updateLocal(paths);
        out(
          r.updated
            ? `Updated local preparation to ${r.digest}.`
            : `Already current (${r.digest}).`,
        );
        return 0;
      }
      case "rollback": {
        const prev = await rollbackLocal(paths);
        out(`Restored previous preparation ${prev.digest}.`);
        return 0;
      }
      case "migrate": {
        const { runMigrate } = await import("./migrate.js");
        const flag = (name: string): boolean => rest.includes(name);
        const fromIndex = rest.indexOf("--from");
        const from = fromIndex >= 0 ? rest[fromIndex + 1] : undefined;
        if (fromIndex >= 0 && (typeof from !== "string" || from === "")) {
          err("migrate needs a directory after --from");
          return 2;
        }
        return runMigrate(env, {
          ...(from === undefined ? {} : { from }),
          apply: flag("--apply"),
          rollback: flag("--rollback"),
          includeCategories: flag("--include-categories"),
          allowWiden: flag("--allow-widen"),
          out,
        });
      }
      case "auto-update": {
        const mode = rest[0];
        if (mode === "on" || mode === "off") {
          const { setAutoUpdate } = await import("./update-state.js");
          await setAutoUpdate(paths.stateDir, mode === "on");
          out(
            `Idle local auto-prepare: ${mode}. (Product auto-checks: \`ackit update auto\` / local panel.)`,
          );
          return 0;
        }
        out(
          `Idle local auto-prepare: ${(await autoUpdateEnabled(paths.stateDir)) ? "on" : "off"}. (Product auto-checks: \`ackit update auto\` / local panel.)`,
        );
        return 0;
      }
      case "__supervise-handoff": {
        // Internal handoff supervisor (spawned only by the old resident with
        // exact argv; never a user command, never shown in help). Carries a
        // staged slot to proven health and commits the active pointer, or
        // rolls back to the previous-good slot. All paths are journaled.
        const [supStateDir, supNew, supPrevRaw, supOldRaw, ...supFlags] = rest;
        const supPrev: string | null = supPrevRaw === "-" ? null : (supPrevRaw ?? null);
        const oldPid = /^\d+$/.test(supOldRaw ?? "") ? Number(supOldRaw) : NaN;
        const flagsOk =
          typeof supStateDir === "string" &&
          path.isAbsolute(supStateDir) &&
          typeof supNew === "string" &&
          isSlotId(supNew) &&
          (supPrev === null || isSlotId(supPrev)) &&
          Number.isSafeInteger(oldPid) &&
          oldPid > 0 &&
          oldPid !== process.pid &&
          supFlags.every((f) => f === "--no-tray");
        if (!flagsOk) {
          err(
            "supervise-handoff needs: <absolute-state-dir> <new-slot> <previous-slot|-> <old-pid> [--no-tray]",
          );
          return 2;
        }
        const noTray = supFlags.includes("--no-tray");
        const supPaths = desktopPaths(supStateDir, env);
        const result = await superviseHandoff(
          {
            stateDir: supStateDir,
            newSlotId: supNew,
            previousSlotId: supPrev,
            oldPid,
          },
          {
            waitPidExit: waitForPidExit,
            launchEntry: async (entry) => {
              const resident = await launchDetached({
                stateDir: supStateDir,
                env,
                cliEntry: entry,
                noTray,
                takeoverPid: oldPid,
                timeoutMs: 90000,
                pollMs: 1000,
              });
              return { pid: resident.pid };
            },
            readHealth: async () => {
              const s = await status(supPaths, env).catch(() => null);
              return {
                sessionPid: s?.session?.pid ?? null,
                live: s?.session?.live ?? false,
                running: s?.running ?? false,
                ready: s?.ready ?? false,
              };
            },
            stopPid: async (pid) => {
              try {
                process.kill(pid, "SIGTERM");
              } catch {
                return;
              }
              const deadline = Date.now() + 10000;
              for (;;) {
                const s = await status(supPaths, env).catch(() => null);
                if ((s?.session?.pid ?? null) !== pid) return;
                if (Date.now() >= deadline) return;
                await new Promise((r) => setTimeout(r, 250));
              }
            },
            recordJournal: async (journalResult, detail) => {
              await appendProductJournal(supStateDir, {
                op: "apply",
                result: journalResult,
                detail,
              });
            },
            sleep: async (ms) => {
              await new Promise((r) => setTimeout(r, ms));
            },
            selfPid: process.pid,
          },
        );
        out(
          result.ok
            ? `Handoff complete: ${result.active}.`
            : `Handoff failed${result.rolledBack ? " (rolled back)" : ""}; see product journal.`,
        );
        return result.ok ? 0 : 1;
      }
      default:
        err(`Unknown desktop command: ${command}`);
        return usage(out) === 0 ? 2 : 2;
    }
  } catch (error) {
    err(error instanceof Error ? error.message : "Desktop command failed");
    return 1;
  }
}

/**
 * Parse `--takeover <pid>` for handoff launches. Returns undefined when
 * absent; throws on malformed input (never guesses a pid).
 */
function parseTakeoverPid(rest: string[]): number | undefined {
  const index = rest.indexOf("--takeover");
  if (index === -1) return undefined;
  const raw = rest[index + 1];
  if (typeof raw !== "string" || !/^[1-9][0-9]{0,9}$/.test(raw)) {
    throw new Error("Takeover needs a valid predecessor pid after --takeover");
  }
  return Number(raw);
}

/**
 * Bounded wait for a predecessor resident to exit during handoff (30s).
 * Returns immediately when the pid is already dead or unknowable; never
 * signals foreign processes.
 */
async function waitForPidExit(pid: number): Promise<void> {
  const deadline = Date.now() + 30000;
  for (;;) {
    let alive = false;
    try {
      process.kill(pid, 0);
      alive = true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ESRCH") alive = true;
    }
    if (!alive) return;
    if (Date.now() >= deadline) {
      throw new Error("Predecessor resident did not exit in time; aborting takeover");
    }
    await new Promise((r) => setTimeout(r, 250));
  }
}

/**
 * Stop the owned resident for isolated state, with stale-session recovery.
 * Returns true when no owned resident remains (stopped or was already idle).
 * Only the recorded pid's own files are ever touched.
 */
async function stopResident(
  paths: { stateDir: string; sessionFile: string; pausedFile: string },
  out: (line: string) => void,
  err: (line: string) => void,
): Promise<boolean> {
  const session = await readSessionFile(paths.sessionFile);
  if (!session) {
    out("ACKit Desktop is not running for this state directory.");
    return true;
  }
  const aliveNow = (pid: number): boolean => {
    try {
      process.kill(pid, 0);
      return true;
    } catch (error) {
      return (error as NodeJS.ErrnoException).code !== "ESRCH";
    }
  };
  let signaled = false;
  if (aliveNow(session.pid)) {
    try {
      process.kill(session.pid, "SIGTERM");
      signaled = true;
    } catch {
      // The resident may already be gone; fall through to stale cleanup.
    }
    for (let i = 0; i < 100; i++) {
      await new Promise((r) => setTimeout(r, 100));
      if (!(await readSessionFile(paths.sessionFile))) break;
    }
  }
  if (!(await readSessionFile(paths.sessionFile))) {
    out("ACKit Desktop stopped.");
    return true;
  }
  // Windows terminates on SIGTERM without running handlers, so a dead
  // resident can leave owned session state behind.
  if (!aliveNow(session.pid)) {
    const { unlink } = await import("node:fs/promises");
    await unlink(paths.sessionFile).catch(() => {});
    await unlink(paths.pausedFile).catch(() => {});
    await recoverUpdateLock(paths.stateDir).catch(() => false);
    out(
      signaled
        ? "ACKit Desktop stopped."
        : "ACKit Desktop was not running; stale session state removed.",
    );
    return true;
  }
  err("Resident desktop did not stop; only test-owned processes may be signaled again.");
  return false;
}

async function readSessionFile(file: string): Promise<{ pid: number } | null> {
  try {
    const { lstat } = await import("node:fs/promises");
    const st = await lstat(file);
    if (!st.isFile() || st.isSymbolicLink()) return null;
    const v = JSON.parse(await readFile(file, "utf8")) as { pid?: unknown; version?: unknown };
    if (v.version !== 1 || !Number.isSafeInteger(v.pid)) return null;
    return { pid: v.pid as number };
  } catch {
    return null;
  }
}

// Bin entrypoint (package `bin`). Delay-loads so `--help` never compiles natives.
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

function invokedAsCli(): boolean {
  if (!process.argv[1]) return false;
  try {
    // Installed consumers link the entry through symlinks (pnpm, npm);
    // compare fully resolved paths on both sides.
    return realpathSync(path.resolve(process.argv[1])) === fileURLToPath(import.meta.url);
  } catch {
    return false;
  }
}
if (invokedAsCli()) {
  runDesktopCli(process.argv.slice(2)).then(
    (code) => {
      process.exitCode = code;
    },
    (error) => {
      console.error(error instanceof Error ? error.message : error);
      process.exitCode = 1;
    },
  );
}
