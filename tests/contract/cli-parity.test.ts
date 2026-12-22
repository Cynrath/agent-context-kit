/**
 * CLI documentation parity (TASK-0160 area A/G).
 *
 * Truth source is the real Commander parser: this test spawns
 * `node dist/cli/index.js <command> --help` for the whole command tree
 * (dist must be built first — CI and the repo test flow build before
 * `pnpm test`), extracts commands and public long options, and checks
 * `docs/reference/cli.md` in BOTH directions:
 *  - everything in the parser is documented (no missing commands/options);
 *  - every `--option` token in the doc exists in the parser (no invented
 *    options).
 * Help output is the public contract; options Commander hides from help are
 * internal and deliberately not required here.
 */
import { execFile } from "node:child_process";
import { promises as fsp } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { beforeAll, describe, expect, it } from "vitest";

const execFileAsync = promisify(execFile);
const repoRoot = path.resolve(process.cwd());
const cliEntry = path.join(repoRoot, "dist", "cli", "index.js");

interface HelpInfo {
  commands: string[];
  options: string[];
}

async function helpFor(args: string[]): Promise<HelpInfo> {
  let out = "";
  try {
    const res = await execFileAsync(process.execPath, [cliEntry, ...args, "--help"], {
      encoding: "utf8",
      timeout: 30_000,
      maxBuffer: 4 * 1024 * 1024,
    });
    out = res.stdout;
  } catch (error) {
    const failure = error as { stdout?: string; stderr?: string };
    out = `${failure.stdout ?? ""}\n${failure.stderr ?? ""}`;
  }
  const commands: string[] = [];
  const options = new Set<string>();
  let section: "commands" | "options" | null = null;
  for (const line of out.split(/\r?\n/)) {
    if (/^Commands:/.test(line)) {
      section = "commands";
      continue;
    }
    if (/^Options:/.test(line)) {
      section = "options";
      continue;
    }
    if (/^\S/.test(line) && line.trim() !== "") section = null;
    if (section === "commands") {
      const m = /^\s{2}([a-z][a-z0-9-]*)\b/.exec(line);
      if (m && m[1] !== "help") commands.push(m[1] as string);
    }
    if (section === "options") {
      for (const m of line.matchAll(/--([a-z][a-z0-9-]*)/g)) options.add(`--${m[1]}`);
    }
  }
  return { commands, options: [...options] };
}

async function mapPool<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  async function worker(): Promise<void> {
    while (next < items.length) {
      const index = next++;
      results[index] = await fn(items[index] as T);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, () => worker()));
  return results;
}

interface CommandNode {
  path: string[];
  options: string[];
  children: string[];
}

const nodes: CommandNode[] = [];
const allOptions = new Set<string>();
let docText = "";

beforeAll(async () => {
  docText = await fsp.readFile(path.join(repoRoot, "docs", "reference", "cli.md"), "utf8");
  const rootInfo = await helpFor([]);
  nodes.push({ path: [], options: rootInfo.options, children: rootInfo.commands });
  for (const o of rootInfo.options) allOptions.add(o);

  // Level-order walk to depth 3 (top -> sub -> sub-sub, e.g. diagnostics bundle).
  let frontier = rootInfo.commands.map((c) => [c]);
  const seen = new Set<string>([""]);
  while (frontier.length > 0) {
    const infos = await mapPool(frontier, 4, (args) => helpFor(args));
    const nextFrontier: string[][] = [];
    frontier.forEach((args, i) => {
      const info = infos[i] as HelpInfo;
      const key = args.join(" ");
      if (!seen.has(key)) {
        seen.add(key);
        nodes.push({ path: args, options: info.options, children: info.commands });
        for (const o of info.options) allOptions.add(o);
      }
      for (const child of info.commands) nextFrontier.push([...args, child]);
    });
    frontier = nextFrontier;
  }
}, 300_000);

describe("CLI parity: parser -> documentation", () => {
  it("discovers a non-trivial command tree from the real parser", () => {
    expect(nodes.length).toBeGreaterThan(30);
    const tops = nodes.find((n) => n.path.length === 0)?.children ?? [];
    expect(tops).toContain("pack");
    expect(tops).toContain("doctor");
    expect(tops).toContain("verification");
  });

  it("documents every top-level command", () => {
    const tops = nodes.find((n) => n.path.length === 0)?.children ?? [];
    const missing = tops.filter((top) => !docText.includes(`ackit ${top}`));
    expect(missing).toEqual([]);
  });

  it("documents every subcommand path", () => {
    const missing: string[] = [];
    for (const node of nodes) {
      if (node.path.length < 2) continue;
      const asPath = node.path.join(" ");
      if (!docText.includes(`ackit ${asPath}`) && !docText.includes(`\`${asPath}\``)) {
        missing.push(asPath);
      }
    }
    expect(missing).toEqual([]);
  });

  it("documents every public long option from --help output", () => {
    const missing: string[] = [];
    for (const node of nodes) {
      for (const opt of node.options) {
        if (opt === "--help") continue;
        if (!docText.includes(opt)) missing.push(`${node.path.join(" ") || "(root)"} ${opt}`);
      }
    }
    expect(missing).toEqual([]);
  });
});

describe("CLI parity: documentation -> parser", () => {
  it("invents no option tokens absent from the parser", () => {
    const invented = new Set<string>();
    for (const m of docText.matchAll(/--[a-z][a-z0-9-]*/g)) {
      const token = m[0];
      if (!allOptions.has(token)) invented.add(token);
    }
    expect([...invented]).toEqual([]);
  });

  it("states the pack format/manifest defaults the parser enforces", async () => {
    const packNode = nodes.find((n) => n.path.join(" ") === "pack");
    expect(packNode?.options).toContain("--manifest");
    expect(packNode?.options).toContain("--profile");
    expect(docText).toMatch(/--format[^\n]*default is `?markdown`?/i);
    expect(docText).toMatch(/--manifest[^\n]*defaults to `?full`?/i);
    expect(docText).toContain("falls back to markdown");
  });
});
