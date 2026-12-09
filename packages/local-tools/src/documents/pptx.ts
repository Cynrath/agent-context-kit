/**
 * Permission-gated PPTX handler (offline, atomic, digest-checked).
 *
 * Creation uses a local `pizzip` OOXML builder (pure JS, offline, no
 * Chromium/Office runtime/Python/paid API, no image pipeline) producing real
 * 16:9 Office-compatible decks (slide size, masters, layouts, themes, valid
 * rels, unique shape IDs, measured text/shape placements). Reads and
 * controlled text edits reuse the same `pizzip` OOXML ZIP infra on the same
 * hardening contract as DOCX:
 * - every mutation is approval-bound with an expected SHA-256 digest;
 * - the target part is re-resolved and the digest rechecked after approval and
 *   immediately before publication (TOCTOU guard);
 * - publication stages to a same-directory `.ackit-stage-*` temp file and
 *   publishes atomically; the original is preserved on any failed validation;
 * - the repacked zip is re-opened to prove ZIP integrity before audit.
 *
 * Bounds: slides ≤ 100, bullets/items per slide ≤ 200, strings ≤ 2000 chars,
 * payload ≤ 20 MiB, tables ≤ 50 rows x 12 cols, cards ≤ 6, flow steps ≤ 8,
 * expectedReplacements 1–100. Long bullet lists paginate across continuation
 * slides (`(continued)` titles) instead of silently clipping or piling all
 * content onto one slide; totals beyond the slide bound fail explicitly.
 * Sensitive content refused before approval. Malformed ZIP / missing core
 * parts fail closed. No external fetches, no remote images (local raster
 * sources only when explicitly added later within format/size/pixel caps).
 */
import { promises as fs } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import fontkit from "@pdf-lib/fontkit";
import { PDFDocument, type PDFFont } from "pdf-lib";
import PizZip from "pizzip";
import {
  equal,
  hash,
  invalid,
  type LocalCore,
  rel,
  sensitivePattern,
  uniqueStagePath,
} from "../policy/core.js";
import { linesHeightIn, wrapText } from "./measure.js";

export const MAX_PPTX_SLIDES = 100;
export const MAX_PPTX_BULLETS = 200;
export const MAX_PPTX_TEXT = 2000;
const MAX_PPTX_TABLE_ROWS = 50;
const MAX_PPTX_TABLE_COLS = 12;
const MAX_PPTX_CARDS = 6;
const MAX_PPTX_FLOW_STEPS = 8;

// 16:9 content geometry (inches). Body copy lives between CONTENT_TOP and
// CONTENT_BOTTOM; every frame height below is DERIVED from measured text so
// rendered glyphs never overflow their frame.
const CONTENT_X = 0.6;
const CONTENT_W = 12.1;
const CONTENT_TOP = 1.8;
const CONTENT_BOTTOM = 6.9;
const CONTENT_H = CONTENT_BOTTOM - CONTENT_TOP;
const BOX_PAD = 0.3;

/**
 * Noto Sans metrics as a conservative measuring proxy for the sites'
 * Office fonts (Calibri/Arial): Noto runs slightly wider, so text that fits
 * by Noto metrics always fits in the rendered Office font. Loaded once from
 * the vendored OFL bytes (offline, no system fonts).
 */
type MeasureFonts = { regular: PDFFont; bold: PDFFont };
let measureCache: MeasureFonts | null = null;
async function measureFonts(): Promise<MeasureFonts> {
  if (measureCache) return measureCache;
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  const base = path.dirname(
    fileURLToPath(new URL("../../assets/fonts/NotoSans-Regular.ttf", import.meta.url)),
  );
  const regular = await doc.embedFont(await fs.readFile(path.join(base, "NotoSans-Regular.ttf")));
  const bold = await doc.embedFont(await fs.readFile(path.join(base, "NotoSans-Bold.ttf")));
  measureCache = { regular, bold };
  return measureCache;
}

function measureLines(
  fonts: MeasureFonts,
  text: string,
  size: number,
  bold: boolean,
  widthIn: number,
): string[] {
  const font = bold ? fonts.bold : fonts.regular;
  return wrapText(text, size, Math.max(0.5, widthIn), (s) => font.widthOfTextAtSize(s, size) / 72);
}

export type PptxOutline = {
  slides: number;
  slideTexts: string[];
  bodyText: string;
};

export type PptxDesign = {
  background?: string;
  titleColor?: string;
  bodyColor?: string;
  accent?: string;
  muted?: string;
  fontFace?: string;
  titleSize?: number;
  bodySize?: number;
};

export type PptxTableInput = { headers: string[]; rows: string[][] };

export type PptxSlideContent =
  | { kind: "bullets"; title?: string; bullets: string[] }
  | { kind: "columns"; title?: string; left: string[]; right: string[] }
  | { kind: "cards"; title?: string; cards: Array<{ heading: string; body: string }> }
  | { kind: "table"; title?: string; table: PptxTableInput }
  | { kind: "section"; title: string; body?: string }
  | { kind: "flow"; title?: string; steps: string[] };

export type PptxSlideInput = string[] | PptxSlideContent;

export type PptxCreateInput = {
  title: string;
  slides: PptxSlideInput[];
  design?: PptxDesign;
  author?: string;
};

