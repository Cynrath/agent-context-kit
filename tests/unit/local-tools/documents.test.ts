import { existsSync, realpathSync } from "node:fs";
import {
  link,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  stat,
  unlink,
  utimes,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createDocx,
  createPdfGated,
  createPptx,
  createWorkbookGated,
  editDocxGated,
  editPptxGated,
  extractPdfText,
  LocalCore,
  outlineDocx,
  outlinePptx,
  PolicyFault,
  pptxSlideXmlParts,
  readPdfMeta,
  readWorkbook,
  validateDocxOfficePackage,
  validatePptxOfficePackage,
  withHeaderFooterParts,
  writeDocxGated,
  writePptxGated,
} from "../../../packages/local-tools/src/index.js";

function scratchRoot(): string {
  // Policy roots reject home-nested paths by design (and on Windows the
  // AppData containment of tmpdir()), so tests use a runner-provided or
  // machine-local base outside the user profile. Never hard-code a drive;
  // override with ACKIT_TEST_SCRATCH on exotic hosts. The base is
  // canonicalized because LocalCore resolves roots: a symlinked base
  // (macOS /tmp) would otherwise mismatch derived absolute paths.
  const raw = (() => {
    const override = process.env["ACKIT_TEST_SCRATCH"];
    if (override) return override;
    if (process.platform === "win32") {
      const runnerTemp = process.env["RUNNER_TEMP"];
      if (runnerTemp) return runnerTemp;
      return path.join(path.parse(tmpdir()).root, "Users", "Public");
    }
    return tmpdir();
  })();
  try {
    return realpathSync(raw);
  } catch {
    return raw;
  }
}

function envFor(root: string, approval: string, state: string): NodeJS.ProcessEnv {
  return {
    ...process.env,
    ACKIT_LOCAL_ROOT: root,
    ACKIT_LOCAL_ENABLE_WRITE: "1",
    ACKIT_LOCAL_APPROVAL_DIR: approval,
    ACKIT_LOCAL_STATE_DIR: state,
  } as NodeJS.ProcessEnv;
}

/** Auto-approver simulating the desktop broker: transient link publication. */
function startAutoApprover(approvalDir: string, choice = "once"): () => Promise<void> {
  let stopped = false;
  const seen = new Set<string>();
  // Mirror the production resident broker heartbeat (`lifecycle.ts` touches
  // the `active` marker every 5 s): without it, any single test whose gated
  // work spans the 12 s `active()` liveness window fails closed with
  // APPROVAL_DENIED on slow runners — a fake-fidelity bug, not a product
  // bug. The marker still gates; only its freshness is maintained, exactly
  // as the live broker does.
  const beat = setInterval(() => {
    if (stopped) return;
    const now = new Date();
    void utimes(path.join(approvalDir, "active"), now, now).catch(() => undefined);
  }, 5000);
  async function loop(): Promise<void> {
    while (!stopped) {
      try {
        const { readdir } = await import("node:fs/promises");
        const entries = await readdir(approvalDir).catch(() => [] as string[]);
        for (const entry of entries) {
          if (!entry.endsWith(".request.json") || seen.has(entry)) continue;
          seen.add(entry);
          const id = entry.slice(0, -".request.json".length);
          const decisionPath = path.join(approvalDir, `${id}.decision.json`);
          const tmpPath = path.join(approvalDir, `${id}.tmp`);
          const payload = JSON.stringify({ id, choice });
          try {
            await writeFile(tmpPath, payload, { mode: 0o600 });
            try {
              await link(tmpPath, decisionPath);
              await unlink(tmpPath).catch(() => undefined);
            } catch {
              // Fallback: direct publication (nlink === 1, still valid).
              await writeFile(decisionPath, payload, { mode: 0o600 });
              await unlink(tmpPath).catch(() => undefined);
            }
          } catch {
            // broker best-effort; consent will deny on failure (fail closed)
          }
        }
      } catch {
        // ignore
      }
      await new Promise((r) => setTimeout(r, 25));
    }
  }
  void loop();
  return async () => {
    stopped = true;
    clearInterval(beat);
  };
}

