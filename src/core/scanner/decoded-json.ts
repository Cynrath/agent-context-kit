import type { FindingDraft, ScanRule } from "./types.js";

/**
 * Decoded-JSON helpers shared by the scanner pipeline and the context-pack
 * secret gate (single source of truth — the two surfaces previously drifted:
 * pack decoded JSON-container candidates while generic scan stayed raw-only,
 * so an escaped credential assignment was caught by one and missed by the
 * other).
 *
 * String-token spans are recorded so a match inside a decoded value can be
 * mapped back to a raw offset, keeping line/column attribution meaningful.
 */

export interface JsonStringToken {
  /** Decoded string value (JSON.parse of the raw token). */
  decoded: string;
  /** Offset of the opening quote in the raw content. */
  rawStart: number;
  /** Offset just past the closing quote in the raw content. */
  rawEnd: number;
}

export function collectDecodedJsonLines(value: unknown, out: string[]): void {
  if (typeof value === "string") {
    out.push(value);
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) collectDecodedJsonLines(item, out);
    return;
  }
  if (value !== null && typeof value === "object") {
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      out.push(key);
      if (typeof entry === "string") out.push(`${key}: ${JSON.stringify(entry)}`);
      collectDecodedJsonLines(entry, out);
    }
  }
}

/**
 * Gate lines for a whole-content JSON container: string keys and values
 * (including escaped line breaks produced by JSON encoding) plus
 * `key: "value"` adjacency lines so quoted-key credential fields stay
 * detectable after decoding. Non-container content yields no lines.
 */
export function decodedJsonGateLines(content: string): string[] {
  const trimmed = content.trimStart();
  if (!trimmed.startsWith("{") && !trimmed.startsWith("[")) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch {
    return [];
  }
  if (parsed === null || typeof parsed !== "object") return [];
  const lines: string[] = [];
  collectDecodedJsonLines(parsed, lines);
  return lines;
}

/** Every well-formed JSON string token in raw content, with raw spans. */
export function scanJsonStringTokens(content: string): JsonStringToken[] {
  const tokens: JsonStringToken[] = [];
  const pattern = /"(?:[^"\\]|\\.)*"/g;
  let match: RegExpExecArray | null = pattern.exec(content);
  while (match !== null) {
    const raw = match[0];
    try {
      const decoded = JSON.parse(raw) as string;
      tokens.push({ decoded, rawStart: match.index, rawEnd: match.index + raw.length });
    } catch {
      // Unterminated/invalid token: not a JSON string, skip it.
    }
    match = pattern.exec(content);
  }
  return tokens;
}

/**
 * Map a decoded code-unit offset inside one token's value back to a raw
 * offset in the source content. Walks the raw token decoding escapes one
 * unit at a time, so escaped newlines/quotes before the match stay exact.
 */
export function decodedOffsetToRawOffset(
  content: string,
  token: JsonStringToken,
  decodedOffset: number,
): number {
  const rawToken = content.slice(token.rawStart, token.rawEnd);
  const map: number[] = [];
  const end = rawToken.length - 1; // closing quote index
  let i = 1;
  while (i < end) {
    if (rawToken[i] !== "\\") {
      map.push(i);
      i += 1;
      continue;
    }
    if (rawToken[i + 1] === "u") {
      const code = Number.parseInt(rawToken.slice(i + 2, i + 6), 16);
      map.push(i);
      if (code >= 0xd800 && code <= 0xdbff && rawToken[i + 6] === "\\" && rawToken[i + 7] === "u") {
        const lo = Number.parseInt(rawToken.slice(i + 8, i + 12), 16);
        if (lo >= 0xdc00 && lo <= 0xdfff) {
          map.push(i);
          i += 12;
          continue;
        }
      }
      i += 6;
      continue;
    }
    map.push(i);
    i += 2;
  }
  map.push(end);
  const clamped = Math.max(0, Math.min(decodedOffset, map.length - 1));
  return token.rawStart + (map[clamped] ?? 0);
}