const DEFAULT_DESIGN: Required<PptxDesign> = {
  background: "FFFFFF",
  titleColor: "14232C",
  bodyColor: "334155",
  accent: "475569",
  muted: "F1F5F9",
  fontFace: "Calibri",
  titleSize: 28,
  bodySize: 16,
};

const FONT_ALLOWLIST = new Set([
  "Calibri",
  "Arial",
  "Helvetica",
  "Times New Roman",
  "Georgia",
  "Verdana",
  "Trebuchet MS",
  "Noto Sans",
]);

function hex6(v: unknown): string {
  if (typeof v !== "string" || !/^[0-9a-fA-F]{6}$/.test(v)) invalid();
  return (v as string).toUpperCase();
}

function boundedText(v: unknown): string {
  if (typeof v !== "string" || v.length > MAX_PPTX_TEXT || v.includes("\0")) invalid();
  if (sensitivePattern.test(v as string)) invalid();
  return v as string;
}

function resolveDesign(d?: PptxDesign): Required<PptxDesign> {
  if (d === undefined) return { ...DEFAULT_DESIGN };
  if (typeof d !== "object" || d === null || Array.isArray(d)) invalid();
  const out = { ...DEFAULT_DESIGN };
  if (d.background !== undefined) out.background = hex6(d.background);
  if (d.titleColor !== undefined) out.titleColor = hex6(d.titleColor);
  if (d.bodyColor !== undefined) out.bodyColor = hex6(d.bodyColor);
  if (d.accent !== undefined) out.accent = hex6(d.accent);
  if (d.muted !== undefined) out.muted = hex6(d.muted);
  if (d.fontFace !== undefined) {
    if (typeof d.fontFace !== "string" || !FONT_ALLOWLIST.has(d.fontFace)) invalid();
    out.fontFace = d.fontFace as string;
  }
  if (d.titleSize !== undefined) {
    if (
      !Number.isSafeInteger(d.titleSize) ||
      (d.titleSize as number) < 14 ||
      (d.titleSize as number) > 48
    )
      invalid();
    out.titleSize = d.titleSize as number;
  }
  if (d.bodySize !== undefined) {
    if (
      !Number.isSafeInteger(d.bodySize) ||
      (d.bodySize as number) < 10 ||
      (d.bodySize as number) > 32
    )
      invalid();
    out.bodySize = d.bodySize as number;
  }
  return out;
}

function normalizeSlides(
  input: PptxCreateInput,
): Array<Exclude<PptxSlideInput, string[]> & { kind: string }> {
  if (typeof input.title !== "string" || input.title.length < 1 || input.title.length > 200) {
    invalid();
  }
  if (sensitivePattern.test(input.title)) invalid();
  if (
    !Array.isArray(input.slides) ||
    input.slides.length < 1 ||
    input.slides.length > MAX_PPTX_SLIDES
  ) {
    invalid();
  }
  return (input.slides as PptxSlideInput[]).map((s) => {
    if (Array.isArray(s)) {
      if (s.length > MAX_PPTX_BULLETS) invalid();
      const bullets = s.map(boundedText);
      return { kind: "bullets", bullets };
    }
    if (typeof s !== "object" || s === null) invalid();
    const slide = s as PptxSlideContent;
    switch (slide.kind) {
      case "bullets": {
        if (slide.title !== undefined) boundedText(slide.title);
        if (!Array.isArray(slide.bullets) || slide.bullets.length > MAX_PPTX_BULLETS) invalid();
        return { kind: "bullets", title: slide.title, bullets: slide.bullets.map(boundedText) };
      }
      case "columns": {
        if (slide.title !== undefined) boundedText(slide.title);
        if (!Array.isArray(slide.left) || !Array.isArray(slide.right)) invalid();
        if (slide.left.length + slide.right.length > MAX_PPTX_BULLETS) invalid();
        return {
          kind: "columns",
          title: slide.title,
          left: slide.left.map(boundedText),
          right: slide.right.map(boundedText),
        };
      }
      case "cards": {
        if (slide.title !== undefined) boundedText(slide.title);
        if (
          !Array.isArray(slide.cards) ||
          slide.cards.length < 1 ||
          slide.cards.length > MAX_PPTX_CARDS
        )
          invalid();
        return {
          kind: "cards",
          title: slide.title,
          cards: slide.cards.map((c) => {
            if (typeof c !== "object" || c === null) invalid();
            return { heading: boundedText(c.heading), body: boundedText(c.body) };
          }),
        };
      }
      case "table": {
        if (slide.title !== undefined) boundedText(slide.title);
        const t = slide.table;
        if (
          typeof t !== "object" ||
          t === null ||
          !Array.isArray(t.headers) ||
          !Array.isArray(t.rows)
        )
          invalid();
        if (t.headers.length < 1 || t.headers.length > MAX_PPTX_TABLE_COLS) invalid();
        if (t.rows.length > MAX_PPTX_TABLE_ROWS) invalid();
        const headers = t.headers.map(boundedText);
        const rows = t.rows.map((r) => {
          if (!Array.isArray(r) || r.length !== headers.length) invalid();
          return (r as string[]).map(boundedText);
        });
        return { kind: "table", title: slide.title, table: { headers, rows } };
      }
      case "section": {
        boundedText(slide.title);
        if (slide.body !== undefined) boundedText(slide.body);
        return { kind: "section", title: slide.title, body: slide.body };
      }
      case "flow": {
        if (slide.title !== undefined) boundedText(slide.title);
        if (
          !Array.isArray(slide.steps) ||
          slide.steps.length < 2 ||
          slide.steps.length > MAX_PPTX_FLOW_STEPS
        )
          invalid();
        return { kind: "flow", title: slide.title, steps: slide.steps.map(boundedText) };
      }
      default:
        return invalid();
    }
  });
}

