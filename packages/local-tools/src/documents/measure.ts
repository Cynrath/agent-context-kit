/**
 * Shared measurement-based text wrapping (offline).
 *
 * Both the PDF and PPTX engines wrap with the SAME algorithm driven by REAL
 * font metrics (never `slice`, never fixed char counts): the caller supplies
 * a `measure(text)` function backed by an embedded font
 * (`font.widthOfTextAtSize(text, size)`), and this module breaks words — or,
 * for overlong single words, characters — so no line exceeds `maxWidth`.
 * Callers size boxes/tables from the returned line counts, so rendered text
 * never silently overflows its frame.
 */
export function wrapText(
  text: string,
  size: number,
  maxWidth: number,
  measure: (text: string) => number,
): string[] {
  if (maxWidth <= 0) return [text];
  if (text === "") return [""];
  void size;
  const words = text.split(/\s+/);
  const out: string[] = [];
  let current = "";
  for (const word of words) {
    const candidate = current === "" ? word : `${current} ${word}`;
    if (measure(candidate) <= maxWidth) {
      current = candidate;
      continue;
    }
    if (current !== "") out.push(current);
    // Break an overlong single word by characters (no data loss, no overflow).
    let piece = "";
    for (const ch of word) {
      const next = piece + ch;
      if (measure(next) > maxWidth && piece !== "") {
        out.push(piece);
        piece = ch;
      } else {
        piece = next;
      }
    }
    current = piece;
  }
  if (current !== "" || out.length === 0) out.push(current);
  return out;
}

/** Inches of vertical space for `lines` at `size`pt with 1.2 line spacing. */
export function linesHeightIn(lines: number, size: number): number {
  return (lines * size * 1.2) / 72;
}
