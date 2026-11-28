/**
 * ACKit Desktop lifecycle: prepare, launch, status, stop, local update/rollback.
 *
 * Coordinates the digest-pinned native helper (`./native-build.js`), the
 * private approval broker (`./broker.js`), the native producer loop
 * (`./native-approval.js`), the tray host (`./tray.js`), login startup
 * (`./autostart.js`) and transactional local-artifact update state
 * (`./update-state.js`).
 *
 * No network, no hosted transport, no live-state access. Cross-process
 * control uses only an owned `session.json` (0600, same-user signals);
 * there is no remotely reachable IPC. Starting the managed profile never
 * touches the standalone installation.
 */

import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { lstat, mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadAccess, loadCategories, loadRules, stateBase } from "@cynrath/ackit-local-tools";
import { autostartStatus, setAutostart } from "./autostart.js";
import {
  type BrokerHandle,
  closeBroker,
  decide,
  isBrokerAvailable,
  openBroker,
  pending,
  readAuditFile,
  readRequest,
  sweepExpired,
  touchActive,
} from "./broker.js";
import { startLegacyProducer } from "./legacy-producer.js";
import type { ApprovalChoice, ApprovalItem } from "./native-approval.js";
import { createApprovalNotifier } from "./native-approval.js";
import {
  buildNativeApproval,
  currentNativeDigest,
  isGuiExecutable,
  staleNativeReason,
} from "./native-build.js";
import { startTray, type TrayAction, type TrayState } from "./tray.js";
import {
  acquireUpdateLock,
  assertUpdateAllowed,
  autoUpdateEnabled,
  readUpdateResult,
  recordUpdate,
  recoverUpdateLock,
  setAutoUpdate,
} from "./update-state.js";

export type DesktopPaths = {
  stateDir: string;
  brokerDir: string;
  stampFile: string;
  sessionFile: string;
  pausedFile: string;
};

export function desktopStateDir(env: NodeJS.ProcessEnv = process.env): string {
  const override = env["ACKIT_DESKTOP_STATE_DIR"];
  if (override !== undefined && override !== "") {
    if (!path.isAbsolute(override))
      throw new Error("ACKit Desktop state directory must be absolute");
    return override;
  }
  return path.join(stateBase(env), "ackit-desktop");
}

export function desktopPaths(
  stateDir?: string,
  env: NodeJS.ProcessEnv = process.env,
): DesktopPaths {
  const root = stateDir ?? desktopStateDir(env);
  return {
    stateDir: root,
    brokerDir: path.join(root, "broker"),
    stampFile: path.join(root, "native.json"),
    sessionFile: path.join(root, "session.json"),
    pausedFile: path.join(root, "paused"),
  };
}

export type NativeStamp = {
  version: 1;
  digest: string;
  exe: string | null;
  platform: string;
  builtAt: string;
};

async function readStamp(paths: DesktopPaths): Promise<NativeStamp | null> {
  try {
    const st = await lstat(paths.stampFile);
    if (!st.isFile() || st.isSymbolicLink() || st.size > 4096) return null;
    const v = JSON.parse(await readFile(paths.stampFile, "utf8")) as Partial<NativeStamp>;
    if (v.version !== 1 || typeof v.digest !== "string" || !/^[a-f0-9]{24}$/.test(v.digest))
      return null;
    if (v.exe !== null && (typeof v.exe !== "string" || !path.isAbsolute(v.exe))) return null;
    return v as NativeStamp;
  } catch {
    return null;
  }
}

async function writeStamp(paths: DesktopPaths, stamp: NativeStamp): Promise<void> {
  await mkdir(paths.stateDir, { recursive: true, mode: 0o700 });
  const tmp = `${paths.stampFile}.tmp-${randomBytes(6).toString("hex")}`;
  try {
    await writeFile(tmp, JSON.stringify(stamp), { flag: "wx", mode: 0o600 });
    await rename(tmp, paths.stampFile);
  } finally {
    await unlink(tmp).catch(() => {});
  }
}