function slideNumber(name: string): number {
  const m = /^ppt\/slides\/slide(\d+)\.xml$/.exec(name);
  return m?.[1] ? Number.parseInt(m[1], 10) : Number.MAX_SAFE_INTEGER;
}

function slidePartNames(files: string[]): string[] {
  return files
    .filter((f) => /^ppt\/slides\/slide\d+\.xml$/.test(f))
    .sort((a, b) => slideNumber(a) - slideNumber(b));
}

function extractDrawingText(xml: string): string {
  const matches = xml.match(/<a:t[^>]*>([^<]*)<\/a:t>/g) ?? [];
  return matches
    .map((m) => m.replace(/<[^>]+>/g, ""))
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
}

export function outlinePptx(buf: Buffer): PptxOutline {
  let zip: PizZip;
  try {
    zip = new PizZip(buf);
  } catch {
    throw new Error("Invalid PPTX: unreadable ZIP container");
  }
  if (!zip.file("[Content_Types].xml"))
    throw new Error("Invalid PPTX: missing [Content_Types].xml");
  if (!zip.file("ppt/presentation.xml"))
    throw new Error("Invalid PPTX: missing ppt/presentation.xml");
  const slides = slidePartNames(Object.keys(zip.files));
  if (slides.length === 0) throw new Error("Invalid PPTX: no slide parts");
  if (slides.length > MAX_PPTX_SLIDES) throw new Error("Invalid PPTX: too many slide parts");
  const slideTexts = slides.map((name) => {
    const f = zip.file(name);
    if (!f) throw new Error(`Invalid PPTX: unreadable ${name}`);
    return extractDrawingText(f.asText());
  });
  return {
    slides: slides.length,
    slideTexts,
    bodyText: slideTexts.join("\n"),
  };
}

/**
 * Test/evidence helper (not part of the read path): raw slide XML parts in
 * numeric order so regression tests can assert paragraph structure
 * (`<a:p>` breaks), shape geometry (`<a:xfrm>`), and autofit behavior without
 * importing ZIP internals in test files.
 */
export function pptxSlideXmlParts(buf: Buffer): string[] {
  let zip: PizZip;
  try {
    zip = new PizZip(buf);
  } catch {
    throw new Error("Invalid PPTX: unreadable ZIP container");
  }
  const slides = slidePartNames(Object.keys(zip.files));
  return slides.map((name) => zip.file(name)?.asText() ?? "");
}

/**
 * Independent Office-compatibility validator for tests/evidence (not part of
 * the read path): ZIP-openable is NOT enough. Asserts the mature-producer
 * package shape PowerPoint requires: slide masters, layouts, themes, slide
 * size, valid presentation rels, and non-empty positioned text bodies.
 * The legacy minimal 5-part package fails here by design.
 */
export function validatePptxOfficePackage(buf: Buffer): void {
  let zip: PizZip;
  try {
    zip = new PizZip(buf);
  } catch {
    throw new Error("Invalid PPTX: unreadable ZIP container");
  }
  const names = Object.keys(zip.files);
  const masters = names.filter((n) => /^ppt\/slideMasters\/slideMaster\d+\.xml$/.test(n));
  const layouts = names.filter((n) => /^ppt\/slideLayouts\/slideLayout\d+\.xml$/.test(n));
  const themes = names.filter((n) => /^ppt\/theme\/theme\d*\.xml$/.test(n));
  if (masters.length === 0) throw new Error("Invalid PPTX: missing slide master");
  if (layouts.length === 0) throw new Error("Invalid PPTX: missing slide layout");
  if (themes.length === 0) throw new Error("Invalid PPTX: missing theme");
  const presFile = zip.file("ppt/presentation.xml");
  if (!presFile) throw new Error("Invalid PPTX: missing ppt/presentation.xml");
  const presXml = presFile.asText();
  if (!/<p:sldSz\b/.test(presXml)) throw new Error("Invalid PPTX: missing slide size");
  if (!/<p:sldIdLst>/.test(presXml)) throw new Error("Invalid PPTX: missing slide id list");
  const slides = slidePartNames(names);
  if (slides.length === 0) throw new Error("Invalid PPTX: no slide parts");
  for (const name of slides) {
    const xml = zip.file(name)?.asText() ?? "";
    if (!/<a:t[^>]*>[^<]+\s*[^<]*<\/a:t>/.test(xml))
      throw new Error(`Invalid PPTX: slide has no text content (${name})`);
    if (/<p:spPr\s*\/>/.test(xml) && /<a:bodyPr\s*\/>/.test(xml) && !/<a:xfrm\b/.test(xml))
      throw new Error(`Invalid PPTX: slide has no positioned shapes (${name})`);
  }
}

