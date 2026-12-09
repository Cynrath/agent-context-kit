/**
 * ACKit Desktop lifecycle: launch, status, stop, local update/rollback.
 *
 * Coordinates the private approval broker (`./broker.js`), the WebView
 * approval presenter (`./webview-show.js`), the legacy consent bridge
 * (`./legacy-producer.js`), the tray host (`./tray.js`), login startup
 * (`./autostart.js`) and transactional local-artifact update state
 * (`./update-state.js`).
 *
 * No network, no hosted transport, no live-state access. Cross-process
 * control uses only an owned `session.json` (0600, same-user signals);
 * there is no remotely reachable IPC. Starting the managed profile never
 * touches the standalone installation.
 */

import { type ChildProcess, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import {
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  rename,
  rm,
  unlink,
  utimes,
  writeFile,
} from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  type Access,
  activateArmedSessionPolicies,
  addSessionGrantDir,
  auditEvent,
  clearPersistentReadGrants,
  clearSessionGrantsDir,
  findActiveGrant,
  loadAccess,
  loadPermissionPolicy,
  loadReadConsents,
  loadSessionGrantsDir,
  migratePermissionPolicy,
  normalizePermissionPolicy,
  type PermissionPolicy,
  persistentReadGrant,
  removePersistentReadGrant,
  removeReadBlock,
  savePermissionPolicy,
  stateBase,
} from "@cynrath/ackit-local-tools";
import {
  importCustomFile,
  importCustomSound,
  loadCustomSound,
  synthPresetWave,
} from "./approval-sound.js";
import { autostartStatus, setAutostart } from "./autostart.js";
import {
  type BrokerHandle,
  cancel,
  closeBroker,
  decide,
  isBrokerAvailable,
  openBroker,
  pending,
  readAuditEntries,
  readRequest,
  sweepExpired,
  touchActive,
} from "./broker.js";
import { pickWorkspaceFolder } from "./folder-picker.js";
import { createHotkeyBinding } from "./global-hotkey.js";
import { startLegacyProducer } from "./legacy-producer.js";
import { catalogLanguages, refreshSystemUi, systemUi, t, uiFor } from "./locale.js";
import type { ApprovalChoice, ApprovalItem, ApprovalShow } from "./native-approval.js";
import { createApprovalNotifier, retiredNativeShow } from "./native-approval.js";
import { listDevelopmentBranches, runGit } from "./product-update/git.js";
import type { ObservedRelease, ProductCandidate, Quiescence } from "./product-update/index.js";
import {
  buildProductSnapshot,
  createGitHubTransport,
  dispatchProductAction,
  installedProductVersion,
  loadProductUpdate,
  ProductController,
  type ProductPanelContext,
  ProductScheduler,
  resolveEnclosingProductRoot,
} from "./product-update/index.js";
import {
  clearLogs,
  closeResidentLog,
  consumeLogClearChallenge,
  issueLogClearChallenge,
  LOG_CLEAR_SOURCES,
  type LogClearSource,
  LogFault,
  openResidentLog,
  readLastCleared,
  readResidentLogs,
} from "./resident-log.js";
import {
  applySettingsResult,
  connectStoredProfile,
  type SettingsResult,
  type SettingsTab,
  settingsSnapshot,
} from "./settings-ui.js";
import {
  startTray,
  type TrayAction,
  type TrayHandle,
  type TrayState,
  type TrayUiState,
} from "./tray.js";
import {
  buildMcpCommand,
  connectTunnel,
  type TunnelHandle,
  type TunnelSpawnFn,
  type TunnelState,
  validTunnelCredential,
} from "./tunnel.js";
import {
  ensureTunnelProfile,
  fetchReleaseAsset,
  installTunnelClient,
  loadTunnelClientManifest,
  probeClientVersion,
  readUpstreamProfileTunnelId,
  resolveTunnelClient,
  saveExternalClientRecord,
  TUNNEL_CLIENT_VERSION_NUMBER,
  type TunnelClientSource,
} from "./tunnel-client.js";
import { loadTunnelProfile, resolveTunnelProfile, saveTunnelProfile } from "./tunnel-profile.js";
import { loadUiPrefs, saveUiPrefs } from "./ui-prefs.js";
import { assertUpdateAllowed, autoUpdateEnabled, recoverUpdateLock } from "./update-state.js";
import { deleteSealed, hasSealed, loadSealed, saveSealed, sealedIdentity } from "./vault.js";
import { createWebPanel, PanelFault, type WebPanel } from "./web-panel.js";
import { createWebviewShow } from "./webview-show.js";
import { canonicalWorkspaceDir, insideRoots } from "./workspace-prefs.js";

export type DesktopPaths = {
  stateDir: string;
  brokerDir: string;
  sessionFile: string;
  pausedFile: string;
};

/**
 * Internal WebView/presenter diagnostics (`nav allow: ...`, `webview url
 * ...`, renderer/bridge probes) are field diagnostics for the log only: they
 * must never override the user-facing connection status (tray/panel). See
 * TASK-0148: a bare `nav allow: http://ackit.localhost/approval` line was
 * shown as the tunnel connection state.
 */
export function isInternalStatusDiagnostic(text: string): boolean {
  return (
    /^\s*nav\s+(allow|deny)\s*:/i.test(text) ||
    /^\s*webview\s+url\b/i.test(text) ||
    /^\s*Approval\s+(renderer|view|window)\b/i.test(text) ||
    /^\s*Approval\s+window\s+render\s+failed/i.test(text)
  );
}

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
    sessionFile: path.join(root, "session.json"),
    pausedFile: path.join(root, "paused"),
  };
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

// ---------------------------------------------------------------------------
// Phase-2 guarded credential delete (task-4 owned section; task-5 must not
// edit inside this block — add log/audit actions in a separate section).
//
// Typed locale phrase from the same catalog (`ANAHTARI SİL` → TR/EN/DE +
// others, Unicode NFC exact match) + server single-use short-lived challenge
// bound to session/process + exact phrase + action + vault identity.
// Rejects replay/expired/wrong-lang/wrong-action/stale-vault/active-tunnel;
// invalid-origin is enforced by web-panel.ts (exact Host/Origin, 403).
// Deletes only the owned vault file via the vault API; success verified
// before the panel toasts. Challenge ids and confirmations are auth-adjacent
// tokens: never logged, never included in error details or snapshots.
// ---------------------------------------------------------------------------

export const CREDENTIAL_VAULT_NAME = "tunnel-credential";
export const CREDENTIAL_DELETE_ACTION = "forget-credential";
export const CREDENTIAL_DELETE_PHRASE_KEY = "ANAHTARI SİL";
export const CREDENTIAL_CHALLENGE_TTL_MS = 120000;
export const CREDENTIAL_CHALLENGE_MAX = 8;

export type CredentialDeleteChallenge = {
  id: string;
  expiresAt: number;
  action: string;
  vault: string;
  expected: string;
  language: string;
  vaultIdentity: string | null;
  sessionPid: number | null;
  sessionStartedAt: string | null;
  processPid: number;
};

/** Unicode-normalized exact-match helper (NFC, no trim/case folding). */
export function normalizeCredentialPhrase(value: unknown): string {
  return typeof value === "string" ? value.normalize("NFC") : "";
}

/** Locale phrase for the delete confirmation from the same catalog. */
export function credentialDeletePhrase(language: string): string {
  return t(CREDENTIAL_DELETE_PHRASE_KEY, uiFor(language)).normalize("NFC");
}

/** All catalog languages that have a real delete-phrase translation. */
export function credentialDeleteLanguages(): string[] {
  return catalogLanguages();
}

function pruneCredentialChallenges(
  store: Map<string, CredentialDeleteChallenge>,
  now: number = Date.now(),
): void {
  for (const [id, challenge] of store) {
    if (challenge.expiresAt <= now) store.delete(id);
  }
  while (store.size >= CREDENTIAL_CHALLENGE_MAX) {
    const first = store.keys().next().value;
    if (first === undefined) break;
    store.delete(first);
  }
}

/**
 * Issue a single-use short-lived delete challenge bound to the exact phrase,
 * action, vault identity and resident session/process identity. The caller
 * must have already verified disconnected state and a stored credential.
 * Never logs the challenge id or expected phrase.
 */
export function issueCredentialDeleteChallenge(
  store: Map<string, CredentialDeleteChallenge>,
  fields: {
    language: string;
    expected: string;
    vaultIdentity: string | null;
    sessionPid: number | null;
    sessionStartedAt: string | null;
  },
  now: number = Date.now(),
): CredentialDeleteChallenge {
  pruneCredentialChallenges(store, now);
  const id = randomBytes(32).toString("hex");
  const challenge: CredentialDeleteChallenge = {
    id,
    expiresAt: now + CREDENTIAL_CHALLENGE_TTL_MS,
    action: CREDENTIAL_DELETE_ACTION,
    vault: CREDENTIAL_VAULT_NAME,
    expected: fields.expected.normalize("NFC"),
    language: fields.language,
    vaultIdentity: fields.vaultIdentity,
    sessionPid: fields.sessionPid,
    sessionStartedAt: fields.sessionStartedAt,
    processPid: process.pid,
  };
  store.set(id, challenge);
  return challenge;
}

/**
 * Single-use consume: the challenge is deleted before validation so any
 * replay of the same id rejects as unknown. Throws PanelFault on
 * missing/expired entries without echoing token material.
 */
export function takeCredentialDeleteChallenge(
  store: Map<string, CredentialDeleteChallenge>,
  id: unknown,
  now: number = Date.now(),
): CredentialDeleteChallenge {
  const key = typeof id === "string" && /^[a-f0-9]{64}$/.test(id) ? id : "";
  const challenge = key !== "" ? store.get(key) : undefined;
  if (key !== "") store.delete(key);
  if (!challenge) throw new PanelFault("Invalid or expired credential challenge");
  if (challenge.expiresAt <= now) throw new PanelFault("Credential challenge expired");
  return challenge;
}

/**
 * Validate a consumed challenge against live binding state (pure, no I/O):
 * wrong-action, stale session/process, active tunnel, stale vault identity
 * and wrong-lang/confirmation mismatches all reject with generic messages
 * that never echo token material. Success means the caller may proceed to
 * the owned vault delete + verified re-check.
 */
