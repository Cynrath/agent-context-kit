/**
 * ACKit desktop broker contract (boundary only).
 *
 * Full native helpers (approval popup, tray, shortcut, DPAPI vault, locale
 * catalog, transactional update/rollback) land with the native verification
 * commit. This module records the contract so the managed profile never
 * depends on unavailable native behavior:
 * - broker sessions are disposable and isolated (no live state writes);
 * - approvals are explicit, once-only and expire;
 * - tray/shortcut/chime are best-effort by platform with a documented skip.
 */
export type DesktopPlatform = "win32" | "darwin" | "linux";

export type BrokerSession = {
  approvalDir: string;
  active: boolean;
  platform: DesktopPlatform;
};

export function describeBroker(session: BrokerSession): string {
  return `ackit-desktop broker (${session.platform}, ${session.active ? "active" : "inactive"}): ${session.approvalDir}`;
}

export function brokerSkippedReason(platform: string, visible: boolean): string {
  if (visible) return "";
  return `native ${platform} UI verification skipped (no visible session); broker contract holds headless`;
}