/** Ensure the native helper is prepared; rebuilds when the stamp is stale. */
export async function prepare(paths?: DesktopPaths): Promise<{
  digest: string;
  exe: string | null;
  rebuilt: boolean;
  platform: string;
}> {
  const p = paths ?? desktopPaths();
  const digest = currentNativeDigest();
  const existing = await readStamp(p);
  if (
    existing?.digest === digest &&
    (existing.exe === null || isGuiExecutable(existing.exe)) &&
    existing.platform === process.platform
  ) {
    return { digest, exe: existing.exe, rebuilt: false, platform: process.platform };
  }
  const exe = buildNativeApproval();
  const stamp: NativeStamp = {
    version: 1,
    digest,
    exe,
    platform: process.platform,
    builtAt: new Date().toISOString(),
  };
  await writeStamp(p, stamp);
  return { digest, exe, rebuilt: true, platform: process.platform };
}

/** Non-empty when the prepared stamp no longer matches the checked-out sources. */
export async function stampStaleReason(paths?: DesktopPaths): Promise<string> {
  const loaded = staleNativeReason();
  if (loaded !== "") return loaded;
  const p = paths ?? desktopPaths();
  const stamp = await readStamp(p);
  if (!stamp) return "Native helper not prepared; run preparation before launching";
  const current = currentNativeDigest();
  if (stamp.digest !== current || stamp.platform !== process.platform) {
    return `Prepared native revision ${stamp.digest} does not match checkout ${current}; re-run preparation`;
  }
  if (stamp.exe !== null && !isGuiExecutable(stamp.exe)) {
    return "Prepared native executable is missing or invalid; re-run preparation";
  }
  return "";
}

export type SessionValue = {
  version: 1;
  pid: number;
  brokerDir: string;
  startedAt: string;
};

async function readSession(paths: DesktopPaths): Promise<SessionValue | null> {
  try {
    const st = await lstat(paths.sessionFile);
    if (!st.isFile() || st.isSymbolicLink() || st.size > 2048) return null;
    const v = JSON.parse(await readFile(paths.sessionFile, "utf8")) as Partial<SessionValue>;
    if (v.version !== 1 || !Number.isSafeInteger(v.pid) || (v.pid as number) < 1) return null;
    if (typeof v.brokerDir !== "string" || !path.isAbsolute(v.brokerDir)) return null;
    return v as SessionValue;
  } catch {
    return null;
  }
}

