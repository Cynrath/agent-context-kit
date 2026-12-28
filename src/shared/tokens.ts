/**
 * Deterministic, provider-independent token estimator (REQ-CTX-002).
 * Labeled an estimate everywhere it is surfaced; a tokenizer adapter seam
 * may replace the implementation later without changing call sites.
 *
 * Formula: ~4 characters per token, with CJK-heavy text corrected upward
 * (~1.5 characters per token). No network, no model access.
 *
 * Implementation note: the CJK count uses a single regex pass instead of a
 * per-character JS loop — profiling showed the loop dominating scan time
 * (the readiness pack-candidate path estimates every file). Ranges are BMP
 * only, so code-unit matching counts exactly like code-point iteration.
 */
const CJK_PATTERN = /[\u2e80-\u9fff\uac00-\ud7af\u3000-\u303f]/g;

export function estimateTokens(text: string): number {
  if (text.length === 0) return 0;
  CJK_PATTERN.lastIndex = 0;
  const matches = text.match(CJK_PATTERN);
  const cjk = matches === null ? 0 : matches.length;
  if (cjk === 0) return Math.ceil(text.length / 4);
  const latinChars = text.length - cjk;
  return Math.ceil(latinChars / 4 + cjk / 1.5);
}
