/** Disposable broker session contract (headless-safe). */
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
