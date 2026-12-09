/**
 * Permission-gated PDF handler (offline, no browser).
 *
 * Creation uses `pdf-lib` + vendored Noto Sans (regular/bold, Turkish-complete,
 * SIL OFL 1.1 under `assets/fonts/`) embedded via `@pdf-lib/fontkit`
 * (self-contained, no Chromium download, no network, no system-font
 * dependency). Parsing uses `unpdf` (PDF.js-based, offline). A renderer
 * network guard refuses http(s)/remote/JS content before creation and verifies
 * the output parses with the expected page count. No user/customer data;
 * fictional fixtures only.
 *
 * Layout engine: A4, measure-based wrapping (no `slice` data loss),
 * title/heading/body hierarchy, bullets, tables with header fills and page
 * splits, header/footer bands with page numbers, real metadata (title from
 * the document head, producer, page count). The plain-text `lines` API stays
 * compatible: `# ` = title, `## ` = heading, `- `/`• ` = bullet,
 * `| a | b |` = table row, everything else = body paragraph.
 */
import { promises as fs } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import fontkit from "@pdf-lib/fontkit";
import { PDFDocument, type PDFFont, rgb } from "pdf-lib";
import {
  equal,
  hash,
  invalid,
  type LocalCore,
  PolicyFault,
  rel,
  uniqueStagePath,
} from "../policy/core.js";
import { wrapText } from "./measure.js";

const REMOTE_RE = /https?:\/\/|ftp:\/\/|www\.|\.js\b|javascript:/i;

export function assertLocalOnlyText(lines: string[]): void {
  for (const line of lines) {
    if (REMOTE_RE.test(line)) invalid();
  }
}

export type PdfDesign = {
  title?: string;
  author?: string;
  accent?: string;
  muted?: string;
  ink?: string;
};

const PAGE_W = 595;
const PAGE_H = 842;
const MARGIN = 50;
const CONTENT_W = PAGE_W - MARGIN * 2;
const HEADER_H = 44;
const FOOTER_H = 36;
const BODY_TOP = PAGE_H - MARGIN - HEADER_H;
const BODY_BOTTOM = MARGIN + FOOTER_H;

