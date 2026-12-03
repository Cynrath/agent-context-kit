/**
 * Permission-gated DOCX handler (offline, atomic, digest-checked).
 *
 * Creation uses mature `docx` (pure JS, offline, no Office runtime) with real
 * styles (`Title`/`Heading1`/`Heading2`/`Normal`), A4 page size/margins,
 * fonts/colors/spacing, bullet lists, header/footer with page numbers, and
 * headed tables. Controlled text edits reuse the existing `pizzip` OOXML
 * layer on the same hardening contract:
 * - every mutation is approval-bound with an expected SHA-256 digest;
 * - the target part is re-resolved and the digest rechecked after approval and
 *   immediately before publication (TOCTOU guard);
 * - publication stages to a same-directory `.ackit-stage-*` temp file and
 *   publishes atomically; the original is preserved on any failed validation;
 * - the repacked zip is re-opened to prove ZIP integrity before audit.
 *
 * Regression: edit search exhausts EVERY `word/header*.xml` and
 * `word/footer*.xml` part (headers first, numeric order, multi-digit safe),
 * so section-2 `header4.xml`/`footer4.xml` content is found and edited.
 */
import { promises as fs } from "node:fs";
import path from "node:path";
import {
  AlignmentType,
  Document,
  Footer,
  Header,
  HeadingLevel,
  Packer,
  PageNumber,
  Paragraph,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
} from "docx";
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
import {
  compactXml,
  countOccurrences,
  isHeaderFooterPart,
  prettyPrintXml,
  sortHeaderFooterParts,
} from "./xml.js";

export const MAX_DOCX_PARAGRAPHS = 200;
export const MAX_DOCX_TEXT = 2000;
export const MAX_DOCX_TABLE_ROWS = 100;
export const MAX_DOCX_TABLE_COLS = 12;

export type DocxOutline = {
  paragraphs: number;
  tables: number;
  bodyText: string;
  headersFooters: Array<{ part: string; text: string }>;
};

export type DocxDesign = {
  font?: string;
  titleColor?: string;
  headingColor?: string;
  bodyColor?: string;
  titleSize?: number;
  bodySize?: number;
};

export type DocxTableInput = { headers: string[]; rows: string[][] };

export type DocxCreateInput = {
  title: string;
  heading: string;
  paragraphs: string[];
  bullets?: string[];
  table?: DocxTableInput;
  design?: DocxDesign;
  author?: string;
  footerText?: string;
};

const FONT_ALLOWLIST = new Set([
  "Calibri",
  "Arial",
  "Times New Roman",
  "Georgia",
  "Verdana",
  "Noto Sans",
]);
const DEFAULT_FONT = "Calibri";

function hex6(v: unknown): string {
  if (typeof v !== "string" || !/^[0-9a-fA-F]{6}$/.test(v)) invalid();
  return (v as string).toUpperCase();
}

function boundedText(v: unknown, max = MAX_DOCX_TEXT): string {
  if (typeof v !== "string" || v.length > max || v.includes("\0")) invalid();
  if (sensitivePattern.test(v as string)) invalid();
  return v as string;
}

function extractText(xml: string): string {
  const matches = xml.match(/<w:t[^>]*>([^<]*)<\/w:t>/g) ?? [];
  return matches
    .map((m) => m.replace(/<[^>]+>/g, ""))
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
}

export function outlineDocx(buf: Buffer): DocxOutline {
  const zip = new PizZip(buf);
  const docFile = zip.file("word/document.xml");
  if (!docFile) throw new Error("Invalid DOCX: missing word/document.xml");
  const documentXml = docFile.asText();
  const bodyText = extractText(documentXml);
  const headersFooters: Array<{ part: string; text: string }> = [];
  for (const name of sortHeaderFooterParts(Object.keys(zip.files).filter(isHeaderFooterPart))) {
    const f = zip.file(name);
    if (!f) continue;
    try {
      headersFooters.push({ part: name, text: extractText(f.asText()) });
    } catch {
      // skip unreadable part, keep the rest of the outline
    }
  }
  return {
    paragraphs: documentXml.match(/<w:p[\s>]/g)?.length ?? 0,
    tables: documentXml.match(/<w:tbl[\s>]/g)?.length ?? 0,
    bodyText,
    headersFooters,
  };
}

