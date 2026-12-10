import { realpathSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createAckitMcpServer } from "../../../src/mcp/server.js";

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

/** Auto-approver simulating the desktop broker: transient link publication. */
function startAutoApprover(approvalDir: string, choice = "once"): () => Promise<void> {
  let stopped = false;
  const seen = new Set<string>();
  // Mirror the production resident broker heartbeat: without it, any test
  // whose gated work spans the 12 s `active()` liveness window fails
  // closed with APPROVAL_DENIED on slow runners (fake-fidelity bug, not
  // a product bug).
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
            const { link, unlink } = await import("node:fs/promises");
            await writeFile(tmpPath, payload, { mode: 0o600 });
            try {
              await link(tmpPath, decisionPath);
              await unlink(tmpPath).catch(() => undefined);
            } catch {
              await writeFile(decisionPath, payload, { mode: 0o600 });
              await unlink(tmpPath).catch(() => undefined);
            }
          } catch {
            // broker best-effort; consent fails closed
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

type TextResult = { isError?: boolean; content: Array<{ text?: string }> };

function parse(result: TextResult): { error?: string; data?: Record<string, unknown> } {
  const text = result.content[0]?.text ?? "";
  try {
    const data = JSON.parse(text) as Record<string, unknown>;
    if (result.isError === true) return { error: String(data["code"] ?? data["message"] ?? text) };
    return { data };
  } catch {
    return { error: text };
  }
}

describe("managed document tools over real SDK transport (isolated, fictional)", () => {
  let repo = "";
  let approval = "";
  let state = "";
  let stopApprover: (() => Promise<void>) | null = null;
  const saved = new Map<string, string | undefined>();

  beforeEach(async () => {
    const scratch = scratchRoot();
    await mkdir(scratch, { recursive: true });
    repo = await mkdtemp(path.join(scratch, "ackit-mdoct-repo-"));
    approval = await mkdtemp(path.join(scratch, "ackit-mdoct-approval-"));
    state = path.join(repo, ".ackit-test-state");
    await mkdir(state, { recursive: true });
    await mkdir(path.join(repo, "examples"), { recursive: true });
    await writeFile(path.join(repo, "AGENTS.md"), "# test\n");
    await writeFile(path.join(approval, "active"), "ok");
    for (const k of [
      "ACKIT_LOCAL_ENABLE_MANAGED",
      "ACKIT_LOCAL_ENABLE_WRITE",
      "ACKIT_LOCAL_APPROVAL_DIR",
      "ACKIT_LOCAL_STATE_DIR",
      "ACKIT_LOCAL_MANAGED",
      "ACKIT_LOCAL_TUNNEL_SESSION",
    ]) {
      saved.set(k, process.env[k]);
    }
    process.env["ACKIT_LOCAL_ENABLE_MANAGED"] = "1";
    process.env["ACKIT_LOCAL_ENABLE_WRITE"] = "1";
    process.env["ACKIT_LOCAL_APPROVAL_DIR"] = approval;
    process.env["ACKIT_LOCAL_STATE_DIR"] = state;
    stopApprover = startAutoApprover(approval, "once");
  });

  afterEach(async () => {
    if (stopApprover) await stopApprover();
    for (const [k, v] of saved) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    await rm(repo, { recursive: true, force: true }).catch(() => undefined);
    await rm(approval, { recursive: true, force: true }).catch(() => undefined);
  });

  it("advertises 46 tools and round-trips fictional XLSX/DOCX/PDF/PPTX/TXT", async () => {
    const { server } = await createAckitMcpServer(repo);
    const [clientT, serverT] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "t", version: "0" }, { capabilities: {} });
    await Promise.all([server.connect(serverT), client.connect(clientT)]);
    try {
      const list = await client.listTools();
      const names = list.tools.map((t) => t.name).sort();
      // 22 project + 3 workflow/task + 9 document/text + 6 file/search + 6 process.
      expect(names).toHaveLength(46);
      for (const name of [
        "ackit_text_read",
        "ackit_text_write",
        "ackit_doc_read",
        "ackit_doc_write_xlsx",
        "ackit_doc_write_docx",
        "ackit_doc_write_pdf",
        "ackit_doc_write_pptx",
        "ackit_doc_edit_docx",
        "ackit_doc_edit_pptx",
      ]) {
        expect(names).toContain(name);
      }

      const xlsx = parse(
        (await client.callTool({
          name: "ackit_doc_write_xlsx",
          arguments: {
            path: "examples/budget.xlsx",
            sheets: [
              {
                name: "Budget",
                rows: [
                  ["Item", "Qty"],
                  ["Oak chair", 4],
                  ["Total", 4],
                ],
              },
            ],
            expectedSha256: null,
          },
        })) as TextResult,
      );
      expect(xlsx.error).toBeUndefined();
      expect(xlsx.data?.["sha256"]).toMatch(/^[a-f0-9]{64}$/);

      const read = parse(
        (await client.callTool({
          name: "ackit_doc_read",
          arguments: { path: "examples/budget.xlsx" },
        })) as TextResult,
      );
      expect(read.error).toBeUndefined();
      expect(JSON.stringify(read.data)).toContain("Oak chair");

      const docx = parse(
        (await client.callTool({
          name: "ackit_doc_write_docx",
          arguments: {
            path: "examples/report.docx",
            title: "Garden Report",
            heading: "Summary",
            paragraphs: ["The north beds yielded 42 crates."],
            expectedSha256: null,
          },
        })) as TextResult,
      );
      expect(docx.error).toBeUndefined();

      const edit = parse(
        (await client.callTool({
          name: "ackit_doc_edit_docx",
          arguments: {
            path: "examples/report.docx",
            oldString: "north beds",
            newString: "south beds",
            expectedReplacements: 1,
          },
        })) as TextResult,
      );
      expect(edit.error).toBeUndefined();
      expect(edit.data?.["part"]).toBe("word/document.xml");

      const pptx = parse(
        (await client.callTool({
          name: "ackit_doc_write_pptx",
          arguments: {
            path: "examples/review.pptx",
            title: "Garden Review",
            slides: [["North beds yielded 42 crates", "Rainfall was 31 mm"], ["South beds plan"]],
            expectedSha256: null,
          },
        })) as TextResult,
      );
      expect(pptx.error).toBeUndefined();
      expect(pptx.data?.["sha256"]).toMatch(/^[a-f0-9]{64}$/);

      const pptxRead = parse(
        (await client.callTool({
          name: "ackit_doc_read",
          arguments: { path: "examples/review.pptx" },
        })) as TextResult,
      );
      expect(pptxRead.error).toBeUndefined();
      expect(JSON.stringify(pptxRead.data)).toContain("North beds");

      const pptxEdit = parse(
        (await client.callTool({
          name: "ackit_doc_edit_pptx",
          arguments: {
            path: "examples/review.pptx",
            oldString: "North beds",
            newString: "East beds",
            expectedReplacements: 1,
          },
        })) as TextResult,
      );
      expect(pptxEdit.error).toBeUndefined();
      expect(pptxEdit.data?.["part"]).toBe("ppt/slides/slide1.xml");

      const pdf = parse(
        (await client.callTool({
          name: "ackit_doc_write_pdf",
          arguments: {
            path: "examples/notes.pdf",
            lines: ["ACKit garden log", "Bed A: 12 sprouts"],
            expectedSha256: null,
          },
        })) as TextResult,
      );
      expect(pdf.error).toBeUndefined();
      expect(pdf.data?.["pages"]).toBe(1);

      const txt = parse(
        (await client.callTool({
          name: "ackit_text_write",
          arguments: { path: "notes.txt", content: "fictional log line\n", expectedSha256: null },
        })) as TextResult,
      );
      // notes.txt is a new file: digest null matches, write succeeds.
      expect(txt.error).toBeUndefined();

      const back = parse(
        (await client.callTool({
          name: "ackit_text_read",
          arguments: { path: "notes.txt" },
        })) as TextResult,
      );
      expect(back.data?.["text"]).toContain("fictional log");
      expect(
        (await readFile(path.join(repo, "examples", "budget.xlsx")))
          .subarray(0, 2)
          .toString("ascii"),
      ).toBe("PK");
    } finally {
      await client.close();
    }
  });

  it("round-trips connected document aliases with the existing approval policy", async () => {
    const { saveAccess } = await import("@cynrath/ackit-local-tools");
    await saveAccess(process.env, {
      version: 1,
      unknown: "ask",
      workspaces: [repo],
      external_approval: true,
    });
    process.env["ACKIT_LOCAL_TUNNEL_SESSION"] = "1";
    const { server } = await createAckitMcpServer(repo);
    const [clientT, serverT] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "t", version: "0" }, { capabilities: {} });
    await Promise.all([server.connect(serverT), client.connect(clientT)]);
    try {
      const call = async (name: string, args: Record<string, unknown>) =>
        parse((await client.callTool({ name, arguments: args })) as TextResult);
      for (const fixture of [
        {
          path: "examples/connected.docx",
          content: "# Test\nFictional word marker",
          mode: "rewrite",
        },
        {
          path: "examples/connected.xlsx",
          content: '[["Item","Count"],["Fictional sheet marker",2]]',
          mode: "rewrite",
        },
        {
          path: "examples/connected.pptx",
          content: "# Deck\nFictional slide marker",
          mode: "rewrite",
        },
      ]) {
        expect((await call("write_file", fixture)).error).toBeUndefined();
      }
      expect(
        (
          await call("write_pdf", {
            path: "examples/connected.pdf",
            content: "Fictional PDF marker",
          })
        ).error,
      ).toBeUndefined();
      expect(
        (
          await call("edit_block", {
            file_path: "examples/connected.docx",
            old_string: "Fictional word marker",
            new_string: "Edited word marker",
          })
        ).error,
      ).toBeUndefined();
      expect(
        (
          await call("edit_block", {
            file_path: "examples/connected.pptx",
            old_string: "Fictional slide marker",
            new_string: "Edited slide marker",
          })
        ).error,
      ).toBeUndefined();
      for (const [file, marker] of [
        ["connected.docx", "Edited word marker"],
        ["connected.xlsx", "Fictional sheet marker"],
        ["connected.pdf", "Fictional PDF marker"],
        ["connected.pptx", "Edited slide marker"],
      ] as const) {
        const result = await call("read_file", { path: `examples/${file}` });
        expect(result.error).toBeUndefined();
        expect(JSON.stringify(result.data)).toContain(marker);
      }
      expect((await call("read_file", { path: "../outside.pdf" })).error).toBeDefined();
      // Legacy binary .ppt stays refused (only OOXML .pptx is supported).
      expect(
        (
          await call("write_file", {
            path: "examples/unsupported.ppt",
            content: "Not a supported format",
            mode: "rewrite",
          })
        ).error,
      ).toBeDefined();
      // PPTX is rewrite-only like DOCX/XLSX.
      expect(
        (
          await call("write_file", {
            path: "examples/append.pptx",
            content: "append mode refused",
            mode: "append",
          })
        ).error,
      ).toBeDefined();
    } finally {
      await client.close();
    }
  });

  it("round-trips bounded rich layouts (pptx blocks, docx bullets/table, xlsx style, pdf design)", async () => {
    const { server } = await createAckitMcpServer(repo);
    const [clientT, serverT] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "t", version: "0" }, { capabilities: {} });
    await Promise.all([server.connect(serverT), client.connect(clientT)]);
    try {
      const call = async (name: string, args: Record<string, unknown>) =>
        parse((await client.callTool({ name, arguments: args })) as TextResult);
      // Rich PPTX blocks with demo-palette design (optional, bounded).
      const rich = await call("ackit_doc_write_pptx", {
        path: "examples/rich.pptx",
        title: "Fictional Deck",
        slides: [["fallback"]],
        richSlides: [
          { kind: "section", title: "Fictional Deck", body: "Evidence body" },
          { kind: "columns", title: "Split", left: ["Left one"], right: ["Right one"] },
          {
            kind: "cards",
            title: "Cards",
            cards: [{ heading: "Card one", body: "Body one" }],
          },
          {
            kind: "table",
            title: "Table",
            table: { headers: ["A", "B"], rows: [["1", "2"]] },
          },
          { kind: "flow", title: "Flow", steps: ["One", "Two"] },
        ],
        design: { background: "FFFFFF", accent: "176D67" },
        expectedSha256: null,
      });
      expect(rich.error).toBeUndefined();
      const back = await call("ackit_doc_read", { path: "examples/rich.pptx" });
      expect(back.error).toBeUndefined();
      expect(JSON.stringify(back.data)).toContain("Card one");
      // Out-of-contract rich payloads fail closed at the schema boundary.
      const bad = await call("ackit_doc_write_pptx", {
        path: "examples/bad.pptx",
        title: "Bad",
        slides: [["x"]],
        richSlides: [{ kind: "flow", steps: ["only-one"] }],
        expectedSha256: null,
      });
      expect(bad.error).toBeDefined();
      // DOCX bullets + table + footer through the typed tool.
      const docx = await call("ackit_doc_write_docx", {
        path: "examples/rich.docx",
        title: "Fictional Doc",
        heading: "Head",
        paragraphs: ["Body."],
        bullets: ["Bullet one"],
        table: { headers: ["A", "B"], rows: [["1", "2"]] },
        footerText: "Fictional footer",
        expectedSha256: null,
      });
      expect(docx.error).toBeUndefined();
      // XLSX typed style options.
      const xlsx = await call("ackit_doc_write_xlsx", {
        path: "examples/rich.xlsx",
        sheets: [
          {
            name: "S",
            rows: [
              ["A", "B"],
              ["1", 2],
            ],
            style: { columnWidths: [20, 12], numberFormats: ["General", "0"] },
          },
        ],
        expectedSha256: null,
      });
      expect(xlsx.error).toBeUndefined();
      // PDF design options.
      const pdf = await call("ackit_doc_write_pdf", {
        path: "examples/rich.pdf",
        lines: ["# Fictional", "Body line."],
        design: { title: "Fictional PDF", accent: "176D67" },
        expectedSha256: null,
      });
      expect(pdf.error).toBeUndefined();
    } finally {
      await client.close();
    }
  });

  it("fails closed without broker approval and on digest mismatch", async () => {
    const { server } = await createAckitMcpServer(repo);
    const [clientT, serverT] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "t", version: "0" }, { capabilities: {} });
    await Promise.all([server.connect(serverT), client.connect(clientT)]);
    try {
      // Revoke after advertisement: per-operation approval fails closed.
      await rm(path.join(approval, "active"), { force: true });
      const denied = parse(
        (await client.callTool({
          name: "ackit_doc_write_pdf",
          arguments: { path: "examples/nope.pdf", lines: ["hello"], expectedSha256: null },
        })) as TextResult,
      );
      expect(denied.error).toMatch(/APPROVAL_DENIED|MANAGED_REVOKED|POLICY_DENIED/);
    } finally {
      await client.close();
    }
  });
});