export function checkCredentialDeleteChallenge(
  challenge: CredentialDeleteChallenge,
  opts: {
    confirmation: unknown;
    sessionPid: number | null;
    sessionStartedAt: string | null;
    processPid?: number;
    vaultIdentity: string | null;
    tunnelActive: boolean;
  },
): void {
  if (challenge.action !== CREDENTIAL_DELETE_ACTION || challenge.vault !== CREDENTIAL_VAULT_NAME) {
    throw new PanelFault("Credential challenge is not valid for this action");
  }
  if ((opts.processPid ?? process.pid) !== challenge.processPid) {
    throw new PanelFault("Credential challenge expired; request a new one");
  }
  if (
    (challenge.sessionPid ?? null) !== (opts.sessionPid ?? null) ||
    (challenge.sessionStartedAt ?? null) !== (opts.sessionStartedAt ?? null)
  ) {
    throw new PanelFault("Session changed; request a new credential challenge");
  }
  if (opts.tunnelActive) {
    throw new PanelFault("Disconnect the tunnel before deleting the stored credential");
  }
  if (
    opts.vaultIdentity === null ||
    challenge.vaultIdentity === null ||
    opts.vaultIdentity !== challenge.vaultIdentity
  ) {
    throw new PanelFault("Stored credential changed; request a new credential challenge");
  }
  const confirmation = normalizeCredentialPhrase(opts.confirmation);
  if (confirmation === "" || confirmation !== challenge.expected.normalize("NFC")) {
    throw new PanelFault("Confirmation phrase does not match");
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

/**
 * Tray UI liveness, distinct from broker `ready`.
 *
 * `disabled` means the resident was launched with `--no-tray`; the other
 * states come from the tray helper handshake (`starting` → `ready`/`failed`)
 * with `unavailable` for headless/unsupported hosts. This field is never
 * inferred from broker readiness: a `ready` broker with a failed helper
 * reports `ready: true` alongside `ui.tray: "failed"`.
 */
export type DesktopTrayUi = TrayUiState | "disabled";
/** Explicit Secure MCP Tunnel transport state; never inferred from broker readiness. */
export type DesktopTransport = TunnelState;
export type DesktopUiState = {
  tray: DesktopTrayUi;
  transport: DesktopTransport;
  /** Timed read grant expiry (null = none/expired); panel shows the countdown. */
  readGrantUntil: number | null;
  /** Session read grant flag (no timestamp; dies with the connection). */
  readGrantSession: boolean;
  /** TASK-0149 per-category live grants (modal/panel decisions via the
   * authoritative store; memory mirrors connect-time seeds only). */
  fileGrantUntil: number | null;
  fileGrantSession: boolean;
  docGrantUntil: number | null;
  docGrantSession: boolean;
  searchGrantUntil: number | null;
  searchGrantSession: boolean;
};
/** In-memory controller status: broker state plus the explicit UI field. */
export type ControllerStatus = TrayState & { ui: DesktopUiState };

function trayUiFile(p: DesktopPaths): string {
  return path.join(p.stateDir, "tray-ui.json");
}

async function persistTrayUi(p: DesktopPaths, tray: DesktopTrayUi): Promise<void> {
  try {
    await mkdir(p.stateDir, { recursive: true, mode: 0o700 });
    const file = trayUiFile(p);
    const tmp = `${file}.tmp-${randomBytes(6).toString("hex")}`;
    try {
      await writeFile(tmp, JSON.stringify({ tray }), { flag: "wx", mode: 0o600 });
      await rename(tmp, file);
    } finally {
      await unlink(tmp).catch(() => {});
    }
  } catch {
    // UI publication is best-effort; the in-memory status stays authoritative.
  }
}

async function readTrayUi(p: DesktopPaths): Promise<DesktopTrayUi | null> {
  try {
    const file = trayUiFile(p);
    const st = await lstat(file);
    if (!st.isFile() || st.isSymbolicLink() || st.size > 1024) return null;
    const v = JSON.parse(await readFile(file, "utf8")) as { tray?: unknown };
    if (
      v.tray === "starting" ||
      v.tray === "ready" ||
      v.tray === "failed" ||
      v.tray === "unavailable" ||
      v.tray === "disabled"
    ) {
      return v.tray;
    }
    return null;
  } catch {
    return null;
  }
}

function tunnelUiFile(p: DesktopPaths): string {
  return path.join(p.stateDir, "transport-ui.json");
}

function livePid(pid: unknown): boolean {
  try {
    if (!Number.isSafeInteger(pid) || (pid as number) < 1) return false;
    process.kill(pid as number, 0);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ESRCH") return false;
    return true;
  }
}

async function persistTunnelUi(
  p: DesktopPaths,
  transport: DesktopTransport,
  pid?: number,
): Promise<void> {
  try {
    await mkdir(p.stateDir, { recursive: true, mode: 0o700 });
    const file = tunnelUiFile(p);
    const tmp = `${file}.tmp-${randomBytes(6).toString("hex")}`;
    try {
      await writeFile(tmp, JSON.stringify(pid === undefined ? { transport } : { transport, pid }), {
        flag: "wx",
        mode: 0o600,
      });
      await rename(tmp, file);
    } finally {
      await unlink(tmp).catch(() => {});
    }
  } catch {
    // Transport publication is best-effort; the in-memory status stays authoritative.
  }
}

/**
 * Fail-closed transport read: unknown files mean stopped, and a `running`
 * claim whose owner pid is dead is reported as stopped (a crashed resident
 * can orphan the child; never report a ghost as connected).
 */
async function readTunnelUi(p: DesktopPaths): Promise<DesktopTransport> {
  try {
    const file = tunnelUiFile(p);
    const st = await lstat(file);
    if (!st.isFile() || st.isSymbolicLink() || st.size > 1024) return "stopped";
    const v = JSON.parse(await readFile(file, "utf8")) as {
      transport?: unknown;
      pid?: unknown;
    };
    if (
      v.transport !== "stopped" &&
      v.transport !== "starting" &&
      v.transport !== "running" &&
      v.transport !== "failed"
    ) {
      return "stopped";
    }
    if (v.transport === "running" && v.pid !== undefined && !livePid(v.pid)) return "stopped";
    return v.transport;
  } catch {
    return "stopped";
  }
}

export type DesktopStatus = {
  running: boolean;
  ready: boolean;
  pending: number;
  autostart: boolean;
  /** Product auto-check preference (the tray checkmark). */
  updateEnabled: boolean;
  /** Shared product-update state; read-only here, never a network call. */
  productUpdate: {
    version: string;
    channel: string;
    installationKind: string;
    activeSlot: string | null;
    pendingActivation: string | null;
    lastCheck: { at: string; result: string } | null;
  } | null;
  session: { pid: number; startedAt: string; live: boolean } | null;
  /** Explicit tray UI state; never inferred from broker `ready`. */
  ui: DesktopUiState;
};

export async function status(
  paths?: DesktopPaths,
  env: NodeJS.ProcessEnv = process.env,
): Promise<DesktopStatus> {
  const p = paths ?? desktopPaths(undefined, env);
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
  // Out-of-process UI state comes only from the resident-published file;
  // unknown or dead sessions never report tray-ready. Transport defaults to
  // stopped: it is opt-in and never inferred from broker readiness.
  const tray: DesktopTrayUi = live ? ((await readTrayUi(p)) ?? "starting") : "unavailable";
  const transport: DesktopTransport = live ? await readTunnelUi(p) : "stopped";
  return {
    running,
    ready: running,
    pending: pendingCount,
    autostart: await autostartStatus().catch(() => false),
    updateEnabled: await readProductAuto(p.stateDir).catch(() => false),
    productUpdate: await readProductSummary(p.stateDir).catch(() => null),
    session: session ? { pid: session.pid, startedAt: session.startedAt, live } : null,
    // Out-of-process view: memory-only grants live in the resident process
    // and are never inferred here (unknown = none shown).
    ui: {
      tray,
      transport,
      readGrantUntil: null,
      readGrantSession: false,
      fileGrantUntil: null,
      fileGrantSession: false,
      docGrantUntil: null,
      docGrantSession: false,
      searchGrantUntil: null,
      searchGrantSession: false,
    },
  };
}

async function readProductAuto(stateDir: string): Promise<boolean> {
  return (await loadProductUpdate(stateDir))?.autoUpdate === true;
}

async function readProductSummary(stateDir: string): Promise<DesktopStatus["productUpdate"]> {
  const controller = new ProductController({ stateDir, version: installedProductVersion() });
  const report = await controller.status();
  return {
    version: report.version,
    channel: report.state.channel,
    installationKind: report.installationKind,
    activeSlot: report.activeSlot,
    pendingActivation: report.pendingActivation,
    lastCheck: report.state.lastCheck,
  };
}

export type { SettingsTab };

export type LaunchOptions = {
  stateDir?: string;
  env?: NodeJS.ProcessEnv;
  noTray?: boolean;
  show?: ApprovalShow;
  report?: (message: string) => void;
  /** Explicit browser launch on resident startup; otherwise lazy via tray. */
  openPanel?: boolean;
  /**
   * Override for the ACKit MCP stdio entry the tunnel child runs. Defaults
   * to the installed layout via defaultMcpEntry(); a missing entry fails
   * tunnel-connect explicitly instead of guessing a path.
   */
  mcpEntry?: string;
};

export type DesktopController = {
  paths: DesktopPaths;
  brokerDir: string;
  handle: BrokerHandle;
  running: boolean;
  status: () => Promise<ControllerStatus>;
  action: (action: TrayAction) => Promise<void>;
  stop: () => Promise<void>;
  /**
   * Explicit opt-in tunnel connect/disconnect. Connect requires explicit
   * parameters every time (nothing auto-reconnects); duplicate connect
   * throws instead of leaking a second child. `spawnFn` is a test seam;
   * production always spawns the resolved first-party client.
   */
  tunnelConnect: (opts: {
    profile?: string;
    cwd: string;
    root?: string;
    apiKey?: string;
    enableWrite?: boolean;
    enableSearch?: boolean;
    autoApproveRead?: boolean;
    /**
     * Explicit tunnel read-grant duration (TASK-0135 Phase 2a). The browser
     * panel sends one value from a bounded select; `autoApproveRead: true`
     * stays as the legacy 30-minute alias when `readGrant` is absent.
     * Unknown values fail closed at the panel action and again below.
     */
    readGrant?: "off" | "session" | "15m" | "30m" | "1h" | "24h";
    spawnFn?: TunnelSpawnFn;
  }) => Promise<void>;
  tunnelDisconnect: () => Promise<void>;
  /**
   * Revoke read grants with immediate effect. `"live"` clears the live
   * session/timed grant; `"all"` additionally deletes every stored
   * persistent grant preference.
   */
  revokeReadGrants: (scope: "live" | "all") => Promise<{ live: boolean; persistent: number }>;
  /** Remove one stored persistent grant or block record (immediate). */
  removeReadConsent: (
    kind: "persistent" | "block",
    id: string,
  ) => Promise<{ removed: boolean; liveCleared: boolean }>;
  /**
   * TASK-0149 per-category revoke: clears one live category or every live
   * session grant with immediate effect for the MCP child. Backed by the
   * authoritative store, not memory flags alone.
   */
  revokeSessionGrant: (
    category: "read" | "file-write" | "doc-write" | "search",
  ) => Promise<{ revoked: boolean }>;
  revokeAllSessionGrants: () => Promise<{ revoked: number }>;
  /**
   * TASK-0149 slice 5: open-connection live grant set. Explicit local panel
   * action only; creates, renews, shortens or revokes one category without
   * restarting the tunnel. Fail-closed when disconnected, racing or revoked.
   */
  setLiveGrant: (
    category: "read" | "file-write" | "doc-write" | "search",
    duration: "off" | "session" | "15m" | "30m" | "1h" | "24h",
  ) => Promise<
    | { ok: true; revoked: boolean; cleared: number }
    | { ok: true; category: string; kind: "session" | "timed"; expiresAt?: number }
  >;
  /**
   * TASK-0152 connection-independent permission policy. Explicit local
   * panel/tests only; MCP arguments can never reach these helpers (same
   * authority boundary as `setLiveGrant`).
   */
  getPermissionPolicy: () => Promise<{
    policy: PermissionPolicy;
    connected: boolean;
    liveRoot: string | null;
  }>;
  applyPermissionPolicy: (
    policy: unknown,
    expected: unknown,
  ) => Promise<{ activated: number; failed: number }>;
};

/** Launch the resident approval producer with heartbeat, tray and session IPC. */
export async function launch(options: LaunchOptions = {}): Promise<DesktopController> {
  const env = options.env ?? process.env;
  const p = desktopPaths(options.stateDir, env);
  await assertUpdateAllowed(p.stateDir, env["ACKIT_DESKTOP_UPDATE_OWNER"]);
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
  // Owned UI preferences take effect for tray, approval and localized
  // reports from resident startup; every later save re-resolves them.
  refreshSystemUi(loadUiPrefs(p.stateDir), env);
  let producerRunning = true;
  // Restart is available as soon as the resident is running; the previous
  // `false`-until-first-stop value wrongly disabled the tray Restart item on
  // every fresh launch.
  let canRestart = true;
  let busy = false;
  let updateBusy = false;
  let closed = false;
  let trayMessage: { id: string; text: string } | null = null;
  // Tray UI liveness is tracked separately from broker readiness and
  // persisted for out-of-process `status()`; never infer tray-ready from
  // broker-ready.
  let trayUi: DesktopTrayUi = options.noTray ? "disabled" : "starting";
  // Secure MCP Tunnel transport is owned by this resident exactly like the
  // tray: one handle, explicit connect/disconnect, persisted for
  // out-of-process `status()`. Transport is opt-in and stays "stopped"
  // unless the user explicitly connects; it is never tied to broker
  // readiness.
  let tunnelHandle: TunnelHandle | null = null;
  let tunnelGeneration = 0;
  let tunnelConnecting = false;
  let readGrantUntil: number | null = null;
  // Session grant flag (no timestamp): visible in the panel snapshot while
  // the connection that owns it is alive; cleared with the timed grant.
  let readGrantSession = false;
  // TASK-0149 per-category memory mirrors (connect-time seeds only; modal
  // grants live in the authoritative store and are merged at read time).
  let fileGrantUntil: number | null = null;
  let fileGrantSession = false;
  let docGrantUntil: number | null = null;
  let docGrantSession = false;
  let searchGrantUntil: number | null = null;
  let searchGrantSession = false;
  // TASK-0149 slice 5: live capability snapshot for open-connection grants.
  // Frozen at connect from the stored tunnel profile; cleared on disconnect.
  // A live file/doc grant requires liveEnableWrite, a live search grant
  // requires liveEnableSearch. Never mutated by MCP or panel drafts.
  let liveEnableWrite = false;
  let liveEnableSearch = false;
  type GrantUiSlice = Pick<
    DesktopUiState,
    | "readGrantUntil"
    | "readGrantSession"
    | "fileGrantUntil"
    | "fileGrantSession"
    | "docGrantUntil"
    | "docGrantSession"
    | "searchGrantUntil"
    | "searchGrantSession"
  >;
  /** Single source for grant visibility: controller status + panel snapshot. */
  const readGrantSnapshot = (): GrantUiSlice => {
    const now = Date.now();
    return {
      readGrantUntil: readGrantUntil && readGrantUntil > now ? readGrantUntil : null,
      readGrantSession: readGrantSession === true,
      fileGrantUntil: fileGrantUntil && fileGrantUntil > now ? fileGrantUntil : null,
      fileGrantSession: fileGrantSession === true,
      docGrantUntil: docGrantUntil && docGrantUntil > now ? docGrantUntil : null,
      docGrantSession: docGrantSession === true,
      searchGrantUntil: searchGrantUntil && searchGrantUntil > now ? searchGrantUntil : null,
      searchGrantSession: searchGrantSession === true,
    };
  };
  const clearGrantMemory = (category?: "read" | "file-write" | "doc-write" | "search"): void => {
    if (category === undefined || category === "read") {
      readGrantUntil = null;
      readGrantSession = false;
    }
    if (category === undefined || category === "file-write") {
      fileGrantUntil = null;
      fileGrantSession = false;
    }
    if (category === undefined || category === "doc-write") {
      docGrantUntil = null;
      docGrantSession = false;
    }
    if (category === undefined || category === "search") {
      searchGrantUntil = null;
      searchGrantSession = false;
    }
  };
  let tunnelSession: { dir: string; close: () => Promise<void> } | null = null;
  /** Canonical root of the live tunnel connection (null when disconnected). */
  let tunnelRoot: string | null = null;
  let tunnel: DesktopTransport = "stopped";
  // Persisted transitions are serialized: concurrent fire-and-forget writes
  // could otherwise land out of order (a stale "starting" overwriting
  // "running"). The queue never rejects; persist itself never throws.
  let persistTail: Promise<void> = Promise.resolve();
  const setTunnel = (next: DesktopTransport, pid?: number): void => {
    tunnel = next;
    persistTail = persistTail.then(() => persistTunnelUi(p, next, pid)).catch(() => {});
  };
  // Awaited on every orderly shutdown path so a landed write can never
  // resurrect state after the file was removed (Windows rmdir of a live
  // state dir included: an in-flight tmp file breaks recursive removal).
  const flushTunnelUi = async (): Promise<void> => {
    await persistTail.catch(() => {});
  };
  const report = options.report ?? (() => {});
  const showStatusMessage = (text: string): void => {
    if (isInternalStatusDiagnostic(text)) return;
    trayMessage = { id: randomBytes(8).toString("hex"), text: text.slice(0, 120) };
  };
  // Shared product-update engine: the same store and typed controller the
  // root CLI (`ackit update`) uses. Local C# preparation is retired; the
  // product updater is the only update flow.
  const productController = new ProductController({
    stateDir: p.stateDir,
    version: installedProductVersion(),
    env,
    transport: createGitHubTransport(),
    legacyAuto: () => autoUpdateEnabled(p.stateDir),
  });
  const productQuiescence = async (): Promise<Quiescence> => {
    if (busy || updateBusy) {
      return { idle: false, reason: "a local update operation is already running" };
    }
    if (!producerRunning || closed) {
      return { idle: false, reason: "the local broker is not running" };
    }
    const pendingCount = await countPending(p.brokerDir).catch(() => 0);
    if (pendingCount > 0) {
      return { idle: false, reason: `${String(pendingCount)} pending approval(s)` };
    }
    if (tunnelHandle || tunnelConnecting) {
      return { idle: false, reason: "the secure tunnel is active" };
    }
    return { idle: true, reason: "idle" };
  };
  // Idle scheduler: owned by this resident, ticks while it runs. Automatic
  // checks stage verified candidates; activation/restart additionally needs
  // the auto-restart consent plus quiescence, otherwise the slot stays
  // staged for an explicit user action.
  const scheduler = new ProductScheduler({
    stateDir: p.stateDir,
    controller: { check: (opts) => productController.check(opts) },
    onCandidate: async ({ candidate, release }) => {
      const prefs = await productController.status();
      if (prefs.pendingActivation) return;
      if (prefs.state.channel === "development") return;
      const slotId = await productController.stageRelease(
        release as ObservedRelease,
        candidate as ProductCandidate,
      );
      await productController.setPending(slotId);
      tell(`Product update staged: ${slotId}`);
      const fresh = await productController.status();
      if (!fresh.state.autoRestart) return;
      const q = await productQuiescence();
      if (!q.idle) {
        tell(`Automatic restart deferred: ${q.reason}`);
        return;
      }
      setTimeout(() => {
        void restartHandoff(slotId).catch((error: unknown) =>
          tell(error instanceof Error ? error.message : "Automatic restart failed"),
        );
      }, 100).unref?.();
    },
  });
  scheduler.start();
  const nativeShow = options.show ?? retiredNativeShow;
  // WebView is the default presenter; the window is shared, lazy, and owned
  // by this resident. When it cannot present (Node <24, headless session,
  // init failure, tests), the retired native stub throws fail-closed. No
  // second broker handle is ever claimed: decisions flow through decideById.
  const webviewShow = createWebviewShow({
    stateDir: p.stateDir,
    report: (message) => {
      // Internal navigation diagnostics stay out of the user-facing status;
      // genuine presenter failures still surface via showStatusMessage.
      showStatusMessage(message);
    },
  });
  const show: typeof nativeShow = (item, opts) => {
    const prefs = loadUiPrefs(p.stateDir);
    const custom = prefs.approvalSound === "custom" ? loadCustomSound(p.stateDir) : null;
    const wired = {
      ...opts,
      theme: prefs.theme,
      sound:
        prefs.approvalSound === "custom" && !custom ? "chime" : (prefs.approvalSound ?? "chime"),
      ...(custom ? { soundData: custom.wave.toString("base64") } : {}),
    };
    if (options.show) return options.show(item, wired);
    let handle: { result: Promise<ApprovalChoice>; cancel: () => void };
    try {
      handle = webviewShow.show(item, wired);
    } catch {
      // WebView unavailable (Node <24, headless, init failure): the retired
      // native stub throws fail-closed instead of a second engine.
      return nativeShow(item, wired);
    }
    hotkeyBinding.track({ id: item.id, choices: [...item.choices], expires: item.expires });
    const done = () => hotkeyBinding.track(null);
    void handle.result.then(done, done);
    return {
      result: handle.result,
      cancel: () => {
        hotkeyBinding.track(null);
        try {
          handle.cancel();
        } catch {
          // Owned window cleanup is best-effort; the broker sweep below is authoritative.
        }
      },
    };
  };
  let webPanel: WebPanel | null = null;
  let panelOpening: Promise<WebPanel> | null = null;
  const tell = (text: string) => {
    trayMessage = { id: randomBytes(8).toString("hex"), text: text.slice(0, 120) };
    report(text);
  };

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
  // Pause (`action("stop")`) also clears it so a paused resident stops
  // asserting liveness; `action("start")`/`restart` recreates it.
  let heartbeat: ReturnType<typeof setInterval> | null = setInterval(() => void touch(), 5000);
  const stopHeartbeat = (): void => {
    if (heartbeat) {
      clearInterval(heartbeat);
      heartbeat = null;
    }
  };
  const startHeartbeat = (): void => {
    if (!heartbeat && !closed) {
      heartbeat = setInterval(() => void touch(), 5000);
    }
  };

  const decideById = async (id: string, choice: ApprovalChoice): Promise<void> => {
    const req = await readRequest(handle, id);
    if (!req) throw new Error("Approval no longer pending");
    await decide(handle, id, req.nonce, choice);
  };

  // OS-global hotkey binding (Windows only, no-op elsewhere): the helper
  // process is started lazily on the first successfully shown request and
  // lives for the resident lifetime. A chord press decides "once" for the
  // currently tracked request only, through the same broker-bound path as
  // every other decision (nonce + expiry + choice re-validated). Cancel,
  // decide, expiry, and stop all untrack first, so a stale chord can never
  // grant anything.
  const hotkeyBinding = createHotkeyBinding({
    report: (message) => {
      trayMessage = { id: randomBytes(8).toString("hex"), text: message.slice(0, 120) };
    },
    decide: (id) => decideById(id, "once"),
  });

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
  // Pause stops its loop; resume recreates it. In-flight broker work is
  // denied/cancelled by the stop handler so nothing approves while paused.
  const createLegacy = (): ReturnType<typeof startLegacyProducer> =>
    startLegacyProducer({
      dir: p.brokerDir,
      handle,
      report: (message) => {
        trayMessage = { id: randomBytes(8).toString("hex"), text: message.slice(0, 120) };
      },
    });
  let legacy = createLegacy();
  const stopLegacy = (): void => {
    try {
      legacy.stop();
    } catch {
      // Owned producer cleanup is best-effort.
    }
  };
  const startLegacy = (): void => {
    if (closed || producerRunning === false) return;
    stopLegacy();
    legacy = createLegacy();
  };

  // Each connected MCP owns a distinct approval marker. Revoking a tunnel
  // removes its marker before killing the child; stale children cannot reuse
  // the resident broker or a later connection's session.
  const createTunnelSession = async (root: string) => {
    const dir = await mkdtemp(path.join(p.stateDir, "tunnel-approval-"));
    const marker = path.join(dir, "active");
    try {
      await writeFile(marker, "active", { flag: "wx", mode: 0o600 });
    } catch (error) {
      await rm(dir, { recursive: true, force: true }).catch(() => {});
      throw error;
    }
    const bridge = startLegacyProducer({ dir, handle, report: tell });
    let ended = false;
    let checking = false;
    const timer = setInterval(() => {
      if (ended || checking) return;
      checking = true;
      void (async () => {
        try {
          const access = await loadAccess(env);
          if (ended) return;
          if (!producerRunning || closed || !insideRoots(root, access.workspaces)) {
            await ctrl.tunnelDisconnect();
            return;
          }
          if (!ended) {
            const now = new Date();
            await utimes(marker, now, now);
          }
        } catch {
          if (!ended) await ctrl.tunnelDisconnect();
        } finally {
          checking = false;
        }
      })();
    }, 2000);
    timer.unref();
    return {
      dir,
      close: async () => {
        if (ended) return;
        ended = true;
        clearInterval(timer);
        bridge.stop();
        await unlink(marker).catch(() => {});
        await rm(dir, { recursive: true, force: true }).catch(() => {});
      },
    };
  };

  // Phase-2 credential-delete challenges live in the resident only (never
  // persisted, never logged): single-use ids bound to session/process +
  // exact phrase + action + vault identity. Task-5 log actions use a
  // separate store below; do not reuse this map for other actions.
  const credentialChallenges = new Map<string, CredentialDeleteChallenge>();

  const panelPending = async () => {
    const items = await pending(handle);
    return items.map((item) => ({
      id: item.id,
      action: item.action,
      target: item.target,
      preview: item.preview,
      expires: item.expires,
    }));
  };
  // Settings → ChatGPT client readiness (TASK-0148). The `--version` probe
  // spawns the client binary, so results are cached per path for 5 minutes:
  // the panel polls every 2.5 s and must never spawn per tick. The explicit
  // `client-check` action bypasses the cache.
  let clientProbe: { path: string; version: string | null; at: number } | null = null;
  let clientProbeBypass = false;
  const chatgptClientSnapshot = async (): Promise<{
    state: "missing" | "ready" | "incompatible" | "unverified";
    path: string | null;
    source: TunnelClientSource | null;
    version: string | null;
    detail: string;
  }> => {
    const resolved = await resolveTunnelClient(env, { stateDir: p.stateDir }).catch(() => null);
    if (!resolved) {
      return { state: "missing", path: null, source: null, version: null, detail: "missing" };
    }
    const now = Date.now();
    if (
      clientProbeBypass ||
      !clientProbe ||
      clientProbe.path !== resolved.path ||
      now - clientProbe.at > 5 * 60 * 1000
    ) {
      clientProbeBypass = false;
      const version = await probeClientVersion(resolved.path).catch(() => null);
      clientProbe = { path: resolved.path, version, at: now };
    }
    const version = clientProbe.version;
    if (version === null) {
      return {
        state: "unverified",
        path: resolved.path,
        source: resolved.source,
        version: null,
        detail: "version-unverified",
      };
    }
    if (version !== TUNNEL_CLIENT_VERSION_NUMBER) {
      return {
        state: "incompatible",
        path: resolved.path,
        source: resolved.source,
        version,
        detail: `incompatible-version-v${version}`,
      };
    }
    return {
      state: "ready",
      path: resolved.path,
      source: resolved.source,
      version,
      detail: "ready",
    };
  };
  const chatgptSnapshot = async () => {
    const stored = loadTunnelProfile(p.stateDir);
    const access =
      (await loadAccess(env).catch(() => null)) ??
      ({ version: 1, unknown: "ask", workspaces: [], external_approval: true } as Access);
    const resolved = await resolveTunnelProfile(env, access, stored).catch(() => ({
      profile: stored,
      valid: stored === null,
    }));
    // Existing upstream profile detection (read-only): lets the panel offer
    // an explicit import instead of silently overwriting foreign state.
    const profileName = resolved.profile?.profile ?? "local-readonly";
    const upstreamTunnelId = await readUpstreamProfileTunnelId(profileName, { env }).catch(
      () => null,
    );
    return {
      client: await chatgptClientSnapshot(),
      profile: resolved.profile,
      profileValid: resolved.valid,
      upstream: {
        detected: upstreamTunnelId !== null,
        tunnelId: upstreamTunnelId,
      },
    };
  };
  const panelSnapshot = async () => {
    const snapshot = await settingsSnapshot(p, env, {
      initialTab: "settings",
      pending: panelPending,
    });
    // TASK-0149: merge the authoritative session store so modal grants
    // (written by the MCP child) appear in the panel alongside the
    // resident memory flags. Store wins per category when it shows an
    // active grant; otherwise the memory flags apply. Fail-closed: store
    // errors keep the memory view, never invent a grant.
    let live = readGrantSnapshot();
    try {
      const dir = tunnelSession?.dir ?? null;
      const root = tunnelRoot;
      if (dir !== null && root !== null) {
        const store = await loadSessionGrantsDir(dir).catch(() => null);
        if (store) {
          const now = Date.now();
          const pick = (category: "read" | "file-write" | "doc-write" | "search") =>
            findActiveGrant(store, root, category, now);
          const read = pick("read");
          const file = pick("file-write");
          const doc = pick("doc-write");
          const search = pick("search");
          live = {
            ...live,
            ...(read !== undefined
              ? {
                  readGrantUntil:
                    read.kind === "timed" && read.expiresAt !== undefined ? read.expiresAt : null,
                  readGrantSession: read.kind === "session",
                }
              : {}),
            ...(file !== undefined
              ? {
                  fileGrantUntil:
                    file.kind === "timed" && file.expiresAt !== undefined ? file.expiresAt : null,
                  fileGrantSession: file.kind === "session",
                }
              : {}),
            ...(doc !== undefined
              ? {
                  docGrantUntil:
                    doc.kind === "timed" && doc.expiresAt !== undefined ? doc.expiresAt : null,
                  docGrantSession: doc.kind === "session",
                }
              : {}),
            ...(search !== undefined
              ? {
                  searchGrantUntil:
                    search.kind === "timed" && search.expiresAt !== undefined
                      ? search.expiresAt
                      : null,
                  searchGrantSession: search.kind === "session",
                }
              : {}),
          };
        }
      }
    } catch {
      // Keep the memory view on any store failure.
    }
    return {
      ...snapshot,
      platform: process.platform,
      // Native folder picker retired with the C# helpers: all platforms use
      // manual absolute-path entry (the panel validates it the same way).
      folderPicker: false,
      credentialStored: await hasSealed("tunnel-credential", env, p.stateDir).catch(() => false),
      // Settings → ChatGPT setup state (client, profile, tunnel ID). The
      // Overview card shows only a redacted readiness summary + deeplink.
      chatgpt: await chatgptSnapshot(),
      ...live,
      readGrantSession: live.readGrantSession === true,
      fileGrantSession: live.fileGrantSession === true,
      docGrantSession: live.docGrantSession === true,
      searchGrantSession: live.searchGrantSession === true,
      statusMessage: trayMessage?.text ?? "",
      customSoundUrl: loadCustomSound(p.stateDir)?.url ?? "",
      // Phase-3 sound upload (task-6): basename-only display for file
      // uploads; URL imports keep exposing the URL. Both share the same
      // offline decoder/validation path in approval-sound.ts.
      customSoundName: loadCustomSound(p.stateDir)?.fileName ?? "",
      // Phase-2 logs/audit (task-5): last clear metadata only (instant +
      // scope + result). Entries themselves arrive via the `logs-read` /
      // `audit-read` ops so global polling never pulls full files.
      lastCleared: await readLastCleared(p.stateDir).catch(() => null),
      productUpdate: await buildProductSnapshot(
        productController,
        productCtx.lastCandidate,
        updateBusy,
      ).catch(() => null),
    };
  };
  const panelAction = async (input: Record<string, unknown>): Promise<unknown> => {
    if (closed) throw new PanelFault("Local resident is closed");
    switch (input["op"]) {
      // Phase-3 sound import (task-6): explicit Import click only — never on
      // popup, startup or poll. URL and file upload share the same offline
      // decoder/validation path (signature + decode, ≤2 MiB in, PCM
      // ≤512 KiB, ≤5 s). A failed import keeps the old cache and prefs: the
      // `approvalSound: custom` flip happens only after success.
      case "import-sound": {
        try {
          await importCustomSound(p.stateDir, input["url"]);
          await saveUiPrefs(p.stateDir, { ...loadUiPrefs(p.stateDir), approvalSound: "custom" });
        } catch {
          throw new PanelFault(
            "Sound import failed: use a direct public HTTPS WAV or MP3 URL (compressed ≤ 2 MiB, PCM ≤ 512 KiB / 5 seconds)",
          );
        }
        return { ok: true };
      }
      case "upload-sound": {
        try {
          const name = await importCustomFile(p.stateDir, input["name"], input["data"]);
          await saveUiPrefs(p.stateDir, { ...loadUiPrefs(p.stateDir), approvalSound: "custom" });
          return { ok: true, fileName: name };
        } catch (error) {
          throw new PanelFault(
            error instanceof Error ? error.message.slice(0, 300) : "Sound upload failed",
          );
        }
      }
      case "preview-sound": {
        // Single-play preview bytes for the panel; no broker involvement and
        // no approval side-effects. Mute (`off`) yields no bytes — the panel
        // must play nothing. Invalid custom cache yields no bytes either; the
        // approval path still falls back to the safe default chime.
        try {
          const prefs = loadUiPrefs(p.stateDir);
          const choice = prefs.approvalSound ?? "chime";
          if (choice === "off") return { ok: true, wave: null, muted: true };
          if (choice === "custom") {
            const cached = loadCustomSound(p.stateDir);
            if (!cached) return { ok: true, wave: null, unavailable: true };
            return { ok: true, wave: cached.wave.toString("base64"), mime: "audio/wav" };
          }
          const preset = choice === "soft" || choice === "single" ? choice : "chime";
          return { ok: true, wave: synthPresetWave(preset).toString("base64"), mime: "audio/wav" };
        } catch {
          throw new PanelFault("Sound preview unavailable");
        }
      }
      case "settings": {
        const raw = input["patch"];
        if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
          throw new PanelFault("Invalid settings patch");
        }
        const patch = raw as Record<string, unknown>;
        const fields = new Set([
          "autostart",
          "autoUpdate",
          "language",
          "theme",
          "approvalSound",
          "alertSound",
          "timeFormat",
          "workspaces",
          "expectedWorkspaces",
          "newRootsConfirmed",
          "defaultCwd",
          "tunnelProfile",
          "rules",
          "expectedRules",
          "categories",
          "unknownDecision",
          "externalApproval",
        ]);
        if (Object.keys(patch).some((field) => !fields.has(field))) {
          throw new PanelFault("Unsupported settings field");
        }
        if (patch["workspaces"] !== undefined && !Array.isArray(patch["expectedWorkspaces"])) {
          throw new PanelFault("Refresh the workspace list before editing");
        }
        if (patch["rules"] !== undefined && !Array.isArray(patch["expectedRules"])) {
          throw new PanelFault("Refresh the command rule list before editing");
        }
        if (patch["workspaces"] !== undefined && (tunnelHandle || tunnelConnecting)) {
          await ctrl.tunnelDisconnect();
        }
        if (patch["tunnelProfile"] !== undefined && (tunnelHandle || tunnelConnecting)) {
          throw new PanelFault("Disconnect before changing the tunnel profile");
        }
        const result = { ...patch, action: "save" } as SettingsResult;
        const problems = await applySettingsResult(p, env, result, { decide: decideById });
        if (problems.length > 0) throw new PanelFault(problems[0] ?? "Settings rejected");
        return { ok: true };
      }
      case "pick-folder": {
        const raw = input["start"];
        if (
          raw !== null &&
          raw !== undefined &&
          (typeof raw !== "string" ||
            raw.length > 8192 ||
            !path.isAbsolute(raw) ||
            /^[\\/]{2}/.test(raw))
        ) {
          throw new PanelFault("Enter a complete local folder path");
        }
        try {
          return { path: await pickWorkspaceFolder(typeof raw === "string" ? raw : null) };
        } catch {
          throw new PanelFault("Folder picker unavailable; enter the absolute folder path");
        }
      }
      case "connect": {
        if (tunnelHandle || tunnelConnecting) throw new PanelFault("Tunnel is already active");
        if (!producerRunning) throw new PanelFault("Start the local broker first");
        const supplied = input["credential"];
        if (supplied !== undefined && supplied !== "" && !validTunnelCredential(supplied)) {
          throw new PanelFault("Invalid runtime credential");
        }
        if (
          input["autoApproveRead"] !== undefined &&
          typeof input["autoApproveRead"] !== "boolean"
        ) {
          throw new PanelFault("Invalid session read approval preference");
        }
        if (
          input["readGrant"] !== undefined &&
          !["off", "session", "15m", "30m", "1h", "24h"].includes(input["readGrant"] as string)
        ) {
          throw new PanelFault("Invalid read grant duration");
        }
        if (input["remember"] !== undefined && typeof input["remember"] !== "boolean") {
          throw new PanelFault("Invalid credential storage preference");
        }
        // The overview Connect reuses the stored ChatGPT profile (Settings →
        // ChatGPT owns profile editing); an explicit profile is saved only
        // when the caller supplies one.
        if (input["profile"] !== undefined) {
          try {
            await saveTunnelProfile(p.stateDir, env, await loadAccess(env), input["profile"]);
          } catch {
            throw new PanelFault(
              "Select an authorized project root and a working directory inside it",
            );
          }
        }
        if (input["remember"] === true && typeof supplied === "string" && supplied !== "") {
          if (process.platform !== "win32") {
            throw new PanelFault("Encrypted credential storage is unavailable on this platform");
          }
          const bytes = Buffer.from(supplied, "utf8");
          try {
            await saveSealed("tunnel-credential", bytes, env, p.stateDir);
          } catch {
            throw new PanelFault("Unable to save the credential in the Windows vault");
          } finally {
            bytes.fill(0);
          }
        }
        try {
          await connectStoredProfile({
            stateDir: p.stateDir,
            env,
            connect: (opts) => {
              const connection: Parameters<DesktopController["tunnelConnect"]>[0] = {
                ...opts,
                autoApproveRead: input["autoApproveRead"] === true,
                ...(typeof input["readGrant"] === "string"
                  ? {
                      readGrant: input["readGrant"] as
                        | "off"
                        | "session"
                        | "15m"
                        | "30m"
                        | "1h"
                        | "24h",
                    }
                  : {}),
              };
              if (typeof supplied === "string" && supplied !== "") {
                connection["apiKey"] = supplied;
              }
              return ctrl.tunnelConnect(connection);
            },
          });
        } catch (error) {
          const message = error instanceof Error ? error.message : "";
          if (/Runtime credential required/.test(message)) {
            throw new PanelFault("Enter the runtime credential in the local panel");
          }
          if (/Official tunnel-client not found/.test(message)) {
            throw new PanelFault("Official tunnel-client not found; install or locate it first");
          }
          if (/MCP entry unresolved/.test(message)) {
            throw new PanelFault("MCP build entry unavailable; build ACKit first");
          }
          throw new PanelFault("Tunnel connection failed; review the local connection status");
        }
        return { ok: true };
      }
      case "disconnect":
        await ctrl.tunnelDisconnect();
        return { ok: true };
      // --- TASK-0148 ChatGPT setup actions (explicit only, local-only).
      // --- `client-check` re-verifies the resolved binary (`--version`
      // --- pinned match) and bypasses the 5-minute snapshot cache.
      // --- `client-select` persists a validated user-selected external
      // --- binary (absolute path, pinned version). `client-install`
      // --- downloads the allowlisted pinned archive and activates it
      // --- atomically; the previous working install is kept on failure.
      // --- None of these touch the live tunnel, vault, or MCP policy.
      case "client-check": {
        clientProbeBypass = true;
        const client = await chatgptClientSnapshot();
        if (client.state === "missing") {
          throw new PanelFault("No tunnel client found; install it or select an existing one");
        }
        return { ok: true, client };
      }
      case "client-select": {
        const raw = input["path"];
        if (typeof raw !== "string" || raw === "") {
          throw new PanelFault("Enter the absolute tunnel client path");
        }
        try {
          const selected = await saveExternalClientRecord(p.stateDir, raw);
          clientProbe = null;
          const client = await chatgptClientSnapshot();
          return { ok: true, path: selected.path, version: selected.version, client };
        } catch (error) {
          throw new PanelFault(
            error instanceof Error ? error.message.slice(0, 300) : "Client selection failed",
          );
        }
      }
      // --- Upstream profile setup (explicit only). `doctor` gates the
      // --- `init` create path: an existing valid profile is reused and
      // --- never overwritten. Secret-free (env: key reference only).
      case "profile-init": {
        if (tunnelHandle || tunnelConnecting) {
          throw new PanelFault("Disconnect the tunnel before changing the tunnel profile");
        }
        try {
          const stored = loadTunnelProfile(p.stateDir);
          const access =
            (await loadAccess(env).catch(() => null)) ??
            ({ version: 1, unknown: "ask", workspaces: [], external_approval: true } as Access);
          const resolved = await resolveTunnelProfile(env, access, stored);
          const profile = resolved.profile;
          if (!resolved.valid || !profile?.root) {
            throw new Error("Save the ChatGPT profile with an authorized root first");
          }
          if (!profile.tunnelId) {
            throw new Error("Enter the tunnel ID in ChatGPT settings first");
          }
          const client = await resolveTunnelClient(env, { stateDir: p.stateDir });
          if (!client) {
            throw new Error("No tunnel client found; install it or select one first");
          }
          const mcpEntry = defaultMcpEntry();
          if (!mcpEntry) {
            throw new Error("MCP build entry unavailable; build ACKit first");
          }
          // Explicit key first (typed in ChatGPT settings for this action),
          // otherwise the sealed vault key; never persisted here. Without a
          // key, doctor reports it explicitly instead of failing obscurely.
          const supplied = input["credential"];
          if (
            supplied !== undefined &&
            supplied !== "" &&
            !validTunnelCredential(supplied as string)
          ) {
            throw new Error("Invalid runtime credential");
          }
          let apiKey: string | undefined =
            typeof supplied === "string" && supplied !== "" ? supplied : undefined;
          if (apiKey === undefined) {
            const saved = await loadSealed("tunnel-credential", env, p.stateDir);
            try {
              const text = saved?.toString("utf8");
              if (typeof text === "string" && text !== "") apiKey = text;
            } finally {
              saved?.fill(0);
            }
          }
          // Identity match before any mutation: a managed tunnel ID that
          // differs from the existing upstream file must go through the
          // explicit import/clear flow, never a silent overwrite.
          const upstreamId = await readUpstreamProfileTunnelId(profile.profile, { env });
          if (upstreamId !== null && upstreamId !== profile.tunnelId) {
            throw new Error(
              "Stored tunnel ID differs from the upstream profile; import it or clear the field first",
            );
          }
          try {
            const ensured = await ensureTunnelProfile({
              clientPath: client.path,
              profile: profile.profile,
              tunnelId: profile.tunnelId,
              mcpCommand: buildMcpCommand(process.execPath, mcpEntry),
              env,
              ...(apiKey === undefined ? {} : { apiKey }),
            });
            clientProbe = null;
            const next = await chatgptSnapshot();
            return { ok: true, reused: ensured.reused, detail: ensured.detail, chatgpt: next };
          } finally {
            apiKey = undefined;
          }
        } catch (error) {
          const message = error instanceof Error ? error.message : "";
          if (/Runtime key required/.test(message)) {
            throw new PanelFault("Enter the runtime credential in ChatGPT settings first");
          }
          throw new PanelFault(message.slice(0, 300) || "Profile setup failed");
        }
      }
      // --- Explicit upstream import: copies the detected tunnel ID from the
      // --- existing upstream profile file into the ACKit profile. Copies the
      // --- ID only — never the key, never the whole file, never on a
      // --- mismatch without the user clearing it first.
      case "profile-import": {
        if (tunnelHandle || tunnelConnecting) {
          throw new PanelFault("Disconnect the tunnel before changing the tunnel profile");
        }
        try {
          const stored = loadTunnelProfile(p.stateDir);
          const access =
            (await loadAccess(env).catch(() => null)) ??
            ({ version: 1, unknown: "ask", workspaces: [], external_approval: true } as Access);
          const resolved = await resolveTunnelProfile(env, access, stored);
          const profile = resolved.profile;
          if (!resolved.valid || !profile?.root) {
            throw new Error("Save the ChatGPT profile with an authorized root first");
          }
          const upstream = await readUpstreamProfileTunnelId(profile.profile, { env });
          if (upstream === null) {
            throw new Error("No upstream tunnel ID detected for this profile");
          }
          if (profile.tunnelId && profile.tunnelId !== upstream) {
            throw new Error(
              "Stored tunnel ID differs from the upstream profile; clear it first to import",
            );
          }
          if (profile.tunnelId === upstream) {
            return { ok: true, imported: false, tunnelId: upstream };
          }
          await saveTunnelProfile(p.stateDir, env, access, {
            profile: profile.profile,
            root: profile.root,
            cwd: profile.cwd,
            tunnelId: upstream,
            enableWrite: profile.enableWrite,
            enableSearch: profile.enableSearch,
          });
          const next = await chatgptSnapshot();
          return { ok: true, imported: true, tunnelId: upstream, chatgpt: next };
        } catch (error) {
          throw new PanelFault(
            error instanceof Error ? error.message.slice(0, 300) : "Profile import failed",
          );
        }
      }
      case "client-install": {
        if (tunnelHandle || tunnelConnecting) {
          throw new PanelFault("Disconnect the tunnel before changing the tunnel client");
        }
        try {
          const manifest = await loadTunnelClientManifest();
          const key =
            `${process.platform}-${process.arch === "arm64" ? "arm64" : "x64"}` as keyof typeof manifest.platforms;
          const entry = manifest.platforms[key];
          if (entry?.supported !== true) {
            throw new Error(
              process.platform === "darwin"
                ? "On macOS install tunnel-client with Homebrew (brew install openai/tools/tunnel-client)"
                : "Tunnel client install is not available for this platform",
            );
          }
          const installed = await installTunnelClient({
            stateDir: p.stateDir,
            fetchFn: (url) => fetchReleaseAsset(url, manifest, entry.asset),
          });
          clientProbe = null;
          const client = await chatgptClientSnapshot();
          return {
            ok: true,
            path: installed.path,
            version: installed.version,
            reused: installed.reused,
            client,
          };
        } catch (error) {
          throw new PanelFault(
            error instanceof Error ? error.message.slice(0, 300) : "Client install failed",
          );
        }
      }
      // --- TASK-0135 read-grant revocation (immediate effect). Single live
      // --- revoke and multi revoke (live + every stored persistent grant)
      // --- are explicit panel actions; removing a persistent deny stays a
      // --- separate per-item action below.
      case "revoke-read-grants": {
        const scope = input["scope"];
        if (scope !== "live" && scope !== "all") throw new PanelFault("Invalid revoke scope");
        const result = await ctrl.revokeReadGrants(scope);
        return { ok: true, ...result };
      }
      case "remove-read-consent": {
        const kind = input["kind"];
        const id = input["id"];
        if ((kind !== "persistent" && kind !== "block") || typeof id !== "string") {
          throw new PanelFault("Invalid consent reference");
        }
        const result = await ctrl.removeReadConsent(kind, id);
        if (!result.removed) throw new PanelFault("Consent record not found");
        return { ok: true, ...result };
      }
      // --- TASK-0149 per-category + all session-grant revoke (immediate for
      // --- the live MCP child via the authoritative store).
      case "revoke-grant": {
        const category = input["category"];
        if (
          category !== "read" &&
          category !== "file-write" &&
          category !== "doc-write" &&
          category !== "search"
        ) {
          throw new PanelFault("Invalid grant category");
        }
        const result = await ctrl.revokeSessionGrant(category);
        return { ok: true, ...result };
      }
      case "revoke-all-grants": {
        const result = await ctrl.revokeAllSessionGrants();
        return { ok: true, ...result };
      }
      // --- TASK-0149 slice 5: open-connection per-category grant set.
      // --- Explicit local panel action only (never MCP/remote/UI-state).
      // --- Delegates to the shared controller helper for testability.
      case "set-grant": {
        const category = input["category"];
        const duration = input["duration"];
        if (
          category !== "read" &&
          category !== "file-write" &&
          category !== "doc-write" &&
          category !== "search"
        ) {
          throw new PanelFault("Invalid grant category");
        }
        if (
          duration !== "off" &&
          duration !== "session" &&
          duration !== "15m" &&
          duration !== "30m" &&
          duration !== "1h" &&
          duration !== "24h"
        ) {
          throw new PanelFault("Invalid grant duration");
        }
        try {
          return await doSetLiveGrant(
            category as "read" | "file-write" | "doc-write" | "search",
            duration as "off" | "session" | "15m" | "30m" | "1h" | "24h",
          );
        } catch (error) {
          throw new PanelFault(
            error instanceof Error ? error.message.slice(0, 300) : "Grant update failed",
          );
        }
      }
      // --- TASK-0152 connection-independent permission policy. Explicit
      // --- local panel action only (never MCP/remote/UI-state). The panel
      // --- sends the complete intended document; the op validates roots
      // --- against authorized workspaces, saves atomically, and activates
      // --- armed session entries when connected (no reconnect needed).
      case "get-permission-policy": {
        try {
          return { ok: true, ...(await doGetPermissionPolicy()) };
        } catch (error) {
          throw new PanelFault(
            error instanceof Error ? error.message.slice(0, 300) : "Permission policy unavailable",
          );
        }
      }
      case "set-permission-policy": {
        try {
          const result = await doApplyPermissionPolicy(input["policy"], input["expected"]);
          return { ok: true, ...result };
        } catch (error) {
          throw new PanelFault(
            error instanceof Error
              ? error.message.slice(0, 300)
              : "Permission policy update failed",
          );
        }
      }
      // --- Phase-2 guarded credential delete (task-4 owned; task-5: keep log
      // --- clear actions separate). Challenge + typed-phrase confirm only;
      // --- direct deletes are rejected. Tokens are never logged.
      case "forget-credential-challenge": {
        if (tunnelHandle || tunnelConnecting) {
          throw new PanelFault("Disconnect the tunnel before deleting the stored credential");
        }
        const requested = input["language"];
        const language =
          typeof requested === "string" && requested !== ""
            ? (requested
                .trim()
                .toLowerCase()
                .split(/[-_.@]/)[0] ?? "")
            : systemUi().language;
        if (!credentialDeleteLanguages().includes(language)) {
          throw new PanelFault("Unsupported language for credential confirmation");
        }
        const stored = await hasSealed(CREDENTIAL_VAULT_NAME, env, p.stateDir).catch(() => false);
        if (!stored) throw new PanelFault("No stored credential to delete");
        const vaultIdentity = await sealedIdentity(CREDENTIAL_VAULT_NAME, env, p.stateDir).catch(
          () => null,
        );
        if (vaultIdentity === null) throw new PanelFault("No stored credential to delete");
        const session = await readSession(p).catch(() => null);
        const expected = credentialDeletePhrase(language);
        const challenge = issueCredentialDeleteChallenge(
          credentialChallenges,
          {
            language,
            expected,
            vaultIdentity,
            sessionPid: session?.pid ?? null,
            sessionStartedAt: session?.startedAt ?? null,
          },
          Date.now(),
        );
        return {
          challengeId: challenge.id,
          phrase: challenge.expected,
          language: challenge.language,
          expiresInSec: Math.max(1, Math.round((challenge.expiresAt - Date.now()) / 1000)),
        };
      }
      case "forget-credential": {
        const challenge = takeCredentialDeleteChallenge(
          credentialChallenges,
          input["challengeId"],
          Date.now(),
        );
        const session = await readSession(p).catch(() => null);
        const currentIdentity = await sealedIdentity(CREDENTIAL_VAULT_NAME, env, p.stateDir).catch(
          () => null,
        );
        checkCredentialDeleteChallenge(challenge, {
          confirmation: input["confirmation"],
          sessionPid: session?.pid ?? null,
          sessionStartedAt: session?.startedAt ?? null,
          processPid: process.pid,
          vaultIdentity: currentIdentity,
          tunnelActive: Boolean(tunnelHandle || tunnelConnecting),
        });
        await ctrl.tunnelDisconnect();
        await deleteSealed(CREDENTIAL_VAULT_NAME, env, p.stateDir);
        const stillStored = await hasSealed(CREDENTIAL_VAULT_NAME, env, p.stateDir).catch(
          () => true,
        );
        if (stillStored) throw new PanelFault("Credential delete failed; review local state");
        return { ok: true, deleted: true };
      }
      case "deny-approval": {
        const id = input["id"];
        if (typeof id !== "string" || !/^[a-f0-9]{48}$/.test(id)) {
          throw new PanelFault("Invalid approval request");
        }
        // Positive consent remains in the native approval window.
        await decideById(id, "deny");
        return { ok: true };
      }
      case "start":
      case "stop":
      case "restart":
      case "update":
        await ctrl.action(input["op"]);
        return { ok: true };
      case "product-check":
      case "product-apply":
      case "product-apply-restart":
      case "product-rollback":
      case "product-channel":
      case "product-branches":
      case "product-auto":
        try {
          return await dispatchProductAction(input["op"], input, productCtx);
        } catch (error) {
          throw new PanelFault(
            error instanceof Error ? error.message.slice(0, 300) : "Product update failed",
          );
        }
      // --- Phase-2 logs/audit view + clear (task-5 owned; task-4 owns the
      // --- credential-delete block above — keep these sections separate).
      // --- Bounded tail reads with search/filters; visible-tab-only polling
      // --- on the panel side. Clear uses enum-only owned sources, a
      // --- single-use short-lived challenge bound to process + state dir +
      // --- scope, and typed confirmation for audit/all. Tokens and phrases
      // --- are never logged.
      case "logs-read": {
        try {
          const result = await readResidentLogs(p.stateDir, {
            limit: input["limit"] as number | undefined,
            level: input["level"] as string | undefined,
            source: input["source"] as string | undefined,
            event: input["event"] as string | undefined,
            text: input["text"] as string | undefined,
            from: input["from"] as string | undefined,
            to: input["to"] as string | undefined,
          });
          return { ok: true, ...result };
        } catch (error) {
          if (error instanceof LogFault) throw new PanelFault(error.message.slice(0, 300));
          throw new PanelFault("Log read failed; review local state");
        }
      }
      case "audit-read": {
        try {
          const result = await readAuditEntries(p.brokerDir, {
            limit: input["limit"] as number | undefined,
            event: input["event"] as string | undefined,
            outcome: input["outcome"] as string | undefined,
            text: input["text"] as string | undefined,
            from: input["from"] as string | undefined,
            to: input["to"] as string | undefined,
          });
          return { ok: true, ...result };
        } catch (error) {
          if (error instanceof LogFault) throw new PanelFault(error.message.slice(0, 300));
          if (error instanceof Error && /BROKER_/.test(error.message)) {
            throw new PanelFault(error.message.slice(0, 300));
          }
          throw new PanelFault("Audit read failed; review local state");
        }
      }
      case "logs-clear-challenge": {
        const source = input["source"];
        if (source !== "resident" && source !== "audit" && source !== "all") {
          throw new PanelFault("Unknown log source");
        }
        // The expected typed phrase is resolved server-side from the current
        // UI language so a phrase from another language rejects at confirm.
        const expected =
          source === "resident" ? undefined : t("KAYITLARI TEMİZLE").normalize("NFC");
        try {
          const issued = issueLogClearChallenge(p.stateDir, source as LogClearSource, {
            ...(expected === undefined ? {} : { expectedPhrase: expected }),
          });
          return {
            ok: true,
            challenge: issued.challenge,
            expiresInSec: Math.max(1, Math.round((issued.expiresAt - Date.now()) / 1000)),
          };
        } catch (error) {
          if (error instanceof LogFault) throw new PanelFault(error.message.slice(0, 300));
          throw new PanelFault("Unable to start log clear; review local state");
        }
      }
      case "logs-clear": {
        const source = input["source"];
        if (
          source !== "resident" &&
          source !== "audit" &&
          source !== "all" &&
          !(LOG_CLEAR_SOURCES as readonly string[]).includes(source as string)
        ) {
          throw new PanelFault("Unknown log source");
        }
        try {
          consumeLogClearChallenge(
            p.stateDir,
            source as LogClearSource,
            input["challenge"],
            input["phrase"],
          );
        } catch (error) {
          if (error instanceof LogFault) throw new PanelFault(error.message.slice(0, 300));
          throw new PanelFault("Log clear confirmation failed");
        }
        try {
          const cleared = await clearLogs({
            stateDir: p.stateDir,
            brokerDir: p.brokerDir,
            source: source as LogClearSource,
          });
          return { ok: true, cleared: cleared.cleared, clearedAt: cleared.utc };
        } catch (error) {
          if (error instanceof LogFault) throw new PanelFault(error.message.slice(0, 300));
          throw new PanelFault("Log clear failed; review local state");
        }
      }
      case "quit":
        // Respond before closing the HTTP listener and its owned connections.
        setTimeout(() => void ctrl.stop().catch(() => {}), 100).unref();
        return { ok: true };
      default:
        throw new PanelFault("Unknown local action");
    }
  };
  const openBrowserPanel = async (tab: SettingsTab): Promise<void> => {
    if (!webPanel) {
      panelOpening ??= createWebPanel({
        snapshot: panelSnapshot,
        action: panelAction,
        report: tell,
        env,
      });
      try {
        webPanel = await panelOpening;
      } finally {
        panelOpening = null;
      }
    }
    if (closed) {
      await webPanel.close();
      webPanel = null;
      return;
    }
    webPanel.open(tab);
  };

  // TASK-0152 helpers: shared by the panel permission-policy ops and the
  // controller methods (tests). Throw plain Errors; the panel ops map them
  // to PanelFault. Never invent authority: MCP args cannot reach here, only
  // the explicit local panel action / controller caller.
  const doGetPermissionPolicy = async (): Promise<{
    policy: PermissionPolicy;
    connected: boolean;
    liveRoot: string | null;
  }> => {
    try {
      await migratePermissionPolicy(env);
    } catch {
      throw new Error("Permission policy unreadable; open Permissions to review or reset it");
    }
    const policy = await loadPermissionPolicy(env);
    if (policy === null) throw new Error("Permission policy unavailable");
    return {
      policy,
      connected: tunnelHandle !== null && !tunnelConnecting,
      liveRoot: tunnelRoot,
    };
  };
  const doApplyPermissionPolicy = async (
    raw: unknown,
    expected: unknown,
  ): Promise<{ activated: number; failed: number }> => {
    if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
      throw new Error("Invalid permission policy");
    }
    const access = await loadAccess(env);
    const allowed = new Set(
      access.workspaces.map((w) =>
        process.platform === "win32" ? String(w).toLowerCase() : String(w),
      ),
    );
    const submitted = (raw as { overrides?: Record<string, unknown> }).overrides ?? {};
    for (const root of Object.keys(submitted)) {
      const key = process.platform === "win32" ? root.toLowerCase() : root;
      if (!allowed.has(key)) throw new Error("Unauthorized workspace scope");
    }
    const prev = await loadPermissionPolicy(env).catch(() => null);
    if (prev !== null && expected !== undefined) {
      let baseline: PermissionPolicy;
      try {
        baseline = normalizePermissionPolicy(expected);
      } catch {
        throw new Error("Permission policy changed elsewhere; refresh before applying");
      }
      if (JSON.stringify(baseline) !== JSON.stringify(prev)) {
        throw new Error("Permission policy changed elsewhere; refresh before applying");
      }
    }
    const saved = await savePermissionPolicy(env, raw);
    const changed: string[] = [];
    const cats = ["read", "file-write", "doc-write", "search"] as const;
    for (const cat of cats) {
      const o = prev?.global[cat];
      const n = saved.global[cat];
      const fmt = (e: typeof n | undefined) =>
        !e ? "—" : e.decision === "allow" ? `allow/${e.duration}` : e.decision;
      if (JSON.stringify(o ?? null) !== JSON.stringify(n)) {
        changed.push(`${cat}: ${fmt(o)}→${fmt(n)}`);
      }
    }
    const prevRoots = prev ? Object.keys(prev.overrides).length : 0;
    const nextRoots = Object.keys(saved.overrides).length;
    if (prevRoots !== nextRoots) changed.push(`workspace overrides: ${prevRoots}→${nextRoots}`);
    await auditEvent(
      env,
      "PERMISSION POLICY",
      tunnelRoot ?? "desktop",
      "approved",
      changed.length > 0
        ? `permission policy applied (${changed.join("; ").slice(0, 280)})`
        : "permission policy applied (no changes)",
    );
    let activated = 0;
    let failed = 0;
    if (
      tunnelHandle !== null &&
      !tunnelConnecting &&
      tunnelRoot !== null &&
      tunnelSession !== null
    ) {
      try {
        const result = await activateArmedSessionPolicies(env, tunnelRoot, tunnelSession.dir);
        activated = result.activated;
        failed = result.failed;
      } catch {
        failed += 1;
      }
    }
    await flushTunnelUi();
    return { activated, failed };
  };
  // TASK-0149 slice 5 helper: shared by the panel `set-grant` op and the
  // controller `setLiveGrant` (tests). Throws plain Errors; the panel op
  // maps them to PanelFault. Never invents authority: MCP args cannot reach
  // here, only the explicit local panel action / controller caller.
  const doSetLiveGrant = async (
    category: "read" | "file-write" | "doc-write" | "search",
    duration: "off" | "session" | "15m" | "30m" | "1h" | "24h",
  ): Promise<
    | { ok: true; revoked: boolean; cleared: number }
    | { ok: true; category: string; kind: "session" | "timed"; expiresAt?: number }
  > => {
    if (
      category !== "read" &&
      category !== "file-write" &&
      category !== "doc-write" &&
      category !== "search"
    ) {
      throw new Error("Invalid grant category");
    }
    if (
      duration !== "off" &&
      duration !== "session" &&
      duration !== "15m" &&
      duration !== "30m" &&
      duration !== "1h" &&
      duration !== "24h"
    ) {
      throw new Error("Invalid grant duration");
    }
    if (tunnelHandle === null || tunnelConnecting || tunnelSession === null) {
      throw new Error("Connect the tunnel first");
    }
    const liveDir = tunnelSession.dir;
    const liveRoot = tunnelRoot;
    const liveGeneration = tunnelGeneration;
    if (liveRoot === null || liveRoot === "") {
      throw new Error("Connect the tunnel first");
    }
    if ((category === "file-write" || category === "doc-write") && liveEnableWrite !== true) {
      throw new Error("Enable file writes at connect first");
    }
    if (category === "search" && liveEnableSearch !== true) {
      throw new Error("Enable search at connect first");
    }
    try {
      const { loadCategories } = await import("@cynrath/ackit-local-tools");
      const cats = (await loadCategories(env)).categories;
      if (category === "read" && cats.read === "deny") {
        throw new Error("Read grants are denied by policy");
      }
      if ((category === "file-write" || category === "doc-write") && cats.write === "deny") {
        throw new Error("Write grants are denied by policy");
      }
      const access = await loadAccess(env);
      const { equal: equalRoot } = await import("@cynrath/ackit-local-tools");
      if (!access.workspaces.some((w) => equalRoot(w, liveRoot))) {
        throw new Error("Tunnel root is no longer authorized");
      }
    } catch (error) {
      if (error instanceof Error && /denied by policy|no longer authorized/.test(error.message)) {
        throw error;
      }
      throw new Error("Grant store unavailable; connection unchanged");
    }
    if (liveGeneration !== tunnelGeneration || tunnelHandle === null) {
      throw new Error("Connection changed; review live grants first");
    }
    const durations = {
      "15m": 15 * 60_000,
      "30m": 30 * 60_000,
      "1h": 60 * 60_000,
      "24h": 24 * 60 * 60_000,
    } as const;
    try {
      if (duration === "off") {
        const n = await clearSessionGrantsDir(liveDir, { root: liveRoot, category });
        clearGrantMemory(category);
        if (liveGeneration !== tunnelGeneration) {
          throw new Error("Connection changed during grant update");
        }
        await auditEvent(
          env,
          "READ FILE",
          liveRoot,
          n > 0 ? "revoked" : "revoke-empty",
          `explicit live revoke: ${category} grant cleared from open connection`,
        );
        await flushTunnelUi();
        return { ok: true, revoked: n > 0, cleared: n };
      }
      const kind = duration === "session" ? "session" : "timed";
      const expiresAt =
        kind === "timed" ? Date.now() + durations[duration as keyof typeof durations] : undefined;
      if (kind === "timed" && !(typeof expiresAt === "number" && expiresAt > Date.now())) {
        throw new Error("Invalid grant duration");
      }
      await addSessionGrantDir(
        liveDir,
        liveRoot,
        category,
        kind,
        ...(kind === "timed" ? [expiresAt as number] : []),
      );
      if (liveGeneration !== tunnelGeneration || tunnelHandle === null) {
        await clearSessionGrantsDir(liveDir, { root: liveRoot, category }).catch(() => 0);
        clearGrantMemory(category);
        throw new Error("Connection changed during grant update");
      }
      if (category === "read") {
        readGrantSession = kind === "session";
        readGrantUntil = kind === "timed" ? (expiresAt as number) : null;
      } else if (category === "file-write") {
        fileGrantSession = kind === "session";
        fileGrantUntil = kind === "timed" ? (expiresAt as number) : null;
      } else if (category === "doc-write") {
        docGrantSession = kind === "session";
        docGrantUntil = kind === "timed" ? (expiresAt as number) : null;
      } else {
        searchGrantSession = kind === "session";
        searchGrantUntil = kind === "timed" ? (expiresAt as number) : null;
      }
      await auditEvent(
        env,
        "READ FILE",
        liveRoot,
        "approved",
        `explicit live ${kind} ${category} grant set from open connection`,
      );
      await flushTunnelUi();
      return {
        ok: true,
        category,
        kind,
        ...(kind === "timed" ? { expiresAt } : {}),
      };
    } catch (error) {
      if (
        error instanceof Error &&
        /Connection changed|Invalid grant|denied by policy|no longer authorized|Connect the tunnel|Enable (file writes|search)/.test(
          error.message,
        )
      ) {
        throw error;
      }
      clearGrantMemory(category);
      throw new Error("Grant store unavailable; connection unchanged");
    }
  };

  const ctrl: DesktopController = {
    paths: p,
    brokerDir: p.brokerDir,
    handle,
    get running() {
      return producerRunning;
    },
    status: async (): Promise<ControllerStatus> => {
      const updateEnabled =
        (await loadProductUpdate(p.stateDir).catch(() => null))?.autoUpdate ?? false;
      // Consume the tray helper's own readiness query; never parse helper
      // text or infer UI state from broker state.
      let tray: DesktopTrayUi = trayUi;
      if (trayHandle) {
        try {
          const current = trayHandle.uiState();
          if (
            current === "starting" ||
            current === "ready" ||
            current === "failed" ||
            current === "unavailable"
          ) {
            tray = current;
            if (tray !== trayUi) {
              trayUi = tray;
              void persistTrayUi(p, trayUi);
            }
          }
        } catch {
          // Keep the cached value; a query failure never claims tray-ready.
        }
      }
      // TASK-0149: same authoritative-store merge as panelSnapshot so
      // tray/controller status matches the MCP child's live grants.
      let liveUi = readGrantSnapshot();
      try {
        const dir = tunnelSession?.dir ?? null;
        const root = tunnelRoot;
        if (dir !== null && root !== null) {
          const store = await loadSessionGrantsDir(dir).catch(() => null);
          if (store) {
            const now = Date.now();
            const pick = (category: "read" | "file-write" | "doc-write" | "search") =>
              findActiveGrant(store, root, category, now);
            const read = pick("read");
            const file = pick("file-write");
            const doc = pick("doc-write");
            const search = pick("search");
            liveUi = {
              ...liveUi,
              ...(read !== undefined
                ? {
                    readGrantUntil:
                      read.kind === "timed" && read.expiresAt !== undefined ? read.expiresAt : null,
                    readGrantSession: read.kind === "session",
                  }
                : {}),
              ...(file !== undefined
                ? {
                    fileGrantUntil:
                      file.kind === "timed" && file.expiresAt !== undefined ? file.expiresAt : null,
                    fileGrantSession: file.kind === "session",
                  }
                : {}),
              ...(doc !== undefined
                ? {
                    docGrantUntil:
                      doc.kind === "timed" && doc.expiresAt !== undefined ? doc.expiresAt : null,
                    docGrantSession: doc.kind === "session",
                  }
                : {}),
              ...(search !== undefined
                ? {
                    searchGrantUntil:
                      search.kind === "timed" && search.expiresAt !== undefined
                        ? search.expiresAt
                        : null,
                    searchGrantSession: search.kind === "session",
                  }
                : {}),
            };
          }
        }
      } catch {
        // Keep memory view on store failure.
      }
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
        ui: { tray, transport: tunnel, ...liveUi },
      };
    },
    action: async (action: TrayAction): Promise<void> => {
      if (busy && action !== "quit") return;
      switch (action) {
        case "start":
          producerRunning = true;
          canRestart = true;
          await unlink(p.pausedFile).catch(() => {});
          startHeartbeat();
          startLegacy();
          webviewShow.setVisible(true);
          await touch();
          return;
        case "stop": {
          await ctrl.tunnelDisconnect();
          // Fail closed: stop scheduling new work (heartbeat + legacy loop)
          // and deny/cancel in-flight approvals before persisting the pause.
          producerRunning = false;
          canRestart = true;
          stopHeartbeat();
          stopLegacy();
          webviewShow.setVisible(false);
          try {
            const items = await pending(handle).catch(() => []);
            for (const item of items) {
              await cancel(handle, item.id).catch(() => {});
            }
          } catch {
            // Cancellation is best-effort; undecided requests fail closed.
          }
          await sweepExpired(handle).catch(() => {});
          await mkdir(p.stateDir, { recursive: true, mode: 0o700 }).catch(() => {});
          await writeFile(p.pausedFile, "paused", { flag: "w", mode: 0o600 }).catch(() => {});
          return;
        }
        case "restart":
          await ctrl.tunnelDisconnect();
          producerRunning = false;
          stopHeartbeat();
          stopLegacy();
          webviewShow.setVisible(false);
          // A restart is a stop followed by a start: in-flight approvals
          // must not survive it. Cancel them first so no stale consent can
          // be decided against the fresh session (fail-closed, like stop).
          try {
            const items = await pending(handle).catch(() => []);
            for (const item of items) {
              await cancel(handle, item.id).catch(() => {});
            }
          } catch {
            // Cancellation is best-effort; undecided requests fail closed.
          }
          await sweepExpired(handle).catch(() => {});
          producerRunning = true;
          canRestart = true;
          await unlink(p.pausedFile).catch(() => {});
          startHeartbeat();
          startLegacy();
          await touch();
          return;
        case "approvals":
        case "open":
        case "permissions":
        case "audit": {
          // Settings surface as the authenticated loopback browser panel on
          // the requested tab (the retired C# form used to open here).
          const settingsTab = action === "open" ? "settings" : action;
          const tabLabel =
            settingsTab === "settings"
              ? "Ayarlar"
              : settingsTab === "permissions"
                ? "İzinler"
                : settingsTab === "audit"
                  ? "Denetim kayıtları"
                  : "Bekleyen onaylar";
          trayMessage = { id: randomBytes(8).toString("hex"), text: t(tabLabel) };
          await openBrowserPanel(settingsTab).catch(() => tell("Local management panel failed"));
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
          // Tray/CLI product check: explicit check through the shared
          // controller (the only update flow; local preparation retired).
          busy = true;
          updateBusy = true;
          try {
            const result = await productController.check();
            if (result.noGo || !result.candidate) {
              tell(`Product update check: ${result.noGo ?? "no candidate"}`);
            } else {
              productCtx.lastCandidate = { result };
              tell(`Product update available: ${result.candidate.tag}`);
            }
          } catch (error) {
            tell(error instanceof Error ? error.message : "Product update check failed");
          } finally {
            updateBusy = false;
            busy = false;
          }
          return;
        }
        case "auto-update": {
          const prefs = await productController.status().catch(() => null);
          const current = prefs?.state.autoUpdate ?? false;
          await productController.setAuto({ autoUpdate: !current });
          tell(`Automatic product checks ${!current ? "enabled" : "disabled"}.`);
          return;
        }
        case "quit":
          await ctrl.stop();
          return;
      }
    },
    tunnelConnect: async (opts) => {
      if (tunnelHandle || tunnelConnecting) {
        throw new Error("Tunnel already connected or changing; disconnect first");
      }
      if (closed || !producerRunning) throw new Error("Start the local broker first");
      const mcpEntry = options.mcpEntry ?? defaultMcpEntry();
      if (!mcpEntry) {
        throw new Error("MCP entry unresolved for this installation; prepare the workspace first");
      }
      tunnelConnecting = true;
      const generation = ++tunnelGeneration;
      let ownedSession: { dir: string; close: () => Promise<void> } | null = null;
      let provided = opts.apiKey;
      try {
        let root = opts.root;
        let cwd = opts.cwd;
        // The injected spawn function is a unit-test seam, not a public API.
        // Every real connection needs current local authorization and a key.
        if (opts.spawnFn === undefined || root !== undefined) {
          if (!root) throw new Error("Select an authorized project root first");
          root = await canonicalWorkspaceDir(env, root);
          cwd = await canonicalWorkspaceDir(env, cwd);
          const access = await loadAccess(env);
          if (!insideRoots(root, access.workspaces) || !insideRoots(cwd, [root])) {
            throw new Error("Tunnel root or working directory is outside authorized scope");
          }
          if (provided === undefined || provided === "") {
            const saved = await loadSealed("tunnel-credential", env, p.stateDir);
            try {
              provided = saved?.toString("utf8");
            } finally {
              saved?.fill(0);
            }
          }
          if (!validTunnelCredential(provided)) {
            throw new Error("Runtime credential required; enter it in the local management panel");
          }
          if (generation !== tunnelGeneration || closed || !producerRunning) {
            throw new Error("Tunnel connection cancelled");
          }
          ownedSession = await createTunnelSession(root);
          if (generation !== tunnelGeneration || closed || !producerRunning) {
            throw new Error("Tunnel connection cancelled");
          }
          tunnelSession = ownedSession;
        }
        setTunnel("starting");
        const tunnelReport = (message: string): void => {
          if (generation !== tunnelGeneration) return;
          tell(message);
          if (message === "Tunnel failed" || message.startsWith("Tunnel stopped")) {
            tunnelHandle = null;
            tunnelRoot = null;
            clearGrantMemory();
            liveEnableWrite = false;
            liveEnableSearch = false;
            setTunnel("failed");
            const expired = tunnelSession;
            tunnelSession = null;
            void expired?.close();
          }
        };
        // Grant duration: the explicit `readGrant` knob wins; the legacy
        // 30-minute boolean stays as an alias when it is absent. Anything
        // else fails closed here (the panel action validates first).
        const grantDurations = {
          "15m": 15 * 60_000,
          "30m": 30 * 60_000,
          "1h": 60 * 60_000,
          "24h": 24 * 60 * 60_000,
        } as const;
        const grant = opts.readGrant ?? (opts.autoApproveRead === true ? "30m" : "off");
        if (grant !== "off" && grant !== "session" && !(grant in grantDurations)) {
          throw new Error("Invalid read grant");
        }
        readGrantSession = ownedSession != null && grant === "session";
        readGrantUntil =
          ownedSession != null && grant !== "off" && grant !== "session"
            ? Date.now() + grantDurations[grant as keyof typeof grantDurations]
            : null;
        // Persistent read consent (TASK-0135): an explicit connect to a root
        // with a recorded persistent grant re-applies a session-class grant
        // automatically. The connect click is the explicit user act; the live
        // grant still dies with session/disconnect, and revoking the record
        // stops re-application. A broken consent store never auto-applies.
        let appliedPersistentRoot: string | null = null;
        if (grant === "off" && ownedSession !== null && typeof root === "string") {
          try {
            if (persistentReadGrant(await loadReadConsents(env), root) !== undefined) {
              readGrantSession = true;
              appliedPersistentRoot = root;
            }
          } catch {
            // Fail closed: no auto-apply.
          }
        }
        // TASK-0149: seed the authoritative session store so the MCP child
        // and the panel converge on the same grant (env copies alone lose
        // modal grants and desync revoke). Fail-closed: a seeding failure
        // clears the memory flags so neither side auto-approves.
        if (ownedSession !== null && typeof root === "string") {
          try {
            if (readGrantSession) {
              await addSessionGrantDir(ownedSession.dir, root, "read", "session");
            } else if (readGrantUntil !== null) {
              await addSessionGrantDir(ownedSession.dir, root, "read", "timed", readGrantUntil);
            } else if (appliedPersistentRoot !== null) {
              await addSessionGrantDir(ownedSession.dir, appliedPersistentRoot, "read", "session");
            }
          } catch {
            readGrantSession = false;
            readGrantUntil = null;
            appliedPersistentRoot = null;
          }
        }
        // TASK-0152: connection-independent policy. Ensure the policy file
        // exists and is readable (a corrupt file aborts the connect with an
        // actionable error — the panel can still review/reset it while
        // disconnected), then activate armed one-time session preferences
        // for this root. Activation is best-effort: a failed write keeps
        // the arm so a later connect retries, and missing grants fail
        // closed in the authorizer.
        if (ownedSession !== null && typeof root === "string") {
          try {
            await migratePermissionPolicy(env);
          } catch {
            clearGrantMemory();
            throw new Error("Permission policy unreadable; open Permissions to review or reset it");
          }
          try {
            const { activated } = await activateArmedSessionPolicies(env, root, ownedSession.dir);
            if (activated > 0) {
              await auditEvent(
                env,
                "PERMISSION POLICY",
                root,
                "approved",
                `session preferences activated on connect (${activated})`,
              );
            }
          } catch {
            // Armed entries stay armed; absence of grants fails closed.
          }
        }
        const tunnelOpts = {
          cwd,
          profile: opts.profile,
          root,
          approvalDir: ownedSession?.dir,
          enableWrite: opts.enableWrite === true,
          enableSearch: opts.enableSearch === true,
          ...(readGrantUntil === null ? {} : { readGrantUntil }),
          ...(readGrantSession ? { readGrantSession: true as const } : {}),
          localStateDir: ownedSession ? stateBase(env) : undefined,
          mcpCommand: { node: process.execPath, entry: mcpEntry },
          env,
          spawnFn: opts.spawnFn,
          report: tunnelReport,
        };
        if (provided !== undefined) {
          (tunnelOpts as { apiKey?: string })["apiKey"] = provided;
        }
        const connected = await connectTunnel(tunnelOpts);
        if (generation !== tunnelGeneration || closed || !producerRunning) {
          await connected.stop();
          throw new Error("Tunnel connection cancelled");
        }
        if (connected.state() === "failed") {
          throw new Error("Tunnel process exited during startup");
        }
        tunnelHandle = connected;
        tunnelRoot = typeof root === "string" ? root : null;
        liveEnableWrite = opts.enableWrite === true;
        liveEnableSearch = opts.enableSearch === true;
        setTunnel(connected.state(), connected.pid);
        await connected.whenReady;
        if (tunnelHandle === connected) setTunnel(connected.state(), connected.pid);
        if (
          appliedPersistentRoot !== null &&
          tunnelHandle === connected &&
          generation === tunnelGeneration
        ) {
          await auditEvent(
            env,
            "READ FILE",
            appliedPersistentRoot,
            "approved",
            "explicit persistent read grant applied",
          );
        }
      } catch (error) {
        if (generation === tunnelGeneration) {
          clearGrantMemory();
          liveEnableWrite = false;
          liveEnableSearch = false;
          tunnelRoot = null;
        }
        if (tunnelSession === ownedSession) tunnelSession = null;
        await ownedSession?.close();
        if (generation === tunnelGeneration) setTunnel("failed");
        throw error;
      } finally {
        provided = undefined;
        tunnelConnecting = false;
      }
    },
    tunnelDisconnect: async () => {
      ++tunnelGeneration;
      clearGrantMemory();
      liveEnableWrite = false;
      liveEnableSearch = false;
      const running = tunnelHandle;
      const ownedSession = tunnelSession;
      tunnelHandle = null;
      tunnelSession = null;
      tunnelRoot = null;
      await ownedSession?.close();
      if (running) await running.stop().catch(() => {});
      setTunnel("stopped");
      await flushTunnelUi();
    },
    /**
     * Revoke read grants with immediate effect (TASK-0135 Phase 2/3). The
     * live session/timed grant is always cleared, so the next read
     * re-prompts. `"all"` additionally deletes every stored persistent
     * grant preference. Block records are untouched: removing a persistent
     * deny stays an explicit per-item panel action.
     */
    revokeReadGrants: async (
      scope: "live" | "all",
    ): Promise<{ live: boolean; persistent: number }> => {
      // TASK-0149: authoritative store first so the live MCP child stops
      // auto-approving immediately (memory-only clearing desynced revoke).
      // Read revoke clears the read category only; use the per-category /
      // all session revoke below for the other categories.
      let storeCleared = 0;
      const liveDir = tunnelSession?.dir ?? null;
      if (liveDir !== null) {
        try {
          storeCleared = await clearSessionGrantsDir(liveDir, { category: "read" });
        } catch {
          // Fail-closed: memory flags still clear below; missing store
          // reads as no grant, corrupt store fails closed on next check.
          storeCleared = 0;
        }
      }
      const hadLive = readGrantUntil !== null || readGrantSession || storeCleared > 0;
      clearGrantMemory("read");
      let cleared = 0;
      if (scope === "all") cleared = await clearPersistentReadGrants(env);
      await auditEvent(
        env,
        "READ FILE",
        tunnelRoot ?? env["ACKIT_LOCAL_ROOT"] ?? "desktop",
        hadLive || cleared > 0 ? "revoked" : "revoke-empty",
        scope === "all"
          ? `explicit multi-revoke: live cleared (${storeCleared} session grant(s)), ${cleared} persistent preference(s) removed`
          : `explicit revoke: live read grant cleared (${storeCleared} session grant(s))`,
      );
      await flushTunnelUi();
      return { live: hadLive, persistent: cleared };
    },
    /**
     * Remove one stored persistent grant or block record. Clearing a live
     * grant happens here too when the removed preference covers the
     * currently connected root, so revocation is immediate.
     */
    removeReadConsent: async (
      kind: "persistent" | "block",
      id: string,
    ): Promise<{ removed: boolean; liveCleared: boolean }> => {
      if (!/^[a-f0-9]{32}$/.test(id)) throw new Error("Invalid consent identity");
      const removed =
        kind === "persistent"
          ? await removePersistentReadGrant(env, id)
          : await removeReadBlock(env, id);
      let liveCleared = false;
      if (removed && kind === "persistent" && tunnelRoot !== null) {
        const store = await loadReadConsents(env);
        if (persistentReadGrant(store, tunnelRoot) === undefined) {
          readGrantUntil = null;
          readGrantSession = false;
          liveCleared = true;
          // TASK-0149: clear the authoritative live grant too (immediate
          // for the MCP child, not just the panel flags).
          const liveDir = tunnelSession?.dir ?? null;
          if (liveDir !== null) {
            try {
              await clearSessionGrantsDir(liveDir, {
                root: tunnelRoot,
                category: "read",
              });
            } catch {
              // Memory flags already cleared; corrupt store fails closed
              // on the next MCP check.
            }
          }
        }
      }
      await auditEvent(
        env,
        "READ FILE",
        tunnelRoot ?? env["ACKIT_LOCAL_ROOT"] ?? "desktop",
        removed ? "revoked" : "revoke-missing",
        `explicit ${kind} read consent removed${liveCleared ? "; live grant cleared" : ""}`,
      );
      await flushTunnelUi();
      return { removed, liveCleared };
    },
    revokeSessionGrant: async (category) => {
      if (
        category !== "read" &&
        category !== "file-write" &&
        category !== "doc-write" &&
        category !== "search"
      ) {
        throw new Error("Invalid grant category");
      }
      const hadLive =
        category === "read"
          ? readGrantUntil !== null || readGrantSession
          : category === "file-write"
            ? fileGrantUntil !== null || fileGrantSession
            : category === "doc-write"
              ? docGrantUntil !== null || docGrantSession
              : searchGrantUntil !== null || searchGrantSession;
      const liveDir = tunnelSession?.dir ?? null;
      let storeRevoked = false;
      if (liveDir !== null) {
        try {
          const n =
            tunnelRoot !== null
              ? await clearSessionGrantsDir(liveDir, { root: tunnelRoot, category })
              : await clearSessionGrantsDir(liveDir, { category });
          storeRevoked = n > 0;
        } catch {
          storeRevoked = false;
        }
      }
      clearGrantMemory(category);
      const revoked = hadLive || storeRevoked;
      await auditEvent(
        env,
        "READ FILE",
        tunnelRoot ?? env["ACKIT_LOCAL_ROOT"] ?? "desktop",
        revoked ? "revoked" : "revoke-empty",
        `explicit revoke: live ${category} grant cleared`,
      );
      await flushTunnelUi();
      return { revoked };
    },
    revokeAllSessionGrants: async () => {
      const liveDir = tunnelSession?.dir ?? null;
      let revoked = 0;
      if (liveDir !== null) {
        try {
          revoked = await clearSessionGrantsDir(liveDir, {});
        } catch {
          revoked = 0;
        }
      }
      clearGrantMemory();
      await auditEvent(
        env,
        "READ FILE",
        tunnelRoot ?? env["ACKIT_LOCAL_ROOT"] ?? "desktop",
        revoked > 0 ? "revoked" : "revoke-empty",
        `explicit multi-revoke: all live session grants cleared (${revoked})`,
      );
      await flushTunnelUi();
      return { revoked };
    },
    setLiveGrant: async (category, duration) => doSetLiveGrant(category, duration),
    getPermissionPolicy: async () => doGetPermissionPolicy(),
    applyPermissionPolicy: async (policy, expected) => doApplyPermissionPolicy(policy, expected),
    stop: async () => {
      if (closed) return;
      closed = true;
      scheduler.stop();
      // Owned tunnel first: never orphan the provider child on quit.
      await ctrl.tunnelDisconnect();
      const opening = panelOpening;
      if (opening) await opening.catch(() => null);
      await webPanel?.close().catch(() => {});
      webPanel = null;
      producerRunning = false;
      stopHeartbeat();
      notifier.stop();
      stopLegacy();
      try {
        hotkeyBinding.stop();
      } catch {
        // Owned hotkey child cleanup is best-effort.
      }
      try {
        webviewShow.stop();
      } catch {
        // Owned window teardown is best-effort; the broker sweep below is authoritative.
      }
      await trayHandle?.stop().catch(() => {});
      await closeBroker(handle);
      await flushTunnelUi();
      await unlink(trayUiFile(p)).catch(() => {});
      await unlink(tunnelUiFile(p)).catch(() => {});
      const session = await readSession(p);
      if (session?.pid === process.pid) {
        await unlink(p.sessionFile).catch(() => {});
        await unlink(p.pausedFile).catch(() => {});
      }
    },
  };

  /**
   * Hand a staged product slot to a detached supervisor and stop this
   * resident. The supervisor (spawned from this proven entry, detached so it
   * survives our exit) waits for this pid to exit, boots the new slot entry,
   * proves health through the panel's readiness predicate, and only then
   * commits the active pointer — or rolls back to the previous-good slot.
   * This resident stops immediately and never waits for the successor, so
   * the old wait-for-ready/new wait-for-exit deadlock cannot happen.
   *
   * Returns the handoff target slot id (pending, not yet committed). The
   * final outcome is journaled (`handoff-ok` / `handoff-rolled-back` /
   * `handoff-failed`) and visible via panel polling — a returned target is
   * never presented as a completed activation. On any pre-spawn failure
   * (unverifiable slot, spawn error) this resident keeps running and the
   * error propagates.
   */
  async function restartHandoff(slotId: string): Promise<{ active: string }> {
    const oldPid = process.pid;
    const noTray = trayUi === "disabled";
    // Fail fast while the old resident still serves: a corrupt staged slot
    // must never stop a healthy resident.
    const {
      verifySlot,
      requireSlotEntry,
      activeSlotId,
      setPendingActivation,
      slotsDir,
      appendProductJournal,
    } = await import("./product-update/index.js");
    await verifySlot(p.stateDir, slotId);
    await requireSlotEntry(path.join(slotsDir(p.stateDir), slotId, "payload"));
    const previous = await activeSlotId(p.stateDir).catch(() => null);
    // Record intent before spawning: a crash after this point leaves a
    // pending activation plus a `handoff-started` journal entry, resolved by
    // the user's next explicit apply/rollback — never by silent
    // auto-activation.
    await setPendingActivation(p.stateDir, slotId);
    await appendProductJournal(p.stateDir, {
      op: "apply",
      result: "handoff-started",
      detail: `slot=${slotId}`,
    });
    const currentEntry = process.argv[1] ?? desktopCliEntry();
    const log = openResidentLog(p.stateDir);
    try {
      const child = spawn(
        process.execPath,
        [
          currentEntry,
          "__supervise-handoff",
          p.stateDir,
          slotId,
          previous ?? "-",
          String(oldPid),
          ...(noTray ? ["--no-tray"] : []),
        ],
        {
          detached: true,
          windowsHide: true,
          stdio: log ? ["ignore", log.fd, log.fd] : "ignore",
          env: { ...env, ACKIT_DESKTOP_STATE_DIR: p.stateDir },
        },
      );
      child.unref();
    } finally {
      closeResidentLog(log);
    }
    tell(`Product update handoff started: ${slotId}; restarting resident.`);
    await ctrl.stop();
    return { active: slotId };
  }

  const productCheckoutDir = async (): Promise<string | null> => {
    const root = await resolveEnclosingProductRoot(process.argv[1] ?? "");
    const git = root ? await lstat(path.join(root, ".git")).catch(() => null) : null;
    return git && !git.isSymbolicLink() && (git.isDirectory() || git.isFile()) ? root : null;
  };
  const productCtx: ProductPanelContext = {
    controller: productController,
    listBranches: async (remote) => {
      const checkoutDir = await productCheckoutDir();
      return listDevelopmentBranches(runGit, { stateDir: p.stateDir, checkoutDir, remote });
    },
    readCheckoutCommit: async () => {
      const dir = await productCheckoutDir();
      if (!dir) return null;
      const result = await runGit({ dir, args: ["rev-parse", "HEAD"], timeoutMs: 5000 });
      const sha = result.stdout.trim();
      return result.code === 0 && /^[a-f0-9]{40}$/.test(sha) ? sha : null;
    },
    quiescence: productQuiescence,
    restartHandoff,
    isBusy: () => updateBusy,
    markBusy: (value: boolean) => {
      updateBusy = value;
    },
    lastCandidate: null,
  };

  // Tray readiness is awaited and recorded via the helper's own
  // `whenReady`/`uiState` query; no helper output is parsed here and no
  // network port is introduced.
  let trayHandle: TrayHandle | null = null;
  if (!options.noTray) {
    trayHandle = await startTray({
      dir: p.stateDir,
      status: () => ctrl.status(),
      action: (a) => ctrl.action(a),
      report,
    });
    if (!trayHandle) {
      trayUi = "unavailable";
    } else {
      try {
        trayUi = trayHandle.uiState();
      } catch {
        trayUi = "starting";
      }
      void trayHandle.whenReady.then(
        (next) => {
          trayUi = next;
          void persistTrayUi(p, trayUi);
        },
        () => {
          trayUi = "failed";
          void persistTrayUi(p, trayUi);
        },
      );
    }
    await persistTrayUi(p, trayUi);
  } else {
    await persistTrayUi(p, trayUi);
  }
  await writeSession(p, {
    version: 1,
    pid: process.pid,
    brokerDir: p.brokerDir,
    startedAt: new Date().toISOString(),
  });
  await touch();
  if (options.openPanel) await ctrl.action("open");
  return ctrl;
}

