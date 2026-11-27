/**
 * Permission-gated PDF handler (offline, no browser).
 *
 * Creation uses `pdf-lib` only (self-contained, no Chromium download, no
 * network). Parsing uses `unpdf` (PDF.js-based, offline). A renderer network
 * guard refuses any http(s)/remote/JS content before creation and verifies
 * the output parses with the expected page count. No user/customer data;
 * fictional English fixtures only.
 */
import { promises as fs } from "node:fs";
import path from "node:path";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { equal, hash, invalid, type LocalCore, rel, uniqueStagePath } from "../policy/core.js";

const REMOTE_RE = /https?:\/\/|ftp:\/\/|www\.|\.js\b|javascript:/i;

export function assertLocalOnlyText(lines: string[]): void {
  for (const line of lines) {
    if (REMOTE_RE.test(line)) invalid();
  }
}

export async function createPdfGated(
  core: LocalCore,
  relPath: string,
  lines: string[],
  expectedSha256: string | null,
): Promise<{ path: string; sha256: string; pages: number }> {
  const p = await core.safePath(relPath, { absolute: true, write: true });
  if (!/\.pdf$/i.test(p)) invalid();
  if (expectedSha256 !== null && !/^[a-f0-9]{64}$/.test(expectedSha256)) invalid();
  assertLocalOnlyText(lines);
  const before = await core.digest(p);
  if (before !== expectedSha256) invalid();
  const doc = await PDFDocument.create();
  doc.setTitle("ACKit fictional example");
  doc.setAuthor("ACKit");
  doc.setProducer("ACKit local-tools");
  const font = await doc.embedFont(StandardFonts.Helvetica);
  let page = doc.addPage([595, 842]);
  let y = 800;
  for (const line of lines) {
    if (y < 60) {
      page = doc.addPage([595, 842]);
      y = 800;
    }
    page.drawText(line.slice(0, 120), { x: 50, y, size: 12, font });
    y -= 20;
  }
  const bytes = await doc.save();
  const content = Buffer.from(bytes);
  await core.authorize(
    "DOCUMENT WRITE",
    p,
    `DOCUMENT WRITE (pdf, ${content.length} bytes, ${doc.getPageCount()} pages)\nExpected SHA-256: ${before ?? "NEW FILE"}`,
  );
  const rechecked = await core.safePath(relPath, { absolute: true, write: true });
  if (!equal(rechecked, p) || (await core.digest(p)) !== before) invalid();
  const tmp = uniqueStagePath(path.dirname(p));
  await fs.writeFile(tmp, content, { flag: "wx", mode: 0o600 });
  try {
    const proof = await PDFDocument.load(await fs.readFile(tmp));
    if (proof.getPageCount() !== doc.getPageCount()) throw new Error("PDF integrity check failed");
    await fs.rename(tmp, p);
  } catch (e) {
    await fs.unlink(tmp).catch(() => undefined);
    throw e;
  }
  const sha256 = hash(content);
  await core.audit("DOCUMENT WRITE", rel(core.root, p), "success", `sha256=${sha256}`);
  return { path: rel(core.root, p), sha256, pages: doc.getPageCount() };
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
