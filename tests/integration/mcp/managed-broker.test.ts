import { realpathSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type DesktopController, launch } from "../../../packages/desktop/src/lifecycle.js";
import { disposeManagedProcesses } from "../../../src/mcp/managed-process.js";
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

const approveOnce = () => ({ result: Promise.resolve("once" as const), cancel: () => {} });
const denyAll = () => ({ result: Promise.reject(new Error("user declined")), cancel: () => {} });

describe("managed MCP profile through the real Desktop broker (isolated)", () => {
  let repo = "";
  let state = "";
  let desktopState = "";
  let ctrl: DesktopController | null = null;
  const saved = new Map<string, string | undefined>();

  beforeEach(async () => {
    const scratch = scratchRoot();
    await mkdir(scratch, { recursive: true });
    repo = await mkdtemp(path.join(scratch, "ackit-mbrk-repo-"));
    desktopState = await mkdtemp(path.join(scratch, "ackit-mbrk-desk-"));
    state = path.join(repo, ".ackit-test-state");
    await mkdir(state, { recursive: true });
    await writeFile(path.join(repo, "AGENTS.md"), "# test\n");
    for (const k of [
      "ACKIT_LOCAL_ENABLE_MANAGED",
      "ACKIT_LOCAL_APPROVAL_DIR",
      "ACKIT_LOCAL_STATE_DIR",
      "ACKIT_LOCAL_MANAGED",
    ]) {
      saved.set(k, process.env[k]);
    }
    process.env["ACKIT_LOCAL_ENABLE_MANAGED"] = "1";
    process.env["ACKIT_LOCAL_STATE_DIR"] = state;
  });

  afterEach(async () => {
    if (ctrl) await ctrl.stop().catch(() => undefined);
    ctrl = null;
    for (const [k, v] of saved) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    await disposeManagedProcesses(repo).catch(() => undefined);
    await rm(repo, { recursive: true, force: true }).catch(() => undefined);
    await rm(desktopState, { recursive: true, force: true }).catch(() => undefined);
  });

  async function connect() {
    const { server } = await createAckitMcpServer(repo);
    const [clientT, serverT] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "t", version: "0" }, { capabilities: {} });
    await Promise.all([server.connect(serverT), client.connect(clientT)]);
    return client;
  }

  it("lists 43 tools and runs approval-bound file/process calls end to end", {
    timeout: 60000,
  }, async () => {
    ctrl = await launch({ stateDir: desktopState, noTray: true, show: approveOnce });
    process.env["ACKIT_LOCAL_APPROVAL_DIR"] = ctrl.brokerDir;
    const client = await connect();
    try {
      const names = (await client.listTools()).tools.map((t) => t.name);
      expect(names).toHaveLength(43);
      const listed = parse(
        (await client.callTool({ name: "ackit_fs_list", arguments: { path: "." } })) as TextResult,
      );
      expect(listed.error).toBeUndefined();
      expect(JSON.stringify(listed.data)).toContain("AGENTS.md");
      const started = parse(
        (await client.callTool({
          name: "ackit_process_start",
          arguments: { command: ["node", "-e", "console.log('broker-live')"], timeout_ms: 10_000 },
        })) as TextResult,
      );
      expect(started.error).toBeUndefined();
      const read = parse(
        (await client.callTool({
          name: "ackit_process_read",
          arguments: { pid: started.data?.["pid"] },
        })) as TextResult,
      );
      expect(read.error).toBeUndefined();
      expect(JSON.stringify(read.data)).toContain("broker-live");
    } finally {
      await client.close();
    }
  });

  it("fails closed when the Desktop broker stops", { timeout: 60000 }, async () => {
    ctrl = await launch({ stateDir: desktopState, noTray: true, show: approveOnce });
    process.env["ACKIT_LOCAL_APPROVAL_DIR"] = ctrl.brokerDir;
    const client = await connect();
    try {
      const before = parse(
        (await client.callTool({ name: "ackit_fs_list", arguments: { path: "." } })) as TextResult,
      );
      expect(before.error).toBeUndefined();
      await ctrl.stop();
      ctrl = null;
      const denied = parse(
        (await client.callTool({
          name: "ackit_process_start",
          arguments: { command: ["node", "-e", "1"], timeout_ms: 1000 },
        })) as TextResult,
      );
      expect(denied.error).toMatch(/APPROVAL_DENIED|POLICY_DENIED|MANAGED_REVOKED/);
    } finally {
      await client.close();
    }
  });

  it("denies when the native approver declines", { timeout: 60000 }, async () => {
    ctrl = await launch({ stateDir: desktopState, noTray: true, show: denyAll });
    process.env["ACKIT_LOCAL_APPROVAL_DIR"] = ctrl.brokerDir;
    const client = await connect();
    try {
      const denied = parse(
        (await client.callTool({ name: "ackit_fs_list", arguments: { path: "." } })) as TextResult,
      );
      expect(denied.error).toMatch(/APPROVAL_DENIED|POLICY_DENIED/);
    } finally {
      await client.close();
    }
  });
});