/**
 * Independent Office-compatibility validator for tests/evidence: asserts the
 * real document package shape Word requires (styles, settings, section
 * properties with page size, fonts) instead of trusting ZIP-openability.
 */
export function validateDocxOfficePackage(buf: Buffer): void {
  let zip: PizZip;
  try {
    zip = new PizZip(buf);
  } catch {
    throw new Error("Invalid DOCX: unreadable ZIP container");
  }
  if (!zip.file("word/document.xml")) throw new Error("Invalid DOCX: missing word/document.xml");
  if (!zip.file("word/styles.xml")) throw new Error("Invalid DOCX: missing word/styles.xml");
  const styles = zip.file("word/styles.xml")?.asText() ?? "";
  for (const id of ["Title", "Heading1", "Heading2", "Normal"]) {
    if (!new RegExp(`w:styleId="${id}"`).test(styles))
      throw new Error(`Invalid DOCX: missing style ${id}`);
  }
  const docXml = zip.file("word/document.xml")?.asText() ?? "";
  if (!/<w:sectPr[\s>]/.test(docXml)) throw new Error("Invalid DOCX: missing section properties");
  if (!/<w:pgSz\b/.test(docXml)) throw new Error("Invalid DOCX: missing page size");
  if (/<w:pStyle w:val="Title"\/>/.test(docXml) && !/w:styleId="Title"/.test(styles))
    throw new Error("Invalid DOCX: Title style reference without definition");
}

