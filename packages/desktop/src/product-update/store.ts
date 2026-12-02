/**
 * Durable versioned product-update state (TASK-0128, ADR-0039).
 *
 * Separate files from the legacy local-prepare state (`update-settings.json`
 * / `update-result.json`): enabling the old `auto-update` preference must
 * never silently enable remote product updates, and this store never reads
 * or writes those files. Atomic tmp+rename writes, 0600 mode, symlink
 * refusal, 64 KiB bound, backup-first migration. Activation refuses when the
 * stored schema cannot be rolled back to something understood.
 */

import { randomBytes } from "node:crypto";
import { lstat, mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import type { InstallationKind, ProductChannel, ProductUpdateState } from "./types.js";
import {
  isInstallationKind,
  isProductChannel,
  PRODUCT_UPDATE_SCHEMA_VERSION,
  ProductUpdateFault,
} from "./types.js";

export const PRODUCT_UPDATE_FILE = "product-update.json";
export const PRODUCT_UPDATE_JOURNAL = "product-update-journal.jsonl";
const MAX_STATE_BYTES = 64 * 1024;

export function defaultProductUpdateState(): ProductUpdateState {
  return {
    version: PRODUCT_UPDATE_SCHEMA_VERSION,
    channel: "stable",
    developmentBranch: "",
    autoUpdate: false,
    autoIntervalHours: 24,
    autoRestart: false,
    lastCheck: null,
    lastResult: null,
    activeSlot: null,
    previousSlot: null,
  };
}

function stateFile(dir: string): string {
  return path.join(dir, PRODUCT_UPDATE_FILE);
}

function journalFile(dir: string): string {
  return path.join(dir, PRODUCT_UPDATE_JOURNAL);
}

function validInterval(value: unknown): value is 1 | 6 | 12 | 24 {
  return value === 1 || value === 6 || value === 12 || value === 24;
}

function validSlot(value: unknown): value is string | null {
  if (value === null) return true;
  return typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/.test(value);
}

/** Narrow validation of a stored state object; null when unreadable. */
function narrowState(value: unknown): ProductUpdateState | null {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
  const v = value as Record<string, unknown>;
  if (v["version"] !== PRODUCT_UPDATE_SCHEMA_VERSION) return null;
  if (!isProductChannel(v["channel"])) return null;
  if (
    typeof v["developmentBranch"] !== "string" ||
    (v["developmentBranch"] as string).length > 128
  ) {
    return null;
  }
  if (typeof v["autoUpdate"] !== "boolean" || typeof v["autoRestart"] !== "boolean") return null;
  if (!validInterval(v["autoIntervalHours"])) return null;
  if (v["lastCheck"] !== null) {
    const c = v["lastCheck"] as Record<string, unknown>;
    if (typeof c?.["at"] !== "string" || typeof c?.["result"] !== "string") return null;
  }
  if (v["lastResult"] !== null) {
    const r = v["lastResult"] as Record<string, unknown>;
    if (typeof r?.["state"] !== "string" || typeof r?.["at"] !== "string") return null;
    if (r?.["version"] !== null && typeof r?.["version"] !== "string") return null;
  }
  if (!validSlot(v["activeSlot"]) || !validSlot(v["previousSlot"])) return null;
  return value as ProductUpdateState;
}

/** Read the durable product-update state; null when absent or invalid. */
export async function loadProductUpdate(dir: string): Promise<ProductUpdateState | null> {
  try {
    const file = stateFile(dir);
    const st = await lstat(file);
    if (!st.isFile() || st.isSymbolicLink() || st.size > MAX_STATE_BYTES) return null;
    return narrowState(JSON.parse(await readFile(file, "utf8")));
  } catch {
    return null;
  }
}

/** Atomic durable write (tmp+rename, 0600). Never touches legacy files. */
export async function saveProductUpdate(dir: string, state: ProductUpdateState): Promise<void> {
  if (narrowState(state) === null) {
    throw new ProductUpdateFault(
      "product-state-invalid",
      "Refusing to persist an invalid product-update state",
    );
  }
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const file = stateFile(dir);
  const tmp = `${file}.tmp-${randomBytes(6).toString("hex")}`;
  try {
    await writeFile(tmp, JSON.stringify(state), { flag: "wx", mode: 0o600 });
    await rename(tmp, file);
  } finally {
    await unlink(tmp).catch(() => {});
  }
}

/**
 * Backup-first migration. Known older schemas migrate forward with a
 * timestamped backup kept; unknown future schemas throw (activation must
 * refuse rather than guess). Returns the migrated state, or null when no
 * state file exists.
 */
export async function migrateProductUpdate(dir: string): Promise<ProductUpdateState | null> {
  let raw: unknown = null;
  try {
    const file = stateFile(dir);
    const st = await lstat(file);
    if (!st.isFile() || st.isSymbolicLink() || st.size > MAX_STATE_BYTES) return null;
    raw = JSON.parse(await readFile(file, "utf8"));
  } catch {
    return null;
  }
  if (raw !== null && typeof raw === "object") {
    const version = (raw as Record<string, unknown>)["version"];
    if (version === PRODUCT_UPDATE_SCHEMA_VERSION) return narrowState(raw);
    if (version === undefined || version === 0) {
      // Pre-schema legacy shape: never auto-convert the legacy
      // local-prepare preference into a remote-update consent. Start from
      // safe defaults and keep a backup of whatever was found.
      await mkdir(dir, { recursive: true, mode: 0o700 });
      const backup = path.join(dir, `product-update.backup-${Date.now()}.json`);
      await writeFile(backup, JSON.stringify(raw), { flag: "wx", mode: 0o600 }).catch(() => {});
      const fresh = defaultProductUpdateState();
      await saveProductUpdate(dir, fresh);
      return fresh;
    }
  }
  throw new ProductUpdateFault(
    "product-state-unmigratable",
    "Stored product-update schema is newer than this build; activation refused",
  );
}

/** Journal event for check/apply/rollback/scheduler transitions. */
export interface ProductJournalEvent {
  readonly at: string;
  readonly op: "check" | "apply" | "rollback" | "channel" | "auto" | "import" | "install";
  readonly result: string;
  readonly detail: string;
}

/** Append one bounded journal line (best-effort ordering, never throws). */
export async function appendProductJournal(
  dir: string,
  event: Omit<ProductJournalEvent, "at">,
): Promise<void> {
  try {
    await mkdir(dir, { recursive: true, mode: 0o700 });
    const line = `${JSON.stringify({ ...event, detail: event.detail.slice(0, 500), at: new Date().toISOString() })}\n`;
    await writeFile(journalFile(dir), line, { flag: "a", mode: 0o600 });
  } catch {
    // Journal loss never fails the operation it records.
  }
}

/** Detect the installation kind explicitly; `unknown` fails closed. */
export async function detectInstallationKind(options: {
  stateDir: string;
  env?: NodeJS.ProcessEnv;
  checkoutDir?: string;
}): Promise<InstallationKind> {
  const env = options.env ?? process.env;
  const override = env["ACKIT_UPDATE_KIND"];
  if (override !== undefined && override !== "") {
    if (!isInstallationKind(override)) {
      throw new ProductUpdateFault(
        "install-kind-invalid",
        "ACKIT_UPDATE_KIND names an unknown installation kind",
      );
    }
    return override;
  }
  // Managed runtime: owned slots directory with an atomic active pointer.
  try {
    const slots = path.join(options.stateDir, "product-slots");
    const active = path.join(slots, "active");
    const [slotsSt, activeSt] = await Promise.all(
      [lstat(slots), lstat(active)].map((p) => p.catch(() => null)),
    );
    if (slotsSt && activeSt && slotsSt.isDirectory() && !slotsSt.isSymbolicLink()) return "managed";
  } catch {
    // Fall through to checkout detection.
  }
  // Source checkout: an explicit marker only — never inferred from the
  // current working directory alone.
  const marker = env["ACKIT_SOURCE_CHECKOUT"];
  if (marker === "1" || marker === "true") return "source-checkout";
  if (options.checkoutDir !== undefined) {
    try {
      const pkgRaw = await readFile(path.join(options.checkoutDir, "package.json"), "utf8");
      const pkg = JSON.parse(pkgRaw) as { name?: unknown };
      if (pkg.name === "@cynrath/agent-context-kit") return "source-checkout";
    } catch {
      // Not a checkout.
    }
  }
  return "unknown";
}

/** Update one preference field transactionally; returns the saved state. */
export async function updateProductPrefs(
  dir: string,
  patch: {
    channel?: ProductChannel;
    developmentBranch?: string;
    autoUpdate?: boolean;
    autoIntervalHours?: 1 | 6 | 12 | 24;
    autoRestart?: boolean;
  },
): Promise<ProductUpdateState> {
  const current = (await loadProductUpdate(dir)) ?? defaultProductUpdateState();
  const next: ProductUpdateState = {
    ...current,
    version: PRODUCT_UPDATE_SCHEMA_VERSION,
    channel: patch.channel ?? current.channel,
    developmentBranch:
      patch.channel === "development"
        ? (patch.developmentBranch ?? current.developmentBranch)
        : patch.channel === undefined
          ? current.developmentBranch
          : "",
    autoUpdate: patch.autoUpdate ?? current.autoUpdate,
    autoIntervalHours: patch.autoIntervalHours ?? current.autoIntervalHours,
    autoRestart: patch.autoRestart ?? current.autoRestart,
  };
  if (
    next.channel === "development" &&
    (next.developmentBranch === "" || /[~^:?*\\[\s$`'";&|<>]/.test(next.developmentBranch))
  ) {
    throw new ProductUpdateFault(
      "development-branch-required",
      "Development channel needs an explicit safe branch",
    );
  }
  await saveProductUpdate(dir, next);
  return next;
}
