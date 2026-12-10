import { realpathSync } from "node:fs";
import {
  link,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  stat,
  symlink,
  utimes,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  categoryForAction,
  grantEligibleAction,
} from "../../../packages/local-tools/src/policy/session-grants.js";
import { createAckitMcpServer } from "../../../src/mcp/server.js";

function scratchRoot(): string {
  // Same isolated-scratch contract as the other managed MCP suites: never
  // hard-code a drive, stay outside the user profile on Windows.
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
        const { readdir, unlink, writeFile: write } = await import("node:fs/promises");
        const entries = await readdir(approvalDir).catch(() => [] as string[]);
        for (const entry of entries) {
          if (!entry.endsWith(".request.json") || seen.has(entry)) continue;
          seen.add(entry);
          const id = entry.slice(0, -".request.json".length);
          const payload = JSON.stringify({ id, choice });
          try {
            await write(path.join(approvalDir, `${id}.tmp`), payload, { mode: 0o600 });
            try {
              await link(
                path.join(approvalDir, `${id}.tmp`),
                path.join(approvalDir, `${id}.decision.json`),
              );
              await unlink(path.join(approvalDir, `${id}.tmp`)).catch(() => undefined);
            } catch {
              await write(path.join(approvalDir, `${id}.decision.json`), payload, {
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

describe("typed deletion tools (isolated, fictional)", () => {
  let repo = "";
  let approval = "";
  let state = "";
  let stopApprover: (() => Promise<void>) | null = null;
  const saved = new Map<string, string | undefined>();

  beforeEach(async () => {
    const scratch = scratchRoot();
    await mkdir(scratch, { recursive: true });
    repo = await mkdtemp(path.join(scratch, "ackit-mfile-del-"));
    approval = await mkdtemp(path.join(scratch, "ackit-mfile-del-approval-"));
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
    delete process.env["ACKIT_LOCAL_TUNNEL_SESSION"];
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

  async function connected() {
    const { server } = await createAckitMcpServer(repo);
    const [clientT, serverT] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "t", version: "0" }, { capabilities: {} });
    await Promise.all([server.connect(serverT), client.connect(clientT)]);
    return { server, client };
  }

  it("registers ackit_fs_delete alongside the file tools", async () => {
    const { client } = await connected();
    try {
      const names = (await client.listTools()).tools.map((t) => t.name);
      expect(names).toContain("ackit_fs_delete");
    } finally {
      await client.close();
    }
  });

  it("deletes a single file with approval and reports irreversibility", async () => {
    const { client } = await connected();
    try {
      await writeFile(path.join(repo, "note.txt"), "fictional content\n");
      const out = parse(
        (await client.callTool({
          name: "ackit_fs_delete",
          arguments: { path: "note.txt" },
        })) as TextResult,
      );
      expect(out.error).toBeUndefined();
      expect(out.data?.["kind"]).toBe("file");
      expect(out.data?.["irreversible"]).toBe(true);
      expect(out.data?.["failed"]).toEqual([]);
      await expect(stat(path.join(repo, "note.txt"))).rejects.toThrow();
      const listed = parse(
        (await client.callTool({ name: "ackit_fs_list", arguments: { path: "." } })) as TextResult,
      );
      expect(JSON.stringify(listed.data)).not.toContain("note.txt");
    } finally {
      await client.close();
    }
  });

  it("deletes an empty directory by default", async () => {
    const { client } = await connected();
    try {
      await mkdir(path.join(repo, "empty"));
      const out = parse(
        (await client.callTool({
          name: "ackit_fs_delete",
          arguments: { path: "empty" },
        })) as TextResult,
      );
      expect(out.error).toBeUndefined();
      expect(out.data?.["kind"]).toBe("directory");
      await expect(stat(path.join(repo, "empty"))).rejects.toThrow();
    } finally {
      await client.close();
    }
  });

  it("refuses a non-empty directory without explicit recursive intent", async () => {
    const { client } = await connected();
    try {
      await mkdir(path.join(repo, "box"));
      await writeFile(path.join(repo, "box", "a.txt"), "x\n");
      const out = parse(
        (await client.callTool({
          name: "ackit_fs_delete",
          arguments: { path: "box" },
        })) as TextResult,
      );
      expect(out.error).toBeDefined();
      expect(await readFile(path.join(repo, "box", "a.txt"), "utf8")).toBe("x\n");
    } finally {
      await client.close();
    }
  });

  it("deletes a tree only with explicit recursive and reports counts", async () => {
    const { client } = await connected();
    try {
      await mkdir(path.join(repo, "tree", "sub"), { recursive: true });
      await writeFile(path.join(repo, "tree", "a.txt"), "a\n");
      await writeFile(path.join(repo, "tree", "sub", "b.txt"), "b\n");
      const out = parse(
        (await client.callTool({
          name: "ackit_fs_delete",
          arguments: { path: "tree", recursive: true },
        })) as TextResult,
      );
      expect(out.error).toBeUndefined();
      expect(out.data?.["kind"]).toBe("directory-recursive");
      await expect(stat(path.join(repo, "tree"))).rejects.toThrow();
    } finally {
      await client.close();
    }
  });

  it("rejects root, escape, missing, and recursive-on-file", async () => {
    const { client } = await connected();
    try {
      const call = async (args: Record<string, unknown>) =>
        parse((await client.callTool({ name: "ackit_fs_delete", arguments: args })) as TextResult);
      expect((await call({ path: "." })).error).toBeDefined();
      expect((await call({ path: "../outside.txt" })).error).toBeDefined();
      expect((await call({ path: "no-such-file.txt" })).error).toBeDefined();
      await writeFile(path.join(repo, "f.txt"), "f\n");
      expect((await call({ path: "f.txt", recursive: true })).error).toBeDefined();
      expect(await readFile(path.join(repo, "f.txt"), "utf8")).toBe("f\n");
    } finally {
      await client.close();
    }
  });

  it("never removes a symlink target", async () => {
    const { client } = await connected();
    try {
      const real = path.join(repo, "real.txt");
      await writeFile(real, "keep me\n");
      await symlink(real, path.join(repo, "link.txt")).catch(() => undefined);
      const st = await stat(path.join(repo, "link.txt")).catch(() => null);
      if (st) {
        const out = parse(
          (await client.callTool({
            name: "ackit_fs_delete",
            arguments: { path: "link.txt" },
          })) as TextResult,
        );
        expect(out.error).toBeDefined();
        expect(await readFile(real, "utf8")).toBe("keep me\n");
      }
    } finally {
      await client.close();
    }
  });

  it("fails a recursive tree containing an escape link without deleting", async () => {
    const { client } = await connected();
    try {
      const outside = await mkdtemp(path.join(scratchRoot(), "ackit-mfile-del-out-"));
      await writeFile(path.join(outside, "precious.txt"), "outside\n");
      await mkdir(path.join(repo, "trap"));
      await writeFile(path.join(repo, "trap", "inner.txt"), "in\n");
      await symlink(outside, path.join(repo, "trap", "out"), "junction").catch(() => undefined);
      const lst = await stat(path.join(repo, "trap", "out")).catch(() => null);
      if (lst) {
        const out = parse(
          (await client.callTool({
            name: "ackit_fs_delete",
            arguments: { path: "trap", recursive: true },
          })) as TextResult,
        );
        expect(out.error).toBeDefined();
        expect(await readFile(path.join(outside, "precious.txt"), "utf8")).toBe("outside\n");
        expect(await readFile(path.join(repo, "trap", "inner.txt"), "utf8")).toBe("in\n");
      }
      await rm(outside, { recursive: true, force: true }).catch(() => undefined);
    } finally {
      await client.close();
    }
  });

  it("denied approval keeps the file", async () => {
    if (stopApprover) await stopApprover();
    stopApprover = startAutoApprover(approval, "deny");
    const { client } = await connected();
    try {
      await writeFile(path.join(repo, "keep.txt"), "k\n");
      const out = parse(
        (await client.callTool({
          name: "ackit_fs_delete",
          arguments: { path: "keep.txt" },
        })) as TextResult,
      );
      expect(out.error).toMatch(/APPROVAL_DENIED|POLICY_DENIED/);
      expect(await readFile(path.join(repo, "keep.txt"), "utf8")).toBe("k\n");
    } finally {
      await client.close();
    }
  });

  it("timed/session grants never cover deletion actions", () => {
    expect(categoryForAction("DELETE FILE")).toBeNull();
    expect(categoryForAction("DELETE DIRECTORY")).toBeNull();
    expect(grantEligibleAction("DELETE FILE")).toBe(false);
    expect(grantEligibleAction("DELETE DIRECTORY")).toBe(false);
    // Sanity: the existing grant surface is untouched.
    expect(categoryForAction("WRITE FILE")).toBe("file-write");
    expect(grantEligibleAction("WRITE FILE")).toBe(true);
  });

  it("reports an undeletable file honestly without leaking paths", async () => {
    // Windows-only: a file held open with FileShare.None cannot be
    // unlinked (sharing violation). A background PowerShell holder owns the
    // exclusive handle; Node itself always shares delete, so a self-held
    // handle would not reproduce the denial. POSIX unlinks by directory
    // permission instead, so it asserts the success shape there.
    if (process.platform !== "win32") {
      const { client } = await connected();
      try {
        await writeFile(path.join(repo, "locked.txt"), "held content\n");
        const out = parse(
          (await client.callTool({
            name: "ackit_fs_delete",
            arguments: { path: "locked.txt" },
          })) as TextResult,
        );
        expect(out.error).toBeUndefined();
        expect(out.data?.["failed"]).toEqual([]);
      } finally {
        await client.close();
      }
      return;
    }
    const { spawn } = await import("node:child_process");
    const target = path.join(repo, "locked.txt");
    await writeFile(target, "held content\n");
    // Marker-file engage detection: the holder writes ready.txt after
    // opening the exclusive handle; the test polls for that file with
    // plain stat (no per-iteration process spawn, which amplifies runner
    // slowness into engage timeouts).
    const readyFile = path.join(repo, "holder-ready.txt");
    const psTarget = target.replace(/'/g, "''");
    const psReady = readyFile.replace(/'/g, "''");
    const holder = spawn(
      "powershell.exe",
      [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        `$s=[IO.File]::Open('${psTarget}','Open','Read','None'); Set-Content -NoNewline -Path '${psReady}' -Value 'ready'; Start-Sleep -Seconds 300; $s.Close()`,
      ],
      { windowsHide: true, stdio: "ignore" },
    );
    const holderDone = new Promise<void>((resolve) => holder.on("exit", () => resolve()));
    try {
      const engageStart = Date.now();
      for (;;) {
        const ready = await stat(readyFile).catch(() => null);
        if (ready?.isFile()) break;
        if (holder.exitCode !== null) {
          throw new Error(`holder exited early with code ${holder.exitCode}`);
        }
        if (Date.now() - engageStart > 60000) throw new Error("exclusive holder never engaged");
        await new Promise((r) => setTimeout(r, 200));
      }
      const { client } = await connected();
      try {
        const out = parse(
          (await client.callTool({
            name: "ackit_fs_delete",
            arguments: { path: "locked.txt" },
          })) as TextResult,
        );
        // Identity cannot be established on a locked file: fail closed
        // before approval with the bare OS code (no path leak), nothing
        // deleted. Intactness is verified after the holder is released.
        expect(out.error).toMatch(/EBUSY|EPERM|EACCES/);
      } finally {
        await client.close();
      }
    } finally {
      holder.kill();
      await Promise.race([holderDone, new Promise((r) => setTimeout(r, 5000))]);
      expect(await readFile(target, "utf8")).toBe("held content\n");
    }
  });

  it("reports partial recursive failure honestly with no rollback claim", async () => {
    if (process.platform !== "win32") return;
    const { spawn } = await import("node:child_process");
    await mkdir(path.join(repo, "part", "sub"), { recursive: true });
    await writeFile(path.join(repo, "part", "ok.txt"), "ok\n");
    const locked = path.join(repo, "part", "sub", "busy.txt");
    await writeFile(locked, "busy\n");
    // Share-lock holder with marker-file engage detection: the holder
    // writes ready.txt after opening the exclusive handle, and the test
    // polls for that file with plain stat (no per-iteration process
    // spawn). Spawning a probe powershell per 200 ms amplifies runner
    // slowness into engage timeouts; a marker file cannot.
    const readyFile = path.join(repo, "part", "sub", "holder-ready.txt");
    const holder = spawn(
      "powershell.exe",
      [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        `$s=[IO.File]::Open('${locked.replace(/'/g, "''")}','Open','Read','None'); Set-Content -NoNewline -Path '${readyFile.replace(/'/g, "''")}' -Value 'ready'; Start-Sleep -Seconds 300; $s.Close()`,
      ],
      { windowsHide: true, stdio: "ignore" },
    );
    const holderDone = new Promise<void>((resolve) => holder.on("exit", () => resolve()));
    try {
      const engageStart = Date.now();
      for (;;) {
        const ready = await stat(readyFile).catch(() => null);
        if (ready?.isFile()) break;
        if (holder.exitCode !== null) {
          throw new Error(`holder exited early with code ${holder.exitCode}`);
        }
        if (Date.now() - engageStart > 60000) throw new Error("exclusive holder never engaged");
        await new Promise((r) => setTimeout(r, 200));
      }
      const { client } = await connected();
      try {
        const out = parse(
          (await client.callTool({
            name: "ackit_fs_delete",
            arguments: { path: "part", recursive: true },
          })) as TextResult,
        );
        expect(out.error).toBeUndefined();
        expect(out.data?.["kind"]).toBe("directory-recursive");
        const failed = (out.data?.["failed"] ?? []) as Array<{ path: string; code: string }>;
        // The locked file fails, so both ancestor rmdirs honestly fail
        // ENOTEMPTY behind it: no silent partial tree, no rollback claim.
        expect(failed.map((f) => f.path)).toEqual([
          path.join("part", "sub", "busy.txt"),
          path.join("part", "sub"),
          "part",
        ]);
        expect(failed[0]?.code).toMatch(/EBUSY|EPERM|EACCES/);
        const deleted = (out.data?.["deleted"] ?? []) as string[];
        expect(deleted).toContain(path.join("part", "ok.txt"));
        // No rollback claim: the deletable entries are gone, the locked
        // one remains (lstat needs no data handle, so it works mid-lock).
        await expect(stat(path.join(repo, "part", "ok.txt"))).rejects.toThrow();
        expect((await stat(locked)).isFile()).toBe(true);
      } finally {
        await client.close();
      }
    } finally {
      holder.kill();
      await Promise.race([holderDone, new Promise((r) => setTimeout(r, 5000))]);
    }
  });

  it("exposes the tunnel delete_path alias with the same guards", async () => {
    const { saveAccess } = await import("@cynrath/ackit-local-tools");
    await saveAccess(process.env, {
      version: 1,
      unknown: "ask",
      workspaces: [repo],
      external_approval: true,
    });
    process.env["ACKIT_LOCAL_TUNNEL_SESSION"] = "1";
    const { client } = await connected();
    try {
      const names = (await client.listTools()).tools.map((t) => t.name);
      expect(names).toContain("delete_path");
      await writeFile(path.join(repo, "gone.txt"), "g\n");
      const out = parse(
        (await client.callTool({
          name: "delete_path",
          arguments: { path: "gone.txt" },
        })) as TextResult,
      );
      expect(out.error).toBeUndefined();
      await expect(stat(path.join(repo, "gone.txt"))).rejects.toThrow();
    } finally {
      await client.close();
    }
  });
});
