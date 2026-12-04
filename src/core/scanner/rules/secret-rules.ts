import type { ScanRule } from "../types.js";
import { iterLines } from "./shared.js";

/**
 * Secret detection family (REQ-SCAN-005). Confidence tiers keep the
 * false-positive budget sane: exact token shapes are critical, generic
 * assignments high, entropy-assisted advisory-medium. Evidence is always
 * redacted downstream by the pipeline before any reporter sees it.
 */

const HIGH_CONFIDENCE_TOKENS: readonly { pattern: RegExp; label: string }[] = [
  { pattern: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/, label: "AWS access key id" },
  { pattern: /\bghp_[A-Za-z0-9]{36}\b/, label: "GitHub personal access token" },
  { pattern: /\bgithub_pat_[A-Za-z0-9_]{22,}\b/, label: "GitHub fine-grained token" },
  { pattern: /\bsk-[A-Za-z0-9_-]{20,}\b/, label: "secret-style API key (sk-…)" },
  { pattern: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/, label: "Slack token" },
  { pattern: /\bglpat-[A-Za-z0-9_-]{20,}\b/, label: "GitLab personal access token" },
  { pattern: /\bAIza[0-9A-Za-z_-]{35}\b/, label: "Google API key" },
];

export const ackit001TokenFormats: ScanRule = {
  id: "ACKIT001",
  category: "secrets",
  severity: "critical",
  documentationKey: "rules/ACKIT001",
  remediation:
    "Revoke and rotate the credential, then move it to a secret manager or environment injection. Purge history if it was committed.",
  appliesTo: () => true,
  evaluate({ content }) {
    const drafts = [];
    for (const view of iterLines(content)) {
      for (const token of HIGH_CONFIDENCE_TOKENS) {
        const match = token.pattern.exec(view.text);
        if (match !== null && match[0] !== undefined) {
          drafts.push({
            ruleId: this.id,
            severity: this.severity,
            category: this.category,
            message: `possible ${token.label} detected`,
            offset: view.offset + (match.index ?? 0),
            rawEvidence: match[0],
            remediation: this.remediation,
            documentationKey: this.documentationKey,
          });
        }
      }
    }
    return drafts;
  },
};

const PRIVATE_KEY_PATTERN =
  /-----BEGIN [A-Z ]*PRIVATE KEY( BLOCK)?-----[\s\S]{0,400}?-----END [A-Z ]*PRIVATE KEY( BLOCK)?-----/;

export const ackit002PrivateKeyBlock: ScanRule = {
  id: "ACKIT002",
  category: "secrets",
  severity: "critical",
  documentationKey: "rules/ACKIT002",
  remediation:
    "Remove the embedded private key, rotate the key pair, and store the new key outside the repository.",
  appliesTo: () => true,
  evaluate({ content, relativePath }) {
    const match = PRIVATE_KEY_PATTERN.exec(content);
    if (match === null || match[0] === undefined) return [];
    return [
      {
        ruleId: this.id,
        severity: this.severity,
        category: this.category,
        message: "private key block embedded in file",
        offset: match.index ?? 0,
        rawEvidence: firstLine(match[0]),
        remediation: this.remediation,
        documentationKey: this.documentationKey,
      },
    ];
    function firstLine(block: string): string {
      void relativePath;
      return block.split(/\r?\n/)[0] ?? block;
    }
  },
};

export const GENERIC_ASSIGNMENT =
  /\b(pass(word|wd)?|secret|api[-_]?key|auth[-_]?token|client[-_]?secret|access[-_]?key)\b\s*[:=]\s*(?:"([^"\s]{6,})"|'([^'\s]{6,})'|([^\s"'#]{6,}))/i;

