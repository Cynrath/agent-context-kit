import { createHash } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  buildTestZip,
  classifyProfileDiagnostic,
  defaultUpstreamProfileDirs,
  describeTunnelClient,
  ensureTunnelProfile,
  extractZipEntries,
  installTunnelClient,
  isAllowedDownloadResult,
  loadTunnelClientManifest,
  managedClientBinary,
  parseClientVersion,
  platformKey,
  readExternalClientRecord,
  readUpstreamProfileTunnelId,
  resolveTunnelClient,
  saveExternalClientRecord,
  TUNNEL_CLIENT_VERSION_NUMBER,
  type TunnelClientManifest,
  validateExternalClient,
} from "../../../packages/desktop/src/tunnel-client.js";

const tick = () => new Promise((r) => setTimeout(r, 5));

function fixtureManifest(
  zip: Buffer,
  platform = "win32",
  arch: string = process.arch,
): TunnelClientManifest {
  const key = `${platform}-${arch === "x64" ? "x64" : arch}`;
  const sha256 = createHash("sha256").update(zip).digest("hex");
  return {
    schemaVersion: 1,
    pinnedVersion: "v0.0.22",
    allowlistedBaseUrl: "https://github.com/openai/tunnel-client/releases/download/v0.0.22/",
    flavor: "full-client",
    expectedBinary: { win32: "tunnel-client.exe", default: "tunnel-client" },
    limits: {
      maxArchiveBytes: 33554432,
      maxExtractedBytes: 134217728,
      maxEntries: 32,
      maxEntryBytes: 67108864,
    },
    platforms: {
      [key]: {
        asset: "fixture.zip",
        sha256,
        size: zip.length,
        url: "https://github.com/openai/tunnel-client/releases/download/v0.0.22/fixture.zip",
        supported: true,
        installNote: "fixture",
      },
    },
  };
}

describe("tunnel client manifest (pinned v0.0.22)", () => {
  it("pins the verified full-client release with per-platform hashes", async () => {
    const manifest = await loadTunnelClientManifest();
    expect(manifest.pinnedVersion).toBe("v0.0.22");
    expect(manifest.allowlistedBaseUrl).toBe(
      "https://github.com/openai/tunnel-client/releases/download/v0.0.22/",
    );
    for (const [key, entry] of Object.entries(manifest.platforms)) {
      expect(entry.url.startsWith(manifest.allowlistedBaseUrl)).toBe(true);
      expect(entry.asset).toContain("v0.0.22");
      expect(entry.sha256).toMatch(/^[a-f0-9]{64}$/);
      expect(entry.size).toBeGreaterThan(1_000_000);
      expect(key).toMatch(/^(win32|linux|darwin)-(x64|arm64)$/);
    }
    // Spot-check the user-verified Windows x64 full client (8 Dec 2026).
    const win = manifest.platforms["win32-x64"];
    expect(win?.sha256).toBe("20dc25781971fdb99e6fe60fcdd154f1f1b49f4159438f5f63bb0e5e685727b1");
  });

  it("maps platform/arch keys without inventing support", () => {
    expect(platformKey("win32", "x64")).toBe("win32-x64");
    expect(platformKey("linux", "arm64")).toBe("linux-arm64");
    expect(platformKey("darwin", "x64")).toBe("darwin-x64");
  });

  it("parses --version output narrowly", () => {
    expect(parseClientVersion("tunnel-client v0.0.22")).toBe("0.0.22");
    expect(parseClientVersion("v0.0.22")).toBe("0.0.22");
    expect(parseClientVersion("no version here")).toBeNull();
  });

  it("accepts the real +commit version spelling (field report, Dec 2026)", () => {
    // The real Windows v0.0.22 client reports build metadata without a
    // leading "v"; this exact shape previously parsed as null (missing).
    expect(parseClientVersion("0.0.22+9f3a2b1")).toBe("0.0.22");
    expect(parseClientVersion("tunnel-client version 0.0.22+9f3a2b1\n")).toBe("0.0.22");
    expect(parseClientVersion("v0.0.22+9f3a2b1")).toBe("0.0.22");
    expect(parseClientVersion("0.0.22")).toBe("0.0.22");
    // Prerelease/dirty builds must never resolve to the pinned release core.
    expect(parseClientVersion("0.0.22-rc1")).toBeNull();
    expect(parseClientVersion("v0.0.22-dirty")).toBeNull();
    // No partial cores out of longer runs or unrelated text.
    expect(parseClientVersion("1.2.3.4")).toBeNull();
    expect(parseClientVersion("a1.2.3")).toBeNull();
    expect(parseClientVersion("tunnel_0123456789abcdef0123456789abcdef")).toBeNull();
  });
});

