/**
 * Permission-gated XLSX handler (offline, atomic, digest-checked).
 *
 * Uses `exceljs` (pure JS, offline). All mutations go through the policy core:
 * expected digest, approval, re-resolve + digest recheck, same-directory
 * staging, atomic rename, ZIP integrity re-open, audit. Original preserved on
 * any failed validation.
 */
import { promises as fs } from "node:fs";
import path from "node:path";
import ExcelJS from "exceljs";
import { equal, hash, invalid, type LocalCore, rel, uniqueStagePath } from "../policy/core.js";

export type CellValue = string | number | boolean | null;

export async function createWorkbookGated(
  core: LocalCore,
  relPath: string,
  sheets: Array<{ name: string; rows: CellValue[][] }>,
  expectedSha256: string | null,
): Promise<{ path: string; sha256: string }> {
  const p = await core.safePath(relPath, { absolute: true, write: true });
  if (!/\.xlsx$/i.test(p)) invalid();
  if (expectedSha256 !== null && !/^[a-f0-9]{64}$/.test(expectedSha256)) invalid();
  const before = await core.digest(p);
  if (before !== expectedSha256) invalid();
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "ACKit";
  workbook.created = new Date("2026-01-01T00:00:00Z");
  workbook.modified = new Date("2026-01-01T00:00:00Z");
  for (const sheet of sheets) {
    if (!sheet.name || sheet.name.length > 31) invalid();
    const ws = workbook.addWorksheet(sheet.name);
    for (const row of sheet.rows) ws.addRow(row as unknown[]);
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