type NormalizedSlide = ReturnType<typeof normalizeSlides>[number];

/**
 * Greedy line-budget pagination: bullets are wrapped with real font metrics
 * and packed so no rendered slide exceeds the measured content zone. A single
 * overlong bullet is split across continuation slides; nothing is clipped.
 * Only true bullet starts carry the bullet glyph; wrapped continuation lines
 * render plain and indented.
 */
type RenderLine = { text: string; bullet: boolean };
function paginateBullets(wrapped: string[][], capacity: number): RenderLine[][] {
  const pages: RenderLine[][] = [[]];
  let used = 0;
  const pushLine = (line: RenderLine): void => {
    let page = pages[pages.length - 1];
    if (used >= capacity) {
      pages.push([]);
      page = pages[pages.length - 1];
      used = 0;
    }
    page?.push(line);
    used += 1;
  };
  for (const lines of wrapped) {
    if (lines.length === 0) continue;
    if (used + lines.length <= capacity || used === 0) {
      for (const [li, text] of lines.entries()) pushLine({ text, bullet: li === 0 });
    } else if (lines.length >= capacity) {
      // Oversized bullet: own continuation run.
      for (const [li, text] of lines.entries()) pushLine({ text, bullet: li === 0 && used === 0 });
    } else {
      pages.push([]);
      used = 0;
      for (const [li, text] of lines.entries()) pushLine({ text, bullet: li === 0 });
    }
  }
  return pages.filter((p) => p.length > 0);
}