function sessionLive(session: SessionValue): boolean {
  try {
    process.kill(session.pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code !== "ESRCH";
  }
}

async function writeSession(paths: DesktopPaths, value: SessionValue): Promise<void> {
  await mkdir(paths.stateDir, { recursive: true, mode: 0o700 });
  const tmp = `${paths.sessionFile}.tmp-${randomBytes(6).toString("hex")}`;
  try {
    await writeFile(tmp, JSON.stringify(value), { flag: "wx", mode: 0o600 });
    await rename(tmp, paths.sessionFile);
  } finally {
    await unlink(tmp).catch(() => {});
  }
}

/** Standalone pending-request count for out-of-process status (no handle needed). */
export async function countPending(brokerDir: string, now: number = Date.now()): Promise<number> {
  const { readdir } = await import("node:fs/promises");
  let names: string[];
  try {
    names = await readdir(brokerDir);
  } catch {
    return 0;
  }
  let count = 0;
  for (const name of names) {
    const m = /^req-([a-f0-9]{48})\.json$/.exec(name);
    if (!m?.[1]) continue;
    try {
      const file = path.join(brokerDir, name);
      const st = await lstat(file);
      if (!st.isFile() || st.isSymbolicLink() || st.size > 262144) continue;
      const v = JSON.parse(await readFile(file, "utf8")) as { expires?: unknown; id?: unknown };
      if (typeof v.expires !== "number" || v.expires <= now || v.id !== m[1]) continue;
      const dec = path.join(brokerDir, `dec-${m[1]}.json`);
      try {
        const dst = await lstat(dec);
        if (dst.isFile() && !dst.isSymbolicLink()) continue;
      } catch {
        // No decision yet.
      }
      count++;
    } catch {
      // Unreadable entries never authorize.
    }
  }
  return count;
}

export type DesktopStatus = {
  prepared: boolean;
  stale: string;
  running: boolean;
  ready: boolean;
  pending: number;
  native: { digest: string | null; exe: string | null; valid: boolean };
  autostart: boolean;
  updateEnabled: boolean;
  update: Awaited<ReturnType<typeof readUpdateResult>>;
  session: { pid: number; startedAt: string; live: boolean } | null;
};

export async function status(
  paths?: DesktopPaths,
  env: NodeJS.ProcessEnv = process.env,
): Promise<DesktopStatus> {
  const p = paths ?? desktopPaths(undefined, env);
  const stamp = await readStamp(p);
  const stale = await stampStaleReason(p);
  const session = await readSession(p);
  const live = session ? sessionLive(session) : false;
  let paused = false;
  try {
    const st = await lstat(p.pausedFile);
    paused = st.isFile() && !st.isSymbolicLink();
  } catch {
    paused = false;
  }
  const brokerUp = session ? live && (await isBrokerAvailable(session.brokerDir)) : false;
  const running = brokerUp && !paused;
  const pendingCount = session && live ? await countPending(session.brokerDir) : 0;
  return {
    prepared: stamp !== null,
    stale,
    running,
    ready: running && stale === "",
    pending: pendingCount,
    native: {
      digest: stamp?.digest ?? null,
      exe: stamp?.exe ?? null,
      valid: stamp?.exe == null ? stamp !== null : isGuiExecutable(stamp.exe),
    },
    autostart: await autostartStatus().catch(() => false),
    updateEnabled: await autoUpdateEnabled(p.stateDir).catch(() => false),
    update: await readUpdateResult(p.stateDir).catch(() => null),
    session: session ? { pid: session.pid, startedAt: session.startedAt, live } : null,
  };
}

export type DialogKind = "open" | "permissions" | "audit" | "approvals";

export type LaunchOptions = {
  stateDir?: string;
  env?: NodeJS.ProcessEnv;
  noTray?: boolean;
  show?: typeof import("./native-approval.js").showNativeApproval;
  report?: (message: string) => void;
  showDialog?: (kind: DialogKind, title: string, body: string) => void | Promise<void>;
};

export type DesktopController = {
  paths: DesktopPaths;
  brokerDir: string;
  handle: BrokerHandle;
  running: boolean;
  status: () => Promise<TrayState>;
  action: (action: TrayAction) => Promise<void>;
  stop: () => Promise<void>;
};

/** Launch the resident approval producer with heartbeat, tray and session IPC. */
export async function launch(options: LaunchOptions = {}): Promise<DesktopController> {
  const env = options.env ?? process.env;
  const p = desktopPaths(options.stateDir, env);
  await assertUpdateAllowed(p.stateDir, env["ACKIT_DESKTOP_UPDATE_OWNER"]);
  const stale = await stampStaleReason(p);
  if (stale !== "") {
    await prepare(p);
  }
  const resident = await readSession(p);
  if (resident && sessionLive(resident)) {
    throw new Error("ACKit Desktop is already running for this state directory");
  }
  if (resident) {
    // A dead resident never blocks a fresh launch; openBroker recovers its stale lock.
    await unlink(p.sessionFile).catch(() => {});
  }
  // A fresh launch starts unpaused; remove any stale paused marker.
  await unlink(p.pausedFile).catch(() => {});
  const handle = await openBroker({ dir: p.brokerDir });
  let producerRunning = true;
  let canRestart = false;
  let busy = false;
  let updateBusy = false;
  let closed = false;
  let trayMessage: { id: string; text: string } | null = null;
  const report = options.report ?? (() => {});
  const show = options.show ?? (await import("./native-approval.js")).showNativeApproval;
  const showDialog =
    options.showDialog ??
    ((kind, title, body) => {
      void kind;
      if (process.platform !== "win32") return;
      try {
        const windows = process.env["SystemRoot"] ?? process.env["SYSTEMROOT"] ?? "C:\\Windows";
        spawnSync(
          path.join(windows, "System32", "WindowsPowerShell", "v1.0", "powershell.exe"),
          [
            "-NoLogo",
            "-NoProfile",
            "-NonInteractive",
            "-STA",
            "-ExecutionPolicy",
            "Bypass",
            "-Command",
            "Add-Type -AssemblyName System.Windows.Forms; [void][System.Windows.Forms.MessageBox]::Show($args[1], $args[0])",
            title,
            body,
          ],
          { windowsHide: false, timeout: 60000 },
        );
      } catch {
        // Dialog display is best-effort; the tray balloon still carries the summary.
      }
    });

  const touch = async () => {
    try {
      await touchActive(handle);
    } catch {
      // Heartbeat is best-effort; availability checks fail closed.
    }
  };
  // The heartbeat stays referenced: it IS the resident loop. stop() clears it,
  // so the process exits once the controller is stopped; all other timers
  // (notifier, legacy producer, tray) are unref'd owned children.
  const heartbeat = setInterval(() => void touch(), 5000);

  const decideById = async (id: string, choice: ApprovalChoice): Promise<void> => {
    const req = await readRequest(handle, id);
    if (!req) throw new Error("Approval no longer pending");
    await decide(handle, id, req.nonce, choice);
  };

  const notifier = createApprovalNotifier({
    pending: async (): Promise<ApprovalItem[]> => {
      if (!producerRunning || closed) return [];
      const list = await pending(handle).catch(() => []);
      return list.map((r) => ({
        id: r.id,
        kind: "operation" as const,
        action: r.action,
        target: r.target,
        preview: r.preview,
        ...(r.displayAction === undefined ? {} : { displayAction: r.displayAction }),
        choices: r.choices,
        expires: r.expires,
      }));
    },
    decide: decideById,
    show,
    onError: () => {
      trayMessage = { id: randomBytes(8).toString("hex"), text: "Local operation failed" };
    },
  });

  // The managed MCP profile authorizes through local-tools consent files;
  // this producer presents each one in the native window via the real broker.
  const legacy = startLegacyProducer({
    dir: p.brokerDir,
    handle,
    show,
    report: (message) => {
      trayMessage = { id: randomBytes(8).toString("hex"), text: message.slice(0, 120) };
    },
  });

  const ctrl: DesktopController = {
    paths: p,
    brokerDir: p.brokerDir,
    handle,
    get running() {
      return producerRunning;
    },
    status: async (): Promise<TrayState> => {
      const updateEnabled = await autoUpdateEnabled(p.stateDir).catch(() => false);
      return {
        ready: producerRunning && !closed,
        running: producerRunning,
        busy,
        canRestart,
        autostart: await autostartStatus().catch(() => false),
        updateEnabled,
        updateBusy,
        ...(trayMessage ? { trayMessage } : {}),
        pending: await countPending(p.brokerDir),
      };
    },
    action: async (action: TrayAction): Promise<void> => {
      if (busy && action !== "quit") return;
      switch (action) {
        case "start":
          producerRunning = true;
          canRestart = true;
          await unlink(p.pausedFile).catch(() => {});
          await touch();
          return;
        case "stop":
          producerRunning = false;
          canRestart = true;
          await mkdir(p.stateDir, { recursive: true, mode: 0o700 }).catch(() => {});
          await writeFile(p.pausedFile, "paused", { flag: "w", mode: 0o600 }).catch(() => {});
          return;
        case "restart":
          producerRunning = false;
          await sweepExpired(handle).catch(() => {});
          producerRunning = true;
          canRestart = true;
          await unlink(p.pausedFile).catch(() => {});
          await touch();
          return;
        case "approvals":
        case "open":
        case "permissions":
        case "audit": {
          const detail = await dialogDetail(action, p, env, async () => {
            const items = await pending(handle).catch(() => []);
            return items.map((r) => ({ action: r.action, target: r.target }));
          });
          trayMessage = { id: randomBytes(8).toString("hex"), text: detail.short };
          report(detail.short);
          try {
            await showDialog(action, detail.title, detail.body);
          } catch {
            // Balloon summary already carries the verified content.
          }
          return;
        }
        case "autostart": {
          busy = true;
          try {
            const current = await autostartStatus().catch(() => false);
            await setAutostart(!current);
          } finally {
            busy = false;
          }
          return;
        }
        case "update": {
          busy = true;
          updateBusy = true;
          try {
            await updateLocal(p);
          } finally {
            updateBusy = false;
            busy = false;
          }
          return;
        }
        case "auto-update": {
          const current = await autoUpdateEnabled(p.stateDir).catch(() => false);
          await setAutoUpdate(p.stateDir, !current);
          return;
        }
        case "quit":
          await ctrl.stop();
          return;
      }
    },
    stop: async () => {
      if (closed) return;
      closed = true;
      producerRunning = false;
      clearInterval(heartbeat);
      notifier.stop();
      legacy.stop();
      await trayHandle?.stop().catch(() => {});
      await closeBroker(handle);
      const session = await readSession(p);
      if (session?.pid === process.pid) {
        await unlink(p.sessionFile).catch(() => {});
        await unlink(p.pausedFile).catch(() => {});
      }
    },
  };

  let trayHandle: { stop: () => Promise<void> } | null = null;
  if (!options.noTray) {
    trayHandle = await startTray({
      dir: p.stateDir,
      status: () => ctrl.status(),
      action: (a) => ctrl.action(a),
      report,
    });
  }
  await writeSession(p, {
    version: 1,
    pid: process.pid,
    brokerDir: p.brokerDir,
    startedAt: new Date().toISOString(),
  });
  await touch();
  return ctrl;
}

/** Built CLI entry used for detached spawn (dist when packaged, src-adjacent otherwise). */
export function desktopCliEntry(): string {
  const adjacent = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "cli.js");
  if (existsSync(adjacent)) return adjacent;
  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "dist", "cli.js");
}

