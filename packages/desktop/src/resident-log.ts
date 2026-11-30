/**
 * Bounded local diagnostics for detached residents.
 *
 * A detached resident (`launchDetached`) has no terminal, and `stdio: ignore`
 * used to discard every event the foreground mode prints (tray readiness and
 * failures, action errors, settings focus/save reports). Instead the child
 * inherits an append-only file descriptor for stdout/stderr:
 * `<stateDir>/resident.log`, owner-only, rotated at 256 KiB
 * (`resident.log` → `resident.prev.log`, one generation).
 *
 * The resident only ever writes its already-bounded, already-sanitized
 * `report()` lines here — no payloads, tokens, or raw request bodies — and
 * the file lives next to `session.json` under the owned 0700 state dir. This
 * module never throws: any failure yields `null` and the caller falls back
 * to ignored stdio.
 */

import { closeSync, mkdirSync, openSync, renameSync, rmSync, statSync } from "node:fs";
import path from "node:path";

export const RESIDENT_LOG_MAX_BYTES = 262144;
export const RESIDENT_LOG_NAME = "resident.log";
export const RESIDENT_LOG_PREV_NAME = "resident.prev.log";

export type ResidentLog = { fd: number; path: string };

export function residentLogPath(stateDir: string): string {
  return path.join(stateDir, RESIDENT_LOG_NAME);
}

/** Best-effort open (rotate when over bound). Never throws; null on any failure. */
export function openResidentLog(stateDir: string): ResidentLog | null {
  try {
    mkdirSync(stateDir, { recursive: true, mode: 0o700 });
    const file = path.join(stateDir, RESIDENT_LOG_NAME);
    let size = -1;
    try {
      size = statSync(file).size;
    } catch {
      size = -1;
    }
    if (size > RESIDENT_LOG_MAX_BYTES) {
      const prev = path.join(stateDir, RESIDENT_LOG_PREV_NAME);
      try {
        rmSync(prev, { force: true });
      } catch {
        // Best-effort rotation; the append below still bounds growth per run.
      }
      try {
        renameSync(file, prev);
      } catch {
        // Keep appending rather than losing diagnostics entirely.
      }
    }
    const fd = openSync(file, "a", 0o600);
    return { fd, path: file };
  } catch {
    return null;
  }
}

/** Close the parent's copy after spawn; the child keeps its own. Never throws. */
export function closeResidentLog(log: ResidentLog | null): void {
  if (!log) return;
  try {
    closeSync(log.fd);
  } catch {
    // Best-effort cleanup.
  }
}