describe("canonical client resolver", () => {
  it("prefers the ACKit-managed binary without env vars", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "ackit-tc-"));
    try {
      const platform = process.platform === "win32" ? "win32" : "linux";
      const name = platform === "win32" ? "tunnel-client.exe" : "tunnel-client";
      const target = path.join(dir, "tools", "tunnel-client", "v0.0.22", name);
      await mkdir(path.dirname(target), { recursive: true });
      await writeFile(target, "x", { mode: 0o755 });
      const resolved = await resolveTunnelClient({}, { stateDir: dir, platform });
      expect(resolved?.source).toBe("ackit-managed");
      expect(resolved?.path).toBe(path.resolve(target));
      expect(managedClientBinary(dir, platform)).toBe(target);
    } finally {
      await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  });

  it("falls back to the existing env locate order", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "ackit-tc-"));
    try {
      const name = process.platform === "win32" ? "tunnel-client.exe" : "tunnel-client";
      const exe = path.join(dir, name);
      await writeFile(exe, "x", { mode: 0o755 });
      const resolved = await resolveTunnelClient(
        { ...process.env, LOCAL_MCP_TUNNEL_CLIENT: exe },
        { stateDir: path.join(dir, "empty-state") },
      );
      expect(resolved?.path).toBe(path.resolve(exe));
      expect(resolved?.source).toBe("env");
    } finally {
      await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  });

  it("returns null when nothing is installed", async () => {
    const resolved = await resolveTunnelClient(
      { PATH: "", LOCAL_MCP_TUNNEL_CLIENT: "" },
      { stateDir: path.join(tmpdir(), `ackit-tc-missing-${Date.now()}`) },
    );
    expect(resolved).toBeNull();
    const status = await describeTunnelClient(
      { PATH: "", LOCAL_MCP_TUNNEL_CLIENT: "" },
      { stateDir: path.join(tmpdir(), `ackit-tc-missing-${Date.now()}`) },
    );
    expect(status.state).toBe("missing");
  });
});

describe("external client validation", () => {
  it("rejects suspicious paths before touching disk", async () => {
    await expect(validateExternalClient("relative/path")).rejects.toThrow(/absolute/);
    await expect(validateExternalClient("/tmp/../evil")).rejects.toThrow(/Invalid/);
    await expect(validateExternalClient("//server/share/tunnel-client")).rejects.toThrow(/Network/);
    const wrong = path.resolve(path.join(tmpdir(), "other.exe"));
    await expect(validateExternalClient(wrong, { platform: "win32" })).rejects.toThrow(/supported/);
  });

  it("accepts a pinned-version binary and rejects mismatches", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "ackit-tc-"));
    try {
      const platform = process.platform;
      const name = platform === "win32" ? "tunnel-client.exe" : "tunnel-client";
      const exe = path.join(dir, name);
      await writeFile(exe, "x", { mode: 0o755 });
      const ok = await validateExternalClient(exe, {
        platform,
        execFn: async () => ({ stdout: "tunnel-client v0.0.22", stderr: "" }),
      });
      expect(ok.version).toBe(TUNNEL_CLIENT_VERSION_NUMBER);
      await expect(
        validateExternalClient(exe, {
          platform,
          execFn: async () => ({ stdout: "tunnel-client v9.9.9", stderr: "" }),
        }),
      ).rejects.toThrow(/Unsupported/);
      await expect(
        validateExternalClient(exe, {
          platform,
          execFn: async () => {
            throw new Error("nope");
          },
        }),
      ).rejects.toThrow(/could not be verified/);
    } finally {
      await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  });
});