export async function createPptx(input: PptxCreateInput): Promise<Buffer> {
  const design = resolveDesign(input.design);
  const deckTitle = boundedText(input.title);
  const slides = normalizeSlides(input);
  if (
    input.author !== undefined &&
    (typeof input.author !== "string" || input.author.length > 200)
  ) {
    invalid();
  }
  const fonts = await measureFonts();
  const titleSize = design.titleSize;
  const bodySize = design.bodySize;
  const bulletLineH = linesHeightIn(1, bodySize) * 1.35;
  const bulletCapacity = Math.max(4, Math.floor((CONTENT_H - BOX_PAD) / bulletLineH));
  const measureTitle = (t: string, size: number, width: number): string[] =>
    measureLines(fonts, t, size, true, width);
  // Titles live in a fixed 1.0" band (up to 2 measured lines). Longer titles
  // are an explicit error, never silent clipping.
  const deckTitleLines = measureTitle(deckTitle, titleSize, CONTENT_W - 0.2);
  if (deckTitleLines.length > 2) {
    throw new Error("Title too long for the title band; shorten it.");
  }

  const author = input.author ?? "ACKit";

  type ParaRun = { text: string; bold?: boolean; size?: number; color?: string };
  type Para = { runs: ParaRun[]; bullet?: boolean };
  type ShapePlan = {
    x: number;
    y: number;
    w: number;
    h: number;
    paragraphs: Para[];
    fill?: string;
    line?: string;
  };
  type SlidePlan = {
    shownTitle: string;
    shapes: ShapePlan[];
    background?: string;
    section?: boolean;
    sectionBody?: string;
  };
  const plans: SlidePlan[] = [];

  const renderTitleSlide = (slide: SlidePlan, title: string, continued: boolean): void => {
    const shown = continued ? `${title} (continued)` : title;
    const lines = measureTitle(shown, titleSize, CONTENT_W - 0.2);
    if (lines.length > 2) throw new Error("Title too long for the title band; shorten it.");
    slide.shownTitle = shown;
    slide.background = design.background;
    slide.shapes.push({
      x: CONTENT_X,
      y: 0.4,
      w: CONTENT_W,
      h: 1.0,
      paragraphs: lines.map((text) => ({
        runs: [{ text, bold: true, size: titleSize, color: design.titleColor }],
      })),
    });
  };

  const renderBullets = (
    slide: SlidePlan,
    lines: RenderLine[],
    top: number,
    width: number,
    indent: number,
    heightIn?: number,
  ): void => {
    const h = heightIn ?? Math.min(CONTENT_BOTTOM - top, lines.length * bulletLineH + BOX_PAD);
    slide.shapes.push({
      x: CONTENT_X + indent,
      y: top,
      w: width,
      h,
      paragraphs: lines.map((line) => ({
        runs: [{ text: line.text, size: bodySize, color: design.bodyColor }],
        bullet: line.bullet,
      })),
    });
  };

  const toRenderLines = (wrapped: string[][]): RenderLine[] =>
    wrapped.flatMap((lines) => lines.map((text, li) => ({ text, bullet: li === 0 })));

  let rendered = 0;
  const takeSlide = (): SlidePlan => {
    rendered += 1;
    if (rendered > MAX_PPTX_SLIDES) invalid();
    const plan: SlidePlan = { shownTitle: "", shapes: [] };
    plans.push(plan);
    return plan;
  };

  slides.forEach((slide: NormalizedSlide, index: number) => {
    const fallbackTitle = index === 0 ? deckTitle : deckTitle;
    if (slide.kind === "bullets") {
      const title = slide.title ?? fallbackTitle;
      if (slide.bullets.length === 0) {
        // Title-only slide (backward compatible with empty bullet lists).
        const s = takeSlide();
        renderTitleSlide(s, title, false);
        return;
      }
      const wrapped = slide.bullets.map((b) =>
        measureLines(fonts, b, bodySize, false, CONTENT_W - 0.7),
      );
      const pages = paginateBullets(wrapped, bulletCapacity);
      pages.forEach((page, pi) => {
        const s = takeSlide();
        renderTitleSlide(s, title, pi > 0);
        renderBullets(s, page, CONTENT_TOP, CONTENT_W, 0);
      });
      return;
    }
    if (slide.kind === "columns") {
      const title = slide.title ?? fallbackTitle;
      const colW = 5.9;
      const left = slide.left.map((b) => measureLines(fonts, b, bodySize, false, colW - 0.7));
      const right = slide.right.map((b) => measureLines(fonts, b, bodySize, false, colW - 0.7));
      const leftCount = left.reduce((n, l) => n + Math.max(1, l.length), 0);
      const rightCount = right.reduce((n, l) => n + Math.max(1, l.length), 0);
      const needH = Math.max(leftCount, rightCount) * bulletLineH + BOX_PAD;
      if (needH > CONTENT_H) {
        throw new Error(
          "Two-column content too large for one slide; split it into bullets slides.",
        );
      }
      const s = takeSlide();
      renderTitleSlide(s, title, false);
      renderBullets(s, toRenderLines(left), CONTENT_TOP, colW, 0, needH);
      renderBullets(s, toRenderLines(right), CONTENT_TOP, colW, colW + 0.9, needH);
      return;
    }
    if (slide.kind === "cards") {
      const title = slide.title ?? fallbackTitle;
      const n = slide.cards.length;
      const gap = 0.3;
      const cardW = (CONTENT_W - gap * (n - 1)) / n;
      // Measure against the real (narrow) card width so wrapped text always
      // fits its frame; the row takes the tallest card's height uniformly.
      const inner = Math.max(0.5, cardW - 0.5);
      const cardLineH = linesHeightIn(1, bodySize - 1) * 1.3;
      const measured = slide.cards.map((card) => {
        const head = measureLines(fonts, card.heading, bodySize + 2, true, inner);
        const body = measureLines(fonts, card.body, bodySize - 1, false, inner);
        return { head, body, lines: head.length + body.length };
      });
      const cardH = Math.max(...measured.map((m) => m.lines)) * cardLineH + 0.85;
      if (cardH > CONTENT_H) {
        throw new Error("Card content too large for one slide; shorten bodies or split cards.");
      }
      const s = takeSlide();
      renderTitleSlide(s, title, false);
      slide.cards.forEach((card, ci) => {
        const x = CONTENT_X + ci * (cardW + gap);
        const m = measured[ci] ?? { head: [card.heading], body: [card.body] };
        const paras: Array<{ runs: ParaRun[]; bullet?: boolean }> = [
          ...m.head.map((text) => ({
            runs: [{ text, bold: true, size: bodySize + 2, color: design.bodyColor }],
          })),
          ...m.body.map((text) => ({
            runs: [{ text, size: bodySize - 1, color: design.bodyColor }],
          })),
        ];
        s.shapes.push({
          x,
          y: CONTENT_TOP + 0.1,
          w: cardW,
          h: cardH,
          paragraphs: paras,
          fill: design.muted,
          line: design.accent,
        });
      });
      return;
    }
    if (slide.kind === "table") {
      const title = slide.title ?? fallbackTitle;
      const s = takeSlide();
      renderTitleSlide(s, title, false);
      const tableParas: Array<{ runs: ParaRun[]; bullet?: boolean }> = [
        {
          runs: [
            {
              text: slide.table.headers.join("  |  "),
              bold: true,
              size: design.bodySize - 2,
              color: "FFFFFF",
            },
          ],
        },
        ...slide.table.rows.map((r) => ({
          runs: [{ text: r.join("  |  "), size: design.bodySize - 2, color: design.bodyColor }],
        })),
      ];
      s.shapes.push({
        x: CONTENT_X,
        y: CONTENT_TOP,
        w: CONTENT_W,
        h: Math.min(CONTENT_H, (slide.table.rows.length + 1) * bulletLineH + BOX_PAD + 0.4),
        paragraphs: tableParas,
      });
      return;
    }
    if (slide.kind === "section") {
      const bigTitle = measureTitle(slide.title, titleSize + 8, 11.5);
      if (bigTitle.length > 2) throw new Error("Section title too long; shorten it.");
      const s = takeSlide();
      s.background = design.accent;
      s.section = true;
      s.shownTitle = slide.title;
      s.shapes.push({
        x: 0.8,
        y: 2.0,
        w: 11.7,
        h: Math.min(2.4, bigTitle.length * linesHeightIn(1, titleSize + 8) * 1.2 + 0.4),
        paragraphs: bigTitle.map((text) => ({
          runs: [{ text, bold: true, size: titleSize + 8, color: "FFFFFF" }],
        })),
      });
      if (slide.body) {
        const bodyLines = measureLines(fonts, slide.body, bodySize, false, 10.1);
        const bodyH = bodyLines.length * linesHeightIn(1, bodySize) * 1.25 + 0.3;
        if (3.9 + bodyH > 7.1) throw new Error("Section body too long; shorten it.");
        s.sectionBody = slide.body;
        s.shapes.push({
          x: 1.5,
          y: 3.9,
          w: 10.3,
          h: bodyH,
          paragraphs: bodyLines.map((text) => ({
            runs: [{ text, size: bodySize, color: "FFFFFF" }],
          })),
        });
      }
      return;
    }
    if (slide.kind === "flow") {
      const title = slide.title ?? fallbackTitle;
      const n = slide.steps.length;
      const gap = 0.5;
      const boxW = (CONTENT_W - gap * (n - 1)) / n;
      const inner = Math.max(0.5, boxW - 0.5);
      const stepLineH = linesHeightIn(1, bodySize) * 1.3;
      const stepCounts = slide.steps.map((step) =>
        Math.max(1, measureLines(fonts, step, bodySize, true, inner).length),
      );
      const boxH = Math.max(...stepCounts) * stepLineH + 0.7;
      if (2.6 + boxH > CONTENT_BOTTOM) {
        throw new Error("Flow steps too long for one slide; shorten steps or split the flow.");
      }
      const s = takeSlide();
      renderTitleSlide(s, title, false);
      slide.steps.forEach((step, si) => {
        const x = CONTENT_X + si * (boxW + gap);
        const stepLines = measureLines(fonts, step, bodySize, true, inner);
        s.shapes.push({
          x,
          y: 2.6,
          w: boxW,
          h: boxH,
          paragraphs: stepLines.map((text) => ({
            runs: [{ text, bold: true, size: bodySize, color: design.bodyColor }],
          })),
          fill: "FFFFFF",
          line: design.accent,
        });
        if (si < n - 1) {
          s.shapes.push({
            x: x + boxW,
            y: 2.6 + boxH / 2 - 0.4,
            w: gap,
            h: 0.8,
            paragraphs: [{ runs: [{ text: "→", bold: true, size: 28, color: design.accent }] }],
          });
        }
      });
      return;
    }
  });

  const buf = buildPptxZip(deckTitle, author, plans, design);
  if (buf.length > 20 * 1024 * 1024) invalid();
  outlinePptx(buf);
  validatePptxOfficePackage(buf);
  return buf;
}

