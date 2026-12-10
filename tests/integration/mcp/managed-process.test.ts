import { realpathSync } from "node:fs";
import { mkdir, mkdtemp, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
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

describe("managed process tools over real SDK transport (isolated)", () => {
  let repo = "";
  let approval = "";
  let state = "";
  let stopApprover: (() => Promise<void>) | null = null;
  const saved = new Map<string, string | undefined>();

  beforeEach(async () => {
    const scratch = scratchRoot();
    await mkdir(scratch, { recursive: true });
    repo = await mkdtemp(path.join(scratch, "ackit-mproc-repo-"));
    approval = await mkdtemp(path.join(scratch, "ackit-mproc-approval-"));
    state = path.join(repo, ".ackit-test-state");
    await mkdir(state, { recursive: true });
    await writeFile(path.join(repo, "AGENTS.md"), "# test\n");
    await writeFile(path.join(approval, "active"), "ok");
    for (const k of [
      "ACKIT_LOCAL_ENABLE_MANAGED",
      "ACKIT_LOCAL_APPROVAL_DIR",
      "ACKIT_LOCAL_STATE_DIR",
      "ACKIT_LOCAL_MANAGED",
    ]) {
      saved.set(k, process.env[k]);
    }
    process.env["ACKIT_LOCAL_ENABLE_MANAGED"] = "1";
    process.env["ACKIT_LOCAL_APPROVAL_DIR"] = approval;
    process.env["ACKIT_LOCAL_STATE_DIR"] = state;
    stopApprover = startAutoApprover(approval, "once");
  });

  afterEach(async () => {
    if (stopApprover) await stopApprover();
    await disposeManagedProcesses(repo).catch(() => undefined);
    for (const [k, v] of saved) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    await rm(repo, { recursive: true, force: true }).catch(() => undefined);
    await rm(approval, { recursive: true, force: true }).catch(() => undefined);
  });

  it("advertises 46 tools and runs an exact-argv session lifecycle", async () => {
    const { server } = await createAckitMcpServer(repo);
    const [clientT, serverT] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "t", version: "0" }, { capabilities: {} });
    await Promise.all([server.connect(serverT), client.connect(clientT)]);
    try {
      const names = (await client.listTools()).tools.map((t) => t.name);
      expect(names).toHaveLength(46);
      for (const name of [
        "ackit_process_start",
        "ackit_process_read",
        "ackit_process_interact",
        "ackit_process_terminate",
        "ackit_process_kill",
        "ackit_process_list",
      ]) {
        expect(names).toContain(name);
      }

      const started = parse(
        (await client.callTool({
          name: "ackit_process_start",
          arguments: { command: ["node", "-e", "console.log('proc-hello')"], timeout_ms: 10_000 },
        })) as TextResult,
      );
      expect(started.error).toBeUndefined();
      const pid = started.data?.["pid"] as number;
      expect(pid).toBeGreaterThan(0);

      const read = parse(
        (await client.callTool({ name: "ackit_process_read", arguments: { pid } })) as TextResult,
      );
      expect(read.error).toBeUndefined();
      expect(JSON.stringify(read.data)).toContain("proc-hello");

      const listed = parse(
        (await client.callTool({ name: "ackit_process_list", arguments: {} })) as TextResult,
      );
      expect(listed.error).toBeUndefined();
      expect(JSON.stringify(listed.data)).toContain(String(pid));

      const unknown = parse(
        (await client.callTool({
          name: "ackit_process_read",
          arguments: { pid: 424242 },
        })) as TextResult,
      );
      expect(unknown.error).toBeDefined();
    } finally {
      await client.close();
    }
  });

  it("interacts, terminates and fails closed on revocation", async () => {
    const { server } = await createAckitMcpServer(repo);
    const [clientT, serverT] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "t", version: "0" }, { capabilities: {} });
    await Promise.all([server.connect(serverT), client.connect(clientT)]);
    try {
      const started = parse(
        (await client.callTool({
          name: "ackit_process_start",
          arguments: {
            command: [
              "node",
              "-e",
              "process.stdin.on('data',function(d){process.stdout.write('got:'+d)})",
            ],
            timeout_ms: 5000,
          },
        })) as TextResult,
      );
      expect(started.error).toBeUndefined();
      const pid = started.data?.["pid"] as number;

      const sent = parse(
        (await client.callTool({
          name: "ackit_process_interact",
          arguments: { pid, input: "hey" },
        })) as TextResult,
      );
      expect(sent.error).toBeUndefined();

      const sleeper = parse(
        (await client.callTool({
          name: "ackit_process_start",
          arguments: { command: ["node", "-e", "setInterval(function(){},1000)"], timeout_ms: 500 },
        })) as TextResult,
      );
      const sleeperPid = sleeper.data?.["pid"] as number;
      const killed = parse(
        (await client.callTool({
          name: "ackit_process_kill",
          arguments: { pid: sleeperPid },
        })) as TextResult,
      );
      expect(killed.error).toBeUndefined();
      expect(killed.data?.["terminated"]).toBe(true);

      await rm(path.join(approval, "active"), { force: true });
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
});