describe("archive guards", () => {
  it("extracts stored entries and rejects unsafe paths", () => {
    const good = buildTestZip({ "tunnel-client.exe": Buffer.from("bin") });
    const entries = extractZipEntries(good, {
      maxEntries: 32,
      maxEntryBytes: 1 << 20,
      maxTotalBytes: 1 << 22,
    });
    expect(entries.get("tunnel-client.exe")?.toString()).toBe("bin");
    const traversal = buildTestZip({ "../evil.exe": Buffer.from("x") });
    expect(() =>
      extractZipEntries(traversal, {
        maxEntries: 32,
        maxEntryBytes: 1 << 20,
        maxTotalBytes: 1 << 22,
      }),
    ).toThrow(/unsafe/);
    const absolute = buildTestZip({ "/abs": Buffer.from("x") });
    expect(() =>
      extractZipEntries(absolute, {
        maxEntries: 32,
        maxEntryBytes: 1 << 20,
        maxTotalBytes: 1 << 22,
      }),
    ).toThrow(/unsafe/);
  });
});

describe("download redirect guard", () => {
  const base = "https://github.com/openai/tunnel-client/releases/download/v0.0.22/";
  const asset = "tunnel-client-v0.0.22-windows-amd64.zip";
  it("accepts the exact URL and the signed CDN hop, rejects everything else", () => {
    const exact = `${base}${asset}`;
    expect(isAllowedDownloadResult(exact, asset, exact)).toBe(true);
    expect(
      isAllowedDownloadResult(
        exact,
        asset,
        `https://release-assets.githubusercontent.com/123/abc/${asset}?token=signed`,
      ),
    ).toBe(true);
    expect(isAllowedDownloadResult(exact, asset, "https://example.com/other.zip")).toBe(false);
    expect(
      isAllowedDownloadResult(
        exact,
        asset,
        "https://release-assets.githubusercontent.com/123/abc/other.zip",
      ),
    ).toBe(false);
    expect(isAllowedDownloadResult(exact, asset, `${base}${asset} `)).toBe(false);
  });
});

describe("user-selected external record", () => {
  it("saves a validated binary and resolves it without env vars", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "ackit-tc-"));
    try {
      const platform = process.platform;
      const name = platform === "win32" ? "tunnel-client.exe" : "tunnel-client";
      const exe = path.join(dir, name);
      await writeFile(exe, "x", { mode: 0o755 });
      expect(await readExternalClientRecord(dir)).toBeNull();
      const saved = await saveExternalClientRecord(dir, exe, {
        platform,
        execFn: async () => ({ stdout: "tunnel-client v0.0.22", stderr: "" }),
      });
      expect(saved.version).toBe("0.0.22");
      expect(await readExternalClientRecord(dir)).toBe(path.resolve(exe));
      const resolved = await resolveTunnelClient({}, { stateDir: dir, platform });
      expect(resolved?.source).toBe("user-selected");
      expect(resolved?.path).toBe(path.resolve(exe));
      await expect(
        saveExternalClientRecord(dir, path.join(dir, "missing"), { platform }),
      ).rejects.toThrow();
    } finally {
      await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  });
});