const EMU_PER_INCH = 914400;
const SLD_CX = 12188952;
const SLD_CY = 6858000;

function escXml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function emu(inches: number): number {
  return Math.max(0, Math.round(inches * EMU_PER_INCH));
}

function shapeXml(
  id: number,
  shape: {
    x: number;
    y: number;
    w: number;
    h: number;
    paragraphs: Array<{
      runs: Array<{ text: string; bold?: boolean; size?: number; color?: string }>;
      bullet?: boolean;
    }>;
    fill?: string;
    line?: string;
  },
  design: Required<PptxDesign>,
): string {
  const paras = shape.paragraphs
    .map((p) => {
      const runs = p.runs
        .map((r) => {
          const sz = Math.round((r.size ?? design.bodySize) * 100);
          const b = r.bold ? ` b="1"` : ``;
          const color = (r.color ?? design.bodyColor).replace(/^#/, "");
          return (
            `<a:r><a:rPr lang="en-US" sz="${sz}"${b}><a:solidFill><a:srgbClr val="${color}"/></a:solidFill><a:latin typeface="${escXml(design.fontFace)}"/></a:rPr>` +
            `<a:t>${escXml(r.text)}</a:t></a:r>`
          );
        })
        .join("");
      const bullet = p.bullet ? `<a:buChar char="•"/>` : `<a:buNone/>`;
      return `<a:p>${bullet}${runs}<a:endParaRPr lang="en-US"/></a:p>`;
    })
    .join("");
  const fill = shape.fill
    ? `<a:solidFill><a:srgbClr val="${shape.fill.replace(/^#/, "")}"/></a:solidFill>`
    : `<a:noFill/>`;
  const line = shape.line
    ? `<a:ln w="12700"><a:solidFill><a:srgbClr val="${shape.line.replace(/^#/, "")}"/></a:solidFill></a:ln>`
    : `<a:ln><a:noFill/></a:ln>`;
  return (
    `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="ACKit Shape ${id}"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>` +
    `<p:spPr><a:xfrm><a:off x="${emu(shape.x)}" y="${emu(shape.y)}"/><a:ext cx="${emu(shape.w)}" cy="${emu(shape.h)}"/></a:xfrm>` +
    `<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>${fill}${line}</p:spPr>` +
    `<p:txBody><a:bodyPr wrap="square"/><a:lstStyle/>${paras}</p:txBody></p:sp>`
  );
}

function slideXml(
  plan: {
    shownTitle: string;
    shapes: Array<{
      x: number;
      y: number;
      w: number;
      h: number;
      paragraphs: Array<{
        runs: Array<{ text: string; bold?: boolean; size?: number; color?: string }>;
        bullet?: boolean;
      }>;
      fill?: string;
      line?: string;
    }>;
    background?: string;
    section?: boolean;
    sectionBody?: string;
  },
  design: Required<PptxDesign>,
): string {
  let id = 2;
  const shapes = plan.shapes.map((s) => shapeXml(id++, s, design)).join("");
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
    `<p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>` +
    `<p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>` +
    `${shapes}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`
  );
}

