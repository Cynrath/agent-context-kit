/**
 * Permission-gated XLSX handler (offline, atomic, digest-checked).
 *
 * Uses `pizzip` (pure JS, offline) with a minimal Office-compatible workbook
 * writer/reader. All mutations go through the policy core: expected digest,
 * approval, re-resolve + digest recheck, same-directory staging, atomic
 * rename, ZIP integrity re-open, audit. Original preserved on any failed
 * validation.
 *
 * Professional tables: header fonts/fills/borders, alternating row fills,
 * bounded column widths, wrapping, freeze panes and autofilters where apt.
 * Types, numeric precision, booleans and nulls are preserved; normal strings
 * are never written as formulas. No chart claims: output carries styled
 * tables and KPI summaries, never fake chart objects.
 */
import { promises as fs } from "node:fs";
import path from "node:path";
import PizZip from "pizzip";
import { equal, hash, invalid, type LocalCore, rel, uniqueStagePath } from "../policy/core.js";

export type CellValue = string | number | boolean | null;

export type SheetStyleOptions = {
  header?: boolean;
  freezeHeader?: boolean;
  filter?: boolean;
  bandedRows?: boolean;
  columnWidths?: number[];
  numberFormats?: string[];
};

export type SheetInput = {
  name: string;
  rows: CellValue[][];
  style?: SheetStyleOptions;
};

const MAX_SHEETS = 8;
const MAX_ROWS = 1000;
const MAX_COLS = 100;
const MAX_CELL_TEXT = 2000;
const NUMBER_FORMAT_ALLOWLIST = new Set([
  "General",
  "0",
  "0.00",
  "#,##0",
  "#,##0.00",
  "0%",
  "0.00%",
  "#,##0%;-#,##0%",
  "mm-dd-yy",
  "yyyy-mm-dd",
  "dd/mm/yyyy",
  "hh:mm",
  '"$"#,##0.00',
  '"€"#,##0.00',
  '"₺"#,##0.00',
]);

const CUSTOM_NUMFMT: Record<string, { id: number; code: string }> = {
  '"$"#,##0.00': { id: 164, code: '"$"#,##0.00' },
  '"€"#,##0.00': { id: 165, code: '"€"#,##0.00' },
  '"₺"#,##0.00': { id: 166, code: '"₺"#,##0.00' },
};

function validateSheets(sheets: SheetInput[]): void {
  if (!Array.isArray(sheets) || sheets.length < 1 || sheets.length > MAX_SHEETS) invalid();
  const names = new Set<string>();
  for (const sheet of sheets) {
    if (typeof sheet !== "object" || sheet === null || Array.isArray(sheet)) invalid();
    if (typeof sheet.name !== "string" || sheet.name.length < 1 || sheet.name.length > 31)
      invalid();
    if (names.has(sheet.name)) invalid();
    names.add(sheet.name);
    if (!Array.isArray(sheet.rows) || sheet.rows.length > MAX_ROWS) invalid();
    for (const row of sheet.rows) {
      if (!Array.isArray(row) || row.length > MAX_COLS) invalid();
      for (const cell of row) {
        if (
          cell !== null &&
          typeof cell !== "string" &&
          typeof cell !== "number" &&
          typeof cell !== "boolean"
        )
          invalid();
        if (typeof cell === "string" && (cell.length > MAX_CELL_TEXT || cell.includes("\0")))
          invalid();
        if (typeof cell === "number" && (!Number.isFinite(cell) || Math.abs(cell) > 1e15))
          invalid();
      }
    }
    if (sheet.style !== undefined) {
      const st = sheet.style;
      if (typeof st !== "object" || st === null || Array.isArray(st)) invalid();
      for (const key of Object.keys(st)) {
        if (
          ![
            "header",
            "freezeHeader",
            "filter",
            "bandedRows",
            "columnWidths",
            "numberFormats",
          ].includes(key)
        )
          invalid();
      }
      for (const flag of ["header", "freezeHeader", "filter", "bandedRows"] as const) {
        if (st[flag] !== undefined && typeof st[flag] !== "boolean") invalid();
      }
      if (st.columnWidths !== undefined) {
        if (!Array.isArray(st.columnWidths)) invalid();
        for (const w of st.columnWidths) {
          if (typeof w !== "number" || !Number.isFinite(w) || w < 8 || w > 60) invalid();
        }
      }
      if (st.numberFormats !== undefined) {
        if (!Array.isArray(st.numberFormats)) invalid();
        for (const f of st.numberFormats) {
          if (typeof f !== "string" || !NUMBER_FORMAT_ALLOWLIST.has(f)) invalid();
        }
      }
    }
  }
}

