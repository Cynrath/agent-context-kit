/** ACKit local-tools public surface (policy + offline documents + processes). */

export * from "./documents/index.js";
export type { ProcessResult } from "./policy/commands.js";
export {
  authorizeCommand,
  childEnv,
  runCaptured,
  runCommand,
  sessionPolicy,
  which,
} from "./policy/commands.js";
export type { Args, Env } from "./policy/core.js";
export {
  atomicWrite,
  BLOCKED_DIRS,
  boundedBytes,
  denied,
  equal,
  hash,
  integer,
  invalid,
  isObject,
  keys,
  LocalCore,
  localFlag,
  MAX_AUTO_READ_GRANT_MS,
  MAX_DOC,
  MAX_TEXT,
  noLinks,
  PolicyFault,
  READ_EXT,
  rel,
  sensitivePattern,
  stateBase,
  statMaybe,
  string,
  uniqueStagePath,
  validateComponent,
  validateRoot,
  within,
} from "./policy/core.js";
export { filePolicy, handlesFilePolicy } from "./policy/files.js";
export type { Access, Decision, Rule } from "./policy/settings.js";
export {
  addExactRule,
  categories,
  classify,
  evaluate,
  loadAccess,
  loadCategories,
  loadRules,
  normalizeAccess,
  normalizeCategories,
  normalizeRules,
  parsePattern,
  permission,
  resolveCwd,
  saveAccess,
  saveCategories,
  saveRules,
  showCommand,
  validateTokens,
  withRuleLock,
} from "./policy/settings.js";
export * from "./process/index.js";