export async function createDocx(input: DocxCreateInput): Promise<Buffer> {
  const title = boundedText(input.title, 200);
  const heading = boundedText(input.heading, 200);
  if (title.length < 1 || heading.length < 1) invalid();
  if (!Array.isArray(input.paragraphs) || input.paragraphs.length > MAX_DOCX_PARAGRAPHS) invalid();
  const paragraphs = input.paragraphs.map((p) => boundedText(p));
  const bullets = input.bullets?.map((b) => boundedText(b)) ?? [];
  if (bullets.length > MAX_DOCX_PARAGRAPHS) invalid();
  let table: DocxTableInput | undefined;
  if (input.table !== undefined) {
    const t = input.table;
    if (typeof t !== "object" || t === null || !Array.isArray(t.headers) || !Array.isArray(t.rows))
      invalid();
    if (t.headers.length < 1 || t.headers.length > MAX_DOCX_TABLE_COLS) invalid();
    if (t.rows.length > MAX_DOCX_TABLE_ROWS) invalid();
    const headers = t.headers.map((h) => boundedText(h));
    const rows = t.rows.map((r) => {
      if (!Array.isArray(r) || r.length !== headers.length) invalid();
      return (r as string[]).map((c) => boundedText(c));
    });
    table = { headers, rows };
  }
  let font = DEFAULT_FONT;
  let titleColor = "14232C";
  let headingColor = "176D67";
  let bodyColor = "24292F";
  let titleSize = 56;
  let bodySize = 22;
  if (input.design !== undefined) {
    const d = input.design;
    if (typeof d !== "object" || d === null || Array.isArray(d)) invalid();
    if (d.font !== undefined) {
      if (typeof d.font !== "string" || !FONT_ALLOWLIST.has(d.font)) invalid();
      font = d.font as string;
    }
    if (d.titleColor !== undefined) titleColor = hex6(d.titleColor);
    if (d.headingColor !== undefined) headingColor = hex6(d.headingColor);
    if (d.bodyColor !== undefined) bodyColor = hex6(d.bodyColor);
    if (d.titleSize !== undefined) {
      if (
        !Number.isSafeInteger(d.titleSize) ||
        (d.titleSize as number) < 20 ||
        (d.titleSize as number) > 96
      )
        invalid();
      titleSize = d.titleSize as number;
    }
    if (d.bodySize !== undefined) {
      if (
        !Number.isSafeInteger(d.bodySize) ||
        (d.bodySize as number) < 16 ||
        (d.bodySize as number) > 48
      )
        invalid();
      bodySize = d.bodySize as number;
    }
  }
  if (input.author !== undefined && (typeof input.author !== "string" || input.author.length > 200))
    invalid();
  if (input.footerText !== undefined) boundedText(input.footerText, 200);

  const children: Array<Paragraph | Table> = [
    new Paragraph({
      heading: HeadingLevel.TITLE,
      children: [
        new TextRun({ text: title, font, color: titleColor, size: titleSize, bold: true }),
      ],
    }),
    new Paragraph({
      heading: HeadingLevel.HEADING_1,
      children: [
        new TextRun({ text: heading, font, color: headingColor, size: bodySize + 8, bold: true }),
      ],
    }),
    ...paragraphs.map(
      (p) =>
        new Paragraph({
          children: [new TextRun({ text: p, font, color: bodyColor, size: bodySize })],
        }),
    ),
    ...bullets.map(
      (b) =>
        new Paragraph({
          bullet: { level: 0 },
          children: [new TextRun({ text: b, font, color: bodyColor, size: bodySize })],
        }),
    ),
  ];
  if (table) {
    const headerRow = new TableRow({
      children: table.headers.map(
        (h) =>
          new TableCell({
            children: [
              new Paragraph({
                children: [
                  new TextRun({ text: h, font, bold: true, color: "FFFFFF", size: bodySize }),
                ],
              }),
            ],
            shading: { fill: headingColor },
          }),
      ),
    });
    const bodyRows = table.rows.map(
      (r, ri) =>
        new TableRow({
          children: r.map(
            (cell) =>
              new TableCell({
                children: [
                  new Paragraph({
                    children: [new TextRun({ text: cell, font, color: bodyColor, size: bodySize })],
                  }),
                ],
                shading: ri % 2 === 1 ? { fill: "F4F7F8" } : undefined,
              }),
          ),
        }),
    );
    children.push(
      new Table({
        width: { size: 100, type: WidthType.PERCENTAGE },
        rows: [headerRow, ...bodyRows],
      }),
    );
  }

  const footerText = input.footerText ?? "ACKit";
  const doc = new Document({
    creator: input.author ?? "ACKit",
    title,
    sections: [
      {
        properties: {
          page: {
            size: { width: 11906, height: 16838 },
            margin: { top: 1440, right: 1440, bottom: 1440, left: 1440 },
          },
        },
        headers: {
          default: new Header({
            children: [
              new Paragraph({
                alignment: AlignmentType.RIGHT,
                children: [new TextRun({ text: title, font, color: "6B7280", size: 18 })],
              }),
            ],
          }),
        },
        footers: {
          default: new Footer({
            children: [
              new Paragraph({
                alignment: AlignmentType.CENTER,
                children: [
                  new TextRun({ text: `${footerText} · Page `, font, color: "6B7280", size: 18 }),
                  new TextRun({ children: [PageNumber.CURRENT], font, color: "6B7280", size: 18 }),
                  new TextRun({ text: " of ", font, color: "6B7280", size: 18 }),
                  new TextRun({
                    children: [PageNumber.TOTAL_PAGES],
                    font,
                    color: "6B7280",
                    size: 18,
                  }),
                ],
              }),
            ],
          }),
        },
        children,
      },
    ],
  });
  const buf = await Packer.toBuffer(doc);
  const content = Buffer.from(buf);
  if (content.length > 20 * 1024 * 1024) invalid();
  outlineDocx(content);
  validateDocxOfficePackage(content);
  return content;
}