function escapeXml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function unescapeXml(s: string): string {
  return s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

function colName(index: number): string {
  let n = index + 1;
  let name = "";
  while (n > 0) {
    const r = (n - 1) % 26;
    name = String.fromCharCode(65 + r) + name;
    n = Math.floor((n - 1) / 26);
  }
  return name;
}

function buildStyles(): string {
  const customFmts = Object.values(CUSTOM_NUMFMT)
    .map((c) => `<numFmt numFmtId="${c.id}" formatCode="${escapeXml(c.code)}"/>`)
    .join("");
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
    `<numFmts count="3">${customFmts}</numFmts>` +
    `<fonts count="2">` +
    `<font><sz val="11"/><name val="Calibri"/></font>` +
    `<font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>` +
    `</fonts>` +
    `<fills count="3">` +
    `<fill><patternFill patternType="none"/></fill>` +
    `<fill><patternFill patternType="solid"><fgColor rgb="FF176D67"/><bgColor indexed="64"/></patternFill></fill>` +
    `<fill><patternFill patternType="solid"><fgColor rgb="FFF4F7F8"/><bgColor indexed="64"/></patternFill></fill>` +
    `</fills>` +
    `<borders count="3">` +
    `<border><left/><right/><top/><bottom/><diagonal/></border>` +
    `<border><left style="thin"><color rgb="FF176D67"/></left><right style="thin"><color rgb="FF176D67"/></right><top style="thin"><color rgb="FF176D67"/></top><bottom style="thin"><color rgb="FF176D67"/></bottom><diagonal/></border>` +
    `<border><left style="thin"><color rgb="FFD1D5DB"/></left><right style="thin"><color rgb="FFD1D5DB"/></right><top style="thin"><color rgb="FFD1D5DB"/></top><bottom style="thin"><color rgb="FFD1D5DB"/></bottom><diagonal/></border>` +
    `</borders>` +
    `<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>` +
    `<cellXfs count="7">` +
    `<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>` +
    `<xf numFmtId="0" fontId="1" fillId="1" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>` +
    `<xf numFmtId="0" fontId="0" fillId="0" borderId="2" xfId="0" applyBorder="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf>` +
    `<xf numFmtId="0" fontId="0" fillId="2" borderId="2" xfId="0" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf>` +
    `<xf numFmtId="164" fontId="0" fillId="0" borderId="2" xfId="0" applyNumberFormat="1" applyBorder="1"/><xf numFmtId="165" fontId="0" fillId="0" borderId="2" xfId="0" applyNumberFormat="1" applyBorder="1"/><xf numFmtId="166" fontId="0" fillId="0" borderId="2" xfId="0" applyNumberFormat="1" applyBorder="1"/>` +
    `</cellXfs>` +
    `</styleSheet>`
  );
}

function styleForCell(
  isHeader: boolean,
  isBanded: boolean,
  fmt: string | undefined,
  isNumber: boolean,
): number {
  if (isHeader) return 1;
  if (isNumber && fmt) {
    if (fmt === '"$"#,##0.00') return 4;
    if (fmt === '"€"#,##0.00') return 5;
    if (fmt === '"₺"#,##0.00') return 6;
    return isBanded ? 3 : 2;
  }
  return isBanded ? 3 : 2;
}

