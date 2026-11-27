import { spawn, spawnSync } from "node:child_process";
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { readSetupFile, replaceSetupFile, withSetupLock } from "../../../src/mcp/setup/files.js";

const cli = path.resolve("dist/cli/index.js");

async function fixture(run: (root: string, state: string, scope: string) => Promise<void>) {
  const temp = await realpath(tmpdir());
  const base = await mkdtemp(path.join(temp, "ackit-setup-"));
  const root = path.join(base, "örnek proje");
  const state = path.join(base, "private-state");
  await mkdir(root);
  await mkdir(state);
  try {
    await run(root, state, base);
  } finally {
    if (path.dirname(base) === temp && (await realpath(base).catch(() => "")) === base) {
      await rm(base, { recursive: true, force: true });
    }
  }
}

function setup(root: string, state: string, client: string, ...flags: string[]) {
  return spawnSync(
    process.execPath,
    [cli, "--root", root, "--json", "mcp", "setup", "--client", client, ...flags],
    {
      env: { ...process.env, ACKIT_SETUP_STATE_DIR: state },
      encoding: "utf8",
      timeout: 10_000,
    },
  );
}

describe("local MCP client setup", () => {
  it("previews without writes, preserves another entry and restores the original JSONC", async () => {
    await fixture(async (root, state) => {
      const preview = setup(root, state, "vscode-editor", "--dry-run");
      expect(preview.status).toBe(0);
      expect(preview.stdout).not.toContain(root);
      expect(JSON.parse(preview.stdout).status).toBe("absent");
      expect(await readdir(root)).toEqual([]);
      expect(await readdir(state)).toEqual([]);

      await mkdir(path.join(root, ".vscode"));
      const file = path.join(root, ".vscode", "mcp.json");
      const original =
        '{\r\n  // user server\r\n  "servers": { "other": { "type": "stdio", "command": "example" } },\r\n}\r\n';
      await writeFile(file, original);
      expect(setup(root, state, "vscode-editor", "--apply").status).toBe(0);
      const applied = await readFile(file, "utf8");
      expect(applied).toContain("// user server");
      expect(applied).toContain('"other"');
      expect(applied).toContain('"ackit"');
      expect(applied).toContain("--root");
      expect(setup(root, state, "vscode-editor", "--apply").status).toBe(0);
      expect(await readFile(file, "utf8")).toBe(applied);
      expect(setup(root, state, "vscode-editor", "--uninstall").status).toBe(0);
      expect(await readFile(file, "utf8")).toBe(original);
      expect(JSON.parse(setup(root, state, "vscode-editor", "--uninstall").stdout).status).toBe(
        "absent",
      );
    });
  });

  it("adds and removes only the owned TOML block despite an unrelated later edit", async () => {
    await fixture(async (root, state) => {
      await mkdir(path.join(root, ".codex"));
      const file = path.join(root, ".codex", "config.toml");
      const before =
        '# retain these comments\r\nmodel = "test-model"\r\n\r\n[features]\r\ncustom = true\r\n';
      await writeFile(file, before);
      const apply = setup(root, state, "codex", "--apply");
      expect(apply.stderr).toBe("");
      expect(apply.status).toBe(0);
      const current = await readFile(file, "utf8");
      expect(current).toContain("[mcp_servers.ackit]");
      const added = '\r\n[mcp_servers.other]\r\ncommand = "test-command"\r\n';
      await writeFile(file, current + added);
      expect(setup(root, state, "codex", "--uninstall").status).toBe(0);
      expect(await readFile(file, "utf8")).toBe(before + added);
    });
  });

  it("refuses malformed, conflicting and linked configurations", async () => {
    await fixture(async (root, state, scope) => {
      const file = path.join(root, ".mcp.json");
      const malformed = '{"mcpServers": {}, "mcpServers": {}}\n';
      await writeFile(file, malformed);
      expect(setup(root, state, "claude-code", "--apply").stderr).toContain("SETUP_CONFIG_INVALID");
      expect(await readFile(file, "utf8")).toBe(malformed);
      const foreign = '{"mcpServers":{"ackit":{"command":"existing"}}}';
      await writeFile(file, foreign);
      expect(setup(root, state, "claude-code", "--apply").stderr).toContain("SETUP_ENTRY_CONFLICT");
      expect(await readFile(file, "utf8")).toBe(foreign);

      const outside = path.join(scope, "outside");
      await mkdir(outside);
      await symlink(
        outside,
        path.join(root, ".vscode"),
        process.platform === "win32" ? "junction" : "dir",
      );
      expect(setup(root, state, "vscode-editor", "--apply").status).toBe(4);
      expect(await readdir(outside)).toEqual([]);
    });
  });

  it("detects a concurrent editor write before atomic replacement", async () => {
    await fixture(async (root) => {
      const file = path.join(root, "settings.json");
      await writeFile(file, '{"initial":true}');
      const observed = await readSetupFile(root, "settings.json");
      await expect(
        replaceSetupFile(root, "settings.json", observed, '{"new":true}', async () => {
          await writeFile(file, '{"edited":true}');
        }),
      ).rejects.toMatchObject({ code: "SETUP_CHANGED" });
      expect(await readFile(file, "utf8")).toBe('{"edited":true}');
      expect(await readdir(root)).toEqual(["settings.json"]);
    });
  });

  it("recovers a stale setup lock left by an exited owner", async () => {
    await fixture(async (root) => {
      const child = spawn(process.execPath, ["-e", ""], { stdio: "ignore" });
      const pid = child.pid;
      expect(pid).toBeDefined();
      await new Promise<void>((resolve, reject) => {
        child.once("exit", () => resolve());
        child.once("error", reject);
      });
      await writeFile(path.join(root, "fixture.lock"), String(pid));
      expect(await withSetupLock(root, "fixture.lock", async () => "owned")).toBe("owned");
      expect(await readdir(root)).toEqual([]);
    });
  });
});
