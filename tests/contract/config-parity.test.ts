/**
 * Config / SDK / MCP documentation parity (TASK-0160 areas A/D/G).
 *
 * Truth sources are runtime artifacts, not the docs themselves:
 *  - config defaults come from `AckitConfigSchema.parse` (zod source);
 *  - example `ackit.yml` blocks in guides must parse against that schema,
 *    and unknown keys must be rejected through `loadAckitConfig`;
 *  - SDK symbols come from parsing `src/index.ts` re-exports;
 *  - MCP direct tools come from a real stdio `tools/list` exchange.
 * Each is checked against its reference page in both directions where the
 * page claims completeness (SDK symbol list, MCP tool table).
 */
import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parse as parseYaml } from "yaml";
import { loadAckitConfig } from "../../src/core/config/load.js";
import { AckitConfigSchema } from "../../src/core/config/schema.js";

const repoRoot = path.resolve(process.cwd());

function yamlBlocks(markdown: string): string[] {
  const blocks: string[] = [];
  const re = /```yaml\n([\s\S]*?)```/g;
  for (const m of markdown.matchAll(re)) blocks.push(m[1] as string);
  return blocks;
}

describe("config schema defaults vs docs/reference/config.md", () => {
  it("runtime defaults match the documented values", async () => {
    const parsed = AckitConfigSchema.parse({ schemaVersion: 1 });
    expect(parsed.scan.severityThreshold).toBe("low");
    expect(parsed.context.maxTokens).toBe(100000);
    expect(parsed.instructions.maxTokenEstimatePerFile).toBe(20000);
    expect(parsed.output.format).toBe("terminal");

    const doc = await readFile(path.join(repoRoot, "docs", "reference", "config.md"), "utf8");
    expect(doc).toMatch(/severityThreshold[^\n|]*\|\s*`low`/);
    expect(doc).toContain(`maxTokens: ${parsed.context.maxTokens}`);
    expect(doc).toContain(String(parsed.instructions.maxTokenEstimatePerFile));
    expect(doc.replace(/\s+/g, " ")).toContain("defaults < ackit.yml < policy extends < CLI flags");
  });

  it("guide example ackit.yml blocks parse against the schema", async () => {
    const gettingStarted = await readFile(
      path.join(repoRoot, "docs", "guides", "getting-started.md"),
      "utf8",
    );
    const adoption = await readFile(
      path.join(repoRoot, "docs", "guides", "workflow-adoption.md"),
      "utf8",
    );
    const examples = [...yamlBlocks(gettingStarted), ...yamlBlocks(adoption)].filter(
      (b) => b.includes("schemaVersion") || b.includes("workflow:"),
    );
    expect(examples.length).toBeGreaterThanOrEqual(2);
    for (const example of examples) {
      const raw = parseYaml(example) as Record<string, unknown>;
      // Guide fragments may omit schemaVersion; the schema requires it.
      raw["schemaVersion"] ??= 1;
      expect(() => AckitConfigSchema.parse(raw), example.slice(0, 120)).not.toThrow();
    }
  });

  it("rejects unknown config keys through the loader", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "ackit-config-parity-"));
    try {
      await writeFile(path.join(dir, "ackit.yml"), "schemaVersion: 1\nbogusKey: true\n", "utf8");
      const result = await loadAckitConfig(dir);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.errors.some((e) => e.code.startsWith("CFG-"))).toBe(true);
      }
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

function exportedNames(indexSource: string): string[] {
  const names = new Set<string>();
  const re = /export\s+(?:type\s+)?\{([^}]*)\}/gs;
  for (const m of indexSource.matchAll(re)) {
    for (const part of (m[1] as string).split(",")) {
      const cleaned = part.replace(/\/\/.*$/gm, "").trim();
      if (cleaned === "") continue;
      const alias = /\bas\s+([A-Za-z_$][\w$]*)\s*$/.exec(cleaned);
      const plain = /^type\s+([A-Za-z_$][\w$]*)$/.exec(cleaned);
      const name = alias
        ? (alias[1] as string)
        : plain
          ? (plain[1] as string)
          : cleaned.split(/\s+/)[0];
      if (name) names.add(name.replace(/^type\s+/, ""));
    }
  }
  return [...names];
}

