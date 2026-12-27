import type { ScanRule } from "../types.js";
import { iterLines } from "./shared.js";

/**
 * Secret detection family (REQ-SCAN-005). Confidence tiers keep the
 * false-positive budget sane: exact token shapes are critical, generic
 * assignments high, entropy-assisted advisory-medium. Evidence is always
 * redacted downstream by the pipeline before any reporter sees it.
 */

// Trailing anchors: word-only classes keep `\b`. Classes that can end in
// `-` (a non-word char) must use a continuation lookahead instead — a
// trailing `\b` silently misses tokens ending in `-` before whitespace
// (TASK-0173), while the lookahead preserves the exact-length rejection
// for fixed-size shapes (an overlong suffix still fails to match).
const HIGH_CONFIDENCE_TOKENS: readonly { pattern: RegExp; label: string }[] = [
  { pattern: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/, label: "AWS access key id" },
  { pattern: /\bghp_[A-Za-z0-9]{36}\b/, label: "GitHub personal access token" },
  { pattern: /\bgithub_pat_[A-Za-z0-9_]{22,}\b/, label: "GitHub fine-grained token" },
  { pattern: /\bsk-[A-Za-z0-9_-]{20,}(?![0-9A-Za-z_-])/, label: "secret-style API key (sk-…)" },
  { pattern: /\bxox[baprs]-[A-Za-z0-9-]{10,}(?![0-9A-Za-z-])/, label: "Slack token" },
  { pattern: /\bglpat-[A-Za-z0-9_-]{20,}(?![0-9A-Za-z_-])/, label: "GitLab personal access token" },
  { pattern: /\bAIza[0-9A-Za-z_-]{35}(?![0-9A-Za-z_-])/, label: "Google API key" },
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

// No length cap between markers (TASK-0173): real PEM bodies (RSA-2048 ≈
// 1.7k chars, RSA-4096 ≈ 3.2k) always exceeded the former 400-char cap, so
// ACKIT002 silently missed exactly the keys it exists to catch. The lazy
// span still requires both markers on the match.
const PRIVATE_KEY_PATTERN =
  /-----BEGIN [A-Z ]*PRIVATE KEY( BLOCK)?-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY( BLOCK)?-----/;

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

const CREDENTIAL_FIELD =
  /(?<![A-Za-z0-9])(pass(word|wd)?|secret|api[-_]?key|auth[-_]?token|client[-_]?secret|access[-_]?key)/i;

export const GENERIC_ASSIGNMENT = new RegExp(
  CREDENTIAL_FIELD.source +
    /(?![A-Za-z0-9])["']?\s*(?::|=(?!=|>))\s*(?:"((?:[^"\\]|\\.){6,})"|'((?:[^'\\]|\\.){6,})'|([^\s"'#]{6,}))/
      .source,
  "i",
);

export const CREDENTIAL_FIELD_END = new RegExp(`${CREDENTIAL_FIELD.source}$`, "i");

const GENERIC_ASSIGNMENT_GLOBAL = new RegExp(GENERIC_ASSIGNMENT.source, "gi");

// NOTE: the key alternation above intentionally excludes bare `user`/`username`
// as a secret — `user = normalname` never reaches this rule. Underscore
// compounds (`db_password`, `app_secret`) DO match: boundaries are
// alnum-only, so `_` no longer hides a credential name. `username_password`
// fires (it names a password); bare `username` still never reaches this rule.
// Quoted right-hand sides (groups 3/4) allow spaces and backslash escapes
// (e.g. a quoted value with a space, or an escaped quote inside).
// Unquoted right-hand sides (group 5) fire unless they parse as code
// (see isCodeReference): dotted data (`db.pass.2024x`), bracket/paren data
// (`pa(ss)word-123`, `abc[123]def-99`), and `-`-joined literals stay
// findings; only structured code expressions are excluded. Ambiguous stays
// finding (fail closed).
const SINGLETON_NONLITERAL =
  /^(?:undefined|null|true|false|none|empty|nil|generated|random|guid|uuid)[;,]?$/i;

const ACCESSOR_PREFIX =
  /^(?:process\.env\b|env[$:.[]|config(?:uration)?[.?[]|secrets?[.?[]|vault[.?[]|store[.?[]|options[.?[])/i;

const ACCESSOR_CALL = /(?:\.fromhexstring\s*\(|\.getsecret\s*\(|getenv\s*\(|\.get\s*\()/i;

const KEYWORD_STATEMENT = /^(?:new|await|typeof|nameof)\s+/i;

const INTERPOLATION = /(?:\$\{|\$\(|%[A-Za-z_]+%|\{\{|`|\$[A-Za-z_])/;

const MEMBER_CHAIN = /^[A-Za-z_$][A-Za-z0-9_$]*(\.[A-Za-z_$][A-Za-z0-9_$]*)+[;,]?$/;

const CALL_EXPR = /^[A-Za-z_$][\w$.]*\s*\([^;]*\)[;,]?$/;

const INDEX_EXPR = /^[\w$.]+\[[^\s"'#]*\][;,]?$/;

const BARE_CODE_WORD = /^[A-Za-z_$][\w$]*[;,]?$/;

// TASK-0150: TypeScript type annotations are declarations, not secret
// assignments. `let apiKey: string | undefined = ...` must not fire on the
// `: string` fragment, while `apiKey: "..."` and
// `const apiKey: string = "..."` must still fire on the quoted literal.
// The set stays narrow (type keywords only); general `apiKey`, `string`,
// lifecycle/test ignores are forbidden.
const TS_TYPE_KEYWORDS = new Set([
  "string",
  "number",
  "boolean",
  "bigint",
  "symbol",
  "object",
  "unknown",
  "any",
  "void",
  "undefined",
  "null",
  "never",
  "integer",
  "float",
  "double",
  "decimal",
  "date",
  "buffer",
  "record",
  "array",
]);

function stripTrailing(value: string): string {
  return value.replace(/[;,)]+$/, "");
}

function isTypeAnnotationValue(rawValue: string): boolean {
  const cleaned = stripTrailing(rawValue.trim())
    .replace(/\?$/, "")
    .replace(/\[\]$/, "")
    .toLowerCase();
  return TS_TYPE_KEYWORDS.has(cleaned);
}

function separatorOf(matchText: string): string {
  const found = /[:=]/.exec(matchText);
  return found?.[0] ?? "";
}

const TYPED_TAIL_LITERAL =
  /^\s*(?:\|\s*[\w.]+(?:\[\])?\s*)*=(?!=|>)\s*("((?:[^"\\]|\\.){6,})"|'((?:[^'\\]|\\.){6,})'|([^\s"'#;]{6,}))/;

function isCodeReference(rawValue: string, rawKey: string): boolean {
  // Classify complete calls before stripping the closing parenthesis.
  if (
    CALL_EXPR.test(rawValue) &&
    /^(?:[\w$]+\.|get|read|load|fetch|resolve|generate)/i.test(rawValue)
  ) {
    return true;
  }
  const value = stripTrailing(rawValue.trim()).replace(/[}]+$/, "");
  if (value.length === 0) return true;
  if (INTERPOLATION.test(value)) return true;
  if (SINGLETON_NONLITERAL.test(value)) return true;
  if (KEYWORD_STATEMENT.test(value)) return true;
  if (ACCESSOR_PREFIX.test(value)) return true;
  if (ACCESSOR_CALL.test(value)) return true;
  if (MEMBER_CHAIN.test(value)) return true;
  if (CALL_EXPR.test(value)) return true;
  if (INDEX_EXPR.test(value)) return true;
  if (value.includes("=>")) return true;
  if (BARE_CODE_WORD.test(value)) {
    const norm = (s: string): string => s.toLowerCase().replace(/[-_]/g, "");
    if (norm(value) === norm(rawKey)) return true;
    if (/[A-Z]/.test(value) && !/\d/.test(value)) return true;
  }
  return false;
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
      // Every credential assignment on the line is judged on its own merits,
      // so an early nonliteral no longer masks a later true positive.
      for (const match of view.text.matchAll(GENERIC_ASSIGNMENT_GLOBAL)) {
        if (match.index === undefined) continue;
        // A structured test tally needs both the exact `pass` result label
        // and a count unit (`12/12 tests`); quoted or unquoted values are
        // equally tallies (TASK-0175: `pass: "12/12 tests"` in Markdown is
        // result output, not a credential). Compound credential keys and
        // non-tally values remain eligible, and the guard skips only this
        // match — a real finding later on the same line still fires.
        if (
          match[1]?.toLowerCase() === "pass" &&
          /^pass["']?\s*:\s*["']?\d+\/\d+\s+(?:tests?|checks?|suites?)\b/i.test(
            view.text.slice(match.index),
          )
        ) {
          continue;
        }
        if (
          match[1]?.toLowerCase() === "pass" &&
          view.text[match.index - 1] === "." &&
          /^![a-zA-Z_$][\w$.]*[;,]?$/.test(match[5] ?? "")
        ) {
          continue;
        }
        // Quoted-field support must not reinterpret a ternary label:
        // `cond ? "pass" : "warning"` is an icon/state string, while a JSON
        // or object key (`{"pass": "…"}`) is preceded by `{`, `,`, or line
        // start — never by `?`.
        {
          const openQuote = view.text[match.index - 1];
          const fieldText = match[1] ?? "";
          const closeQuote = view.text[match.index + fieldText.length];
          if ((openQuote === '"' || openQuote === "'") && closeQuote === openQuote) {
            let prev = match.index - 2;
            while (prev >= 0 && (view.text[prev] === " " || view.text[prev] === "\t")) prev--;
            if (view.text[prev] === "?") continue;
          }
        }
        // TASK-0150: a `credential: Type` fragment is a TS declaration, not
        // an assignment. Skip it, but still judge a `= <literal>` tail on the
        // same line (e.g. a typed const with a quoted value stays a finding).
        if (
          match[3] === undefined &&
          match[4] === undefined &&
          separatorOf(match[0] ?? "") === ":" &&
          isTypeAnnotationValue(match[5] ?? "")
        ) {
          const tailStart = match.index + match[0].length;
          const tail = view.text.slice(tailStart);
          const tailMatch = TYPED_TAIL_LITERAL.exec(tail);
          if (tailMatch !== null && tailMatch.index !== undefined) {
            const quoted = tailMatch[2] ?? tailMatch[3] ?? tailMatch[4] ?? "";
            if (
              tailMatch[2] !== undefined ||
              tailMatch[3] !== undefined ||
              !isCodeReference(quoted, match[1] ?? "")
            ) {
              drafts.push({
                ruleId: this.id,
                severity: this.severity,
                category: this.category,
                message: "credential-like assignment with literal value",
                offset: view.offset + tailStart + tailMatch[0].indexOf("="),
                rawEvidence: `${match[1] ?? "key"}=${quoted}`,
                remediation: this.remediation,
                documentationKey: this.documentationKey,
              });
            }
          }
          continue;
        }
        // Quoted values (groups 3/4) are true literals and always fire,
        // including spaces/escapes inside the quotes. Unquoted values
        // (group 5) fire unless structurally code (see isCodeReference).
        if (
          match[3] === undefined &&
          match[4] === undefined &&
          isCodeReference(match[5] ?? "", match[1] ?? "")
        ) {
          continue;
        }
        const valueGroup = match[3] ?? match[4] ?? match[5] ?? "";
        drafts.push({
          ruleId: this.id,
          severity: this.severity,
          category: this.category,
          message: "credential-like assignment with literal value",
          offset: view.offset + match.index,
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

// Credential-slot boost (assignment-key proximity, <=40 chars back):
// the same value in `password`/`api_key`/`token`/`secret` context bypasses
// the structured-shape exclusions below, but the entropy gate in
// `evaluate` (looksHighEntropy) still applies — a typical GUID (~14 unique
// chars) stays silent here even in a credential slot (TASK-0174). Quoted JSON keys (`"token":`)
// and suffixed names (`password_hash`, `SECRET_KEY`) count as credential
// slots. Structured non-credential shapes below apply ONLY outside credential
// slots — never as blanket hex/base64 allowlists, so
// `wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY` still fires.
// Result metrics still pass through the normal entropy checks. Only the
// credential boost is inappropriate for these exact non-credential keys.
const RESULT_METRIC = /(?:^|[^\w-])["']?pass(?:ed|[_-]?(?:count|rate|ratio))["']?\s*[:=]\s*["']?$/i;

const CREDENTIAL_SLOT =
  /(?<![A-Za-z0-9])["']?(?:pass(?:word|wd)?|secret|api[-_]?key|auth[-_]?token|client[-_]?secret|access[-_]?key|token|pwd)[\w-]*["']?\s*[:=]\s*["']?$/i;

const GUID_SHAPE =
  /^(?:[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12}|[0-9A-Fa-f]{32})$/;

const SHA_SHAPE = /^(?:[0-9A-Fa-f]{40}|[0-9A-Fa-f]{64})$/;

const DATA_KEY =
  /(?:^|[^A-Za-z0-9])["']?(?:data|image|png|fixture|sample|example|expected|digest|checksum|commit|sha|guid|name|title|label|message|description|path|url|file|id)[\w-]*["']?\s*[:=]\s*["']?$/i;

const GENERIC_PATH_DIR =
  /(?:^|[^A-Za-z0-9])(?:var|usr|tmp|docs?|src|dist|assets?|images?|cache|logs?|AppData|ionic|node_modules)\b/i;

/**
 * Per-line global scan for long token-shaped runs. A candidate counts only
 * when (a) it is boundary-clean (neighbors are not alphanumerics, so it is
 * not embedded in a longer identifier), (b) it is value-positioned (quoted,
 * or preceded within ~8 chars by `= : " '`, `(`, `[`, `,` — bare whitespace
 * alone does not count, so prose words stay silent), (c) it is not a
 * structured non-credential shape outside credential slots (prose joins,
 * exact GUID/SHA, digest label + SHA, markdown link target, generic file
 * path, data/test key proximity), and (d) it passes looksHighEntropy. This
 * fires without a trailing `;` (Python/YAML/JSON/TOML/.env). Recall is a
 * superset of the old `;`-anchored match for mixed/delimited secret shapes;
 * pure word-shaped runs are the documented precision trade-off (identifiers,
 * i18n keys, doc paths, and slash-joined prose stay silent here). The same
 * value in a credential slot always stays a finding.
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
    const window40 = line.slice(Math.max(0, index - 40), index);
    const credential = CREDENTIAL_SLOT.test(window40) && !RESULT_METRIC.test(window40);
    if (!credential) {
      if (looksProseShaped(value)) continue;
      if (GUID_SHAPE.test(value)) continue;
      if (SHA_SHAPE.test(value)) continue;
      if (/sha(?:256|512)\s*:\s*["']?$/i.test(window40) && SHA_SHAPE.test(value)) continue;
      if (/\]\([^()]*$/.test(window40)) continue;
      if (value.includes("/") || value.includes("\\")) {
        if (GENERIC_PATH_DIR.test(window40 + value)) continue;
      }
      if (DATA_KEY.test(window40)) continue;
    }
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