describe("upstream profile setup (doctor-gated init, secret-free)", () => {
  const client = "/managed/tunnel-client";
  const goodId = `tunnel_${"c".repeat(32)}`;
  const mcp = '"/node" "/entry/stdio.js"';
  function callsTo(seen: Array<{ exe: string; args: string[] }>) {
    return seen.map((c) => [c.exe, ...c.args].join(" "));
  }
  // Hermetic empty upstream home: the machine-local profile dir must never
  // leak into these tests (a real local-readonly.yaml would flip outcomes).
  async function emptyUpstreamDir(): Promise<{ dir: string; cleanup: () => Promise<void> }> {
    const dir = await mkdtemp(path.join(tmpdir(), "ackit-tc-upstream-"));
    return {
      dir,
      cleanup: () => rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }),
    };
  }
  it("reuses a valid profile without running init", async () => {
    const seen: Array<{ exe: string; args: string[] }> = [];
    const { dir, cleanup } = await emptyUpstreamDir();
    try {
      const result = await ensureTunnelProfile({
        clientPath: client,
        profile: "local-readonly",
        tunnelId: goodId,
        mcpCommand: mcp,
        upstreamDir: dir,
        execFn: async (exe, args) => {
          seen.push({ exe, args });
          return { exitCode: 0, stdout: "ok", stderr: "" };
        },
      });
      expect(result).toEqual({ reused: true, detail: "profile-valid" });
      expect(callsTo(seen)).toEqual([`${client} doctor --profile local-readonly`]);
    } finally {
      await cleanup();
    }
  });

  it("creates a missing profile with the exact upstream argv, then verifies", async () => {
    const seen: Array<{ exe: string; args: string[] }> = [];
    let doctors = 0;
    const { dir, cleanup } = await emptyUpstreamDir();
    try {
      const result = await ensureTunnelProfile({
        clientPath: client,
        profile: "local-readonly",
        tunnelId: goodId,
        mcpCommand: mcp,
        upstreamDir: dir,
        execFn: async (exe, args) => {
          seen.push({ exe, args });
          if (args[0] === "doctor") {
            doctors += 1;
            return doctors === 1
              ? { exitCode: 1, stdout: "", stderr: "unknown profile" }
              : { exitCode: 0, stdout: "ok", stderr: "" };
          }
          return { exitCode: 0, stdout: "created", stderr: "" };
        },
      });
      expect(result).toEqual({ reused: false, detail: "profile-created" });
      expect(seen[1]).toEqual({
        exe: client,
        args: [
          "init",
          "--sample",
          "sample_mcp_stdio_local",
          "--profile",
          "local-readonly",
          "--tunnel-id",
          goodId,
          "--mcp-command",
          mcp,
        ],
      });
    } finally {
      await cleanup();
    }
  });

  it("fails closed and redacted when init or verify fail", async () => {
    const { dir, cleanup } = await emptyUpstreamDir();
    try {
      const failing = await ensureTunnelProfile({
        clientPath: client,
        profile: "local-readonly",
        tunnelId: goodId,
        mcpCommand: mcp,
        upstreamDir: dir,
        execFn: async (_exe, args) =>
          args[0] === "doctor"
            ? { exitCode: 1, stdout: "", stderr: "no such profile" }
            : { exitCode: 1, stdout: "sk-live-secret", stderr: "tunnel_abc failed 401" },
      }).then(
        () => "resolved",
        (e) => (e instanceof Error ? e.message : String(e)),
      );
      expect(failing).toContain("exit 1");
      expect(failing).not.toContain(goodId);
      expect(failing).not.toContain("sk-live-secret");
    } finally {
      await cleanup();
    }
    await expect(
      ensureTunnelProfile({
        clientPath: client,
        profile: "no spaces!",
        tunnelId: goodId,
        mcpCommand: mcp,
        execFn: async () => ({ exitCode: 0, stdout: "", stderr: "" }),
      }),
    ).rejects.toThrow("Invalid tunnel profile");
    await expect(
      ensureTunnelProfile({
        clientPath: client,
        profile: "local-readonly",
        tunnelId: "tunnel_short",
        mcpCommand: mcp,
        execFn: async () => {
          throw new Error("must not spawn");
        },
      }),
    ).rejects.toThrow("Invalid tunnel ID");
  });

  it("passes the runtime key only in the child environment, never argv", async () => {
    const seen: Array<{ exe: string; args: string[]; options?: unknown }> = [];
    const { dir, cleanup } = await emptyUpstreamDir();
    try {
      const result = await ensureTunnelProfile({
        clientPath: client,
        profile: "local-readonly",
        tunnelId: goodId,
        mcpCommand: mcp,
        upstreamDir: dir,
        apiKey: "sk-test-key-that-is-long-enough-1234567890",
        execFn: async (exe, args, options) => {
          seen.push({ exe, args, options });
          return { exitCode: 0, stdout: "ok", stderr: "" };
        },
      });
      expect(result).toEqual({ reused: true, detail: "profile-valid" });
      const env = (seen[0]?.options as { env?: NodeJS.ProcessEnv } | undefined)?.env;
      expect(env?.["CONTROL_PLANE_API_KEY"]).toBe("sk-test-key-that-is-long-enough-1234567890");
      expect(seen[0]?.args.join(" ")).not.toContain("sk-test-key");
    } finally {
      await cleanup();
    }
    await expect(
      ensureTunnelProfile({
        clientPath: client,
        profile: "local-readonly",
        tunnelId: goodId,
        mcpCommand: mcp,
        apiKey: "not-a-key",
        execFn: async () => {
          throw new Error("must not spawn");
        },
      }),
    ).rejects.toThrow("Invalid runtime credential");
  });

  it("treats a missing key as actionable, never as a reason to rebuild", async () => {
    const seen: Array<{ exe: string; args: string[] }> = [];
    const { dir, cleanup } = await emptyUpstreamDir();
    try {
      await expect(
        ensureTunnelProfile({
          clientPath: client,
          profile: "local-readonly",
          tunnelId: goodId,
          mcpCommand: mcp,
          upstreamDir: dir,
          execFn: async (exe, args) => {
            seen.push({ exe, args });
            return {
              exitCode: 1,
              stdout: "",
              stderr: "CONTROL_PLANE_API_KEY is not set",
            };
          },
        }),
      ).rejects.toThrow("Runtime key required for verification");
      expect(seen).toHaveLength(1);
      expect(seen[0]?.args[0]).toBe("doctor");
    } finally {
      await cleanup();
    }
  });

  it("never recreates on an invalid doctor result alone", async () => {
    const seen: Array<{ exe: string; args: string[] }> = [];
    const { dir, cleanup } = await emptyUpstreamDir();
    try {
      // No upstream file here, but the failure is contradictory (auth), so
      // init must not run: only a clean missing-profile signal creates.
      await expect(
        ensureTunnelProfile({
          clientPath: client,
          profile: "local-readonly",
          tunnelId: goodId,
          mcpCommand: mcp,
          upstreamDir: dir,
          execFn: async (exe, args) => {
            seen.push({ exe, args });
            return { exitCode: 1, stdout: "", stderr: "request failed: 401 Unauthorized" };
          },
        }),
      ).rejects.toThrow("authentication failed");
      expect(seen.every((c) => c.args[0] === "doctor")).toBe(true);
    } finally {
      await cleanup();
    }
  });

  it("never overwrites an existing upstream profile that fails verification", async () => {
    const seen: Array<{ exe: string; args: string[] }> = [];
    const dir = await mkdtemp(path.join(tmpdir(), "ackit-tc-upstream-"));
    try {
      await writeFile(
        path.join(dir, "local-readonly.yaml"),
        `config_version: 1\ncontrol_plane:\n  tunnel_id: ${goodId}\n  api_key: env:CONTROL_PLANE_API_KEY\n`,
        "utf8",
      );
      await expect(
        ensureTunnelProfile({
          clientPath: client,
          profile: "local-readonly",
          tunnelId: goodId,
          mcpCommand: mcp,
          upstreamDir: dir,
          execFn: async (exe, args) => {
            seen.push({ exe, args });
            return { exitCode: 1, stdout: "", stderr: "handshake failed" };
          },
        }),
      ).rejects.toThrow("not overwritten");
      expect(seen.every((c) => c.args[0] === "doctor")).toBe(true);
    } finally {
      await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  });
});

