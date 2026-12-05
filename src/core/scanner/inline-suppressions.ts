import jsTokens from "js-tokens";
import { SUPPRESSION_ADVISORY_ID } from "./rules/catalog.js";
import { iterLines } from "./rules/shared.js";
import type { ScanDiagnostic } from "./types.js";

/**
 * Inline suppression comment scanners (REQ-SCAN-007).
 *
 * Contract (unchanged): a suppression is `ackit-ignore: ACKIT###[, ...] reason`
 * inside a REAL comment token on the same or next line (enforced by the
 * pipeline); ACKIT099 is advisory and never suppressible; markers inside
 * strings, regex literals, or fenced code blocks stay active (no suppression).
 *
 * Support matrix (see SUPPRESSION_SUPPORT_MATRIX): each file type maps to one
 * lexical family — scriptTokens (js-tokens, backward compatible), cStyle
 * (`//` + block with quote tracking, `.php` also accepts `#`), hash (`#`
 * outside quotes, PowerShell also accepts `<# ... #>`, Python triple-quoted
 * strings are strings so markers inside stay active), dotenv (`#` with quote
 * tracking), sql (`--` + block), html (`<!-- -->` single-line only,
 * best-effort outer HTML — embedded script/style markers still work when they
 * use HTML comments), markdown (fence-aware). Strict JSON (`.json`), `.rst`,
 * and unknown extensions have no eligible scanner: a marker there emits
 * SCAN-SUPPRESSION-UNSUPPORTED and grants NO suppression (fail-closed).
 *
 * All scanners are single-pass, indexOf/char-scan based (no nested
 * quantifiers, bounded per line) and add no dependencies.
 */
export const SUPPRESSION_SUPPORT_MATRIX = {
  scriptTokens: {
    kind: "scriptTokens",
    scanner: "js-tokens (backward compatible)",
    extensions: [".cjs", ".cts", ".js", ".jsx", ".jsonc", ".mjs", ".mts", ".ts", ".tsx"],
  },
  cStyle: {
    kind: "cStyle",
    scanner: "// + /* */ with quote tracking (\" ' `) and backslash escapes; .php also accepts #",
    extensions: [
      ".c",
      ".cc",
      ".cpp",
      ".cs",
      ".css",
      ".dart",
      ".go",
      ".h",
      ".hpp",
      ".java",
      ".kt",
      ".kts",
      ".less",
      ".php",
      ".rs",
      ".scala",
      ".scss",
      ".swift",
    ],
  },
  hash: {
    kind: "hash",
    scanner:
      "# outside quotes; .ps1/.psm1/.psd1 also accept <# ... #>; Dockerfile basename included",
    extensions: [
      ".bash",
      ".cfg",
      ".dockerfile",
      ".ini",
      ".ps1",
      ".psd1",
      ".psm1",
      ".py",
      ".pyi",
      ".rb",
      ".sh",
      ".toml",
      ".yaml",
      ".yml",
      ".zsh",
    ],
    basenames: ["Dockerfile"],
  },
  dotenv: {
    kind: "dotenv",
    scanner: "# with quote tracking (existing dotenvComments)",
    patterns: [".env*"],
  },
  sql: {
    kind: "sql",
    scanner: "-- + /* */ with quote tracking",
    extensions: [".sql"],
  },
  html: {
    kind: "html",
    scanner: "<!-- --> single-line only (best-effort outer HTML)",
    extensions: [".astro", ".htm", ".html", ".svelte", ".svg", ".vue", ".xhtml", ".xml"],
  },
  markdown: {
    kind: "markdown",
    scanner: "fence-aware (existing markdownComments)",
    extensions: [".md", ".mdx"],
  },
  unsupported: {
    kind: "unsupported",
    note: "Strict JSON (.json), .rst, and unknown extensions: SCAN-SUPPRESSION-UNSUPPORTED, fail-closed.",
    extensions: [".json", ".rst"],
  },
} as const;