function hexRgb(hex: string): { r: number; g: number; b: number } {
  const v = hex.replace(/^#/, "");
  if (!/^[0-9a-fA-F]{6}$/.test(v)) invalid();
  return {
    r: Number.parseInt(v.slice(0, 2), 16) / 255,
    g: Number.parseInt(v.slice(2, 4), 16) / 255,
    b: Number.parseInt(v.slice(4, 6), 16) / 255,
  };
}

async function loadFonts(doc: PDFDocument): Promise<{ regular: PDFFont; bold: PDFFont }> {
  doc.registerFontkit(fontkit);
  const base = path.dirname(
    fileURLToPath(new URL("../../assets/fonts/NotoSans-Regular.ttf", import.meta.url)),
  );
  const regularBytes = await fs.readFile(path.join(base, "NotoSans-Regular.ttf"));
  const boldBytes = await fs.readFile(path.join(base, "NotoSans-Bold.ttf"));
  const regular = await doc.embedFont(regularBytes);
  const bold = await doc.embedFont(boldBytes);
  return { regular, bold };
}

type CoverageFont = { hasGlyphForCodePoint(codePoint: number): boolean };

let coverageFonts: { regular: CoverageFont; bold: CoverageFont } | null = null;

/**
 * Fail-closed glyph coverage (root cause of the `→`-as-NUL defect): the
 * vendored Noto subset has no arrow glyphs (U+2190–U+2194 map to `.notdef`,
 * whose ToUnicode entry decodes as U+0000). pdf-lib renders such characters
 * silently, so without this gate a write succeeds and the read returns NUL.
 * Every codepoint must exist in BOTH embedded faces (body + headings);
 * otherwise creation is refused with `PDF_UNSUPPORTED_GLYPH` instead of
 * producing a lossy file. Covered Unicode (Turkish, `•…«»€` etc.) is
 * unaffected; extraction stays byte-faithful and never invents characters.
 */
async function assertPdfFontCoverage(texts: string[]): Promise<void> {
  if (coverageFonts === null) {
    const base = path.dirname(
      fileURLToPath(new URL("../../assets/fonts/NotoSans-Regular.ttf", import.meta.url)),
    );
    const [regularBytes, boldBytes] = await Promise.all([
      fs.readFile(path.join(base, "NotoSans-Regular.ttf")),
      fs.readFile(path.join(base, "NotoSans-Bold.ttf")),
    ]);
    coverageFonts = {
      regular: fontkit.create(Buffer.from(regularBytes)) as CoverageFont,
      bold: fontkit.create(Buffer.from(boldBytes)) as CoverageFont,
    };
  }
  for (const text of texts) {
    for (const ch of text) {
      const cp = ch.codePointAt(0) ?? 0;
      if (
        !coverageFonts.regular.hasGlyphForCodePoint(cp) ||
        !coverageFonts.bold.hasGlyphForCodePoint(cp)
      ) {
        throw new PolicyFault("PDF_UNSUPPORTED_GLYPH");
      }
    }
  }
}

type Block =
  | { kind: "title"; text: string }
  | { kind: "heading"; text: string }
  | { kind: "bullet"; text: string }
  | { kind: "body"; text: string }
  | { kind: "table"; rows: string[][] };

function parseBlocks(lines: string[]): Block[] {
  const blocks: Block[] = [];
  let table: string[][] | null = null;
  const flushTable = (): void => {
    if (table && table.length > 0) blocks.push({ kind: "table", rows: table });
    table = null;
  };
  for (const raw of lines) {
    const line = raw.replace(/\s+$/, "");
    if (/^\|.*\|$/.test(line.trim())) {
      const cells = line
        .trim()
        .slice(1, -1)
        .split("|")
        .map((c) => c.trim());
      if (!table) table = [];
      table.push(cells);
      continue;
    }
    flushTable();
    const trimmed = line.trim();
    if (trimmed === "" || trimmed === "---") {
      blocks.push({ kind: "body", text: "" });
      continue;
    }
    if (trimmed.startsWith("# ")) {
      blocks.push({ kind: "title", text: trimmed.slice(2).trim() });
      continue;
    }
    if (trimmed.startsWith("## ")) {
      blocks.push({ kind: "heading", text: trimmed.slice(3).trim() });
      continue;
    }
    if (trimmed.startsWith("- ") || trimmed.startsWith("• ")) {
      blocks.push({ kind: "bullet", text: trimmed.slice(2).trim() });
      continue;
    }
    blocks.push({ kind: "body", text: line });
  }
  flushTable();
  return blocks;
}

function wrapLine(text: string, font: PDFFont, size: number, maxWidth: number): string[] {
  return wrapText(text, size, maxWidth, (s) => font.widthOfTextAtSize(s, size));
}

export async function createPdfGated(
  core: LocalCore,
  relPath: string,
  lines: string[],
  expectedSha256: string | null,
  options?: PdfDesign,
): Promise<{ path: string; sha256: string; pages: number }> {
  const p = await core.safePath(relPath, { absolute: true, write: true });
  if (!/\.pdf$/i.test(p)) invalid();
  if (expectedSha256 !== null && !/^[a-f0-9]{64}$/.test(expectedSha256)) invalid();
  if (!Array.isArray(lines) || lines.length < 1 || lines.length > 500) invalid();
  for (const line of lines) {
    if (typeof line !== "string" || line.length > 2000 || line.includes("\0")) invalid();
  }
  assertLocalOnlyText(lines);
  const design: Required<PdfDesign> = {
    title: "",
    author: "ACKit",
    accent: "176D67",
    muted: "F4F7F8",
    ink: "14232C",
  };
  if (options !== undefined) {
    if (typeof options !== "object" || options === null || Array.isArray(options)) invalid();
    const o = options as PdfDesign;
    if (o.title !== undefined) {
      if (typeof o.title !== "string" || o.title.length > 200) invalid();
      design.title = o.title;
    }
    if (o.author !== undefined) {
      if (typeof o.author !== "string" || o.author.length > 200) invalid();
      design.author = o.author;
    }
    for (const key of ["accent", "muted", "ink"] as const) {
      if (o[key] !== undefined) hexRgb(o[key] as string);
    }
    if (o.accent !== undefined)
      design.accent = (o.accent as string).replace(/^#/, "").toUpperCase();
    if (o.muted !== undefined) design.muted = (o.muted as string).replace(/^#/, "").toUpperCase();
    if (o.ink !== undefined) design.ink = (o.ink as string).replace(/^#/, "").toUpperCase();
  }
  await assertPdfFontCoverage([...lines, design.title, design.author]);
  const before = await core.digest(p);
  if (before !== expectedSha256) invalid();
  const doc = await PDFDocument.create();
  const headLine = lines.find((l) => l.trim() !== "") ?? "ACKit document";
  const metaTitle = design.title !== "" ? design.title : headLine.slice(0, 200);
  doc.setTitle(metaTitle);
  doc.setAuthor(design.author);
  doc.setProducer("ACKit local-tools");
  const { regular, bold } = await loadFonts(doc);
  const accent = hexRgb(design.accent);
  const ink = hexRgb(design.ink);
  const muted = hexRgb(design.muted);

  const blocks = parseBlocks(lines);
  let page = doc.addPage([PAGE_W, PAGE_H]);
  let pages = 1;
  let y = BODY_TOP;

  const fitHeader = (title: string): string => {
    const maxW = CONTENT_W;
    if (bold.widthOfTextAtSize(title, 11) <= maxW) return title;
    const ell = "…";
    let lo = 0;
    let hi = title.length;
    while (lo < hi) {
      const mid = Math.floor((lo + hi) / 2);
      const cand = `${title.slice(0, Math.max(0, mid))}${ell}`;
      if (bold.widthOfTextAtSize(cand, 11) <= maxW) lo = mid + 1;
      else hi = mid;
    }
    const cut = Math.max(0, lo - 1);
    return `${title.slice(0, cut)}${ell}`;
  };

  const drawChrome = (pageNum: number, totalGuess: string): void => {
    page.drawRectangle({
      x: 0,
      y: PAGE_H - 34,
      width: PAGE_W,
      height: 34,
      color: rgb(accent.r, accent.g, accent.b),
    });
    page.drawText(fitHeader(metaTitle), {
      x: MARGIN,
      y: PAGE_H - 24,
      size: 11,
      font: bold,
      color: rgb(1, 1, 1),
    });
    page.drawText(`Page ${pageNum} of ${totalGuess}`, {
      x: PAGE_W - MARGIN - 90,
      y: MARGIN - 8,
      size: 9,
      font: regular,
      color: rgb(ink.r, ink.g, ink.b),
    });
    page.drawText("ACKit", {
      x: MARGIN,
      y: MARGIN - 8,
      size: 9,
      font: regular,
      color: rgb(ink.r, ink.g, ink.b),
    });
  };

  const newPage = (): void => {
    page = doc.addPage([PAGE_W, PAGE_H]);
    pages += 1;
    y = BODY_TOP;
  };

  const ensure = (needed: number): void => {
    if (y - needed < BODY_BOTTOM) newPage();
  };

  const drawWrapped = (
    text: string,
    font: PDFFont,
    size: number,
    indent: number,
    gapAfter: number,
  ): void => {
    const wrapped = wrapLine(text, font, size, CONTENT_W - indent);
    const lineH = size + 5;
    for (const wline of wrapped) {
      ensure(lineH);
      if (wline !== "") {
        page.drawText(wline, {
          x: MARGIN + indent,
          y: y - size,
          size,
          font,
          color: rgb(ink.r, ink.g, ink.b),
        });
      }
      y -= lineH;
    }
    y -= gapAfter;
  };

  for (const block of blocks) {
    if (block.kind === "title") {
      ensure(46);
      const wrapped = wrapLine(block.text, bold, 26, CONTENT_W);
      for (const wline of wrapped) {
        ensure(32);
        page.drawText(wline, {
          x: MARGIN,
          y: y - 26,
          size: 26,
          font: bold,
          color: rgb(ink.r, ink.g, ink.b),
        });
        y -= 32;
      }
      page.drawRectangle({
        x: MARGIN,
        y: y - 4,
        width: 90,
        height: 3,
        color: rgb(accent.r, accent.g, accent.b),
      });
      y -= 16;
      continue;
    }
    if (block.kind === "heading") {
      ensure(30);
      y -= 6;
      const wrapped = wrapLine(block.text, bold, 15, CONTENT_W);
      for (const wline of wrapped) {
        ensure(21);
        page.drawText(wline, {
          x: MARGIN,
          y: y - 15,
          size: 15,
          font: bold,
          color: rgb(accent.r, accent.g, accent.b),
        });
        y -= 21;
      }
      y -= 4;
      continue;
    }
    if (block.kind === "bullet") {
      const wrapped = wrapLine(block.text, regular, 11, CONTENT_W - 16);
      const lineH = 16;
      wrapped.forEach((wline, wi) => {
        ensure(lineH);
        page.drawText(wi === 0 ? "•" : "", {
          x: MARGIN,
          y: y - 11,
          size: 11,
          font: bold,
          color: rgb(accent.r, accent.g, accent.b),
        });
        if (wline !== "") {
          page.drawText(wline, {
            x: MARGIN + 16,
            y: y - 11,
            size: 11,
            font: regular,
            color: rgb(ink.r, ink.g, ink.b),
          });
        }
        y -= lineH;
      });
      y -= 2;
      continue;
    }
    if (block.kind === "body") {
      if (block.text === "") {
        ensure(12);
        y -= 12;
        continue;
      }
      drawWrapped(block.text, regular, 11, 0, 4);
      continue;
    }
    if (block.kind === "table") {
      const cols = Math.max(...block.rows.map((r) => r.length));
      if (cols < 1) continue;
      const colW = CONTENT_W / cols;
      const size = 10;
      const lineH = size + 5;
      const padTopBody = 4;
      const padTopHeader = 6;
      const padBottom = 4;
      const usableH = BODY_TOP - BODY_BOTTOM;
      const layoutRow = (row: string[], isHeader: boolean): { cells: string[][]; rowH: number } => {
        const font = isHeader ? bold : regular;
        const cells = row.map((c) => {
          const wrapped = wrapLine(c, font, size, colW - 10);
          return wrapped.length > 0 ? wrapped : [""];
        });
        const maxLines = Math.max(...cells.map((c) => c.length));
        const padTop = isHeader ? padTopHeader : padTopBody;
        const rowH = padTop + padBottom + maxLines * lineH;
        if (rowH > usableH) invalid();
        return { cells, rowH };
      };
      const drawRow = (
        rowIdx: number,
        cells: string[][],
        rowH: number,
        isHeader: boolean,
      ): void => {
        const padTop = isHeader ? padTopHeader : padTopBody;
        cells.forEach((cellLines, ci) => {
          const x = MARGIN + ci * colW;
          if (isHeader) {
            page.drawRectangle({
              x,
              y: y - rowH,
              width: colW,
              height: rowH,
              color: rgb(accent.r, accent.g, accent.b),
            });
          } else if (rowIdx % 2 === 0) {
            page.drawRectangle({
              x,
              y: y - rowH,
              width: colW,
              height: rowH,
              color: rgb(muted.r, muted.g, muted.b),
            });
          }
          page.drawRectangle({
            x,
            y: y - rowH,
            width: colW,
            height: rowH,
            borderColor: rgb(accent.r, accent.g, accent.b),
            borderWidth: 0.75,
          });
          cellLines.forEach((cline, li) => {
            if (cline === "") return;
            page.drawText(cline, {
              x: x + 5,
              y: y - padTop - size - li * lineH,
              size,
              font: isHeader ? bold : regular,
              color: isHeader ? rgb(1, 1, 1) : rgb(ink.r, ink.g, ink.b),
            });
          });
        });
        y -= rowH;
      };
      const laid = block.rows.map((row, ri) => ({ ...layoutRow(row, ri === 0), ri }));
      if (laid.length === 0) continue;
      const header = laid[0] as { cells: string[][]; rowH: number; ri: number };
      const firstBodyH = laid.length > 1 ? (laid[1] as { rowH: number }).rowH : 0;
      if (y - header.rowH - firstBodyH < BODY_BOTTOM) newPage();
      drawRow(0, header.cells, header.rowH, true);
      for (let k = 1; k < laid.length; k += 1) {
        const entry = laid[k] as { cells: string[][]; rowH: number; ri: number };
        if (y - entry.rowH < BODY_BOTTOM) {
          newPage();
          drawRow(0, header.cells, header.rowH, true);
          if (y - entry.rowH < BODY_BOTTOM) invalid();
        }
        drawRow(entry.ri, entry.cells, entry.rowH, false);
      }
      y -= 10;
    }
  }

  // Chrome + real page numbers need the final count: stamp all pages now.
  const total = doc.getPageCount();
  doc.getPages().forEach((pg, idx) => {
    const holder = { page };
    page = pg;
    drawChrome(idx + 1, String(total));
    page = holder.page;
  });
  page = doc.getPages()[doc.getPageCount() - 1] ?? page;
  void pages;

  const bytes = await doc.save();
  const content = Buffer.from(bytes);
  await core.authorize(
    "DOCUMENT WRITE",
    p,
    `DOCUMENT WRITE (pdf, ${content.length} bytes, ${total} pages)\nExpected SHA-256: ${before ?? "NEW FILE"}`,
  );
  const rechecked = await core.safePath(relPath, { absolute: true, write: true });
  if (!equal(rechecked, p) || (await core.digest(p)) !== before) invalid();
  const tmp = uniqueStagePath(path.dirname(p));
  await fs.writeFile(tmp, content, { flag: "wx", mode: 0o600 });
  try {
    const proof = await PDFDocument.load(await fs.readFile(tmp));
    if (proof.getPageCount() !== total) throw new Error("PDF integrity check failed");
    await fs.rename(tmp, p);
  } catch (e) {
    await fs.unlink(tmp).catch(() => undefined);
    throw e;
  }
  const sha256 = hash(content);
  await core.audit("DOCUMENT WRITE", rel(core.root, p), "success", `sha256=${sha256}`);
  return { path: rel(core.root, p), sha256, pages: total };
}

export async function readPdfMeta(file: string): Promise<{ pages: number; bytes: number }> {
  const bytes = await fs.readFile(file);
  const doc = await PDFDocument.load(bytes);
  return { pages: doc.getPageCount(), bytes: bytes.length };
}

export async function extractPdfText(file: string): Promise<{ pages: number; text: string }> {
  const { extractText } = await import("unpdf");
  const buf = await fs.readFile(file);
  const result = (await extractText(new Uint8Array(buf))) as unknown as {
    text?: string[] | string;
    totalPages?: number;
  };
  const pages = Array.isArray(result.text) ? result.text.length : (result.totalPages ?? 1);
  const text = Array.isArray(result.text) ? result.text.join("\n") : String(result.text ?? "");
  if (REMOTE_RE.test(text)) invalid();
  return { pages, text };
}