describe("ackit local-tools documents (isolated, fictional)", () => {
  it("auto-approver heartbeats the liveness marker like the resident broker", async () => {
    vi.useFakeTimers();
    try {
      const dir = await mkdtemp(path.join(scratchRoot(), "ackit-doc-beat-"));
      try {
        await writeFile(path.join(dir, "active"), "ok");
        const before = (await stat(path.join(dir, "active"))).mtimeMs;
        const stop = startAutoApprover(dir, "once");
        await vi.advanceTimersByTimeAsync(5100);
        await stop();
        const after = (await stat(path.join(dir, "active"))).mtimeMs;
        // Fails on the pre-heartbeat fake: the marker would be untouched.
        expect(after).toBeGreaterThan(before);
      } finally {
        await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
      }
    } finally {
      vi.useRealTimers();
    }
  });

  let root = "";
  let approval = "";
  let state = "";
  let scratch = "";
  let stopApprover: (() => Promise<void>) | null = null;

  beforeEach(async () => {
    scratch = scratchRoot();
    await mkdir(scratch, { recursive: true });
    root = await mkdtemp(path.join(scratch, "ackit-doc-root-"));
    approval = await mkdtemp(path.join(scratch, "ackit-doc-approval-"));
    state = path.join(root, ".ackit-test-state");
    await mkdir(state, { recursive: true });
    await mkdir(path.join(root, "examples"), { recursive: true });
    await writeFile(path.join(approval, "active"), "ok");
    stopApprover = startAutoApprover(approval, "once");
  });

  afterEach(async () => {
    if (stopApprover) await stopApprover();
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    await rm(approval, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });

  it("creates, reads and verifies a fictional XLSX workbook", async () => {
    const core = await LocalCore.open(envFor(root, approval, state));
    const rows = [
      ["Item", "Qty", "Price"],
      ["Maple desk", 2, 349],
      ["Oak chair", 4, 129],
      ["Total", 1314, ""],
    ];
    const created = await createWorkbookGated(
      core,
      "examples/budget.xlsx",
      [{ name: "Budget", rows }],
      null,
    );
    expect(created.sha256).toHaveLength(64);
    const abs = path.join(root, "examples/budget.xlsx");
    const read = await readWorkbook(abs);
    expect(read.sheetCount).toBe(1);
    expect(read.sheets[0]?.name).toBe("Budget");
    expect(read.sheets[0]?.rows[2]?.[0]).toBe("Oak chair");
    // Re-open proves ZIP integrity; metadata carries no user PII.
    const buf = await readFile(abs);
    expect(buf.subarray(0, 2).toString("ascii")).toBe("PK");
  });

  it("creates, outlines and edits a fictional DOCX, preserving originals on failure", async () => {
    const core = await LocalCore.open(envFor(root, approval, state));
    const content = await createDocx({
      title: "Quarterly Garden Report",
      heading: "Summary",
      paragraphs: ["The north beds yielded 42 crates.", "Rainfall was 31 mm."],
    });
    validateDocxOfficePackage(content);
    const created = await writeDocxGated(core, "examples/report.docx", content, null);
    expect(created.sha256).toHaveLength(64);
    const abs = path.join(root, "examples/report.docx");
    const outline = outlineDocx(await readFile(abs));
    expect(outline.bodyText).toContain("north beds");
    expect(outline.paragraphs).toBeGreaterThan(0);

    const beforeBytes = await readFile(abs);
    const edited = await editDocxGated(core, "examples/report.docx", {
      oldString: "north beds",
      newString: "south beds",
      expectedReplacements: 1,
    });
    expect(edited.part).toBe("word/document.xml");
    const afterOutline = outlineDocx(await readFile(abs));
    expect(afterOutline.bodyText).toContain("south beds");

    // Failed overwrite (wrong expected count) preserves the original bytes.
    const doomed = await readFile(abs);
    await expect(
      editDocxGated(core, "examples/report.docx", {
        oldString: "south beds",
        newString: "east beds",
        expectedReplacements: 5,
      }),
    ).rejects.toThrow();
    expect((await readFile(abs)).equals(doomed)).toBe(true);
    expect(beforeBytes.equals(doomed)).toBe(false);
  });

  it("edits section-two header4/footer4 parts (DOCX regression)", async () => {
    const core = await LocalCore.open(envFor(root, approval, state));
    const base = await createDocx({
      title: "Section Test",
      heading: "Body",
      paragraphs: ["Section two body"],
    });
    // Add section-two header4/footer4 parts like Word numbers them.
    const withSections = withHeaderFooterParts(base, [
      { name: "header4", tag: "hdr", kind: "header", text: "Section two header" },
      { name: "footer4", tag: "ftr", kind: "footer", text: "Section two footer" },
    ]);

    const created = await writeDocxGated(core, "examples/sections.docx", withSections, null);
    expect(created.sha256).toHaveLength(64);
    const outline = outlineDocx(withSections);
    expect(outline.headersFooters.some((h) => h.text.includes("Section two header"))).toBe(true);

    // The regression: the search must reach header4/footer4, not stop at 1-3.
    const edited = await editDocxGated(core, "examples/sections.docx", {
      oldString: "Section two header",
      newString: "Section two header revised",
      expectedReplacements: 1,
    });
    expect(edited.part).toBe("word/header4.xml");
    const after = outlineDocx(await readFile(path.join(root, "examples/sections.docx")));
    expect(after.headersFooters.some((h) => h.text.includes("header revised"))).toBe(true);
  });

  it("creates, outlines and edits a fictional PPTX, preserving originals on failure", async () => {
    const core = await LocalCore.open(envFor(root, approval, state));
    const content = await createPptx({
      title: "Quarterly Garden Review",
      slides: [
        ["North beds yielded 42 crates", "Rainfall was 31 mm"],
        ["South beds plan", "Order seeds"],
      ],
    });
    validatePptxOfficePackage(content);
    const created = await writePptxGated(core, "examples/review.pptx", content, null);
    expect(created.sha256).toHaveLength(64);
    const abs = path.join(root, "examples/review.pptx");
    const outline = outlinePptx(await readFile(abs));
    expect(outline.slides).toBe(2);
    expect(outline.slideTexts[0]).toContain("North beds");
    expect(outline.slideTexts[1]).toContain("Order seeds");
    expect(outline.bodyText).toContain("Quarterly Garden Review");
    // Re-open proves ZIP integrity; PK magic, no raw-text container.
    expect((await readFile(abs)).subarray(0, 2).toString("ascii")).toBe("PK");

    const edited = await editPptxGated(core, "examples/review.pptx", {
      oldString: "North beds",
      newString: "East beds",
      expectedReplacements: 1,
    });
    expect(edited.part).toBe("ppt/slides/slide1.xml");
    const afterOutline = outlinePptx(await readFile(abs));
    expect(afterOutline.slideTexts[0]).toContain("East beds");

    // Failed overwrite (wrong expected count) preserves the original bytes.
    const doomed = await readFile(abs);
    await expect(
      editPptxGated(core, "examples/review.pptx", {
        oldString: "East beds",
        newString: "West beds",
        expectedReplacements: 5,
      }),
    ).rejects.toThrow(/Expected 5 occurrence/);
    expect((await readFile(abs)).equals(doomed)).toBe(true);
  });

  it("refuses malformed, oversized and out-of-contract PPTX inputs", async () => {
    const core = await LocalCore.open(envFor(root, approval, state));
    expect(() => outlinePptx(Buffer.from("not a zip"))).toThrow(/Invalid PPTX/);
    await expect(createPptx({ title: "T", slides: [[]] })).resolves.toBeInstanceOf(Buffer);
    // No slide parts at all: a ZIP that is not a presentation fails closed.
    // Built by hand (stored entries, node:zlib CRC) so the test never
    // depends on a ZIP library outside the product code.
    const { crc32 } = await import("node:zlib");
    const storedZip = (files: Array<{ name: string; data: string }>): Buffer => {
      const chunks: Buffer[] = [];
      const central: Buffer[] = [];
      let offset = 0;
      for (const f of files) {
        const name = Buffer.from(f.name, "utf8");
        const data = Buffer.from(f.data, "utf8");
        const crc = crc32(data);
        const local = Buffer.alloc(30 + name.length);
        local.writeUInt32LE(0x04034b50, 0);
        local.writeUInt16LE(20, 4);
        local.writeUInt16LE(0, 6);
        local.writeUInt16LE(0, 8);
        local.writeUInt16LE(0, 10);
        local.writeUInt16LE(0, 12);
        local.writeUInt32LE(crc >>> 0, 14);
        local.writeUInt32LE(data.length, 18);
        local.writeUInt32LE(data.length, 22);
        local.writeUInt16LE(name.length, 26);
        local.writeUInt16LE(0, 28);
        name.copy(local, 30);
        const cd = Buffer.alloc(46 + name.length);
        cd.writeUInt32LE(0x02014b50, 0);
        cd.writeUInt16LE(20, 4);
        cd.writeUInt16LE(20, 6);
        cd.writeUInt16LE(0, 8);
        cd.writeUInt16LE(0, 10);
        cd.writeUInt16LE(0, 12);
        cd.writeUInt16LE(0, 14);
        cd.writeUInt32LE(crc >>> 0, 16);
        cd.writeUInt32LE(data.length, 20);
        cd.writeUInt32LE(data.length, 24);
        cd.writeUInt16LE(name.length, 28);
        cd.writeUInt16LE(0, 30);
        cd.writeUInt16LE(0, 32);
        cd.writeUInt16LE(0, 34);
        cd.writeUInt16LE(0, 36);
        cd.writeUInt32LE(0, 38);
        cd.writeUInt32LE(offset, 42);
        name.copy(cd, 46);
        chunks.push(local, data);
        central.push(cd);
        offset += local.length + data.length;
      }
      const cdStart = offset;
      const cdSize = central.reduce((n, b) => n + b.length, 0);
      const end = Buffer.alloc(22);
      end.writeUInt32LE(0x06054b50, 0);
      end.writeUInt16LE(0, 4);
      end.writeUInt16LE(0, 6);
      end.writeUInt16LE(central.length, 8);
      end.writeUInt16LE(central.length, 10);
      end.writeUInt32LE(cdSize, 12);
      end.writeUInt32LE(cdStart, 16);
      end.writeUInt16LE(0, 20);
      return Buffer.concat([...chunks, ...central, end]);
    };
    const noSlides = storedZip([
      { name: "[Content_Types].xml", data: "<Types/>" },
      { name: "ppt/presentation.xml", data: "<p:presentation/>" },
    ]);
    expect(() => outlinePptx(noSlides)).toThrow(/no slide parts/);
    // Bounds enforced before approval, not after.
    await expect(createPptx({ title: "", slides: [["x"]] })).rejects.toThrow(PolicyFault);
    await expect(createPptx({ title: "T", slides: [] })).rejects.toThrow(PolicyFault);
    await expect(createPptx({ title: "T", slides: [new Array(201).fill("b")] })).rejects.toThrow(
      PolicyFault,
    );
    // Digest mismatch on write fails before approval is consumed.
    await expect(
      writePptxGated(
        core,
        "examples/refused.pptx",
        await createPptx({ title: "T", slides: [["x"]] }),
        "0".repeat(64),
      ),
    ).rejects.toThrow();
  });

  it("paginates measured bullet overflow and rejects unframeable titles", async () => {
    const core = await LocalCore.open(envFor(root, approval, state));
    // 20 one-line bullets cannot fit one measured content zone: readable
    // continuation slide(s), no clipping, every bullet still outlined.
    const many = Array.from({ length: 20 }, (_, i) => `Measured bullet number ${i + 1}`);
    const paged = await createPptx({ title: "Fit Test", slides: [many] });
    validatePptxOfficePackage(paged);
    const outline = outlinePptx(paged);
    expect(outline.slides).toBeGreaterThan(1);
    expect(outline.bodyText).toContain("Measured bullet number 20");
    const created = await writePptxGated(core, "examples/fit.pptx", paged, null);
    expect(created.sha256).toHaveLength(64);
    // A title needing more than two measured title-band lines is an explicit
    // error, never silent clipping (stays within the 200-char input bound).
    await expect(
      createPptx({ title: `Fit Test ${"uzun başlık metni ".repeat(10)}`, slides: [["x"]] }),
    ).rejects.toThrow(/Title too long/);
    // Two-column content larger than the measured zone fails explicitly.
    const huge = Array.from(
      { length: 60 },
      (_, i) => `Column filler line ${i + 1} with padding text`,
    );
    await expect(
      createPptx({ title: "Fit Test", slides: [{ kind: "columns", left: huge, right: ["ok"] }] }),
    ).rejects.toThrow(/too large for one slide/);
  });

  it("creates and reads a fictional PDF with renderer network guard", async () => {
    const core = await LocalCore.open(envFor(root, approval, state));
    const created = await createPdfGated(
      core,
      "examples/notes.pdf",
      ["ACKit garden log", "Bed A: 12 sprouts", "Bed B: 9 sprouts"],
      null,
    );
    expect(created.pages).toBe(1);
    const abs = path.join(root, "examples/notes.pdf");
    const meta = await readPdfMeta(abs);
    expect(meta.pages).toBe(1);
    expect(meta.bytes).toBeGreaterThan(500);
    const parsed = await extractPdfText(abs);
    expect(parsed.pages).toBeGreaterThanOrEqual(1);
    expect(parsed.text).toContain("garden log");

    // Network guard: remote URLs are refused before approval.
    await expect(
      createPdfGated(core, "examples/evil.pdf", ["see https://example.com/x"], null),
    ).rejects.toBeInstanceOf(PolicyFault);
    const st = await stat(abs);
    expect(st.size).toBe(meta.bytes);
  });

  it("refuses arrow glyphs the embedded font cannot render instead of writing NUL", async () => {
    // Root cause: the vendored Noto subset maps U+2190–U+2194 to `.notdef`,
    // whose ToUnicode entry extracts as U+0000. Creation must fail closed.
    const core = await LocalCore.open(envFor(root, approval, state));
    await expect(
      createPdfGated(core, "examples/arrow.pdf", ["Step A → Step B"], null),
    ).rejects.toThrow(/PDF_UNSUPPORTED_GLYPH/);
    await expect(
      createPdfGated(core, "examples/arrow.pdf", ["Step A → Step B"], null),
    ).rejects.toBeInstanceOf(PolicyFault);
    expect(existsSync(path.join(root, "examples/arrow.pdf"))).toBe(false);
  });

  it("round-trips covered symbols through extract without NUL", async () => {
    const core = await LocalCore.open(envFor(root, approval, state));
    const line = "Bullets • and ellipsis … and quotes «» and euro € 7";
    const created = await createPdfGated(core, "examples/symbols.pdf", [line], null);
    expect(created.pages).toBe(1);
    const parsed = await extractPdfText(path.join(root, "examples/symbols.pdf"));
    expect(parsed.text).toContain("•");
    expect(parsed.text).toContain("…");
    expect(parsed.text).toContain("«»");
    expect(parsed.text).not.toContain("\0");
  });

  it("UTF-8 round-trip preserves originals and denies without broker", async () => {
    const core = await LocalCore.open(envFor(root, approval, state));
    const target = path.join(root, "notes.txt");
    await writeFile(target, "fictional log line one\n");
    const written = await core.writeText(
      target,
      "fictional log line one\nline two\n",
      await core.digest(target),
    );
    expect(written.sha256).toHaveLength(64);
    expect(await core.readText(target)).toContain("line two");

    // Wrong digest preserves the file.
    const kept = await readFile(target);
    await expect(core.writeText(target, "overwrite", "0".repeat(64))).rejects.toBeInstanceOf(
      PolicyFault,
    );
    expect((await readFile(target)).equals(kept)).toBe(true);

    // Stale digest (concurrent-write race): second writer loses, original kept.
    const fresh = await core.digest(target);
    await core.writeText(target, "fictional log line one\nline two\nline three\n", fresh);
    const raced = await readFile(target);
    await expect(core.writeText(target, "stale overwrite", fresh)).rejects.toBeInstanceOf(
      PolicyFault,
    );
    expect((await readFile(target)).equals(raced)).toBe(true);

    // No broker: approval fails closed (authorize denies without consent).
    const quiet = await LocalCore.open(envFor(root, path.join(root, "nope"), state));
    await expect(quiet.authorize("WRITE FILE", target, "preview")).rejects.toThrow();
  });

  it("stages concurrent writers independently (no shared staging names)", async () => {
    const { vi } = await import("vitest");
    const core = await LocalCore.open(envFor(root, approval, state));
    // Pin the clock so both writers derive the same legacy timestamp-based
    // staging name: with shared names one writer consumes the other's staging
    // file and the loser fails with a spurious transient error. Staging
    // names stay unique per writer (timestamp + random suffix).
    //
    // Same-path concurrent writes are last-writer-wins by design, guarded by
    // the TOCTOU digest recheck: whichever writer commits second finds a
    // changed digest and fails closed with INVALID_ARGUMENT instead of
    // overwriting blindly. At least one writer always succeeds (the loser
    // can only fail *after* the winner committed), the loser never leaves
    // torn content, and no staging files leak either way.
    const fixed = Date.now();
    const spy = vi.spyOn(Date, "now").mockReturnValue(fixed);
    try {
      const results = await Promise.allSettled([
        createWorkbookGated(core, "examples/race.xlsx", [{ name: "A", rows: [["a1"]] }], null),
        createWorkbookGated(core, "examples/race.xlsx", [{ name: "B", rows: [["b1"]] }], null),
      ]);
      const fulfilled = results.filter(
        (r): r is PromiseFulfilledResult<{ path: string; sha256: string }> =>
          r.status === "fulfilled",
      );
      expect(fulfilled.length).toBeGreaterThanOrEqual(1);
      for (const r of results) {
        if (r.status === "rejected") expect(String(r.reason)).toMatch(/INVALID_ARGUMENT/);
      }
      const final = await readFile(path.join(root, "examples/race.xlsx"));
      const { hash } = await import("../../../packages/local-tools/src/index.js");
      const finalSha = hash(final);
      // Exactly one complete payload wins; nothing torn or mixed.
      expect(fulfilled.map((f) => f.value.sha256)).toContain(finalSha);
      const { readdir } = await import("node:fs/promises");
      const leftovers = (await readdir(path.join(root, "examples"))).filter((n) =>
        n.startsWith(".ackit-stage-"),
      );
      expect(leftovers).toEqual([]);
    } finally {
      spy.mockRestore();
    }
  });

  it("produces Office-compatible rich outputs with Turkish Unicode and no data loss", async () => {
    const core = await LocalCore.open(envFor(root, approval, state));
    // Rich typed PPTX: section + columns + cards + table + flow all validate
    // as a real Office package and round-trip through the outline reader.
    const rich = await createPptx({
      title: "Fictional Product Review",
      slides: [
        { kind: "section", title: "Fictional Product", body: "Evidence with fictional data" },
        {
          kind: "columns",
          title: "Two columns",
          left: ["Left point one"],
          right: ["Right point one"],
        },
        {
          kind: "cards",
          title: "Cards",
          cards: [
            { heading: "Card one", body: "First card body" },
            { heading: "Card two", body: "Second card body" },
          ],
        },
        {
          kind: "table",
          title: "Table",
          table: {
            headers: ["Item", "Qty"],
            rows: [
              ["Maple desk", "2"],
              ["Oak chair", "4"],
            ],
          },
        },
        { kind: "flow", title: "Flow", steps: ["Context", "Evidence", "Verification"] },
      ],
    });
    validatePptxOfficePackage(rich);
    const richOutline = outlinePptx(rich);
    expect(richOutline.slides).toBe(5);
    expect(richOutline.bodyText).toContain("Card one");
    expect(richOutline.bodyText).toContain("Verification");
    // Legacy shape without masters/layouts/themes fails the validator.
    expect(() => validatePptxOfficePackage(Buffer.from("not a zip"))).toThrow(/Invalid PPTX/);

    // Rich DOCX with bullets + table validates with real styles/sections.
    const docxBuf = await createDocx({
      title: "Fictional Technical Summary",
      heading: "Overview",
      paragraphs: ["First paragraph with fictional data."],
      bullets: ["First bullet", "Second bullet"],
      table: {
        headers: ["Feature", "Status"],
        rows: [
          ["Reader", "Present"],
          ["Writer", "Present"],
        ],
      },
    });
    validateDocxOfficePackage(docxBuf);
    expect(outlineDocx(docxBuf).bodyText).toContain("Technical Summary");

    // Turkish PDF: embedded Unicode round-trips exactly, long lines kept.
    const longLine = `ÇĞİÖŞÜ çğıöşü İ ı — ${"fictional evidence ".repeat(12).trim()}`;
    const pdfCreated = await createPdfGated(
      core,
      "examples/turkish.pdf",
      [
        "# Fictional Turkish Brochure",
        "## Overview",
        longLine,
        "- first bullet",
        "| A | B |",
        "| 1 | 2 |",
      ],
      null,
      { title: "Fictional Turkish Brochure" },
    );
    expect(pdfCreated.pages).toBeGreaterThanOrEqual(1);
    const turkishText = await extractPdfText(path.join(root, "examples/turkish.pdf"));
    expect(turkishText.text).toContain("ÇĞİÖŞÜ");
    expect(turkishText.text).toContain("çğıöşü");
    expect(turkishText.text).toContain("fictional evidence fictional evidence");

    // Styled XLSX with typed options keeps values and types intact.
    const styled = await createWorkbookGated(
      core,
      "examples/styled.xlsx",
      [
        {
          name: "Features",
          rows: [
            ["Feature", "Count", "Active"],
            ["Reader", 12, true],
            ["Writer", 8, false],
          ],
          style: { columnWidths: [24, 12, 12], numberFormats: ["General", "0", "General"] },
        },
      ],
      null,
    );
    expect(styled.sha256).toHaveLength(64);
    const book = await readWorkbook(path.join(root, "examples/styled.xlsx"));
    expect(book.sheets[0]?.rows[1]?.[0]).toBe("Reader");
    expect(book.sheets[0]?.rows[1]?.[1]).toBe(12);
    expect(book.sheets[0]?.rows[1]?.[2]).toBe(true);
    await expect(
      createWorkbookGated(
        core,
        "examples/badfmt.xlsx",
        [{ name: "S", rows: [["a"]], style: { numberFormats: ["=SUM(A1)"] } }],
        null,
      ),
    ).rejects.toThrow();
  });

  it("keeps PDF table text inside row bounds and repeats the header on page splits", async () => {
    const core = await LocalCore.open(envFor(root, approval, state));
    const header = "| Feature | Status | Evidence |";
    const rows = Array.from(
      { length: 45 },
      (_, i) => `| Fictional feature ${i + 1} | Present | Row ${i + 1} evidence |`,
    );
    const created = await createPdfGated(
      core,
      "examples/table-split.pdf",
      ["# Fictional Table Split", "## Matrix", header, ...rows],
      null,
      { title: "Fictional Table Split" },
    );
    expect(created.pages).toBeGreaterThanOrEqual(2);
    const parsed = await extractPdfText(path.join(root, "examples/table-split.pdf"));
    expect(parsed.pages).toBeGreaterThanOrEqual(2);
    const headerHits = parsed.text.split("Feature").length - 1;
    expect(headerHits).toBeGreaterThanOrEqual(2);
    for (let i = 1; i <= 45; i += 1) {
      expect(parsed.text).toContain(`Fictional feature ${i}`);
    }
  });

  it("renders PPTX cards as separate paragraphs with no autofit growth", async () => {
    const buf = Buffer.from(
      await createPptx({
        title: "Card Paragraph Check",
        slides: [
          {
            kind: "cards",
            title: "Permissions",
            cards: [
              { heading: "Okuma", body: "Oturumluk izin, her islemde yeniden dogrulanir." },
              { heading: "Yazma", body: "Ozet ve onay, atomik yayin." },
            ],
          },
        ],
      }),
    );
    validatePptxOfficePackage(buf);
    const parts = pptxSlideXmlParts(buf);
    expect(parts.length).toBe(1);
    const slide = parts[0] ?? "";
    expect(slide).toContain("Okuma");
    expect(slide).toContain("Oturumluk");
    const headingIdx = slide.indexOf("Okuma");
    const bodyIdx = slide.indexOf("Oturumluk");
    expect(headingIdx).toBeGreaterThanOrEqual(0);
    expect(bodyIdx).toBeGreaterThan(headingIdx);
    const between = slide.slice(headingIdx, bodyIdx);
    expect(between).toContain("</a:p>");
    expect(between).toContain("<a:p>");
    expect(slide).not.toMatch(/autofit="spAutoFit"/);
    expect(slide).not.toMatch(/autofit="shrink"/);
    const outline = outlinePptx(buf);
    expect(outline.bodyText).toContain("Okuma");
    expect(outline.bodyText).toContain("Oturumluk");
  });
});
