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

export type { AutostartStatusOptions, RegResult, SetAutostartOptions } from "./autostart.js";
export {
  _clearAutostartCacheForTest,
  autostartStatus,
  cliEntry,
  REG_CACHE_TTL_MS,
  REG_TIMEOUT_MS,
  setAutostart,
  startupSpec,
} from "./autostart.js";
export type {
  ApprovalRequest,
  BrokerHandle,
  BrokerSession,
  Clock,
  DesktopPlatform,
  NewApproval,
} from "./broker.js";
export {
  BrokerError,
  brokerSession,
  brokerSkippedReason,
  cancel,
  closeBroker,
  decide,
  describeBroker,
  isBrokerAvailable,
  openBroker,
  pending,
  readAudit,
  readRequest,
  requestApproval,
  sweepExpired,
  touchActive,
} from "./broker.js";
export type { DesktopCliOptions } from "./cli.js";
export { runDesktopCli } from "./cli.js";
export {
  createHotkeyBinding,
  type GlobalHotkeyChild,
  type GlobalHotkeyEvents,
  type GlobalHotkeyHandle,
  type HotkeyBinding,
  isHotkeyDecisionValid,
  startGlobalHotkey,
} from "./global-hotkey.js";
export type { LegacyDecision, LegacyProducerOptions } from "./legacy-producer.js";
export { startLegacyProducer } from "./legacy-producer.js";
export type {
  ControllerStatus,
  DesktopController,
  DesktopPaths,
  DesktopStatus,
  DesktopTransport,
  DesktopTrayUi,
  DesktopUiState,
  DetachedResident,
  LaunchDetachedOptions,
  LaunchOptions,
  SessionValue,
  SettingsTab,
} from "./lifecycle.js";
export {
  countPending,
  defaultMcpEntry,
  desktopCliEntry,
  desktopPaths,
  desktopStateDir,
  isResidentLive,
  launch,
  launchDetached,
  status,
} from "./lifecycle.js";
export type { ApprovalPreview, HourCycle, TimeFormatPref } from "./locale.js";
export {
  brand,
  catalogLanguages,
  catalogSize,
  detectLocale,
  detectSystemLocale,
  formatBytes,
  formatHours,
  formatMinutes,
  formatSeconds,
  formatTimestamp,
  localizeAction,
  localizePreview,
  normalizeLocale,
  refreshSystemUi,
  resolveDateTimeLocale,
  resolveHourCycle,
  systemUi,
  t,
  uiFor,
} from "./locale.js";
export type { ApprovalChoice, ApprovalItem, ApprovalShow, ApprovalUi } from "./native-approval.js";
export {
  approvalUiStrings,
  createApprovalNotifier,
  retiredNativeShow,
} from "./native-approval.js";
export type {
  AdoptBase,
  BuildRunner,
  BuildStep,
  ChannelResolution,
  CheckResult,
  CiStatus,
  ControllerDeps,
  CurrentIdentity,
  GitRunner,
  GitRunOptions,
  HandoffDeps,
  HandoffHealth,
  InstallationKind,
  InstallPlan,
  ManifestInputs,
  ObservedAsset,
  ObservedRelease,
  ProductCandidate,
  ProductChannel,
  ProductJournalEvent,
  ProductPanelContext,
  ProductPanelOp,
  ProductPanelSnapshot,
  ProductStatus,
  ProductUpdateState,
  Quiescence,
  ReleaseTransport,
  SchedulerDeps,
  SchedulerTick,
  SuperviseHandoffOptions,
  SuperviseHandoffResult,
  UpdateManifest,
} from "./product-update/index.js";
export {
  activateSlot,
  activeSlotId,
  adoptCurrentSlot,
  adoptInstallPayload,
  adoptSlotDir,
  appendProductJournal,
  assertDigest,
  assertNoDuplicateEntries,
  assertSafeArchiveEntry,
  assertTotalSizeWithin,
  BUILD_TIMEOUT_MS,
  buildProductSnapshot,
  CANONICAL_ORIGIN,
  collectInstallPayload,
  compareSemver,
  createGitHubTransport,
  defaultProductUpdateState,
  detectInstallationKind,
  dispatchProductAction,
  excludedLegacyTag,
  extractTarGzip,
  frozenBuildSteps,
  GIT_TIMEOUT_MS,
  installAdoptBase,
  installedProductVersion,
  isDowngradeVersion,
  isInstallationKind,
  isPreviewTag,
  isProductChannel,
  isSlotId,
  isStableTag,
  lastCheckTimeMs,
  listSlots,
  loadProductUpdate,
  MAX_ARCHIVE_ENTRIES,
  MAX_ARTIFACT_BYTES,
  MAX_INSTALL_BYTES,
  MAX_INSTALL_FILES,
  MAX_MANIFEST_BYTES,
  migrateProductUpdate,
  npmUpdateGuidance,
  PRODUCT_CHANNELS,
  PRODUCT_UPDATE_FILE,
  PRODUCT_UPDATE_JOURNAL,
  PRODUCT_UPDATE_SCHEMA_VERSION,
  ProductController,
  ProductScheduler,
  ProductUpdateFault,
  parseArtifactName,
  parseManifestBytes,
  parseSemver,
  parseTar,
  payloadDigestOf,
  pendingActivationId,
  planManagedBootstrap,
  produceManifest,
  pruneSlots,
  RELEASE_LIST_LIMIT,
  RELEASE_TIMEOUT_MS,
  redactUrl,
  requireSlotEntry,
  resolveBranchSha,
  resolveChannelCandidate,
  resolveDevelopmentCandidate,
  resolveEnclosingProductRoot,
  restartIntoSlot,
  rollbackSlot,
  runBuildSteps,
  runGit,
  SCHEDULER_MAX_CONSECUTIVE_FAILURES,
  SLOT_ENTRY_REL,
  SLOTS_ROOT,
  saveProductUpdate,
  setPendingActivation,
  sha256Hex,
  slotIdFor,
  slotsDir,
  stageArtifactSlot,
  stageExactSha,
  superviseHandoff,
  UPDATER_HOST_ALLOWLIST,
  updateProductPrefs,
  validateManifest,
  validateTarEntries,
  verifySlot,
} from "./product-update/index.js";
export type {
  PendingSummary,
  SettingsDecision,
  SettingsResult,
  SettingsSnapshot,
} from "./settings-ui.js";
export {
  applySettingsResult,
  settingsSnapshot,
} from "./settings-ui.js";
export type { TrayAction, TrayState } from "./tray.js";
export { isTrayAction, startTray, TRAY_ACTIONS, trayCommand, trayStatus } from "./tray.js";
export type { TunnelConnectOptions, TunnelHandle, TunnelSpawnFn, TunnelState } from "./tunnel.js";
export { connectTunnel, locateTunnelClient } from "./tunnel.js";
export type {
  FetchFn as TunnelClientFetchFn,
  ManagedClientRecord as TunnelClientManagedRecord,
  TunnelClientManifest,
  TunnelClientSource,
  TunnelClientStatus,
} from "./tunnel-client.js";
export {
  describeTunnelClient,
  fetchReleaseAsset,
  installTunnelClient,
  isAllowedDownloadResult,
  loadTunnelClientManifest,
  managedClientBinary,
  managedClientDir,
  parseClientVersion,
  platformKey,
  readExternalClientRecord,
  resolveTunnelClient,
  saveExternalClientRecord,
  TUNNEL_CLIENT_PINNED_VERSION,
  validateExternalClient,
} from "./tunnel-client.js";
export type { TimeFormat, UiPrefs, UiTheme } from "./ui-prefs.js";
export {
  DEFAULT_UI_PREFS,
  loadUiPrefs,
  normalizeUiPrefs,
  saveUiPrefs,
  UI_PREFS_FILE,
} from "./ui-prefs.js";
export type { UpdateResultState } from "./update-state.js";
export {
  acquireUpdateLock,
  assertUpdateAllowed,
  autoUpdateEnabled,
  readUpdateResult,
  recordUpdate,
  recoverUpdateLock,
  setAutoUpdate,
} from "./update-state.js";
export { deleteSealed, hasSealed, loadSealed, saveSealed } from "./vault.js";
export type { ApprovalView, IpcDecision, ProbeView, WebviewLoop } from "./webview-approval.js";
export {
  buildDemoHtml,
  checkNodeGuiSupported,
  choiceLabel,
  createApprovalProtocolHandler,
  describeWebviewEnvironment,
  ensureWebviewDataDir,
  escapeJsonForScriptTag,
  isAllowedNavigation,
  loadWebview,
  parseIpcDecision,
  removeDirBestEffort,
  renderApprovalDocument,
  renderApprovalHtml,
  renderIdleHtml,
  resolveDisplayedAction,
  resolveIpcDecision,
  runWebviewApprovalLoop,
  runWebviewDemo,
  setCurrentHtml,
  waitForRendererReady,
} from "./webview-approval.js";
export type {
  ShowHost,
  ShowHostFactory,
  WebviewShow,
  WebviewShowHandle,
  WebviewShowItem,
  WebviewShowOptions,
} from "./webview-show.js";
export {
  buildChimePcm,
  buildPageExtras,
  chimePeak,
  createWebviewShow,
  guiCapable,
} from "./webview-show.js";
export {
  canonicalWorkspaceDir,
  insideRoots,
  loadWorkspaceCwd,
  resolveDefaultCwd,
  saveWorkspaceCwd,
  WORKSPACE_PREFS_FILE,
} from "./workspace-prefs.js";
