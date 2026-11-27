import jsTokens from "js-tokens";
import { SUPPRESSION_ADVISORY_ID } from "./rules/catalog.js";
import { iterLines } from "./rules/shared.js";
import type { ScanDiagnostic } from "./types.js";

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

function eligibleComments(content: string, relativePath: string): Iterable<Comment> {
  if (/\.(?:md|mdx)$/i.test(relativePath)) return markdownComments(content);
  if (/\.env(?:\.[^/]+)?$/i.test(relativePath)) return dotenvComments(content);
  if (/\.(?:[cm]?[jt]s|jsonc)$/i.test(relativePath)) return scriptComments(content);
  return [];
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