export type LaunchDetachedOptions = {
  stateDir?: string;
  env?: NodeJS.ProcessEnv;
  noTray?: boolean;
  timeoutMs?: number;
  pollMs?: number;
  cliEntry?: string;
  spawnFn?: (
    exe: string,
    args: string[],
    options: { detached: boolean; windowsHide: boolean; stdio: "ignore"; env: NodeJS.ProcessEnv },
  ) => ChildProcess;
};

export type DetachedResident = {
  pid: number;
  stateDir: string;
};

/**
 * Start a detached resident with no visible console and return only after
 * bounded verified readiness. Exact argv, no shell interpolation, owned
 * session identity, duplicate-launch prevention and stale recovery.
 */
export async function launchDetached(
  options: LaunchDetachedOptions = {},
): Promise<DetachedResident> {
  const env = options.env ?? process.env;
  const p = desktopPaths(options.stateDir, env);
  const timeoutMs = options.timeoutMs ?? 30000;
  const pollMs = options.pollMs ?? 500;
  const cliEntry = options.cliEntry ?? desktopCliEntry();
  const spawnFn =
    options.spawnFn ??
    ((exe, args, spawnOptions) => {
      const child = spawn(exe, args, spawnOptions);
      child.unref();
      return child;
    });
  const existing = await readSession(p);
  if (existing && sessionLive(existing)) {
    throw new Error("ACKit Desktop is already running for this state directory");
  }
  const childEnv: NodeJS.ProcessEnv = { ...env, ACKIT_DESKTOP_STATE_DIR: p.stateDir };
  const args = [cliEntry, "launch", ...(options.noTray ? ["--no-tray"] : [])];
  const child = spawnFn(process.execPath, args, {
    detached: true,
    windowsHide: true,
    stdio: "ignore",
    env: childEnv,
  });
  void child;
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const current = await status(p, env);
    if (current.running && current.ready && current.session) {
      try {
        process.kill(current.session.pid, 0);
      } catch {
        throw new Error("Detached resident session is not live after readiness");
      }
      return { pid: current.session.pid, stateDir: p.stateDir };
    }
    if (Date.now() >= deadline) {
      throw new Error("Detached resident did not become ready in time; use status/stop to inspect");
    }
    await new Promise((r) => setTimeout(r, pollMs));
  }
}

