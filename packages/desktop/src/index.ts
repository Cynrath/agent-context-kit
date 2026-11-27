/**
 * ACKit desktop broker contract + offline locale catalog.
 *
 * Full native helpers (approval popup, tray, shortcut, DPAPI vault, locale
 * catalog, transactional update/rollback) land with the native verification
 * commit. This module records the contract so the managed profile never
 * depends on unavailable native behavior:
 * - broker sessions are disposable and isolated (no live state writes);
 * - approvals are explicit, once-only and expire;
 * - tray/shortcut/chime are best-effort by platform with a documented skip.
 */
export type { BrokerSession, DesktopPlatform } from "./broker.js";
export { brokerSkippedReason, describeBroker } from "./broker.js";
export {
  brand,
  catalogLanguages,
  catalogSize,
  detectLocale,
  normalizeLocale,
  systemUi,
  t,
  uiFor,
} from "./locale.js";
export {
  approvalExecutable,
  buildNativeApproval,
  compileNativeApproval,
  currentNativeDigest,
  digestSources,
  dotnetFrameworks,
  guiProblem,
  isGuiExecutable,
  loadedNativeDigest,
  safeNativeEnv,
  staleNativeReason,
} from "./native-build.js";