const DECODED_SECRET_RULE_IDS: ReadonlySet<string> = new Set([
  "ACKIT001",
  "ACKIT002",
  "ACKIT003",
  "ACKIT004",
]);

/**
 * Secret-rule drafts over the DECODED string tokens of a JSON-container
 * file, with offsets mapped back to raw positions. Two views per file:
 * (1) all decoded token values joined (catches assignments and token
 * shapes hidden behind JSON escapes), and (2) `key: "value"` adjacency
 * synthetics for ACKIT003 (catches quoted and \u-escaped credential keys).
 * The pack gate uses the same decoded lines, so scan and pack now agree on
 * the same content. Callers de-duplicate against raw findings.
 */
export function collectDecodedSecretDrafts(
  content: string,
  relativePath: string,
  rules: readonly ScanRule[],
): FindingDraft[] {
  const secretRules = rules.filter(
    (rule) => DECODED_SECRET_RULE_IDS.has(rule.id) && rule.appliesTo(relativePath),
  );
  if (secretRules.length === 0) return [];
  if (decodedJsonGateLines(content).length === 0) return [];
  const tokens = scanJsonStringTokens(content);
  if (tokens.length === 0) return [];

  const drafts: FindingDraft[] = [];
  const seen = new Set<string>();
  const pushDrafts = (
    rawDrafts: FindingDraft[],
    mapOffset: (decodedOffset: number) => number,
  ): void => {
    for (const draft of rawDrafts) {
      const rawOffset = mapOffset(draft.offset);
      const key = `${draft.ruleId}|${rawOffset}|${draft.rawEvidence}`;
      if (seen.has(key)) continue;
      seen.add(key);
      drafts.push({ ...draft, offset: rawOffset });
    }
  };

  const joined = tokens.map((token) => token.decoded).join("\n");
  const segmentStarts: number[] = [];
  {
    let acc = 0;
    for (const token of tokens) {
      segmentStarts.push(acc);
      acc += token.decoded.length + 1;
    }
  }
  const locateToken = (joinedOffset: number): { token: JsonStringToken; within: number } => {
    let index = 0;
    for (let i = 0; i < segmentStarts.length; i++) {
      if ((segmentStarts[i] ?? 0) <= joinedOffset) index = i;
      else break;
    }
    return {
      token: tokens[index] as JsonStringToken,
      within: joinedOffset - (segmentStarts[index] ?? 0),
    };
  };
  for (const rule of secretRules) {
    let rawDrafts: FindingDraft[];
    try {
      rawDrafts = rule.evaluate({ relativePath, content: joined });
    } catch {
      continue;
    }
    pushDrafts(rawDrafts, (offset) => {
      const { token, within } = locateToken(offset);
      return decodedOffsetToRawOffset(content, token, within);
    });
  }

  const adjacencyRule = secretRules.find((rule) => rule.id === "ACKIT003");
  if (adjacencyRule !== undefined) {
    for (let i = 0; i + 1 < tokens.length; i++) {
      const key = tokens[i] as JsonStringToken;
      const value = tokens[i + 1] as JsonStringToken;
      if (!/^\s*:\s*$/.test(content.slice(key.rawEnd, value.rawStart))) continue;
      const synthetic = `${key.decoded}: ${JSON.stringify(value.decoded)}`;
      const prefixLength = key.decoded.length + 2;
      let rawDrafts: FindingDraft[];
      try {
        rawDrafts = adjacencyRule.evaluate({ relativePath, content: synthetic });
      } catch {
        continue;
      }
      pushDrafts(rawDrafts, (offset) =>
        offset < prefixLength
          ? decodedOffsetToRawOffset(content, key, offset)
          : value.rawStart + Math.min(offset - prefixLength, value.rawEnd - value.rawStart),
      );
    }
  }
  return drafts;
}
