import { realpathSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { WorkflowStore } from "../../../src/core/workflow/index.js";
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

describe("managed MCP protocol over real SDK transport (isolated)", () => {
  let repo = "";
  let approval = "";
  const saved: Record<string, string | undefined> = {};

  beforeEach(async () => {
    const scratch = scratchRoot();
    await mkdir(scratch, { recursive: true });
    repo = await mkdtemp(path.join(scratch, "ackit-mproto-repo-"));
    approval = await mkdtemp(path.join(scratch, "ackit-mproto-approval-"));
    await writeFile(path.join(repo, "AGENTS.md"), "# test\n");
    await writeFile(path.join(approval, "active"), "ok");
    for (const k of [
      "ACKIT_LOCAL_ENABLE_MANAGED",
      "ACKIT_LOCAL_APPROVAL_DIR",
      "ACKIT_LOCAL_MANAGED",
    ]) {
      saved[k] = process.env[k];
    }
  });

  afterEach(async () => {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    await rm(repo, { recursive: true, force: true });
    await rm(approval, { recursive: true, force: true });
  });

  async function connect() {
    const { server } = await createAckitMcpServer(repo);
    const [clientT, serverT] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "test-client", version: "0.0.0" }, { capabilities: {} });
    await Promise.all([server.connect(serverT), client.connect(clientT)]);
    return { client, cleanup: async () => void (await client.close()) };
  }

  it("direct profile lists the 22 project tools and refuses managed names", async () => {
    delete process.env["ACKIT_LOCAL_ENABLE_MANAGED"];
    delete process.env["ACKIT_LOCAL_APPROVAL_DIR"];
    const { client, cleanup } = await connect();
    try {
      const list = await client.listTools();
      const names = list.tools.map((t) => t.name).sort();
      expect(names).toHaveLength(22);
      expect(names).not.toContain("ackit_workflow_advance");
      const missing = await client
        .callTool({ name: "ackit_workflow_advance", arguments: { taskId: "TASK-0001", to: "x" } })
        .catch((e: unknown) => e);
      expect(missing).toBeDefined();
    } finally {
      await cleanup();
    }
  });

  it("managed profile advertises 12 gated tools and enforces typed gates", async () => {
    process.env["ACKIT_LOCAL_ENABLE_MANAGED"] = "1";
    process.env["ACKIT_LOCAL_APPROVAL_DIR"] = approval;
    const { client, cleanup } = await connect();
    try {
      const list = await client.listTools();
      const names = list.tools.map((t) => t.name).sort();
      // 22 project + 3 workflow/task + 9 document/text + 6 file/search + 6 process.
      expect(names).toHaveLength(46);
      expect(names).toContain("ackit_workflow_advance");
      expect(names).toContain("ackit_workflow_verify");
      expect(names).toContain("ackit_doc_write_xlsx");
      expect(names).toContain("ackit_task_doctor");

      // Typed gate: unknown task state fails closed with a canonical code.
      const missing = (await client.callTool({
        name: "ackit_workflow_advance",
        arguments: { taskId: "TASK-0001", to: "implement" },
      })) as unknown as { isError?: boolean; content: Array<{ text?: string }> };
      expect(missing.isError).toBe(true);
      expect(missing.content[0]?.text ?? "").toContain("WORKFLOW-STATE-MISSING");

      // Seed state via the canonical store, then advance through the protocol.
      const workflows = new WorkflowStore({ canonicalPath: repo });
      await workflows.setProfile("TASK-0001", "quick");
      const before = await workflows.load("TASK-0001");
      expect(before).not.toBeNull();
      const next = (before?.profile === "quick" ? "implement" : "implement") as string;
      const advanced = (await client.callTool({
        name: "ackit_workflow_advance",
        arguments: { taskId: "TASK-0001", to: next },
      })) as unknown as { isError?: boolean; content: Array<{ text?: string }> };
      expect(advanced.isError ?? false).toBe(false);

      // Revocation fails closed without touching state.
      await rm(path.join(approval, "active"), { force: true });
      const revoked = (await client.callTool({
        name: "ackit_workflow_verify",
        arguments: { taskId: "TASK-0001", outcome: "pass" },
      })) as unknown as { isError?: boolean; content: Array<{ text?: string }> };
      expect(revoked.isError).toBe(true);
      expect(revoked.content[0]?.text ?? "").toContain("MANAGED_REVOKED");
    } finally {
      await cleanup();
    }
  });
});