export async function createWorkbookGated(
  core: LocalCore,
  relPath: string,
  sheets: SheetInput[],
  expectedSha256: string | null,
): Promise<{ path: string; sha256: string }> {
  const p = await core.safePath(relPath, { absolute: true, write: true });
  if (!/\.xlsx$/i.test(p)) invalid();
  if (expectedSha256 !== null && !/^[a-f0-9]{64}$/.test(expectedSha256)) invalid();
  const before = await core.digest(p);
  if (before !== expectedSha256) invalid();
  validateSheets(sheets);

  const shared: string[] = [];
  const sharedIndex = new Map<string, number>();
  const intern = (s: string): number => {
    const hit = sharedIndex.get(s);
    if (hit !== undefined) return hit;
    const id = shared.length;
    shared.push(s);
    sharedIndex.set(s, id);
    return id;
  };

  const sheetXmls: string[] = [];
  sheets.forEach((sheet, si) => {
    const style = {
      header: true,
      freezeHeader: true,
      filter: true,
      bandedRows: true,
      ...sheet.style,
    };
    const colCount = Math.max(0, ...sheet.rows.map((r) => r.length));
    const widths: number[] = [];
    for (let c = 0; c < colCount; c++) {
      const explicit = style.columnWidths?.[c];
      if (explicit !== undefined) {
        widths[c] = explicit;
        continue;
      }
      let longest = 10;
      for (const row of sheet.rows) {
        const v = row[c];
        const text = v === null || v === undefined ? "" : String(v);
        if (text.length > longest) longest = text.length;
      }
      widths[c] = Math.min(48, Math.max(12, longest + 2));
    }
    const cols =
      colCount > 0
        ? `<cols>${widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join("")}</cols>`
        : "";
    const freeze =
      style.freezeHeader && sheet.rows.length > 1
        ? `<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A2" sqref="A2"/></sheetView></sheetViews>`
        : `<sheetViews><sheetView workbookViewId="0"/></sheetViews>`;
    const filter =
      style.filter && style.header && sheet.rows.length > 0 && colCount > 0
        ? `<autoFilter ref="A1:${colName(colCount - 1)}1"/>`
        : "";
    const rowsXml = sheet.rows
      .map((row, ri) => {
        const cells: string[] = [];
        for (let ci = 0; ci < row.length; ci++) {
          const v = row[ci];
          if (v === null || v === undefined || v === "") continue;
          const ref = `${colName(ci)}${ri + 1}`;
          const isHeader = !!style.header && ri === 0;
          const isBanded = !!style.bandedRows && !isHeader && ri % 2 === 0;
          const fmt = style.numberFormats?.[ci];
          if (typeof v === "string") {
            const id = intern(v);
            const s = styleForCell(isHeader, isBanded, undefined, false);
            cells.push(`<c r="${ref}" t="s" s="${s}"><v>${id}</v></c>`);
          } else if (typeof v === "number") {
            const s = styleForCell(isHeader, isBanded, fmt, true);
            const num = Number.isInteger(v) ? String(v) : String(v);
            cells.push(`<c r="${ref}" s="${s}"><v>${num}</v></c>`);
          } else if (typeof v === "boolean") {
            const s = styleForCell(isHeader, isBanded, undefined, false);
            cells.push(`<c r="${ref}" t="b" s="${s}"><v>${v ? 1 : 0}</v></c>`);
          }
        }
        const h = style.header && ri === 0 ? ` ht="22" customHeight="1"` : "";
        return `<row r="${ri + 1}"${h}>${cells.join("")}</row>`;
      })
      .join("");
    sheetXmls.push(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
        `${cols}${freeze}${filter}<sheetData>${rowsXml}</sheetData>` +
        `<pageMargins left="0.7" right="0.7" top="0.75" bottom="0.75" header="0.3" footer="0.3"/>` +
        `<pageSetup orientation="landscape" fitToWidth="1" fitToHeight="0" paperSize="9"/>` +
        `</worksheet>`,
    );
    void si;
  });

  const sharedXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="${shared.length}" uniqueCount="${shared.length}">` +
    shared.map((s) => `<si><t xml:space="preserve">${escapeXml(s)}</t></si>`).join("") +
    `</sst>`;

  const sheetRels = sheets
    .map((s, i) => `<sheet name="${escapeXml(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`)
    .join("");
  const workbookXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
    `<fileVersion appName="ackit" lastEdited="7" lowestEdited="6" rupBuild="10000"/>` +
    `<workbookPr/><bookViews><workbookView xWindow="0" yWindow="0" windowWidth="20960" windowHeight="15960"/></bookViews>` +
    `<sheets>${sheetRels}</sheets><calcPr calcId="0" concurrentCalc="0"/></workbook>`;
  const workbookRels =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    sheets
      .map(
        (_, i) =>
          `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`,
      )
      .join("") +
    `<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>` +
    `<Relationship Id="rId${sheets.length + 2}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/>` +
    `</Relationships>`;

  const contentTypes =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
    `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
    `<Default Extension="xml" ContentType="application/xml"/>` +
    `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>` +
    sheets
      .map(
        (_, i) =>
          `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`,
      )
      .join("") +
    `<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>` +
    `<Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/>` +
    `<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>` +
    `<Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-package.extended-properties+xml"/>` +
    `</Types>`;
  const rels =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>` +
    `<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>` +
    `<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/>` +
    `</Relationships>`;
  const coreProps =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">` +
    `<dc:creator>ACKit</dc:creator><cp:revision>1</cp:revision><dcterms:created xsi:type="dcterms:W3CDTF">2026-01-01T00:00:00Z</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">2026-01-01T00:00:00Z</dcterms:modified></cp:coreProperties>`;
  const appProps =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes"><Application>ACKit</Application></Properties>`;

  const zip = new PizZip();
  zip.file("[Content_Types].xml", contentTypes);
  zip.file("_rels/.rels", rels);
  zip.file("xl/workbook.xml", workbookXml);
  zip.file("xl/_rels/workbook.xml.rels", workbookRels);
  zip.file("xl/styles.xml", buildStyles());
  zip.file("xl/sharedStrings.xml", sharedXml);
  for (let i = 0; i < sheetXmls.length; i++) {
    zip.file(`xl/worksheets/sheet${i + 1}.xml`, sheetXmls[i] ?? "");
  }
  zip.file("docProps/core.xml", coreProps);
  zip.file("docProps/app.xml", appProps);
  const content = zip.generate({ type: "nodebuffer", compression: "DEFLATE" }) as Buffer;

  await core.authorize(
    "DOCUMENT WRITE",
    p,
    `DOCUMENT WRITE (xlsx, ${content.length} bytes)\nExpected SHA-256: ${before ?? "NEW FILE"}`,
  );
  const rechecked = await core.safePath(relPath, { absolute: true, write: true });
  if (!equal(rechecked, p) || (await core.digest(p)) !== before) invalid();
  const tmp = uniqueStagePath(path.dirname(p));
  await fs.writeFile(tmp, content, { flag: "wx", mode: 0o600 });
  try {
    const staged = await fs.readFile(tmp);
    const proof = await readWorkbookBuffer(staged);
    if (proof.sheetCount !== sheets.length) throw new Error("XLSX integrity check failed");
    await fs.rename(tmp, p);
  } catch (e) {
    await fs.unlink(tmp).catch(() => undefined);
    throw e;
  }
  const sha256 = hash(content);
  await core.audit("DOCUMENT WRITE", rel(core.root, p), "success", `sha256=${sha256}`);
  return { path: rel(core.root, p), sha256 };
}

