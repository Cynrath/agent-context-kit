/**
 * Shared product-update engine entry (TASK-0128, ADR-0039).
 *
 * Re-exported for the root CLI (`ackit update`), the Desktop resident, and
 * the web panel so all three use the same store and typed rules. No
 * side effects on import.
 */

export type { InstallPlan } from "./adapters.js";
export { npmUpdateGuidance, planManagedBootstrap } from "./adapters.js";
export { extractTarGzip, MAX_ARCHIVE_ENTRIES, parseTar, validateTarEntries } from "./archive.js";
export type { BuildRunner, BuildStep } from "./build.js";
export { BUILD_TIMEOUT_MS, frozenBuildSteps, runBuildSteps } from "./build.js";
export type { CheckResult, ControllerDeps, ProductStatus, Quiescence } from "./controller.js";
export { ProductController } from "./controller.js";
export type { GitRunner, GitRunOptions } from "./git.js";
export {
  CANONICAL_ORIGIN,
  GIT_TIMEOUT_MS,
  resolveBranchSha,
  runGit,
  stageExactSha,
} from "./git.js";
export type {
  HandoffDeps,
  HandoffHealth,
  SuperviseHandoffOptions,
  SuperviseHandoffResult,
} from "./handoff.js";
export { superviseHandoff } from "./handoff.js";
export {
  adoptInstallPayload,
  collectInstallPayload,
  installAdoptBase,
  MAX_INSTALL_BYTES,
  MAX_INSTALL_FILES,
  resolveEnclosingProductRoot,
} from "./install.js";
export type { ManifestInputs } from "./manifest.js";
export { parseManifestBytes, produceManifest } from "./manifest.js";
export type { MaterializedFile, MaterializeOptions, MaterializeResult } from "./materialize.js";
export {
  MAX_MATERIALIZED_BYTES,
  MAX_MATERIALIZED_FILES,
  materializeProductionDeps,
} from "./materialize.js";
export type { ProductPanelContext, ProductPanelOp, ProductPanelSnapshot } from "./product-panel.js";
export { buildProductSnapshot, dispatchProductAction } from "./product-panel.js";
export type { CurrentIdentity } from "./resolver.js";
export {
  excludedLegacyTag,
  isDowngradeVersion,
  resolveChannelCandidate,
  resolveDevelopmentCandidate,
} from "./resolver.js";
export type { SchedulerDeps, SchedulerTick } from "./scheduler.js";
export {
  lastCheckTimeMs,
  ProductScheduler,
  SCHEDULER_MAX_CONSECUTIVE_FAILURES,
} from "./scheduler.js";
export { compareSemver, isPreviewTag, isStableTag, parseSemver } from "./semver.js";
export type { AdoptBase } from "./slots.js";
export {
  activateSlot,
  activeSlotId,
  adoptCurrentSlot,
  adoptSlotDir,
  isSlotId,
  listSlots,
  payloadDigestOf,
  pendingActivationId,
  pruneSlots,
  requireSlotEntry,
  restartIntoSlot,
  rollbackSlot,
  SLOT_ENTRY_REL,
  SLOTS_ROOT,
  setPendingActivation,
  slotIdFor,
  slotsDir,
  stageArtifactSlot,
  verifySlot,
} from "./slots.js";
export type { CiStatus, ObservedAsset, ObservedRelease, ReleaseTransport } from "./sources.js";
export {
  createGitHubTransport,
  parseArtifactName,
  RELEASE_LIST_LIMIT,
  RELEASE_TIMEOUT_MS,
  redactUrl,
  UPDATER_HOST_ALLOWLIST,
} from "./sources.js";
export type { ProductJournalEvent } from "./store.js";
export {
  appendProductJournal,
  defaultProductUpdateState,
  detectInstallationKind,
  loadProductUpdate,
  migrateProductUpdate,
  PRODUCT_UPDATE_FILE,
  PRODUCT_UPDATE_JOURNAL,
  saveProductUpdate,
  updateProductPrefs,
} from "./store.js";
export type {
  ChannelResolution,
  InstallationKind,
  ProductCandidate,
  ProductChannel,
  ProductUpdateState,
  UpdateManifest,
} from "./types.js";
export {
  isInstallationKind,
  isProductChannel,
  PRODUCT_CHANNELS,
  PRODUCT_UPDATE_SCHEMA_VERSION,
  ProductUpdateFault,
} from "./types.js";
export {
  assertDigest,
  assertNoDuplicateEntries,
  assertSafeArchiveEntry,
  assertTotalSizeWithin,
  MAX_ARTIFACT_BYTES,
  MAX_MANIFEST_BYTES,
  sha256Hex,
  validateManifest,
} from "./verify.js";
export { installedProductVersion } from "./version.js";