const MARKER = /(?:^\s*(?:[#*]\s*)?|[ \t]+\/\/[ \t]*#[ \t]*)ackit-ignore:\s*(.*)$/i;
const PAYLOAD = /^(ACKIT\d{3}(?:[ \t]*,[ \t]*ACKIT\d{3})*)[ \t]+(?!,)(\S.*)$/i;

interface Comment {
  line: number;
  text: string;
}

interface Directive {
  line: number;
  ids: Set<string>;
  used: boolean;
}

export function readInlineSuppressions(
  content: string,
  relativePath: string,
  knownRules: ReadonlySet<string>,
) {
  const diagnostics: ScanDiagnostic[] = [];
  const directives = new Map<number, Directive[]>();
  if (!/ackit-ignore:/i.test(content)) return { directives, diagnostics };
  if (scannerKindFor(relativePath) === "unsupported") {
    diagnostics.push(
      issue(
        "UNSUPPORTED",
        1,
        "inline suppression not supported for this file type; finding stays active",
      ),
    );
    return { directives, diagnostics };
  }

  for (const comment of eligibleComments(content, relativePath)) {
    const marker = MARKER.exec(comment.text);
    if (!marker) continue;
    const payload = PAYLOAD.exec(marker[1] ?? "");
    if (!payload?.[1] || !/[\p{L}\p{N}]/u.test(payload[2] ?? "")) {
      diagnostics.push(issue("INVALID", comment.line, "expected exact rule IDs and a reason"));
      continue;
    }
    const ids = new Set(payload[1].toUpperCase().split(/\s*,\s*/));
    if ([...ids].some((id) => id === SUPPRESSION_ADVISORY_ID || !knownRules.has(id))) {
      diagnostics.push(issue("UNKNOWN", comment.line, "rule is unknown or cannot be suppressed"));
      continue;
    }
    const atLine = directives.get(comment.line) ?? [];
    atLine.push({ line: comment.line, ids, used: false });
    directives.set(comment.line, atLine);
  }
  return { directives, diagnostics };

  function issue(kind: string, line: number, message: string): ScanDiagnostic {
    return {
      code: `SCAN-SUPPRESSION-${kind}`,
      relativePath,
      message: `line ${line}: ${message}`,
    };
  }
}

type ScannerKind =
  | "markdown"
  | "dotenv"
  | "scriptTokens"
  | "cStyle"
  | "hash"
  | "sql"
  | "html"
  | "unsupported";

function scannerKindFor(relativePath: string): ScannerKind {
  if (/\.(?:md|mdx)$/i.test(relativePath)) return "markdown";
  if (/\.env(?:\.[^/]+)?$/i.test(relativePath)) return "dotenv";
  if (/\.(?:js|jsx|ts|tsx|mjs|cjs|mts|cts|jsonc)$/i.test(relativePath)) return "scriptTokens";
  if (
    /\.(?:cs|java|c|h|cpp|hpp|cc|go|rs|kt|kts|swift|dart|scala|php|css|scss|less)$/i.test(
      relativePath,
    )
  )
    return "cStyle";
  if (isDockerfile(relativePath)) return "hash";
  if (
    /\.(?:py|pyi|rb|sh|bash|zsh|ps1|psm1|psd1|toml|ini|cfg|yaml|yml|dockerfile)$/i.test(
      relativePath,
    )
  )
    return "hash";
  if (/\.sql$/i.test(relativePath)) return "sql";
  if (/\.(?:html|htm|xml|xhtml|svg|vue|svelte|astro)$/i.test(relativePath)) return "html";
  return "unsupported";
}

function isDockerfile(relativePath: string): boolean {
  const basename = (relativePath.toLowerCase().split(/[\\/]/).pop() ?? "").toLowerCase();
  return basename === "dockerfile" || basename.startsWith("dockerfile.");
}

function eligibleComments(content: string, relativePath: string): Iterable<Comment> {
  switch (scannerKindFor(relativePath)) {
    case "markdown":
      return markdownComments(content);
    case "dotenv":
      return dotenvComments(content);
    case "scriptTokens":
      return scriptComments(content);
    case "cStyle":
      return cStyleComments(content, /\.php$/i.test(relativePath));
    case "hash":
      return hashComments(content, /\.(?:ps1|psm1|psd1)$/i.test(relativePath));
    case "sql":
      return sqlComments(content);
    case "html":
      return htmlComments(content);
    default:
      return [];
  }
}

function* markdownComments(content: string): Generator<Comment> {
  let fence: string | undefined;
  for (const { text, lineNumber } of iterLines(content)) {
    const marker = /^[ ]{0,3}([~]{3,}|[`]{3,})/.exec(text)?.[1];
    if (marker) {
      if (!fence) fence = marker;
      else if (marker.startsWith(fence) && text.trim() === marker) fence = undefined;
      continue;
    }
    if (fence) continue;
    const match = /^[ ]{0,3}<!--(.*?)-->[ \t]*$/.exec(text);
    if (match?.[1]) yield { line: lineNumber, text: match[1] };
  }
}

function* dotenvComments(content: string): Generator<Comment> {
  let quote: string | undefined;
  for (const { text, lineNumber } of iterLines(content)) {
    for (let index = 0; index < text.length; index += 1) {
      const char = text[index];
      if (quote) {
        if (char === "\\" && quote === '"') index += 1;
        else if (char === quote) quote = undefined;
      } else if (char === "#") {
        yield { line: lineNumber, text: text.slice(index + 1) };
        break;
      } else if (char === '"' || char === "'") {
        quote = char;
      }
    }
  }
}

function* scriptComments(content: string): Generator<Comment> {
  let line = 1;
  for (const token of jsTokens(content)) {
    if (token.type === "SingleLineComment") {
      yield { line, text: token.value.slice(2) };
    } else if (token.type === "MultiLineComment" && token.closed) {
      for (const item of iterLines(token.value.slice(2, -2))) {
        yield { line: line + item.lineNumber - 1, text: item.text };
      }
    }
    for (const char of token.value) {
      if (char === "\n") line += 1;
    }
  }
}

/** Yield each line of a `/* ... *\/` block starting at `start` (offset of `/`). */
function readBlockComment(
  content: string,
  start: number,
  line: number,
): { comments: Comment[]; nextIndex: number; nextLine: number } {
  const close = content.indexOf("*/", start + 2);
  const stop = close === -1 ? content.length : close;
  const inner = content.slice(start + 2, stop);
  const comments: Comment[] = [];
  for (const item of iterLines(inner)) {
    comments.push({ line: line + item.lineNumber - 1, text: item.text });
  }
  return {
    comments,
    nextIndex: close === -1 ? content.length : close + 2,
    nextLine: line + inner.split("\n").length - 1,
  };
}

/**
 * C-family lexical scan: `//` line comments plus `/* ... *\/` blocks with
 * quote tracking for `"`, `'`, and `` ` `` (backslash escapes). `"`/`'`
 * strings do not span lines (unterminated at newline); backtick strings may.
 * With `withHash` (PHP), `#` outside strings also starts a line comment.
 */
function* cStyleComments(content: string, withHash: boolean): Generator<Comment> {
  let line = 1;
  let index = 0;
  while (index < content.length) {
    const char = content[index];
    if (char === "/" && content[index + 1] === "/") {
      const end = content.indexOf("\n", index + 2);
      const stop = end === -1 ? content.length : end;
      yield { line, text: content.slice(index + 2, stop) };
      index = stop;
      continue;
    }
    if (char === "/" && content[index + 1] === "*") {
      const block = readBlockComment(content, index, line);
      yield* block.comments;
      line = block.nextLine;
      index = block.nextIndex;
      continue;
    }
    if (withHash && char === "#") {
      const end = content.indexOf("\n", index + 1);
      const stop = end === -1 ? content.length : end;
      yield { line, text: content.slice(index + 1, stop) };
      index = stop;
      continue;
    }
    if (char === '"' || char === "'") {
      let cursor = index + 1;
      while (cursor < content.length) {
        const next = content[cursor];
        if (next === "\\") cursor += 2;
        else if (next === "\n" || next === char) break;
        else cursor += 1;
      }
      index = cursor < content.length && content[cursor] === char ? cursor + 1 : cursor;
      continue;
    }
    if (char === "`") {
      let cursor = index + 1;
      while (cursor < content.length && content[cursor] !== "`") {
        if (content[cursor] === "\\") cursor += 1;
        else if (content[cursor] === "\n") line += 1;
        cursor += 1;
      }
      index = cursor < content.length ? cursor + 1 : cursor;
      continue;
    }
    if (char === "\n") line += 1;
    index += 1;
  }
}

/**
 * `#` line comments outside single/double quotes (backslash escapes).
 * Python triple-quoted strings are NOT comments: `"""`/`'''` toggle the
 * ordinary quote state, so markers inside them stay active. With
 * `powershellBlock` (`.ps1`/`.psm1`/`.psd1`), `<# ... #>` block comments are
 * also honored across lines.
 */
function* hashComments(content: string, powershellBlock: boolean): Generator<Comment> {
  let inBlock = false;
  for (const { text, lineNumber } of iterLines(content)) {
    let quote: string | undefined;
    let index = 0;
    while (index < text.length) {
      if (inBlock) {
        const end = text.indexOf("#>", index);
        if (end === -1) {
          yield { line: lineNumber, text: text.slice(index) };
          break;
        }
        yield { line: lineNumber, text: text.slice(index, end) };
        inBlock = false;
        index = end + 2;
        continue;
      }
      const char = text[index];
      if (quote !== undefined) {
        if (char === "\\") index += 2;
        else {
          if (char === quote) quote = undefined;
          index += 1;
        }
        continue;
      }
      if (powershellBlock && char === "<" && text[index + 1] === "#") {
        inBlock = true;
        index += 2;
        continue;
      }
      if (char === "#") {
        yield { line: lineNumber, text: text.slice(index + 1) };
        break;
      }
      if (char === '"' || char === "'") quote = char;
      index += 1;
    }
  }
}

/** SQL lexical scan: `--` line comments plus `/* ... *\/` blocks. */
function* sqlComments(content: string): Generator<Comment> {
  let line = 1;
  let index = 0;
  while (index < content.length) {
    const char = content[index];
    if (char === "-" && content[index + 1] === "-") {
      const end = content.indexOf("\n", index + 2);
      const stop = end === -1 ? content.length : end;
      yield { line, text: content.slice(index + 2, stop) };
      index = stop;
      continue;
    }
    if (char === "/" && content[index + 1] === "*") {
      const block = readBlockComment(content, index, line);
      yield* block.comments;
      line = block.nextLine;
      index = block.nextIndex;
      continue;
    }
    if (char === "'" || char === '"') {
      let cursor = index + 1;
      while (cursor < content.length && content[cursor] !== char) {
        if (content[cursor] === "\\") cursor += 1;
        else if (content[cursor] === "\n") line += 1;
        cursor += 1;
      }
      index = cursor < content.length ? cursor + 1 : cursor;
      continue;
    }
    if (char === "\n") line += 1;
    index += 1;
  }
}

/**
 * Best-effort outer-HTML scan: `<!-- ... -->` pairs on a single line only
 * (an unclosed opener grants nothing — fail-closed). Openers inside attribute
 * quotes are skipped so markup masquerade stays active.
 */
function* htmlComments(content: string): Generator<Comment> {
  for (const { text, lineNumber } of iterLines(content)) {
    let quote: string | undefined;
    let index = 0;
    while (index < text.length) {
      const char = text[index];
      if (quote !== undefined) {
        if (char === quote) quote = undefined;
        index += 1;
        continue;
      }
      if (char === '"' || char === "'") {
        quote = char;
        index += 1;
        continue;
      }
      if (char === "<" && text.startsWith("<!--", index)) {
        const end = text.indexOf("-->", index + 4);
        if (end === -1) break;
        yield { line: lineNumber, text: text.slice(index + 4, end) };
        index = end + 3;
        continue;
      }
      index += 1;
    }
  }
}
