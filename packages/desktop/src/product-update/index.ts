/**
 * Shared product-update engine entry (TASK-0128, ADR-0039).
 *
 * Re-exported for the root CLI (`ackit update`), the Desktop resident, and
 * the web panel so all three use the same store and typed rules. No
 * side effects on import.
 */

export type { CurrentIdentity } from "./resolver.js";
export {
  excludedLegacyTag,
  isDowngradeVersion,
  resolveChannelCandidate,
  resolveDevelopmentCandidate,
} from "./resolver.js";
export { compareSemver, isPreviewTag, isStableTag, parseSemver } from "./semver.js";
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
