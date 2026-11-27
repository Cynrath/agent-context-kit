import { link, mkdir, mkdtemp, realpath, rename, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { ListRootsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { describe, expect, it } from "vitest";
import { createAckitMcpServer } from "../../../src/mcp/server.js";
import { createToolRegistry } from "../../../src/mcp/tool-registry.js";
import { bindMcpWorkspace } from "../../../src/mcp/workspace.js";

const cli = path.resolve("dist/cli/index.js");

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

async function fixture(run: (base: string) => Promise<void>) {
  const temp = await realpath(tmpdir());
  const base = await mkdtemp(path.join(temp, "ackit-workspace-"));
  if (path.dirname(base) !== temp) throw new Error("Unsafe fixture directory");
  try {
    await run(base);
  } finally {
    if ((await realpath(base).catch(() => "")) === base) {
      await rm(base, { recursive: true, force: true });
    }
  }
}

async function workspace(client: Client) {
  const result = await client.readResource({ uri: "repo://workspace" });
  const entry = result.contents[0];
  if (!entry || !("text" in entry)) throw new Error("Workspace response is missing");
  return JSON.parse(entry.text) as {
    profile: string;
    workspace: { id: string; clientRoots: string; matchingRoots: number; revoked: boolean };
    tools: Array<{ name: string; access: string }>;
  };
}

describe("MCP authorized workspace", () => {
  it("rejects a read result after the bound directory changes in flight", async () => {
    await fixture(async (base) => {
      const root = path.join(base, "active");
      await mkdir(root);
      const server = new McpServer({ name: "in-flight-root-fixture", version: "1.0" });
      const binding = await bindMcpWorkspace(root);
      const started = deferred();
      const resume = deferred();
      createToolRegistry(server, binding).tool("probe", "Check read lifetime", {}, async () => {
        started.resolve();
        await resume.promise;
        return { content: [{ type: "text", text: "operation payload" }] };
      });
      const client = new Client({ name: "in-flight-client", version: "1.0" });
      const [ct, st] = InMemoryTransport.createLinkedPair();
      await server.connect(st);
      try {
        await client.connect(ct);
        const result = client.callTool({ name: "probe" });
        await started.promise;
        await rename(root, path.join(base, "moved"));
        await mkdir(root);
        resume.resolve();
        const response = await result;
        expect(response.isError).toBe(true);
        expect(JSON.stringify(response.content)).toContain("WORKSPACE_REVOKED");
        expect(JSON.stringify(response.content)).not.toContain("operation payload");
      } finally {
        resume.resolve();
        await client.close();
      }
    });
  });

  it("uses a nested worktree within the launch scope and refuses parent hints", async () => {
    await fixture(async (base) => {
      const outer = path.join(base, "outer");
      const nested = path.join(outer, "proje çalışma");
      const child = path.join(nested, "src");
      await mkdir(child, { recursive: true });
      await writeFile(path.join(outer, "ackit.yml"), "schemaVersion: 1\n");
      await writeFile(path.join(nested, ".git"), "gitdir: ../worktrees/test\n");
      await writeFile(path.join(nested, "nested.txt"), "TO" + "DO: test fixture\n");
      await writeFile(path.join(outer, "other.txt"), "TO" + "DO: unrelated fixture\n");

      const selected = await createAckitMcpServer(pathToFileURL(outer).href, {
        workspaceHint: pathToFileURL(child).href,
      });
      expect(selected.context.repositoryRoot).toBe(await realpath(nested));
      await expect(createAckitMcpServer(nested, { workspaceHint: ".." })).rejects.toMatchObject({
        code: "WORKSPACE_OUTSIDE_SCOPE",
      });
      await expect(createAckitMcpServer("Q:project")).rejects.toMatchObject({
        code: "WORKSPACE_INVALID",
      });

      const client = new Client({ name: "nested-workspace", version: "1.0" });
      const transport = new StdioClientTransport({
        command: process.execPath,
        args: [cli, "--root", outer, "mcp", "serve", "--workspace", path.relative(outer, child)],
        cwd: base,
      });
      try {
        await client.connect(transport);
        const scan = await client.callTool({ name: "ackit_scan", arguments: {} });
        expect(scan.isError ?? false).toBe(false);
        expect(JSON.stringify(scan.content)).toContain("nested.txt");
        expect(JSON.stringify(scan.content)).not.toContain("other.txt");
        expect((await workspace(client)).profile).toBe("project");
      } finally {
        await client.close();
      }
    });
  });

  it("rejects junctions and symlinks that escape the launch scope", async () => {
    await fixture(async (base) => {
      const allowed = path.join(base, "allowed");
      const outside = path.join(base, "outside");
      await mkdir(allowed);
      await mkdir(outside);
      await writeFile(path.join(outside, "AGENTS.md"), "# Outside\n");
      await symlink(
        outside,
        path.join(allowed, "link"),
        process.platform === "win32" ? "junction" : "dir",
      );
      await expect(createAckitMcpServer(allowed, { workspaceHint: "link" })).rejects.toMatchObject({
        code: "WORKSPACE_OUTSIDE_SCOPE",
      });
    });
  });

  it("does not infer authority from an arbitrary startup folder or from Roots", async () => {
    await fixture(async (base) => {
      const client = new Client(
        { name: "no-workspace", version: "1.0" },
        { capabilities: { roots: {} } },
      );
      const transport = new StdioClientTransport({
        command: process.execPath,
        args: [cli, "mcp", "serve"],
        cwd: base,
        stderr: "pipe",
      });
      try {
        await expect(client.connect(transport)).rejects.toThrow();
      } finally {
        await client.close();
      }
    });
  });

  it("negotiates Roots without changing selection and permanently revokes a replaced directory", async () => {
    await fixture(async (base) => {
      const root = path.join(base, "selected");
      const other = path.join(base, "other");
      await mkdir(root);
      await mkdir(other);
      await writeFile(path.join(root, "selected.txt"), "TO" + "DO: selected\n");
      await writeFile(path.join(other, "other.txt"), "TO" + "DO: other\n");
      await link(path.join(other, "other.txt"), path.join(root, "linked.txt"));
      const { server, context } = await createAckitMcpServer(root);
      const client = new Client(
        { name: "roots-client", version: "1.0" },
        { capabilities: { roots: { listChanged: true } } },
      );
      let roots = [{ uri: pathToFileURL(other).href }, { uri: pathToFileURL(root).href }];
      client.setRequestHandler(ListRootsRequestSchema, async () => ({ roots }));
      const [ct, st] = InMemoryTransport.createLinkedPair();
      await server.connect(st);
      try {
        await client.connect(ct);
        await expect.poll(async () => (await workspace(client)).workspace.matchingRoots).toBe(1);
        expect((await workspace(client)).workspace.id).toBe(context.workspaceId);
        expect((await workspace(client)).tools).toContainEqual({
          name: "ackit_scan",
          access: "read",
        });
        roots = [{ uri: pathToFileURL(other).href }];
        await client.sendRootsListChanged();
        await expect.poll(async () => (await workspace(client)).workspace.matchingRoots).toBe(0);
        const scan = await client.callTool({ name: "ackit_scan", arguments: {} });
        expect(JSON.stringify(scan.content)).toContain("selected.txt");
        expect(JSON.stringify(scan.content)).not.toContain("other.txt");
        expect(JSON.stringify(scan.content)).toContain("FS-HARDLINK-BLOCKED");
        expect(JSON.stringify(scan.content)).not.toContain("DO: other");
        const override = await client.callTool({ name: "ackit_scan", arguments: { root: other } });
        expect(override.isError).toBe(true);

        const replaced = path.join(base, "replaced");
        await rename(root, replaced);
        await mkdir(root);
        const revoked = await client.callTool({ name: "ackit_scan", arguments: {} });
        expect(revoked.isError).toBe(true);
        expect(JSON.stringify(revoked.content)).toContain("WORKSPACE_REVOKED");
        expect((await workspace(client)).workspace.revoked).toBe(true);
      } finally {
        await client.close();
      }
    });
  });
});