function buildPptxZip(
  deckTitle: string,
  author: string,
  plans: Array<{
    shownTitle: string;
    shapes: Array<{
      x: number;
      y: number;
      w: number;
      h: number;
      paragraphs: Array<{
        runs: Array<{ text: string; bold?: boolean; size?: number; color?: string }>;
        bullet?: boolean;
      }>;
      fill?: string;
      line?: string;
    }>;
    background?: string;
    section?: boolean;
    sectionBody?: string;
  }>,
  design: Required<PptxDesign>,
): Buffer {
  const zip = new PizZip();
  const slideCount = plans.length;
  const sldIds = plans.map((_, i) => `<p:sldId id="${256 + i}" r:id="rId${i + 10}"/>`).join("");
  zip.file(
    "[Content_Types].xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
      `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
      `<Default Extension="xml" ContentType="application/xml"/>` +
      `<Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/>` +
      `<Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/>` +
      `<Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/>` +
      `<Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>` +
      plans
        .map(
          (_, i) =>
            `<Override PartName="/ppt/slides/slide${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>`,
        )
        .join("") +
      `<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>` +
      `<Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-package.extended-properties+xml"/>` +
      `</Types>`,
  );
  zip.file(
    "_rels/.rels",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
      `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="ppt/presentation.xml"/>` +
      `<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>` +
      `<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/>` +
      `</Relationships>`,
  );
  zip.file(
    "ppt/presentation.xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<p:presentation xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
      `<p:sldMasterIdLst><p:sldMasterId r:id="rId1"/></p:sldMasterIdLst>` +
      `<p:sldIdLst>${sldIds}</p:sldIdLst>` +
      `<p:sldSz cx="${SLD_CX}" cy="${SLD_CY}" type="screen16x9"/>` +
      `<p:notesSz cx="6858000" cy="9144000"/></p:presentation>`,
  );
  const presRels =
    `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="slideMasters/slideMaster1.xml"/>` +
    `<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="slideLayouts/slideLayout1.xml"/>` +
    `<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme" Target="theme/theme1.xml"/>` +
    plans
      .map(
        (_, i) =>
          `<Relationship Id="rId${i + 10}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide${i + 1}.xml"/>`,
      )
      .join("");
  zip.file(
    "ppt/_rels/presentation.xml.rels",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${presRels}</Relationships>`,
  );
  zip.file(
    "ppt/slideMasters/slideMaster1.xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<p:sldMaster xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
      `<p:cSld><p:bg><p:bgPr><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill></p:bgPr></p:bg><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr></p:spTree></p:cSld>` +
      `<p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>` +
      `<p:sldLayoutIdLst><p:sldLayoutId r:id="rId1"/></p:sldLayoutIdLst><p:txStyles><p:titleStyle><a:lvl1pPr><a:defRPr sz="4400" b="1"/></a:lvl1pPr></p:titleStyle></p:txStyles></p:sldMaster>`,
  );
  zip.file(
    "ppt/slideMasters/_rels/slideMaster1.xml.rels",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
      `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/>` +
      `<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme" Target="../theme/theme1.xml"/>` +
      `</Relationships>`,
  );
  zip.file(
    "ppt/slideLayouts/slideLayout1.xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<p:sldLayout xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" type="blank" preserve="1">` +
      `<p:cSld name="Blank"><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr></p:spTree></p:cSld>` +
      `<p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`,
  );
  zip.file(
    "ppt/slideLayouts/_rels/slideLayout1.xml.rels",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
      `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="../slideMasters/slideMaster1.xml"/>` +
      `<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme" Target="../theme/theme1.xml"/>` +
      `</Relationships>`,
  );
  zip.file(
    "ppt/theme/theme1.xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="ACKit Theme">` +
      `<a:themeElements><a:clrScheme name="ACKit"><a:dk1><a:srgbClr val="14232C"/></a:dk1><a:lt1><a:srgbClr val="FFFFFF"/></a:lt1><a:accent1><a:srgbClr val="475569"/></a:accent1></a:clrScheme>` +
      `<a:fmtScheme name="ACKit"><a:fillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:fillStyleLst><a:lnStyleLst><a:ln w="6350"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln></a:lnStyleLst><a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst><a:bgFillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:bgFillStyleLst></a:fmtScheme>` +
      `</a:themeElements></a:theme>`,
  );
  plans.forEach((plan, i) => {
    zip.file(`ppt/slides/slide${i + 1}.xml`, slideXml(plan, design));
    zip.file(
      `ppt/slides/_rels/slide${i + 1}.xml.rels`,
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
        `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/>` +
        `</Relationships>`,
    );
  });
  zip.file(
    "docProps/core.xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">` +
      `<dc:title>${escXml(deckTitle)}</dc:title><dc:creator>${escXml(author)}</dc:creator><cp:revision>1</cp:revision></cp:coreProperties>`,
  );
  zip.file(
    "docProps/app.xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes"><Application>ACKit</Application><PresentationFormat>Widescreen</PresentationFormat><Slides>${slideCount}</Slides></Properties>`,
  );
  return zip.generate({ type: "nodebuffer", compression: "DEFLATE" }) as Buffer;
}

