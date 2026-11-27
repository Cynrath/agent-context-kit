/**
 * Permission-gated DOCX handler (offline, atomic, digest-checked).
 *
 * Ported logic from reviewed `chatgpt-local-mcp` `mcp/src/utils/files/docx.ts`
 * (MIT). Deliberate hardening vs the source one-off path:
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

const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

export type DocxOutline = {
  paragraphs: number;
  tables: number;
  bodyText: string;
  headersFooters: Array<{ part: string; text: string }>;
};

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

export function createDocx(buf: { title: string; heading: string; paragraphs: string[] }): Buffer {
  const paras = buf.paragraphs
    .map((p) => `<w:p><w:r><w:t>${escapeXml(p)}</w:t></w:r></w:p>`)
    .join("");
  const documentXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<w:document xmlns:w="${W}"><w:body>` +
    `<w:p><w:pPr><w:pStyle w:val="Title"/></w:pPr><w:r><w:t>${escapeXml(buf.title)}</w:t></w:r></w:p>` +
    `<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>${escapeXml(buf.heading)}</w:t></w:r></w:p>` +
    `${paras}</w:body></w:document>`;
  const contentTypes =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
    `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
    `<Default Extension="xml" ContentType="application/xml"/>` +
    `<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>` +
    `</Types>`;
  const rels =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    `<Relationship Id="rId1" Type="${R}/officeDocument" Target="word/document.xml"/>` +
    `</Relationships>`;
  const zip = new PizZip();
  zip.file("[Content_Types].xml", contentTypes);
  zip.file("_rels/.rels", rels);
  zip.file("word/document.xml", documentXml);
  return zip.generate({ type: "nodebuffer", compression: "DEFLATE" });
}

function escapeXml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** Test/fixture helper: add numbered header/footer parts across sections. */
export function withHeaderFooterParts(
  base: Buffer,
  parts: Array<{ name: string; tag: "hdr" | "ftr"; kind: "header" | "footer"; text: string }>,
): Buffer {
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
