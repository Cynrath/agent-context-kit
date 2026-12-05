/**
 * Minimal XML pretty/compact helpers for DOCX parts.
 *
 * Ported from reviewed `chatgpt-local-mcp` `mcp/src/utils/files/docx.ts`
 * (MIT, Eduard Ruzga and Desktop Commander Contributors).
 * pretty -> compact is lossless for `w:t` text nodes.
 */
export function prettyPrintXml(xml: string): string {
  const parts = xml.split(/(?<=>)(?=<)/);
  const lines: string[] = [];
  let depth = 0;
  for (const part of parts) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const isClosing = trimmed.startsWith("</");
    const isSelfClosing = trimmed.endsWith("/>");
    const isPI = trimmed.startsWith("<?");
    const isInline = !isClosing && !isSelfClosing && trimmed.includes("</");
    if (isClosing) depth = Math.max(0, depth - 1);
    lines.push(`${"  ".repeat(depth)}${trimmed}`);
    if (!isClosing && !isSelfClosing && !isInline && !isPI) depth++;
  }
  return lines.join("\n");
}

export function compactXml(prettyXml: string): string {
  return prettyXml
    .split("\n")
    .map((l) => l.trimStart())
    .join("");
}

export function countOccurrences(haystack: string, needle: string): number {
  if (!needle) return 0;
  return haystack.split(needle).length - 1;
}

/** Matches every header/footer part, any section, multi-digit safe. */
export function isHeaderFooterPart(relativePath: string): boolean {
  return (
    (relativePath.startsWith("word/header") || relativePath.startsWith("word/footer")) &&
    /\.xml$/.test(relativePath)
  );
}

export function partNumber(name: string): number {
  return Number(/(\d+)\.xml$/.exec(name)?.[1] ?? 0);
}

export function isFooterPart(name: string): number {
  return name.startsWith("word/footer") ? 1 : 0;
}

export function sortHeaderFooterParts(names: string[]): string[] {
  return [...names].sort(
    (a, b) => isFooterPart(a) - isFooterPart(b) || partNumber(a) - partNumber(b),
  );
}
