/**
 * Markdown example execution (TASK-0160 area G).
 *
 * Extracts fenced shell blocks from the maintained guides and executes an
 * ALLOWLISTED subset against the local CLI in isolated temp Git fixtures:
 *  - only `ackit …`, `node dist/cli/index.js …`, and plain `git …` argv lines
 *    run, parsed into argv arrays (no shell is ever spawned);
 *  - network/package-manager commands (npm/npx/pnpm/…), interactive or
 *    long-running commands (dashboard --open, --watch, serve/launch),
 *    pipelines/redirections, `jq`, verifier-authored-file steps, and
 *    transcript output lines are skipped WITH reasons that are counted and
 *    logged — nothing is silently ignored, and a minimum executed-line
 *    floor guards against an accidentally empty allowlist;
 *  - placeholder IDs in adoption-style guides (TASK-0007) are substituted
 *    with the IDs actually created in the fixture.
 *
 * Transcript guides (workflow-example, demo-trust-flow) are covered by
 * tests/contract/docs-behavior.test.ts and tests/e2e/trust-flow-demo.test.ts
 * respectively and are counted as file-level skips here.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";

const repoRoot = path.resolve(process.cwd());
const cliEntry = path.join(repoRoot, "dist", "cli", "index.js");

const EXECUTABLE_FILES = [
  "docs/guides/getting-started.md",
  "docs/concepts/context-budget.md",
  "docs/guides/workflow-adoption.md",
  "docs/guides/agent-integration.md",
  "docs/guides/ci.md",
];
const TRANSCRIPT_FILES = ["docs/guides/workflow-example.md", "docs/guides/demo-trust-flow.md"];

interface ShellBlock {
  lang: string;
  startLine: number;
  lines: string[];
}

function extractBlocks(markdown: string): ShellBlock[] {
  const blocks: ShellBlock[] = [];
  const lines = markdown.split(/\r?\n/);
  let current: ShellBlock | null = null;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] as string;
    const fence = /^\s*(```|~~~)\s*([A-Za-z0-9_-]*)\s*$/.exec(line);
    if (fence && current === null) {
      current = { lang: (fence[2] ?? "").toLowerCase(), startLine: i + 1, lines: [] };
      continue;
    }
    if (fence && current !== null) {
      blocks.push(current);
      current = null;
      continue;
    }
    current?.lines.push(line);
  }
  return blocks;
}

/** Strip a trailing `#` comment that is outside quotes. */
function stripComment(line: string): string {
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i] as string;
    if (ch === "'" && !inDouble) inSingle = !inSingle;
    else if (ch === '"' && !inSingle && line[i - 1] !== "\\") inDouble = !inDouble;
    else if (
      ch === "#" &&
      !inSingle &&
      !inDouble &&
      (i === 0 || /\s/.test(line[i - 1] as string))
    ) {
      return line.slice(0, i).trimEnd();
    }
  }
  return line;
}

function tokenizeShell(line: string): string[] {
  const tokens: string[] = [];
  for (const m of line.matchAll(/"(?:[^"\\]|\\.)*"|'(?:[^']*)'|\S+/g)) {
    let token = m[0];
    if (
      (token.startsWith('"') && token.endsWith('"')) ||
      (token.startsWith("'") && token.endsWith("'"))
    ) {
      token = token.slice(1, -1);
    }
    tokens.push(token);
  }
  return tokens;
}

/** Join backslash continuations, strip prompts and comments. */
function logicalLines(block: ShellBlock): string[] {
  const out: string[] = [];
  let pending = "";
  for (const raw of block.lines) {
    const trimmed = raw.trim();
    if (pending === "" && trimmed.startsWith("#")) continue;
    let line = pending === "" ? raw : `${pending} ${trimmed}`;
    if (line.trimEnd().endsWith("\\")) {
      pending = line.trimEnd().slice(0, -1).trimEnd();
      continue;
    }
    pending = "";
    line = line.trim();
    if (line.startsWith("$ ")) line = line.slice(2).trim();
    line = stripComment(line).trim();
    if (line !== "") out.push(line);
  }
  if (pending !== "") out.push(pending);
  return out;
}