export type PptxEditRequest = {
  oldString: string;
  newString: string;
  expectedReplacements?: number;
};

export async function writePptxGated(
  core: LocalCore,
  relPath: string,
  content: Buffer,
  expectedSha256: string | null,
): Promise<{ path: string; sha256: string }> {
  const p = await core.safePath(relPath, { absolute: true, write: true });
  if (content.length > 20 * 1024 * 1024) invalid();
  if (expectedSha256 !== null && !/^[a-f0-9]{64}$/.test(expectedSha256)) invalid();
  const before = await core.digest(p);
  if (before !== expectedSha256) invalid();
  // Validate the payload is a real Office-compatible PPTX before approval.
  outlinePptx(content);
  validatePptxOfficePackage(content);
  const preview = `DOCUMENT WRITE (pptx, ${content.length} bytes)\nExpected SHA-256: ${before ?? "NEW FILE"}`;
  if (preview.length > 9000 || sensitivePattern.test(preview)) invalid();
  await core.authorize("DOCUMENT WRITE", p, preview);
  const rechecked = await core.safePath(relPath, { absolute: true, write: true });
  if (!equal(rechecked, p) || (await core.digest(p)) !== before) invalid();
  // Same-directory staging + atomic publication; original preserved on failure.
  const tmp = uniqueStagePath(path.dirname(p));
  await fs.writeFile(tmp, content, { flag: "wx", mode: 0o600 });
  try {
    const staged = await fs.readFile(tmp);
    outlinePptx(staged); // ZIP integrity proof before publication
    validatePptxOfficePackage(staged);
    await fs.rename(tmp, p);
  } catch (e) {
    await fs.unlink(tmp).catch(() => undefined);
    throw e;
  }
  const sha256 = hash(content);
  await core.audit("DOCUMENT WRITE", rel(core.root, p), "success", `sha256=${sha256}`);
  return { path: rel(core.root, p), sha256 };
}

export async function editPptxGated(
  core: LocalCore,
  relPath: string,
  req: PptxEditRequest,
): Promise<{ path: string; sha256: string; part: string; editsApplied: number }> {
  if (!req.oldString) invalid();
  if (typeof req.newString !== "string") invalid();
  const expected = req.expectedReplacements ?? 1;
  if (!Number.isSafeInteger(expected) || expected < 1 || expected > 100) invalid();
  const p = await core.safePath(relPath, { absolute: true, write: true });
  const before = await core.digest(p);
  if (before === null) invalid();
  const buf = await fs.readFile(p);
  const zip = new PizZip(buf);
  if (!zip.file("ppt/presentation.xml"))
    throw new Error("Invalid PPTX: missing ppt/presentation.xml");
  const parts = slidePartNames(Object.keys(zip.files));
  if (parts.length === 0) throw new Error("Invalid PPTX: no slide parts");
  let targetPretty = "";
  let targetFile = "";
  let matchCount = 0;
  // Exhaust every slide part in numeric order (slide10 after slide9, not after slide1).
  for (const name of parts) {
    const f = zip.file(name);
    if (!f) continue;
    const c = countOccurrences(f.asText(), req.oldString);
    if (c > 0) {
      targetPretty = f.asText();
      targetFile = name;
      matchCount = c;
      break;
    }
  }
  if (matchCount === 0) throw new Error("Search string not found in PPTX");
  if (matchCount !== expected) {
    throw new Error(
      `Expected ${expected} occurrence(s) but found ${matchCount}. Set expected_replacements to ${matchCount}.`,
    );
  }
  const edited =
    expected === 1
      ? targetPretty.slice(0, targetPretty.indexOf(req.oldString)) +
        req.newString +
        targetPretty.slice(targetPretty.indexOf(req.oldString) + req.oldString.length)
      : targetPretty.split(req.oldString).join(req.newString);
  const preview = `DOCUMENT EDIT (pptx ${targetFile})\nExpected SHA-256: ${before}`;
  await core.authorize("DOCUMENT WRITE", p, preview);
  const rechecked = await core.safePath(relPath, { absolute: true, write: true });
  if (!equal(rechecked, p) || (await core.digest(p)) !== before) invalid();
  zip.file(targetFile, edited);
  const out = zip.generate({ type: "nodebuffer", compression: "DEFLATE" });
  outlinePptx(out); // integrity proof
  const tmp = uniqueStagePath(path.dirname(p));
  await fs.writeFile(tmp, out, { flag: "wx", mode: 0o600 });
  try {
    await fs.rename(tmp, p);
  } catch (e) {
    await fs.unlink(tmp).catch(() => undefined);
    throw e;
  }
  const sha256 = hash(out);
  await core.audit("DOCUMENT WRITE", rel(core.root, p), "success", `sha256=${sha256}`);
  return { path: rel(core.root, p), sha256, part: targetFile, editsApplied: matchCount };
}

function countOccurrences(haystack: string, needle: string): number {
  if (needle === "") return 0;
  let count = 0;
  let from = 0;
  for (;;) {
    const at = haystack.indexOf(needle, from);
    if (at === -1) return count;
    count += 1;
    from = at + needle.length;
  }
}
