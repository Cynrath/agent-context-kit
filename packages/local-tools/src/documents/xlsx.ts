/**
 * Permission-gated XLSX handler (offline, atomic, digest-checked).
 *
 * Uses `exceljs` (pure JS, offline). All mutations go through the policy core:
 * expected digest, approval, re-resolve + digest recheck, same-directory
 * staging, atomic rename, ZIP integrity re-open, audit. Original preserved on
 * any failed validation.
 *
 * Professional tables: header fonts/fills/borders, alternating row fills,
 * bounded column widths, wrapping, freeze panes and autofilters where apt.
 * Types, numeric precision, booleans and nulls are preserved; normal strings
 * are never written as formulas. No chart claims: ExcelJS-backed output
 * carries styled tables and KPI summaries, never fake chart objects.
 */
import { promises as fs } from "node:fs";
import path from "node:path";
import ExcelJS from "exceljs";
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
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "ACKit";
  workbook.created = new Date("2026-01-01T00:00:00Z");
  workbook.modified = new Date("2026-01-01T00:00:00Z");
  for (const sheet of sheets) {
    const style = {
      header: true,
      freezeHeader: true,
      filter: true,
      bandedRows: true,
      ...sheet.style,
    };
    const ws = workbook.addWorksheet(sheet.name, {
      views:
        style.freezeHeader && sheet.rows.length > 1 ? [{ state: "frozen", ySplit: 1 }] : undefined,
    });
    for (const row of sheet.rows) ws.addRow(row as unknown[]);
    const colCount = Math.max(0, ...sheet.rows.map((r) => r.length));
    // Bounded column widths: explicit user widths win; otherwise measured from
    // content length, clamped to a readable 12–48 range.
    for (let c = 1; c <= colCount; c++) {
      const explicit = style.columnWidths?.[c - 1];
      if (explicit !== undefined) {
        ws.getColumn(c).width = explicit;
        continue;
      }
      let longest = 10;
      ws.getColumn(c).eachCell?.(({ value }: { value?: unknown }) => {
        const text = value === null || value === undefined ? "" : String(value);
        if (text.length > longest) longest = text.length;
      });
      ws.getColumn(c).width = Math.min(48, Math.max(12, longest + 2));
    }
    if (style.numberFormats) {
      ws.eachRow((row, rowNumber) => {
        if (style.header && rowNumber === 1) return;
        row.eachCell((cell, colNumber) => {
          const fmt = style.numberFormats?.[colNumber - 1];
          if (fmt && typeof cell.value === "number") cell.numFmt = fmt;
        });
      });
    }
    if (sheet.rows.length > 0 && style.header) {
      const header = ws.getRow(1);
      header.font = { bold: true, color: { argb: "FFFFFFFF" }, size: 11 };
      header.alignment = { horizontal: "center", vertical: "middle", wrapText: true };
      header.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF176D67" } };
      header.border = {
        top: { style: "thin", color: { argb: "FF176D67" } },
        bottom: { style: "thin", color: { argb: "FF176D67" } },
        left: { style: "thin", color: { argb: "FF176D67" } },
        right: { style: "thin", color: { argb: "FF176D67" } },
      };
      header.height = 22;
      if (style.filter && colCount > 0) {
        ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: colCount } };
      }
    }
    if (style.bandedRows) {
      ws.eachRow((row, rowNumber) => {
        if (style.header && rowNumber === 1) return;
        if (rowNumber % 2 === 0) {
          row.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF4F7F8" } };
        }
        row.alignment = { vertical: "middle", wrapText: true };
        row.border = {
          top: { style: "thin", color: { argb: "FFD1D5DB" } },
          bottom: { style: "thin", color: { argb: "FFD1D5DB" } },
          left: { style: "thin", color: { argb: "FFD1D5DB" } },
          right: { style: "thin", color: { argb: "FFD1D5DB" } },
        };
      });
    }
    ws.pageSetup = { orientation: "landscape", fitToWidth: 1, fitToHeight: 0, paperSize: 9 };
  }
  // Deterministic fictional metadata: no user/customer data.
  const raw = (await workbook.xlsx.writeBuffer()) as unknown as Uint8Array;
  const content = Buffer.from(
    raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength) as ArrayBuffer,
  );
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
    // Integrity proof: re-open before publication. The structural cast keeps
    // the method on its receiver; only the Buffer identity is normalized.
    const proof = new ExcelJS.Workbook();
    const proofXlsx = proof.xlsx as unknown as { load(data: Buffer): Promise<void> };
    await proofXlsx.load(content);
    if (proof.worksheets.length !== sheets.length) throw new Error("XLSX integrity check failed");
    await fs.rename(tmp, p);
  } catch (e) {
    await fs.unlink(tmp).catch(() => undefined);
    throw e;
  }
  const sha256 = hash(content);
  await core.audit("DOCUMENT WRITE", rel(core.root, p), "success", `sha256=${sha256}`);
  return { path: rel(core.root, p), sha256 };
}

export async function readWorkbook(file: string): Promise<{
  sheets: Array<{ name: string; rows: CellValue[][]; totals?: number }>;
  sheetCount: number;
}> {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(file);
  const sheets = workbook.worksheets.map((ws) => {
    const rows: CellValue[][] = [];
    ws.eachRow({ includeEmpty: false }, (row) => {
      const values = (row.values ?? []) as unknown[];
      rows.push(
        values.slice(1).map((v): CellValue => {
          if (v === null || v === undefined) return null;
          if (typeof v === "object" && v !== null && "result" in (v as Record<string, unknown>)) {
            const r = (v as Record<string, unknown>)["result"];
            if (typeof r === "string" || typeof r === "number" || typeof r === "boolean") return r;
            return null;
          }
          return typeof v === "string" || typeof v === "number" || typeof v === "boolean"
            ? v
            : null;
        }),
      );
    });
    let totals: number | undefined;
    const last = rows[rows.length - 1];
    if (last?.[0] === "Total" && typeof last[1] === "number") totals = last[1];
    return { name: ws.name, rows, ...(totals !== undefined ? { totals } : {}) };
  });
  return { sheets, sheetCount: sheets.length };
}
