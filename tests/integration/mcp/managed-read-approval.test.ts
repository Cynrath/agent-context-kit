import { realpathSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  type BrokerHandle,
  closeBroker,
  openBroker,
} from "../../../packages/desktop/src/broker.js";
import { startLegacyProducer } from "../../../packages/desktop/src/legacy-producer.js";
import type { ApprovalChoice } from "../../../packages/desktop/src/native-approval.js";
import { LocalCore, saveAccess } from "../../../packages/local-tools/src/index.js";
import { createAckitMcpServer } from "../../../src/mcp/server.js";

function scratchBase(): string {
  // Policy roots reject home-nested paths by design (and on Windows the
  // AppData containment of tmpdir()), so tests use a runner-provided or
  // machine-local base outside the user profile. Never hard-code a drive;
  // override with ACKIT_TEST_SCRATCH on exotic hosts.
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

const SECRET = "synthetic-garden-secret-7Q2x";
const SECRET_FILE = "notes.txt";

function showChoice(choice: ApprovalChoice | "timeout") {
  if (choice === "timeout") {
    return () => ({
      result: new Promise<ApprovalChoice>(() => {}),
      cancel: () => {},
    });
  }
  return () => ({ result: Promise.resolve(choice), cancel: () => {} });
}

type TextResult = { isError?: boolean; content: Array<{ text?: string }> };

function parse(result: TextResult): {
  error?: string;
  data?: Record<string, unknown>;
  raw: string;
} {
  const text = result.content[0]?.text ?? "";
  try {
    const data = JSON.parse(text) as Record<string, unknown>;
    if (result.isError === true)
      return { error: String(data["code"] ?? data["message"] ?? text), raw: text };
    return { data, raw: text };
  } catch {
    return { error: text, raw: text };
  }
}

describe("tunnel-session approval chain (producer, broker, presenter, MCP result)", () => {
  let base = "";
  let root = "";
  let approval = "";
  let state = "";
  let handle: BrokerHandle | null = null;
  const saved = new Map<string, string | undefined>();

  function tunnelEnv(): NodeJS.ProcessEnv {
    return {
      ...process.env,
      ACKIT_LOCAL_ROOT: root,
      ACKIT_LOCAL_ENABLE_MANAGED: "1",
      ACKIT_LOCAL_ENABLE_WRITE: "1",
      ACKIT_LOCAL_APPROVAL_DIR: approval,
      ACKIT_LOCAL_STATE_DIR: state,
      ACKIT_LOCAL_MANAGED: "1",
      ACKIT_LOCAL_TUNNEL_SESSION: "1",
    } as NodeJS.ProcessEnv;
  }

  async function withProducer(choice: ApprovalChoice | "timeout", body: () => Promise<void>) {
    const producer = startLegacyProducer({
      dir: approval,
      handle: handle as BrokerHandle,
      show: showChoice(choice),
      intervalMs: 50,
    });
    try {
      await body();
    } finally {
      producer.stop();
    }
  }

  async function readViaMcp(tool: string, args: Record<string, unknown>) {
    const { server } = await createAckitMcpServer(root);
    const [clientT, serverT] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "t", version: "0" }, { capabilities: {} });
    await Promise.all([server.connect(serverT), client.connect(clientT)]);
    try {
      const result = (await client.callTool({ name: tool, arguments: args })) as TextResult;
      return parse(result);
    } finally {
      await client.close().catch(() => undefined);
      await server.close().catch(() => undefined);
    }
  }

  beforeEach(async () => {
    base = scratchBase();
    await mkdir(base, { recursive: true });
    root = await mkdtemp(path.join(base, "ackit-chain-root-"));
    approval = await mkdtemp(path.join(base, "ackit-chain-approval-"));
    state = path.join(root, ".ackit-test-state");
    await mkdir(state, { recursive: true });
    await writeFile(path.join(root, SECRET_FILE), `fictional entry ${SECRET}\n`);
    await writeFile(path.join(approval, "active"), "active");
    handle = await openBroker({ dir: approval });
    for (const k of [
      "ACKIT_LOCAL_ENABLE_MANAGED",
      "ACKIT_LOCAL_ENABLE_WRITE",
      "ACKIT_LOCAL_APPROVAL_DIR",
      "ACKIT_LOCAL_STATE_DIR",
      "ACKIT_LOCAL_MANAGED",
      "ACKIT_LOCAL_TUNNEL_SESSION",
    ]) {
      if (!saved.has(k)) saved.set(k, process.env[k]);
    }
    process.env["ACKIT_LOCAL_ENABLE_MANAGED"] = "1";
    process.env["ACKIT_LOCAL_ENABLE_WRITE"] = "1";
    process.env["ACKIT_LOCAL_APPROVAL_DIR"] = approval;
    process.env["ACKIT_LOCAL_STATE_DIR"] = state;
    process.env["ACKIT_LOCAL_MANAGED"] = "1";
    process.env["ACKIT_LOCAL_TUNNEL_SESSION"] = "1";
    // Tunnel-session persistent/session grants revalidate the exact
    // authorized root on every operation: register it like a real tunnel
    // profile does (mirrors the connected-alias managed tests).
    await saveAccess(process.env, {
      version: 1,
      unknown: "ask",
      workspaces: [root],
      external_approval: true,
    });
  });

  afterEach(async () => {
    if (handle) await closeBroker(handle).catch(() => undefined);
    handle = null;
    await rm(root, { recursive: true, force: true }).catch(() => undefined);
    await rm(approval, { recursive: true, force: true }).catch(() => undefined);
    for (const k of [
      "ACKIT_LOCAL_ENABLE_MANAGED",
      "ACKIT_LOCAL_ENABLE_WRITE",
      "ACKIT_LOCAL_APPROVAL_DIR",
      "ACKIT_LOCAL_STATE_DIR",
      "ACKIT_LOCAL_MANAGED",
      "ACKIT_LOCAL_TUNNEL_SESSION",
      "ACKIT_LOCAL_AUTO_READ_SESSION",
      "ACKIT_LOCAL_AUTO_READ_UNTIL",
    ]) {
      if (saved.has(k)) {
        const v = saved.get(k);
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }
    saved.clear();
    delete process.env["ACKIT_LOCAL_AUTO_READ_SESSION"];
    delete process.env["ACKIT_LOCAL_AUTO_READ_UNTIL"];
  });

  it("returns file content on once through the full chain", { timeout: 30000 }, async () => {
    await withProducer("once", async () => {
      const out = await readViaMcp("ackit_text_read", { path: SECRET_FILE });
      expect(out.error).toBeUndefined();
      expect(JSON.stringify(out.data)).toContain(SECRET);
    });
  });

  it("returns nothing on deny", { timeout: 30000 }, async () => {
    await withProducer("deny", async () => {
      const out = await readViaMcp("ackit_text_read", { path: SECRET_FILE });
      expect(out.error).toBeDefined();
      expect(out.raw).not.toContain(SECRET);
    });
  });

  it("carries persistent through the producer instead of timing out", {
    timeout: 30000,
  }, async () => {
    // Regression: BROKER_CHOICES lacked `persistent`, so valid tunnel-session
    // persistent approvals were silently skipped into a 60s consent timeout.
    // `read_text_file` authorizes READ FILE, whose tunnel-session choice list
    // is the one that offers `persistent`.
    await withProducer("persistent", async () => {
      const out = await readViaMcp("read_text_file", { path: SECRET_FILE });
      expect(out.error).toBeUndefined();
      expect(JSON.stringify(out.data)).toContain(SECRET);
    });
  });

  it("records block and denies without content", { timeout: 30000 }, async () => {
    await withProducer("block", async () => {
      const out = await readViaMcp("read_text_file", { path: SECRET_FILE });
      expect(out.error).toBeDefined();
      expect(out.raw).not.toContain(SECRET);
    });
  });

  it("grants session reads through the chain", { timeout: 30000 }, async () => {
    await withProducer("session", async () => {
      const out = await readViaMcp("read_text_file", { path: SECRET_FILE });
      expect(out.error).toBeUndefined();
      expect(JSON.stringify(out.data)).toContain(SECRET);
    });
  });

  it("denies with no content when auto-approve is off and nothing can approve", {
    timeout: 30000,
  }, async () => {
    // Drop the session heartbeat after connecting: the connected workspace
    // revokes the session, so the read fails closed without file bytes.
    const { server } = await createAckitMcpServer(root);
    const [clientT, serverT] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "t", version: "0" }, { capabilities: {} });
    await Promise.all([server.connect(serverT), client.connect(clientT)]);
    try {
      await rm(path.join(approval, "active"), { force: true });
      const result = (await client.callTool({
        name: "ackit_text_read",
        arguments: { path: SECRET_FILE },
      })) as TextResult;
      const out = parse(result);
      expect(out.error).toBeDefined();
      expect(out.raw).not.toContain(SECRET);
    } finally {
      await client.close().catch(() => undefined);
      await server.close().catch(() => undefined);
    }
  });

  it("skips invalid requests with a redacted diagnostic and no decision", {
    timeout: 30000,
  }, async () => {
    const reports: string[] = [];
    const producer = startLegacyProducer({
      dir: approval,
      handle: handle as BrokerHandle,
      show: showChoice("once"),
      report: (m) => void reports.push(m),
      intervalMs: 50,
    });
    try {
      const badId = "b".repeat(48);
      await writeFile(
        path.join(approval, `${badId}.request.json`),
        JSON.stringify({
          id: badId,
          kind: "operation",
          action: "READ FILE",
          target: path.join(root, SECRET_FILE),
          preview: `exfil marker ${SECRET}`,
          choices: ["deny", "never-heard-of-it"],
          expires: Date.now() + 60_000,
        }),
      );
      await producer.tick();
      await producer.tick();
      const { readdir } = await import("node:fs/promises");
      const names = await readdir(approval);
      expect(names).not.toContain(`${badId}.decision.json`);
      expect(reports.length).toBeGreaterThan(0);
      const joined = reports.join("\n");
      expect(joined).toMatch(/choices/);
      expect(joined).toContain(badId);
      expect(joined).not.toContain(SECRET);
      expect(joined).not.toContain("exfil marker");
    } finally {
      producer.stop();
    }
  });

  it("core authorize honors the same persistent choice end to end", {
    timeout: 30000,
  }, async () => {
    const core = await LocalCore.open(tunnelEnv());
    await withProducer("persistent", async () => {
      await expect(
        core.authorize("READ FILE", path.join(root, SECRET_FILE), "fixture preview"),
      ).resolves.toBeUndefined();
    });
    const text = await readFile(path.join(root, SECRET_FILE), "utf8");
    expect(text).toContain(SECRET);
  });
});