/** Built CLI entry used for detached spawn (dist when packaged, src-adjacent otherwise). */
export function desktopCliEntry(): string {
  const adjacent = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "cli.js");
  if (existsSync(adjacent)) return adjacent;
  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "dist", "cli.js");
}

/**
 * ACKit MCP stdio entry the tunnel child runs. Resolved from the installed
 * layout with an existence check (the Desktop package ships no MCP server
 * itself); undefined when absent so callers fail with an explicit error
 * instead of guessing a path.
 */
export function defaultMcpEntry(): string | undefined {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    // npm-vendored layout: this file lives at
    // dist/vendor/ackit-desktop/dist/lifecycle.js, so the installed MCP
    // stdio entry is dist/mcp/stdio.js (no repo checkout required).
    path.resolve(here, "..", "..", "..", "mcp", "stdio.js"),
    path.resolve(here, "..", "..", "..", "dist", "mcp", "stdio.js"),
    path.resolve(here, "..", "mcp", "stdio.js"),
  ];
  for (const candidate of candidates) {
    try {
      if (existsSync(candidate)) return candidate;
    } catch {
      // Keep scanning; absence is reported by the caller.
    }
  }
  return undefined;
}

export type LaunchDetachedOptions = {
  stateDir?: string;
  env?: NodeJS.ProcessEnv;
  noTray?: boolean;
  openPanel?: boolean;
  timeoutMs?: number;
  pollMs?: number;
  cliEntry?: string;
  /**
   * Takeover handoff: the new resident waits (bounded) for this predecessor
   * pid to exit before claiming the session. Used by product-update restart
   * so the old resident can spawn its replacement before stopping itself.
   */
  takeoverPid?: number;
  spawnFn?: (
    exe: string,
    args: string[],
    options: {
      detached: boolean;
      windowsHide: boolean;
      stdio: "ignore" | ["ignore", number, number];
      env: NodeJS.ProcessEnv;
    },
  ) => ChildProcess;
};

