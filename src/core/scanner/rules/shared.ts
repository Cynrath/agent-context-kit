import type { ScanCategory, Severity } from "../types.js";

export interface LineView {
  readonly lineNumber: number;
  readonly offset: number;
  readonly text: string;
}

export function* iterLines(content: string): Generator<LineView> {
  let offset = 0;
  let lineNumber = 1;
  while (offset <= content.length) {
    const newline = content.indexOf("\n", offset);
    const raw = content.slice(offset, newline === -1 ? undefined : newline);
    yield { lineNumber, offset, text: raw.endsWith("\r") ? raw.slice(0, -1) : raw };
    if (newline === -1) return;
    offset = newline + 1;
    lineNumber += 1;
  }
}

export interface RuleMetadataInput {
  id: string;
  title: string;
  category: ScanCategory;
  severity: Severity;
  documentationKey: string;
}