describe("upstream profile home lookup", () => {
  it("honors the explicit dir override first", () => {
    expect(
      defaultUpstreamProfileDirs({ TUNNEL_CLIENT_PROFILE_DIR: "D:\\tunnels" }, "win32"),
    ).toEqual(["D:\\tunnels"]);
  });
  it("checks Roaming before Local AppData on Windows", () => {
    expect(
      defaultUpstreamProfileDirs(
        { APPDATA: "C:\\Users\\u\\AppData\\Roaming", LOCALAPPDATA: "C:\\Users\\u\\AppData\\Local" },
        "win32",
      ),
    ).toEqual([
      path.join("C:\\Users\\u\\AppData\\Roaming", "tunnel-client"),
      path.join("C:\\Users\\u\\AppData\\Local", "tunnel-client"),
    ]);
  });
  it("uses XDG then home fallback on POSIX", () => {
    expect(defaultUpstreamProfileDirs({ XDG_CONFIG_HOME: "/xdg" }, "linux")).toEqual([
      path.join("/xdg", "tunnel-client"),
    ]);
    expect(defaultUpstreamProfileDirs({ HOME: "/home/u" }, "linux")).toEqual([
      path.join("/home/u", ".config", "tunnel-client"),
    ]);
    // Empty env falls back to the real home dir (fail-closed: never null
    // on a normal machine, never invented).
    expect(defaultUpstreamProfileDirs({}, "linux")).toEqual([
      path.join(homedir(), ".config", "tunnel-client"),
    ]);
  });
});