export type DetachedResident = {
  pid: number;
  stateDir: string;
};

/**
 * Start a detached resident with no visible console and return only after
 * bounded verified broker readiness. Exact argv, no shell interpolation,
 * owned session identity, duplicate-launch prevention and stale recovery.
 *
 * Readiness here is broker/session readiness only (`running && ready` with a
 * live session pid). Tray UI readiness is tracked separately in the
 * resident's controller status and the persisted `ui.tray` field of
 * `status()` (`starting`/`ready`/`failed`/`unavailable`/`disabled`); this
 * function never claims tray-ready from broker-ready. Use `status`/`stop`
 * to inspect the explicit UI field.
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
  const childEnv: NodeJS.ProcessEnv = {
    ...env,
    ACKIT_DESKTOP_STATE_DIR: p.stateDir,
    ACKIT_DESKTOP_LOG_FORMAT: "json",
  };
  const args = [
    cliEntry,
    "launch",
    ...(options.noTray ? ["--no-tray"] : []),
    ...(options.openPanel ? ["--panel"] : []),
    ...(options.takeoverPid !== undefined ? ["--takeover", String(options.takeoverPid)] : []),
  ];
  // The detached child has no terminal: its console output (tray readiness
  // and failures, action errors) is appended to a bounded owner-only log
  // instead of vanishing into ignored stdio. The parent fd is closed right
  // after spawn; the child keeps its own copy.
  const log = openResidentLog(p.stateDir);
  let child: ChildProcess;
  try {
    child = spawnFn(process.execPath, args, {
      detached: true,
      windowsHide: true,
      stdio: log ? ["ignore", log.fd, log.fd] : "ignore",
      env: childEnv,
    });
  } finally {
    closeResidentLog(log);
  }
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

/** True when an owned resident session is recorded and its pid is live. */
export async function isResidentLive(paths?: DesktopPaths): Promise<boolean> {
  const p = paths ?? desktopPaths();
  const session = await readSession(p);
  return session ? sessionLive(session) : false;
}

export { recoverUpdateLock };