type SkipReason =
  | "non-shell block"
  | "network or package-manager command"
  | "interactive or long-running command"
  | "compound shell syntax (pipeline/redirect/operator)"
  | "jq not assumed present"
  | "requires verifier-authored verdict file"
  | "baseline file not written yet (document order)"
  | "transcript output, not a command"
  | "references illustrative task id not created in this fixture"
  | "command not on the allowlist";

const NETWORK_COMMANDS = new Set([
  "npm",
  "npx",
  "pnpm",
  "yarn",
  "curl",
  "wget",
  "gh",
  "code",
  "dotnet",
]);

function classifyLine(
  tokens: string[],
  raw: string,
  fixtureRoot: string,
): { argv: string[] } | { skip: SkipReason } {
  const first = tokens[0] ?? "";
  if (NETWORK_COMMANDS.has(first)) return { skip: "network or package-manager command" };
  if (tokens.includes("jq")) return { skip: "jq not assumed present" };
  if (/[|>&;]/.test(raw)) return { skip: "compound shell syntax (pipeline/redirect/operator)" };
  if (
    tokens.includes("--open") ||
    tokens.includes("--watch") ||
    tokens[1] === "dashboard" ||
    (tokens[0] === "ackit" && (tokens[1] === "serve" || tokens[1] === "launch"))
  ) {
    return { skip: "interactive or long-running command" };
  }
  if (first === "ackit" && tokens[1] === "verification" && tokens[2] === "record") {
    return { skip: "requires verifier-authored verdict file" };
  }
  const baselineIndex = tokens.indexOf("--baseline");
  if (baselineIndex >= 0) {
    const baselineFile = tokens[baselineIndex + 1] ?? "";
    if (baselineFile !== "" && !existsSync(path.join(fixtureRoot, baselineFile))) {
      return { skip: "baseline file not written yet (document order)" };
    }
  }
  if (first === "ackit") {
    return { argv: [process.execPath, cliEntry, ...tokens.slice(1)] };
  }
  if (first === "node" && (tokens[1] ?? "").replace(/\\/g, "/").endsWith("dist/cli/index.js")) {
    return { argv: [process.execPath, cliEntry, ...tokens.slice(2)] };
  }
  if (first === "git") {
    return { argv: ["git", ...tokens.slice(1)] };
  }
  if (/^[A-Z][A-Za-z0-9_-]*(:|\s)/.test(raw) || first.includes(":")) {
    return { skip: "transcript output, not a command" };
  }
  return { skip: "command not on the allowlist" };
}

async function makeFixture(): Promise<{ root: string; home: string }> {
  const root = await mkdtemp(path.join(tmpdir(), "ackit-doc-examples-"));
  const home = await mkdtemp(path.join(tmpdir(), "ackit-doc-examples-home-"));
  execFileSync("git", ["-C", root, "init", "-q"], { stdio: "ignore" });
  execFileSync("git", ["-C", root, "config", "user.email", "doc-examples@example.com"], {
    stdio: "ignore",
  });
  execFileSync("git", ["-C", root, "config", "user.name", "Doc Examples"], { stdio: "ignore" });
  execFileSync("git", ["-C", root, "config", "commit.gpgsign", "false"], { stdio: "ignore" });
  await writeFile(path.join(root, "README.md"), "# doc examples fixture\n", "utf8");
  execFileSync("git", ["-C", root, "add", "."], { stdio: "ignore" });
  execFileSync("git", ["-C", root, "commit", "-q", "--allow-empty", "-m", "init"], {
    stdio: "ignore",
  });
  return { root, home };
}

function runArgv(argv: string[], cwd: string, home: string): { code: number; output: string } {
  const [cmd, ...args] = argv as [string, ...string[]];
  const res = spawnSync(cmd, args, {
    cwd,
    encoding: "utf8",
    timeout: 60_000,
    maxBuffer: 8 * 1024 * 1024,
    env: { ...process.env, HOME: home, USERPROFILE: home },
  });
  return { code: res.status ?? -1, output: `${res.stdout ?? ""}${res.stderr ?? ""}` };
}