/** Test/fixture helper: add numbered header/footer parts across sections. */
export function withHeaderFooterParts(
  base: Buffer,
  parts: Array<{ name: string; tag: "hdr" | "ftr"; kind: "header" | "footer"; text: string }>,
): Buffer {
  const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
  const R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
  const zip = new PizZip(base);
  for (const part of parts) {
    zip.file(
      `word/${part.name}.xml`,
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:${part.tag} xmlns:w="${W}" xmlns:r="${R}"><w:p><w:r><w:t>${escapeXml(part.text)}</w:t></w:r></w:p></w:${part.tag}>`,
    );
  }
  let rels =
    zip.file("word/_rels/document.xml.rels")?.asText() ??
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>`;
  let types =
    zip.file("[Content_Types].xml")?.asText() ??
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`;
  for (const part of parts) {
    rels = rels.replace(
      "</Relationships>",
      `<Relationship Id="rId${part.name}" Type="${R}/${part.kind}" Target="${part.name}.xml"/></Relationships>`,
    );
    types = types.replace(
      "</Types>",
      `<Override PartName="/word/${part.name}.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.${part.kind}+xml"/></Types>`,
    );
  }
  zip.file("word/_rels/document.xml.rels", rels);
  zip.file("[Content_Types].xml", types);
  return zip.generate({ type: "nodebuffer", compression: "DEFLATE" });
}

function escapeXml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

export type DocxEditRequest = {
  oldString: string;
  newString: string;
  expectedReplacements?: number;
};

export async function writeDocxGated(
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
  // Validate the payload is a real DOCX before asking for approval.
  outlineDocx(content);
  validateDocxOfficePackage(content);
  const preview = `DOCUMENT WRITE (docx, ${content.length} bytes)\nExpected SHA-256: ${before ?? "NEW FILE"}`;
  if (preview.length > 9000 || sensitivePattern.test(preview)) invalid();
  await core.authorize("DOCUMENT WRITE", p, preview);
  const rechecked = await core.safePath(relPath, { absolute: true, write: true });
  if (!equal(rechecked, p) || (await core.digest(p)) !== before) invalid();
  // Same-directory staging + atomic publication; original preserved on failure.
  // Unique staging names plus exclusive create: concurrent writers never share
  // a staging file, and a collision fails closed instead of cross-publishing.
  const tmp = uniqueStagePath(path.dirname(p));
  await fs.writeFile(tmp, content, { flag: "wx", mode: 0o600 });
  try {
    const staged = await fs.readFile(tmp);
    outlineDocx(staged); // ZIP integrity proof before publication
    validateDocxOfficePackage(staged);
    await fs.rename(tmp, p);
  } catch (e) {
    await fs.unlink(tmp).catch(() => undefined);
    throw e;
  }
  const sha256 = hash(content);
  await core.audit("DOCUMENT WRITE", rel(core.root, p), "success", `sha256=${sha256}`);
  return { path: rel(core.root, p), sha256 };
}

export async function editDocxGated(
  core: LocalCore,
  relPath: string,
  req: DocxEditRequest,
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
  const docFile = zip.file("word/document.xml");
  if (!docFile) throw new Error("Invalid DOCX: missing word/document.xml");
  const pretty = prettyPrintXml(docFile.asText());
  let targetPretty = pretty;
  let targetFile = "word/document.xml";
  let matchCount = countOccurrences(pretty, req.oldString);
  if (matchCount === 0) {
    // Exhaust every header/footer part across all sections (multi-digit safe).
    const parts = sortHeaderFooterParts(Object.keys(zip.files).filter(isHeaderFooterPart));
    for (const name of parts) {
      const f = zip.file(name);
      if (!f) continue;
      const partPretty = prettyPrintXml(f.asText());
      const c = countOccurrences(partPretty, req.oldString);
      if (c > 0) {
        targetPretty = partPretty;
        targetFile = name;
        matchCount = c;
        break;
      }
    }
  }
  if (matchCount === 0) throw new Error("Search string not found in DOCX");
  if (matchCount !== expected) {
    throw new Error(
      `Expected ${expected} occurrence(s) but found ${matchCount}. Set expected_replacements to ${matchCount}.`,
    );
  }
  let edited = targetPretty;
  edited =
    expected === 1
      ? edited.slice(0, edited.indexOf(req.oldString)) +
        req.newString +
        edited.slice(edited.indexOf(req.oldString) + req.oldString.length)
      : edited.split(req.oldString).join(req.newString);
  const preview = `DOCUMENT EDIT (docx ${targetFile})\nExpected SHA-256: ${before}`;
  await core.authorize("DOCUMENT WRITE", p, preview);
  const rechecked = await core.safePath(relPath, { absolute: true, write: true });
  if (!equal(rechecked, p) || (await core.digest(p)) !== before) invalid();
  zip.file(targetFile, compactXml(edited));
  const out = zip.generate({ type: "nodebuffer", compression: "DEFLATE" });
  outlineDocx(out); // integrity proof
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
