export const SCOPE_FULL: "FULL";
export const SCOPE_DOCS_ONLY: "DOCS_ONLY";
export const MAX_FILES: number;
export const MAX_LIST_BYTES: number;
export const SAFE_PROSE_PREFIXES: readonly string[];
export interface ScopeResult {
  scope: "FULL" | "DOCS_ONLY";
  reason: string;
  files: number;
}
export function classifyScope(
  files: string[],
  opts?: { truncated?: boolean; uncertain?: boolean },
): ScopeResult;
export function splitNulList(buf: Buffer): string[];