function parseSharedStrings(xml: string): string[] {
  const out: string[] = [];
  for (const m of xml.matchAll(/<si>([\s\S]*?)<\/si>/g)) {
    const inner = m[1] ?? "";
    const parts: string[] = [];
    for (const t of inner.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)) {
      parts.push(unescapeXml(t[1] ?? ""));
    }
    out.push(parts.join(""));
  }
  return out;
}

function parseSheetRows(xml: string, shared: string[]): CellValue[][] {
  const rows: CellValue[][] = [];
  for (const rm of xml.matchAll(/<row[^>]*>([\s\S]*?)<\/row>/g)) {
    const inner = rm[1] ?? "";
    const cells: Array<{ ref: string; value: CellValue }> = [];
    for (const cm of inner.matchAll(/<c([^>]*)>([\s\S]*?)<\/c>|<c([^>]*)\/>/g)) {
      const attrs = cm[1] ?? cm[3] ?? "";
      const body = cm[2] ?? "";
      const refM = /r="([A-Z]+)(\d+)"/.exec(attrs);
      const ref = refM?.[1] ?? "";
      const tM = /t="([^"]+)"/.exec(attrs);
      const t = tM?.[1];
      const fHas = /<f[\s>]/.test(body);
      const vM = /<v>([\s\S]*?)<\/v>/.exec(body);
      const vRaw = vM?.[1] ?? "";
      let value: CellValue = null;
      if (t === "s") {
        const id = Number.parseInt(vRaw, 10);
        const hit = Number.isSafeInteger(id) ? shared[id] : undefined;
        value = typeof hit === "string" ? hit : null;
      } else if (t === "b") {
        value = vRaw === "1" ? true : vRaw === "0" ? false : null;
      } else if (t === "inlineStr") {
        const tInner = /<t[^>]*>([\s\S]*?)<\/t>/.exec(body)?.[1] ?? "";
        value = unescapeXml(tInner);
      } else if (t === "str" || t === "e") {
        value = unescapeXml(vRaw);
      } else {
        if (fHas) {
          if (vRaw === "") value = null;
          else if (/^(TRUE|FALSE)$/i.test(vRaw)) value = /^TRUE$/i.test(vRaw);
          else {
            const n = Number(vRaw);
            value = vRaw !== "" && Number.isFinite(n) ? n : unescapeXml(vRaw);
          }
        } else if (vRaw === "") {
          value = null;
        } else {
          const n = Number(vRaw);
          value = vRaw !== "" && Number.isFinite(n) ? n : unescapeXml(vRaw);
        }
      }
      cells.push({ ref, value });
    }
    cells.sort((a, b) => (a.ref < b.ref ? -1 : a.ref > b.ref ? 1 : 0));
    const maxCol = cells.reduce((n, c) => {
      let idx = 0;
      for (const ch of c.ref) idx = idx * 26 + (ch.charCodeAt(0) - 64);
      return Math.max(n, idx);
    }, 0);
    const rowArr: CellValue[] = new Array(maxCol).fill(null);
    for (const c of cells) {
      let idx = 0;
      for (const ch of c.ref) idx = idx * 26 + (ch.charCodeAt(0) - 64);
      if (idx >= 1) rowArr[idx - 1] = c.value;
    }
    while (rowArr.length > 0 && rowArr[rowArr.length - 1] === null) rowArr.pop();
    if (rowArr.length > 0) rows.push(rowArr);
  }
  return rows;
}