describe("upstream profile tunnel-ID detection", () => {
  const goodId = `tunnel_${"d".repeat(32)}`;
  async function fixtureDir(files: Record<string, string>): Promise<{
    dir: string;
    cleanup: () => Promise<void>;
  }> {
    const dir = await mkdtemp(path.join(tmpdir(), "ackit-tc-up-"));
    for (const [name, content] of Object.entries(files)) {
      await writeFile(path.join(dir, name), content, "utf8");
    }
    return {
      dir,
      cleanup: () => rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }),
    };
  }
  it("reads the tunnel ID from a real-shaped upstream profile", async () => {
    const { dir, cleanup } = await fixtureDir({
      "local-readonly.yaml": [
        "config_version: 1",
        "control_plane:",
        "  base_url: https://api.openai.com",
        `  tunnel_id: ${goodId}`,
        "  api_key: env:CONTROL_PLANE_API_KEY",
        "mcp:",
        "  commands:",
        "    - channel: main",
      ].join("\n"),
    });
    try {
      expect(await readUpstreamProfileTunnelId("local-readonly", { upstreamDir: dir })).toBe(
        goodId,
      );
    } finally {
      await cleanup();
    }
  });
  it("tolerates quoting, comments, and CRLF without executing anything", async () => {
    const { dir, cleanup } = await fixtureDir({
      "local-readonly.yaml": [
        "config_version: 1",
        "control_plane:",
        `  tunnel_id: "${goodId}" # field-verified tunnel`,
        "  api_key: env:CONTROL_PLANE_API_KEY",
      ].join("\r\n"),
    });
    try {
      expect(await readUpstreamProfileTunnelId("local-readonly", { upstreamDir: dir })).toBe(
        goodId,
      );
    } finally {
      await cleanup();
    }
  });
  it("accepts the namespaced tunnel ID shape", async () => {
    const namespaced = `tunnel_ab12_${"e".repeat(32)}`;
    const { dir, cleanup } = await fixtureDir({
      "local-readonly.yaml": `control_plane:\n  tunnel_id: ${namespaced}\n`,
    });
    try {
      expect(await readUpstreamProfileTunnelId("local-readonly", { upstreamDir: dir })).toBe(
        namespaced,
      );
    } finally {
      await cleanup();
    }
  });
  it("returns null for missing files, other sections, and invalid IDs", async () => {
    const { dir, cleanup } = await fixtureDir({
      "other.yaml": `control_plane:\n  tunnel_id: ${goodId}\n`,
      "broken.yaml": `control_plane:\n  tunnel_id: not-a-tunnel-id\n`,
      "nokey.yaml": "control_plane:\n  base_url: https://api.openai.com\n",
      "toplevel.yaml": `tunnel_id: ${goodId}\n`,
    });
    try {
      expect(await readUpstreamProfileTunnelId("local-readonly", { upstreamDir: dir })).toBeNull();
      expect(await readUpstreamProfileTunnelId("other", { upstreamDir: dir })).toBe(goodId);
      expect(await readUpstreamProfileTunnelId("broken", { upstreamDir: dir })).toBeNull();
      expect(await readUpstreamProfileTunnelId("nokey", { upstreamDir: dir })).toBeNull();
      expect(await readUpstreamProfileTunnelId("toplevel", { upstreamDir: dir })).toBeNull();
      expect(await readUpstreamProfileTunnelId("no spaces!", { upstreamDir: dir })).toBeNull();
    } finally {
      await cleanup();
    }
  });
  it("falls through to the second platform dir when the first has no file", async () => {
    const first = await mkdtemp(path.join(tmpdir(), "ackit-tc-up1-"));
    const second = await mkdtemp(path.join(tmpdir(), "ackit-tc-up2-"));
    try {
      // Candidate dirs are the platform homes suffixed with tunnel-client.
      await mkdir(path.join(second, "tunnel-client"), { recursive: true });
      await writeFile(
        path.join(second, "tunnel-client", "local-readonly.yaml"),
        `control_plane:\n  tunnel_id: ${goodId}\n`,
        "utf8",
      );
      const found = await readUpstreamProfileTunnelId("local-readonly", {
        env: { APPDATA: first, LOCALAPPDATA: second },
        platform: "win32",
      });
      expect(found).toBe(goodId);
      expect(
        await readUpstreamProfileTunnelId("local-readonly", {
          env: {},
          platform: "win32",
        }),
      ).toBeNull();
    } finally {
      await rm(first, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
      await rm(second, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  });
});

describe("profile diagnostic categories", () => {
  it("separates a missing key from auth and profile failures", () => {
    expect(classifyProfileDiagnostic("CONTROL_PLANE_API_KEY is not set")).toBe(
      "runtime key required",
    );
    expect(classifyProfileDiagnostic("error: API key is required")).toBe("runtime key required");
    expect(classifyProfileDiagnostic("request failed: 401 Unauthorized")).toBe(
      "authentication failed",
    );
    expect(classifyProfileDiagnostic("unknown profile 'local-readonly'")).toBe(
      "profile or tunnel ID rejected",
    );
    expect(classifyProfileDiagnostic("all good")).toBeNull();
  });
});

describe("explicit managed install (fixture archives)", () => {
  // Sterile lookup env: the pre-existing machine client (if any) must never
  // leak into fixture installs; the reuse test below opts into it on purpose.
  const sterileEnv = (dir: string): NodeJS.ProcessEnv => ({
    PATH: "",
    HOME: dir,
    USERPROFILE: dir,
    LOCALAPPDATA: dir,
    APPDATA: dir,
    XDG_CONFIG_HOME: dir,
  });
  it("installs, verifies version, and activates atomically", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "ackit-tc-"));
    try {
      const platform = process.platform === "win32" ? "win32" : "linux";
      const name = platform === "win32" ? "tunnel-client.exe" : "tunnel-client";
      const zip = buildTestZip({
        [name]: Buffer.from("fake-binary"),
        "LICENSE.txt": Buffer.from("lic"),
      });
      const manifest = fixtureManifest(zip, platform);
      const fixtureEntry = manifest.platforms[platformKey(platform)];
      if (!fixtureEntry) throw new Error("fixture manifest entry missing");
      const result = await installTunnelClient({
        stateDir: dir,
        env: sterileEnv(dir),
        platform,
        fetchFn: async () => ({ bytes: zip, finalUrl: fixtureEntry.url }),
        execFn: async () => ({ stdout: "tunnel-client v0.0.22", stderr: "" }),
        manifest,
      });
      expect(result.version).toBe("0.0.22");
      expect(result.reused).toBe(false);
      expect(result.path).toBe(managedClientBinary(dir, platform, manifest));
      // Re-resolution finds the managed binary with no env help.
      const resolved = await resolveTunnelClient({}, { stateDir: dir, platform });
      expect(resolved?.source).toBe("ackit-managed");
      await tick();
    } finally {
      await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  });

  it("reuses a verified pinned-version client without downloading", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "ackit-tc-"));
    try {
      const platform = process.platform === "win32" ? "win32" : "linux";
      const name = platform === "win32" ? "tunnel-client.exe" : "tunnel-client";
      const zip = buildTestZip({ [name]: Buffer.from("fake-binary") });
      const manifest = fixtureManifest(zip, platform);
      const fixtureEntry = manifest.platforms[platformKey(platform)];
      if (!fixtureEntry) throw new Error("fixture manifest entry missing");
      let fetches = 0;
      const first = await installTunnelClient({
        stateDir: dir,
        env: sterileEnv(dir),
        platform,
        fetchFn: async () => {
          fetches += 1;
          return { bytes: zip, finalUrl: fixtureEntry.url };
        },
        execFn: async () => ({ stdout: "tunnel-client v0.0.22", stderr: "" }),
        manifest,
      });
      expect(first.reused).toBe(false);
      expect(fetches).toBe(1);
      const second = await installTunnelClient({
        stateDir: dir,
        env: sterileEnv(dir),
        platform,
        fetchFn: async () => {
          fetches += 1;
          return { bytes: zip, finalUrl: fixtureEntry.url };
        },
        execFn: async () => ({ stdout: "tunnel-client v0.0.22", stderr: "" }),
        manifest,
      });
      expect(second).toEqual({ path: first.path, version: "0.0.22", reused: true });
      expect(fetches).toBe(1);
    } finally {
      await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  });

  it("keeps the previous working install when a new install fails", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "ackit-tc-"));
    try {
      const platform = process.platform === "win32" ? "win32" : "linux";
      const name = platform === "win32" ? "tunnel-client.exe" : "tunnel-client";
      const zip = buildTestZip({ [name]: Buffer.from("fake-binary") });
      const manifest = fixtureManifest(zip, platform);
      const fixtureEntry = manifest.platforms[platformKey(platform)];
      if (!fixtureEntry) throw new Error("fixture manifest entry missing");
      // Scripted probe versions: first install verifies the staged binary,
      // the retry sees an incompatible existing install (so it proceeds),
      // then the staged replacement fails verification.
      const scripted = ["0.0.22", "9.9.9", "9.9.9", "0.0.22"];
      const execFn = async () => {
        const version = scripted.shift() ?? "0.0.22";
        return { stdout: `tunnel-client v${version}`, stderr: "" };
      };
      const installed = await installTunnelClient({
        stateDir: dir,
        env: sterileEnv(dir),
        platform,
        fetchFn: async () => ({ bytes: zip, finalUrl: fixtureEntry.url }),
        execFn,
        manifest,
      });
      expect(installed.reused).toBe(false);
      await expect(
        installTunnelClient({
          stateDir: dir,
          env: sterileEnv(dir),
          platform,
          fetchFn: async () => ({ bytes: zip, finalUrl: fixtureEntry.url }),
          execFn,
          manifest,
        }),
      ).rejects.toThrow(/version/);
      // The failed replacement never activated: the previous install keeps
      // resolving as the owned managed client.
      const resolved = await resolveTunnelClient(sterileEnv(dir), { stateDir: dir, platform });
      expect(resolved).toEqual({ path: installed.path, source: "ackit-managed" });
    } finally {
      await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  });

  it("accepts the signed CDN hop for the same asset", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "ackit-tc-"));
    try {
      const platform = process.platform === "win32" ? "win32" : "linux";
      const name = platform === "win32" ? "tunnel-client.exe" : "tunnel-client";
      const zip = buildTestZip({ [name]: Buffer.from("fake-binary") });
      const manifest = fixtureManifest(zip, platform);
      const cdn = `https://release-assets.githubusercontent.com/123/abc/fixture.zip?token=signed`;
      const result = await installTunnelClient({
        stateDir: dir,
        env: sterileEnv(dir),
        platform,
        fetchFn: async () => ({ bytes: zip, finalUrl: cdn }),
        execFn: async () => ({ stdout: "tunnel-client v0.0.22", stderr: "" }),
        manifest,
      });
      expect(result.version).toBe("0.0.22");
    } finally {
      await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  });

  it("fails closed on hash mismatch, redirect, wrong version, and macOS", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "ackit-tc-"));
    try {
      const platform = process.platform === "win32" ? "win32" : "linux";
      const name = platform === "win32" ? "tunnel-client.exe" : "tunnel-client";
      const zip = buildTestZip({ [name]: Buffer.from("fake-binary") });
      const manifest = fixtureManifest(zip, platform);
      const failEntry = manifest.platforms[platformKey(platform)];
      if (!failEntry) throw new Error("fixture manifest entry missing");
      const url = failEntry.url;
      await expect(
        installTunnelClient({
          stateDir: dir,
          env: sterileEnv(dir),
          platform,
          fetchFn: async () => ({ bytes: Buffer.from("tampered"), finalUrl: url }),
          execFn: async () => ({ stdout: "v0.0.22", stderr: "" }),
          manifest,
        }),
      ).rejects.toThrow(/size mismatch|hash mismatch/);
      await expect(
        installTunnelClient({
          stateDir: dir,
          env: sterileEnv(dir),
          platform,
          fetchFn: async () => ({ bytes: zip, finalUrl: "https://example.com/other.zip" }),
          execFn: async () => ({ stdout: "v0.0.22", stderr: "" }),
          manifest,
        }),
      ).rejects.toThrow(/redirected/);
      await expect(
        installTunnelClient({
          stateDir: dir,
          env: sterileEnv(dir),
          platform,
          fetchFn: async () => ({ bytes: zip, finalUrl: url }),
          execFn: async () => ({ stdout: "v9.9.9", stderr: "" }),
          manifest,
        }),
      ).rejects.toThrow(/version/);
      await expect(
        installTunnelClient({
          stateDir: dir,
          env: sterileEnv(dir),
          platform: "darwin",
          fetchFn: async () => ({ bytes: zip, finalUrl: url }),
        }),
      ).rejects.toThrow(/Homebrew/);
    } finally {
      await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  });
});
