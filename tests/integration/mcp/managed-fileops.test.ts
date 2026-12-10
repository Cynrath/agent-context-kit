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
        const { readdir, link, unlink } = await import("node:fs/promises");
        const entries = await readdir(approvalDir).catch(() => [] as string[]);
        for (const entry of entries) {
          if (!entry.endsWith(".request.json") || seen.has(entry)) continue;
          seen.add(entry);
          const id = entry.slice(0, -".request.json".length);
          const payload = JSON.stringify({ id, choice });
          try {
            await writeFile(path.join(approvalDir, `${id}.tmp`), payload, { mode: 0o600 });
            try {
              await link(
                path.join(approvalDir, `${id}.tmp`),
                path.join(approvalDir, `${id}.decision.json`),
              );
              await unlink(path.join(approvalDir, `${id}.tmp`)).catch(() => undefined);
            } catch {
              await writeFile(path.join(approvalDir, `${id}.decision.json`), payload, {
                mode: 0o600,
              });
            }
          } catch {
            // fail closed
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

describe("managed file/search tools over real SDK transport (isolated, fictional)", () => {
  let repo = "";
  let approval = "";
  let state = "";
  let stopApprover: (() => Promise<void>) | null = null;
  const saved = new Map<string, string | undefined>();

  beforeEach(async () => {
    const scratch = scratchRoot();
    await mkdir(scratch, { recursive: true });
    repo = await mkdtemp(path.join(scratch, "ackit-mfile-repo-"));
    approval = await mkdtemp(path.join(scratch, "ackit-mfile-approval-"));
    state = path.join(repo, ".ackit-test-state");
    await mkdir(state, { recursive: true });
    await writeFile(path.join(repo, "AGENTS.md"), "# test\n");
    await writeFile(path.join(approval, "active"), "ok");
    for (const k of [
      "ACKIT_LOCAL_ENABLE_MANAGED",
      "ACKIT_LOCAL_ENABLE_WRITE",
      "ACKIT_LOCAL_ENABLE_SEARCH",
      "ACKIT_LOCAL_APPROVAL_DIR",
      "ACKIT_LOCAL_STATE_DIR",
      "ACKIT_LOCAL_MANAGED",
      "ACKIT_LOCAL_TUNNEL_SESSION",
    ]) {
      saved.set(k, process.env[k]);
    }
    process.env["ACKIT_LOCAL_ENABLE_MANAGED"] = "1";
    process.env["ACKIT_LOCAL_ENABLE_WRITE"] = "1";
    process.env["ACKIT_LOCAL_ENABLE_SEARCH"] = "1";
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

  it("round-trips mkdir, text, move, list, read-many and search", async () => {
    const { server } = await createAckitMcpServer(repo);
    const [clientT, serverT] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "t", version: "0" }, { capabilities: {} });
    await Promise.all([server.connect(serverT), client.connect(clientT)]);
    try {
      const names = (await client.listTools()).tools.map((t) => t.name);
      for (const name of [
        "ackit_fs_list",
        "ackit_fs_read_many",
        "ackit_fs_mkdir",
        "ackit_fs_move",
        "ackit_search",
      ]) {
        expect(names).toContain(name);
      }

      const made = parse(
        (await client.callTool({
          name: "ackit_fs_mkdir",
          arguments: { path: "inbox" },
        })) as TextResult,
      );
      expect(made.error).toBeUndefined();

      const wrote = parse(
        (await client.callTool({
          name: "ackit_text_write",
          arguments: {
            path: "inbox/field-note.txt",
            content: "fictional sparrow count 7\n",
            expectedSha256: null,
          },
        })) as TextResult,
      );
      expect(wrote.error).toBeUndefined();

      const listed = parse(
        (await client.callTool({
          name: "ackit_fs_list",
          arguments: { path: "inbox" },
        })) as TextResult,
      );
      expect(listed.error).toBeUndefined();
      expect(JSON.stringify(listed.data)).toContain("field-note.txt");

      const moved = parse(
        (await client.callTool({
          name: "ackit_fs_move",
          arguments: {
            source: "inbox/field-note.txt",
            destination: "inbox/field-note-archived.txt",
          },
        })) as TextResult,
      );
      expect(moved.error).toBeUndefined();
      expect(
        (await readFile(path.join(repo, "inbox", "field-note-archived.txt"), "utf8")).trim(),
      ).toBe("fictional sparrow count 7");

      const many = parse(
        (await client.callTool({
          name: "ackit_fs_read_many",
          arguments: { paths: ["inbox/field-note-archived.txt"] },
        })) as TextResult,
      );
      expect(many.error).toBeUndefined();
      expect(JSON.stringify(many.data)).toContain("sparrow");

      const found = parse(
        (await client.callTool({
          name: "ackit_search",
          arguments: { path: ".", pattern: "sparrow", searchType: "content", maxResults: 50 },
        })) as TextResult,
      );
      expect(found.error).toBeUndefined();
      expect(JSON.stringify(found.data)).toContain("field-note-archived.txt");
    } finally {
      await client.close();
    }
  });

  it("exposes connected aliases with the same approvals and write opt-in", async () => {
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
      const names = (await client.listTools()).tools.map((tool) => tool.name);
      for (const name of [
        "create_directory",
        "write_text_file",
        "edit_block",
        "move_file",
        "start_search",
        "start_process",
        "read_process_output",
        "interact_with_process",
        "force_terminate",
        "list_sessions",
      ]) {
        expect(names).toContain(name);
      }
      const call = async (name: string, args: Record<string, unknown>) =>
        parse((await client.callTool({ name, arguments: args })) as TextResult);
      delete process.env["ACKIT_LOCAL_ENABLE_WRITE"];
      expect((await call("create_directory", { path: "fixture" })).error).toBe("POLICY_DENIED");
      process.env["ACKIT_LOCAL_ENABLE_WRITE"] = "1";
      expect((await call("create_directory", { path: "fixture" })).error).toBeUndefined();
      const created = await call("write_text_file", {
        path: "fixture/note.txt",
        content: "fictional marker\n",
        expected_sha256: null,
      });
      expect(created.error).toBeUndefined();
      const conflict = await call("write_text_file", {
        path: "fixture/note.txt",
        content: "overwrite\n",
        expected_sha256: null,
      });
      expect(conflict.error).toBeDefined();
      const edited = await call("edit_block", {
        file_path: "fixture/note.txt",
        old_string: "fictional",
        new_string: "sample",
      });
      expect(edited.error).toBeUndefined();
      const moved = await call("move_file", {
        source: "fixture/note.txt",
        destination: "fixture/moved.txt",
      });
      expect(moved.error).toBeUndefined();
      expect(await readFile(path.join(repo, "fixture", "moved.txt"), "utf8")).toBe(
        "sample marker\n",
      );
      const found = await call("start_search", {
        path: "fixture",
        pattern: "sample",
        searchType: "content",
        literalSearch: true,
      });
      expect(found.error).toBeUndefined();
      expect(JSON.stringify(found.data)).toContain("moved.txt");
      expect((await call("read_text_file", { path: "../outside.txt" })).error).toBeDefined();
    } finally {
      await client.close();
    }
  });

  it("refuses cross-extension moves and revoked brokers", async () => {
    const { server } = await createAckitMcpServer(repo);
    const [clientT, serverT] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "t", version: "0" }, { capabilities: {} });
    await Promise.all([server.connect(serverT), client.connect(clientT)]);
    try {
      await client.callTool({ name: "ackit_fs_mkdir", arguments: { path: "inbox" } });
      await client.callTool({
        name: "ackit_text_write",
        arguments: { path: "inbox/a.txt", content: "x\n", expectedSha256: null },
      });
      const bad = parse(
        (await client.callTool({
          name: "ackit_fs_move",
          arguments: { source: "inbox/a.txt", destination: "inbox/a.md" },
        })) as TextResult,
      );
      expect(bad.error).toBeDefined();

      await rm(path.join(approval, "active"), { force: true });
      const revoked = parse(
        (await client.callTool({ name: "ackit_fs_list", arguments: { path: "." } })) as TextResult,
      );
      expect(revoked.error).toMatch(/APPROVAL_DENIED|MANAGED_REVOKED|POLICY_DENIED/);
    } finally {
      await client.close();
    }
  });
});