export type DialogDetail = { title: string; short: string; body: string };

export async function dialogDetail(
  action: "approvals" | "open" | "permissions" | "audit",
  p: DesktopPaths,
  env: NodeJS.ProcessEnv,
  listPending?: () => Promise<{ action: string; target: string }[]>,
): Promise<DialogDetail> {
  if (action === "approvals") {
    const n = await countPending(p.brokerDir);
    const short = n === 0 ? "No pending approvals." : `${n} approval(s) pending.`;
    let body = short;
    try {
      const items = listPending ? await listPending().catch(() => []) : [];
      const lines = items.slice(0, 10).map((r) => `- ${r.action} :: ${r.target}`);
      if (lines.length > 0) body = `${short}\n${lines.join("\n")}`;
      if (items.length > 10) body += `\n... and ${items.length - 10} more`;
      if (items.length > 0) body += "\nDecide in the native approval dialog when it appears.";
    } catch {
      // Short summary still carries the verified count.
    }
    return { title: "Pending approvals", short, body: body.slice(0, 2000) };
  }
  if (action === "audit") {
    const lines = await readAuditFile(p.brokerDir, 10);
    const last = lines.length === 0 ? undefined : lines[lines.length - 1];
    const short = last === undefined ? "No audit entries yet." : last.slice(0, 120);
    const body =
      lines.length === 0
        ? short
        : `Last ${lines.length} audit entr${lines.length === 1 ? "y" : "ies"} (newest last):\n${lines.join("\n")}`;
    return { title: "Audit log", short, body: body.slice(0, 2000) };
  }
  if (action === "permissions") {
    try {
      const [rules, access, categories] = await Promise.all([
        loadRules(env),
        loadAccess(env).catch(() => null),
        loadCategories(env).catch(() => []),
      ]);
      const enabled = rules.filter((r) => r.enabled).length;
      const catCount = Array.isArray(categories) ? categories.length : 0;
      const short = `${enabled}/${rules.length} command rules enabled; access ${access === null ? "default" : "configured"}; ${catCount} categories.`;
      const lines = rules
        .slice(0, 15)
        .map((r) => `[${r.enabled ? "x" : " "}] ${r.decision} ${r.pattern}`);
      let body = `${short}\n${lines.join("\n")}`;
      if (rules.length > 15) body += `\n... and ${rules.length - 15} more`;
      body += "\nEdit via the managed permission store (CLI); this view never invents values.";
      return { title: "Permissions", short, body: body.slice(0, 2000) };
    } catch {
      return {
        title: "Permissions",
        short: "Permission store unavailable.",
        body: "Permission store unavailable.",
      };
    }
  }
  const s = await status(p, env);
  const short = `ready=${s.ready ? "yes" : "no"} running=${s.running ? "yes" : "no"} pending=${s.pending}`;
  const body = [
    `state directory: ${p.stateDir}`,
    `broker directory: ${p.brokerDir}`,
    `native: ${s.native.digest ?? "not prepared"} valid=${s.native.valid}`,
    `autostart: ${s.autostart ? "on" : "off"}  auto-update: ${s.updateEnabled ? "on" : "off"}`,
    `running: ${s.running ? "yes" : "no"}  ready: ${s.ready ? "yes" : "no"}  pending: ${s.pending}`,
    `roots and permission edits use the managed store via CLI; autostart/update toggles apply immediately.`,
  ].join("\n");
  return { title: "ACKit Desktop settings", short, body: body.slice(0, 2000) };
}

