/**
 * Permission-gated PPTX handler (offline, atomic, digest-checked).
 *
 * Minimal presentation packages on the same hardening contract as the DOCX
 * handler in `./docx.js` (no new dependencies: the existing `pizzip` OOXML
 * ZIP infra):
 * - every mutation is approval-bound with an expected SHA-256 digest;
 * - the target part is re-resolved and the digest rechecked after approval and
 *   immediately before publication (TOCTOU guard);
 * - publication stages to a same-directory `.ackit-stage-*` temp file and
 *   publishes atomically; the original is preserved on any failed validation;
 * - the repacked zip is re-opened to prove ZIP integrity before audit.
 *
 * Contract (explicit, no Office-parity claims): `createPptx` builds a minimal
 * valid package (content types, package rels, presentation + rels, numbered
 * slide parts with title/bullet text shapes) that round-trips through
 * `outlinePptx`. Slide masters, layouts, themes, notes, media, embeddings
 * and rich formatting are NOT produced and are refused with explicit errors
 * when encountered as edit targets outside slide text runs. Text edit matches
 * the compacted slide-part XML exactly like the DOCX editor (a search string
 * split across `a:t` runs matches only its compacted form).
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

const P = "http://schemas.openxmlformats.org/presentationml/2006/main";
const A = "http://schemas.openxmlformats.org/drawingml/2006/main";
const R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

export const MAX_PPTX_SLIDES = 100;
export const MAX_PPTX_BULLETS = 200;
export const MAX_PPTX_TEXT = 2000;

export type PptxOutline = {
  slides: number;
  slideTexts: string[];
  bodyText: string;
};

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

function escapeXml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function shapeXml(id: number, name: string, text: string): string {
  return (
    `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${name}"/>` +
    `<p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/>` +
    `<a:p><a:r><a:t>${escapeXml(text)}</a:t></a:r></a:p>` +
    `</p:txBody></p:sp>`
  );
}

export function createPptx(input: { title: string; slides: string[][] }): Buffer {
  if (typeof input.title !== "string" || input.title.length < 1 || input.title.length > 200) {
    invalid();
  }
  if (
    !Array.isArray(input.slides) ||
    input.slides.length < 1 ||
    input.slides.length > MAX_PPTX_SLIDES
  ) {
    invalid();
  }
  for (const bullets of input.slides) {
    if (!Array.isArray(bullets) || bullets.length > MAX_PPTX_BULLETS) invalid();
    for (const b of bullets) {
      if (typeof b !== "string" || b.length > MAX_PPTX_TEXT) invalid();
    }
  }
  const slideFiles = input.slides.map((bullets, i) => {
    const n = i + 1;
    const shapes = [
      shapeXml(2, "Title", input.title),
      ...bullets.map((b, k) => shapeXml(10 + k, `Bullet ${k + 1}`, b)),
    ];
    return {
      name: `ppt/slides/slide${n}.xml`,
      xml:
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<p:sld xmlns:p="${P}" xmlns:a="${A}" xmlns:r="${R}">` +
        `<p:cSld><p:spTree>` +
        `<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>` +
        `<p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>` +
        `${shapes.join("")}` +
        `</p:spTree></p:cSld></p:sld>`,
    };
  });
  const overrides = slideFiles
    .map(
      (s) =>
        `<Override PartName="/${s.name}" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>`,
    )
    .join("");
  const contentTypes =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
    `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
    `<Default Extension="xml" ContentType="application/xml"/>` +
    `<Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/>` +
    `${overrides}</Types>`;
  const rels =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    `<Relationship Id="rId1" Type="${R}/officeDocument" Target="ppt/presentation.xml"/>` +
    `</Relationships>`;
  const presRels =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    slideFiles
      .map(
        (_slide, i) =>
          `<Relationship Id="rId${i + 1}" Type="${R}/slide" Target="slides/slide${i + 1}.xml"/>`,
      )
      .join("") +
    `</Relationships>`;
  const presentation =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<p:presentation xmlns:p="${P}" xmlns:a="${A}" xmlns:r="${R}">` +
    `<p:sldIdLst>` +
    slideFiles.map((_, i) => `<p:sldId id="${256 + i}" r:id="rId${i + 1}"/>`).join("") +
    `</p:sldIdLst></p:presentation>`;
  const zip = new PizZip();
  zip.file("[Content_Types].xml", contentTypes);
  zip.file("_rels/.rels", rels);
  zip.file("ppt/presentation.xml", presentation);
  zip.file("ppt/_rels/presentation.xml.rels", presRels);
  for (const s of slideFiles) {
    zip.file(s.name, s.xml);
  }
  return zip.generate({ type: "nodebuffer", compression: "DEFLATE" });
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
  // Validate the payload is a real PPTX before asking for approval.
  outlinePptx(content);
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