describe("SDK reference parity (src/index.ts vs docs/reference/sdk.md)", () => {
  it("every exported symbol is documented", async () => {
    const indexSource = await readFile(path.join(repoRoot, "src", "index.ts"), "utf8");
    const doc = await readFile(path.join(repoRoot, "docs", "reference", "sdk.md"), "utf8");
    const names = exportedNames(indexSource);
    expect(names.length).toBeGreaterThan(50);
    const missing = names.filter((name) => {
      const re = new RegExp(`(?<![A-Za-z0-9_])${name}(?![A-Za-z0-9_])`);
      return !re.test(doc);
    });
    expect(missing).toEqual([]);
  });
});

async function mcpToolNames(): Promise<string[]> {
  const cliEntry = path.join(repoRoot, "dist", "cli", "index.js");
  const child = spawn(process.execPath, [cliEntry, "--root", repoRoot, "mcp", "serve"], {
    stdio: ["pipe", "pipe", "pipe"],
  });
  child.stdin.write(
    `${JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2024-11-05",
        capabilities: {},
        clientInfo: { name: "config-parity-test", version: "0" },
      },
    })}\n`,
  );
  child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" })}\n`);
  child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list" })}\n`);
  try {
    const stdout = await new Promise<string>((resolve, reject) => {
      let buffer = "";
      const timer = setTimeout(() => reject(new Error("MCP tools/list timed out")), 30_000);
      child.stdout.on("data", (chunk: Buffer) => {
        buffer += chunk.toString("utf8");
        for (const line of buffer.split("\n")) {
          try {
            const msg = JSON.parse(line) as { id?: number };
            if (msg.id === 2) {
              clearTimeout(timer);
              resolve(buffer);
              return;
            }
          } catch {
            // partial line; keep buffering
          }
        }
      });
      child.on("error", (error) => {
        clearTimeout(timer);
        reject(error);
      });
    });
    for (const line of stdout.split("\n")) {
      try {
        const msg = JSON.parse(line) as {
          id?: number;
          result?: { tools?: { name: string }[] };
        };
        if (msg.id === 2) return (msg.result?.tools ?? []).map((t) => t.name);
      } catch {
        // skip non-JSON noise lines
      }
    }
    return [];
  } finally {
    child.kill();
  }
}

describe("MCP reference parity (real tools/list vs docs/reference/mcp.md)", () => {
  it("direct profile advertises exactly the documented tools", async () => {
    const live = await mcpToolNames();
    expect(live.length).toBe(22);
    const doc = await readFile(path.join(repoRoot, "docs", "reference", "mcp.md"), "utf8");
    const directSection = doc.split("## Managed profile")[0] as string;
    const documented = [...directSection.matchAll(/^\|\s*(ackit_[a-z_]+)\s*\|/gm)].map(
      (m) => m[1] as string,
    );
    expect(new Set(documented).size).toBe(22);
    expect([...documented].sort()).toEqual([...live].sort());
  }, 60_000);

  it("managed profile registrations in source match the documented count of 24", async () => {
    const managedFiles = [
      "managed.ts",
      "managed-documents.ts",
      "managed-fileops.ts",
      "managed-process.ts",
    ];
    const names = new Set<string>();
    for (const file of managedFiles) {
      const source = await readFile(path.join(repoRoot, "src", "mcp", file), "utf8");
      for (const m of source.matchAll(/registry\.tool\(\s*\n?\s*"(ackit_[a-z_]+)"/g)) {
        names.add(m[1] as string);
      }
    }
    expect(names.size).toBe(24);
    const doc = await readFile(path.join(repoRoot, "docs", "reference", "mcp.md"), "utf8");
    expect(doc).toContain("24 tools");
    expect(doc).toContain("46 total");
  });
});