/** Re-prepare local artifacts transactionally (no network). */
export async function updateLocal(
  paths?: DesktopPaths,
): Promise<{ updated: boolean; digest: string }> {
  const p = paths ?? desktopPaths();
  const lock = await acquireUpdateLock(p.stateDir);
  try {
    await recordUpdate(p.stateDir, "checking");
    const before = await readStamp(p);
    const prepared = await prepare(p);
    if (before?.digest === prepared.digest && before.platform === prepared.platform) {
      await recordUpdate(p.stateDir, "current", prepared.digest);
      return { updated: false, digest: prepared.digest };
    }
    if (before) {
      const prevFile = path.join(p.stateDir, "native.prev.json");
      const tmp = `${prevFile}.tmp-${randomBytes(6).toString("hex")}`;
      await mkdir(p.stateDir, { recursive: true, mode: 0o700 });
      await writeFile(tmp, JSON.stringify(before), { flag: "wx", mode: 0o600 });
      await rename(tmp, prevFile).catch(async (error) => {
        await unlink(tmp).catch(() => {});
        throw error;
      });
    }
    await recordUpdate(p.stateDir, "success", prepared.digest);
    return { updated: true, digest: prepared.digest };
  } catch (error) {
    await recordUpdate(p.stateDir, "failed").catch(() => {});
    throw error;
  } finally {
    await lock.release();
  }
}

/** Roll back to the previously prepared stamp (local artifacts only). */
export async function rollbackLocal(paths?: DesktopPaths): Promise<NativeStamp> {
  const p = paths ?? desktopPaths();
  const lock = await acquireUpdateLock(p.stateDir);
  try {
    await recordUpdate(p.stateDir, "checking");
    const prevFile = path.join(p.stateDir, "native.prev.json");
    let previous: NativeStamp;
    try {
      const st = await lstat(prevFile);
      if (!st.isFile() || st.isSymbolicLink())
        throw new Error("No previous preparation to restore");
      const v = JSON.parse(await readFile(prevFile, "utf8")) as Partial<NativeStamp>;
      if (v.version !== 1 || typeof v.digest !== "string")
        throw new Error("No previous preparation to restore");
      previous = v as NativeStamp;
    } catch {
      throw new Error("No previous preparation to restore");
    }
    await writeStamp(p, previous);
    await recordUpdate(p.stateDir, "rolled-back", previous.digest);
    return previous;
  } catch (error) {
    await recordUpdate(p.stateDir, "failed").catch(() => {});
    throw error;
  } finally {
    await lock.release();
  }
}

export { recoverUpdateLock };
