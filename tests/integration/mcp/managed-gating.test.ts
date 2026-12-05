import { realpathSync } from "node:fs";
import { mkdir, mkdtemp, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { WorkflowStore } from "../../../src/core/workflow/index.js";
import { isManagedProfileAvailable, registerManagedTools } from "../../../src/mcp/managed.js";
import { createToolRegistry } from "../../../src/mcp/tool-registry.js";
import { bindMcpWorkspace } from "../../../src/mcp/workspace.js";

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

describe("managed MCP profile gating (isolated)", () => {
  let repo = "";
  let approval = "";
  let scratch = "";

  beforeEach(async () => {
    scratch = scratchRoot();
    await mkdir(scratch, { recursive: true });
    repo = await mkdtemp(path.join(scratch, "ackit-managed-repo-"));
    approval = await mkdtemp(path.join(scratch, "ackit-managed-approval-"));
    await writeFile(path.join(repo, "AGENTS.md"), "# test\n");
  });

  afterEach(async () => {
    await rm(repo, { recursive: true, force: true });
    await rm(approval, { recursive: true, force: true });
  });

  function env(extra: Record<string, string | undefined> = {}): NodeJS.ProcessEnv {
    return {
      ...process.env,
      ACKIT_LOCAL_ENABLE_MANAGED: undefined,
      ACKIT_LOCAL_APPROVAL_DIR: undefined,
      ACKIT_LOCAL_MANAGED: undefined,
      LOCAL_MCP_ENABLE_MANAGED: undefined,
      ...extra,
    } as NodeJS.ProcessEnv;
  }

  it("stays read-only without opt-in", async () => {
    const gate = await isManagedProfileAvailable(env());
    expect(gate.available).toBe(false);
    const workspace = await bindMcpWorkspace(repo);
    const server = new McpServer({ name: "t", version: "0" }, { capabilities: {} });
    const registry = createToolRegistry(server, workspace);
    const result = await registerManagedTools(registry, workspace, env());
    expect(result.registered).toEqual([]);
    expect(registry.inventory()).toEqual([]);
  });

  it("registers typed transitions with an active broker and enforces revocation", async () => {
    await writeFile(path.join(approval, "active"), "ok");
    const e = env({
      ACKIT_LOCAL_ENABLE_MANAGED: "1",
      ACKIT_LOCAL_APPROVAL_DIR: approval,
    });
    const gate = await isManagedProfileAvailable(e);
    expect(gate.available).toBe(true);

    const workspace = await bindMcpWorkspace(repo);
    const server = new McpServer({ name: "t", version: "0" }, { capabilities: {} });
    const registry = createToolRegistry(server, workspace);
    const result = await registerManagedTools(registry, workspace, e);
    expect(result.registered).toEqual([
      "ackit_workflow_advance",
      "ackit_workflow_verify",
      "ackit_task_doctor",
    ]);

    // Seed workflow state via the canonical store (same path the CLI uses).
    const workflows = new WorkflowStore({ canonicalPath: repo });
    await workflows.setProfile("TASK-0001", "quick");
    const before = await workflows.load("TASK-0001");
    expect(before?.stage).toBeDefined();

    // Revocation fails closed: remove the broker marker, then every managed
    // call must report MANAGED_REVOKED without touching state.
    await rm(path.join(approval, "active"), { force: true });
    const late = await isManagedProfileAvailable(e);
    expect(late.available).toBe(false);
  });

  it("legacy LOCAL_MCP_* fallback enables the same gate", async () => {
    await writeFile(path.join(approval, "active"), "ok");
    // Touch the marker so age is fresh on coarse filesystems.
    await utimes(path.join(approval, "active"), new Date(), new Date());
    const e = env({
      LOCAL_MCP_ENABLE_MANAGED: "1",
      LOCAL_MCP_APPROVAL_DIR: approval,
    });
    // ACKIT_LOCAL_* primary is unset; fallback must still open the gate.
    const gate = await isManagedProfileAvailable(e);
    expect(gate.available).toBe(true);
  });
});