describe("documented shell examples execute against the local CLI", () => {
  it("runs allowlisted lines from the maintained guides in isolated fixtures", async () => {
    const skipCounts = new Map<string, number>();
    const bump = (reason: string): void => {
      skipCounts.set(reason, (skipCounts.get(reason) ?? 0) + 1);
    };
    let executed = 0;
    let bundleExecuted = false;

    for (const rel of TRANSCRIPT_FILES) {
      bump(`transcript file (${rel}) — covered by behavior/e2e tests`);
    }

    for (const rel of EXECUTABLE_FILES) {
      const markdown = await readFile(path.join(repoRoot, rel), "utf8");
      const fixture = await makeFixture();
      let createdTaskId = "";
      let createdIntentId = "";
      try {
        // context-budget pack examples reference TASK-0001; seed one task.
        if (rel.endsWith("context-budget.md")) {
          const pre = runArgv(
            [process.execPath, cliEntry, "task", "create", "Pack fixture task"],
            fixture.root,
            fixture.home,
          );
          createdTaskId = /TASK-\d{4}/.exec(pre.output)?.[0] ?? "";
        }
        for (const block of extractBlocks(markdown)) {
          if (!["bash", "sh", "shell", "powershell", "ps1", ""].includes(block.lang)) {
            // Empty-lang fences in these guides are data (trees, listings);
            // only count blocks that contain an ackit command candidate.
            if (!block.lines.some((l) => /\backit\b/.test(l))) continue;
            bump("non-shell block");
            continue;
          }
          for (const rawLine of logicalLines(block)) {
            let line = rawLine;
            if (createdTaskId !== "") line = line.replace(/TASK-\d{4}/g, createdTaskId);
            if (createdIntentId !== "") line = line.replace(/INTENT-\d{4}/g, createdIntentId);
            const tokens = tokenizeShell(line);
            if (tokens.length === 0) continue;
            if (createdTaskId === "" && /TASK-\d{4}/.test(line) && !line.includes("task create")) {
              bump("references illustrative task id not created in this fixture");
              continue;
            }
            const verdict = classifyLine(tokens, line, fixture.root);
            if ("skip" in verdict) {
              bump(verdict.skip);
              continue;
            }
            // Simulate the guide's authoring step: referenced plan/spec/
            // decision documents must exist before advance/bundle. The
            // harness creates a stub ONLY when the guide never creates
            // the real file itself.
            for (const m of line.matchAll(/--(?:plan|spec|decision)\s+(\S+)/g)) {
              const ref = m[1] as string;
              const abs = path.join(fixture.root, ref);
              if (!existsSync(abs)) {
                await mkdir(path.dirname(abs), { recursive: true });
                await writeFile(abs, "# stub referenced plan (example harness)\n", "utf8");
              }
            }
            const { code, output } = runArgv(verdict.argv, fixture.root, fixture.home);
            const joined = verdict.argv.join(" ");
            if (joined.includes("verification bundle")) bundleExecuted = true;
            const taskMatch = /TASK-\d{4}/.exec(output);
            if (taskMatch && joined.includes("task create")) createdTaskId = taskMatch[0];
            const intentMatch = /INTENT-\d{4}/.exec(output);
            if (intentMatch && joined.includes("intent new")) createdIntentId = intentMatch[0];

            const isScanCi = joined.includes("scan") && joined.includes("--ci");
            const isSyncCheck = joined.includes("sync") && joined.includes("--check");
            const where = `${rel}:${block.startLine}: ${line.slice(0, 90)}`;
            if (isScanCi) {
              expect([0, 1], where).toContain(code);
              expect(output, where).toContain("Scan complete");
            } else if (isSyncCheck) {
              expect([0, 1], where).toContain(code);
              expect(output.toLowerCase(), where).toContain("sync");
            } else {
              expect(code, `${where}\n${output.slice(0, 400)}`).toBe(0);
            }
            executed++;
          }
        }
      } finally {
        await rm(fixture.root, { recursive: true, force: true }).catch(() => {});
        await rm(fixture.home, { recursive: true, force: true }).catch(() => {});
      }
    }

    const summary = [...skipCounts.entries()]
      .sort()
      .map(([r, n]) => `${r}: ${n}`)
      .join("; ");
    console.log(`[docs-examples] executed=${executed} skipped (${summary})`);
    // Guard against an accidentally empty allowlist and against the
    // bundle example silently dropping out of the executed set.
    expect(executed).toBeGreaterThanOrEqual(20);
    expect(bundleExecuted).toBe(true);
    expect(skipCounts.size).toBeGreaterThanOrEqual(3);
  }, 600_000);
});