// NOTE: the key alternation above intentionally excludes bare `user`/`username`
// as a secret — `user = normalname` never reaches this rule (no pattern change
// needed). Unquoted right-hand sides that read as code or config lookups
// (member access, calls, subscripts, well-known accessor prefixes) are not
// literals and must not fire.
const NONLITERAL_CREDENTIAL_SOURCE =
  /^(?:process\.|env\.|config(?:uration)?[.[]|secrets?[.[]|vault[.[]|store[.[]|.*\.fromhexstring\(|.*\.getsecret\(|.*getenv\(|.*\.get\(|new\s|await\s|random|guid|uuid|generated|undefined|null|true|false|none\b)/i;

function isNonliteralCredentialSource(value: string): boolean {
  return (
    value.includes(".") ||
    value.includes("(") ||
    value.includes("[") ||
    NONLITERAL_CREDENTIAL_SOURCE.test(value)
  );
}

export const ackit003GenericCredentialAssignment: ScanRule = {
  id: "ACKIT003",
  category: "secrets",
  severity: "high",
  documentationKey: "rules/ACKIT003",
  remediation:
    "Replace literal credentials with environment variables or a secret manager; add the value to .gitignore-backed storage.",
  appliesTo: () => true,
  evaluate({ content }) {
    const drafts = [];
    for (const view of iterLines(content)) {
      const match = GENERIC_ASSIGNMENT.exec(view.text);
      if (match !== null) {
        // Quoted values (groups 3/4) are true literals and always fire.
        // Unquoted values (group 5) that read as code/config lookups are
        // skipped; only literal-looking values fire.
        if (
          match[3] === undefined &&
          match[4] === undefined &&
          isNonliteralCredentialSource(match[5] ?? "")
        ) {
          continue;
        }
        const valueGroup = match[3] ?? match[4] ?? match[5] ?? "";
        drafts.push({
          ruleId: this.id,
          severity: this.severity,
          category: this.category,
          message: "credential-like assignment with literal value",
          offset: view.offset + (match.index ?? 0),
          rawEvidence:
            valueGroup.length >= 6 ? `${match[1] ?? "key"}=${valueGroup}` : view.text.trim(),
          remediation: this.remediation,
          documentationKey: this.documentationKey,
        });
      }
    }
    return drafts;
  },
};

const CONNECTION_STRING =
  /\b(?:postgres(?:ql)?|mysql|mariadb|mongodb(?:\+srv)?|redis|amqp):\/\/[^\s:@/"']+:[^\s@/"']+@[^\s"']+/i;

export const ackit004ConnectionString: ScanRule = {
  id: "ACKIT004",
  category: "secrets",
  severity: "high",
  documentationKey: "rules/ACKIT004",
  remediation:
    "Move connection strings with inline credentials to configuration injected at deploy time; rotate the exposed password.",
  appliesTo: () => true,
  evaluate({ content }) {
    const drafts = [];
    for (const view of iterLines(content)) {
      const match = CONNECTION_STRING.exec(view.text);
      if (match !== null && match[0] !== undefined) {
        drafts.push({
          ruleId: this.id,
          severity: this.severity,
          category: this.category,
          message: "connection string with embedded credentials",
          offset: view.offset + (match.index ?? 0),
          rawEvidence: match[0],
          remediation: this.remediation,
          documentationKey: this.documentationKey,
        });
      }
    }
    return drafts;
  },
};

const ENTROPY_CANDIDATE = /[A-Za-z0-9+/=_-]{32,}/g;
const ENTROPY_BOUNDARY = /[A-Za-z0-9]/;
const ENTROPY_VALUE_PREFIX = /[=:"'([,]/;

interface EntropyCandidate {
  value: string;
  index: number;
}

const PROSE_SEGMENT = /^(?:[A-Za-z]+|[0-9]+|[A-Za-z]+[0-9]+)$/;

/**
 * Slash/dash/underscore-joined dictionary words (`a/b/c`, `THIRD-PARTY-X`,
 * `docs/...-v2`) and bare identifiers have word shape, not secret shape:
 * every segment is letters-only, digits-only, or letters plus one trailing
 * digit run (version-like `v2`). Real encoded secrets (base64, hex, alnum
 * IDs) interleave digits and letters inside a segment (`K7MDENG`) or carry
 * `+`/`=` padding, so they never match. Passphrase-style joins are left to
 * ACKIT003, which still fires on credential assignments.
 */
function looksProseShaped(value: string): boolean {
  if (/^[A-Za-z]+$/.test(value)) return true;
  // `+`/`=` join words in prose (`a+b+shared`, trailing padding) but never
  // split a real encoded secret into all-pure parts: base64/hex/alnum IDs
  // interleave digits and letters inside a segment (`K7MDENG`).
  const segments = value.split(/[/_+=.-]/);
  if (segments.length < 2) return false;
  return segments.every((segment) => segment.length === 0 || PROSE_SEGMENT.test(segment));
}

/**
 * Per-line global scan for long token-shaped runs. A candidate counts only
 * when (a) it is boundary-clean (neighbors are not alphanumerics, so it is
 * not embedded in a longer identifier), (b) it is value-positioned (quoted,
 * or preceded within ~8 chars by `= : " '`, `(`, `[`, `,` — bare whitespace
 * alone does not count, so prose words stay silent), (c) it is not
 * prose-shaped (word joins and bare identifiers, see looksProseShaped), and
 * (d) it passes looksHighEntropy. This fires without a trailing `;`
 * (Python/YAML/JSON/TOML/.env). Recall is a superset of the old `;`
 * -anchored match for mixed/delimited secret shapes; pure word-shaped runs
 * are the documented precision trade-off (identifiers, i18n keys, doc
 * paths, and slash-joined prose stay silent here).
 */
function lineEntropyCandidates(line: string): EntropyCandidate[] {
  const candidates: EntropyCandidate[] = [];
  for (const match of line.matchAll(ENTROPY_CANDIDATE)) {
    const value = match[0] ?? "";
    const index = match.index ?? 0;
    if (value.length === 0) continue;
    const before = index === 0 ? "" : (line[index - 1] ?? "");
    const after = line[index + value.length] ?? "";
    if (ENTROPY_BOUNDARY.test(before) || ENTROPY_BOUNDARY.test(after)) continue;
    const quoted = (before === '"' && after === '"') || (before === "'" && after === "'");
    if (!quoted && !ENTROPY_VALUE_PREFIX.test(line.slice(Math.max(0, index - 8), index))) continue;
    if (looksProseShaped(value)) continue;
    candidates.push({ value, index });
  }
  return candidates;
}

export const ackit005EntropyAssisted: ScanRule = {
  id: "ACKIT005",
  category: "secrets",
  severity: "medium",
  documentationKey: "rules/ACKIT005",
  remediation:
    "Confirm whether the long random-looking literal is a secret; if yes treat like ACKIT003, otherwise restructure for clarity.",
  appliesTo: () => true,
  evaluate({ content }) {
    const drafts = [];
    for (const view of iterLines(content)) {
      for (const candidate of lineEntropyCandidates(view.text)) {
        if (candidate.value !== undefined && looksHighEntropy(candidate.value)) {
          drafts.push({
            ruleId: this.id,
            severity: this.severity,
            category: this.category,
            message: "high-entropy quoted literal may be a secret (advisory confidence)",
            offset: view.offset + candidate.index,
            rawEvidence: candidate.value,
            remediation: this.remediation,
            documentationKey: this.documentationKey,
          });
        }
      }
    }
    return drafts;
  },
};

function looksHighEntropy(value: string): boolean {
  const unique = new Set(value.toLowerCase()).size;
  const hasDigit = /[0-9]/.test(value);
  const hasUpper = /[A-Z]/.test(value);
  const hasLower = /[a-z]/.test(value);
  return unique >= 16 && (hasDigit ? 1 : 0) + (hasUpper ? 1 : 0) + (hasLower ? 1 : 0) >= 2;
}