async function readWorkbookBuffer(buf: Buffer): Promise<{
  sheets: Array<{ name: string; rows: CellValue[][]; totals?: number }>;
  sheetCount: number;
}> {
  let zip: PizZip;
  try {
    zip = new PizZip(buf);
  } catch {
    throw new Error("Invalid XLSX: unreadable ZIP container");
  }
  const wbFile = zip.file("xl/workbook.xml");
  if (!wbFile) throw new Error("Invalid XLSX: missing xl/workbook.xml");
  const wbXml = wbFile.asText();
  const names: string[] = [];
  for (const sm of wbXml.matchAll(/<sheet[^>]*name="([^"]+)"[^>]*>/g)) {
    names.push(unescapeXml(sm[1] ?? ""));
  }
  const sharedFile = zip.file("xl/sharedStrings.xml");
  const shared = sharedFile ? parseSharedStrings(sharedFile.asText()) : [];
  const sheets = names.map((name, i) => {
    const f = zip.file(`xl/worksheets/sheet${i + 1}.xml`);
    const rows = f ? parseSheetRows(f.asText(), shared) : [];
    let totals: number | undefined;
    const last = rows[rows.length - 1];
    if (last?.[0] === "Total" && typeof last[1] === "number") totals = last[1];
    return { name, rows, ...(totals !== undefined ? { totals } : {}) };
  });
  return { sheets, sheetCount: sheets.length };
}

export async function readWorkbook(file: string): Promise<{
  sheets: Array<{ name: string; rows: CellValue[][]; totals?: number }>;
  sheetCount: number;
}> {
  const buf = await fs.readFile(file);
  return readWorkbookBuffer(buf);
}
