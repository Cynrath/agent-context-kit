import { realpathSync } from "node:fs";
import { link, mkdir, mkdtemp, readFile, rm, stat, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  createDocx,
  createPdfGated,
  createWorkbookGated,
  editDocxGated,
  extractPdfText,
  LocalCore,
  outlineDocx,
  PolicyFault,
  readPdfMeta,
  readWorkbook,
  withHeaderFooterParts,
  writeDocxGated,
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
  };
}

describe("ackit local-tools documents (isolated, fictional)", () => {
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
    await rm(root, { recursive: true, force: true });
    await rm(approval, { recursive: true, force: true });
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
    const content = createDocx({
      title: "Quarterly Garden Report",
      heading: "Summary",
      paragraphs: ["The north beds yielded 42 crates.", "Rainfall was 31 mm."],
    });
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
    const base = createDocx({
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
    // file and the loser fails with a spurious transient error.
    const fixed = Date.now();
    const spy = vi.spyOn(Date, "now").mockReturnValue(fixed);
    try {
      const [a, b] = await Promise.all([
        createWorkbookGated(core, "examples/race.xlsx", [{ name: "A", rows: [["a1"]] }], null),
        createWorkbookGated(core, "examples/race.xlsx", [{ name: "B", rows: [["b1"]] }], null),
      ]);
      const final = await readFile(path.join(root, "examples/race.xlsx"));
      const { hash } = await import("../../../packages/local-tools/src/index.js");
      const finalSha = hash(final);
      // Exactly one complete payload wins; nothing torn or mixed.
      expect([a.sha256, b.sha256]).toContain(finalSha);
      const { readdir } = await import("node:fs/promises");
      const leftovers = (await readdir(path.join(root, "examples"))).filter((n) =>
        n.startsWith(".ackit-stage-"),
      );
      expect(leftovers).toEqual([]);
    } finally {
      spy.mockRestore();
    }
  });
});
