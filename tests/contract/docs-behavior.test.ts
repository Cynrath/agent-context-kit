/**
 * Behavioral regression tests for documented flows (TASK-0160 areas B/C/F/G).
 *
 * These tests execute the exact behaviors the guides promise, in isolated
 * temp Git fixtures via the in-process CLI (`runCli`, same pattern as
 * tests/e2e/trust-flow-demo.test.ts):
 *  - init refuses unmanaged AGENTS.md byte-for-byte, fills empty managed
 *    markers, and is idempotent; sync --check gates conflicts;
 *  - scan --ci defaults to threshold `low` (exit 1 on a low finding) while a
 *    `medium` ackit.yml passes it — independent of the readiness gate;
 *  - pack full manifest records budget/secret/scrubbed reasons; compact
 *    manifest is digest+counts; `--format md` falls back to markdown;
 *  - the workflow guide sequence: completion blocked without evidence/
 *    verdict, markdown bundle refused by record, JSON bundle + fresh
 *    verdict completes, replay refused. No `--force` anywhere.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { runCli } from "../../src/cli/index.js";
import { EXIT_CODES } from "../../src/shared/exit-codes.js";

interface CliResult {
  code: number;
  stdout: string;
  stderr: string;
}

const fixtures: string[] = [];

async function makeFixture(seed?: (root: string) => Promise<void>): Promise<string> {
  const root = await mkdtemp(path.join(tmpdir(), "ackit-docs-behavior-"));
  fixtures.push(root);
  execFileSync("git", ["-C", root, "init", "-q"], { stdio: "ignore" });
  execFileSync("git", ["-C", root, "config", "user.email", "docs-behavior@example.com"], {
    stdio: "ignore",
  });
  execFileSync("git", ["-C", root, "config", "user.name", "Docs Behavior"], { stdio: "ignore" });
  execFileSync("git", ["-C", root, "config", "commit.gpgsign", "false"], { stdio: "ignore" });
  await writeFile(path.join(root, "README.md"), "# behavior fixture\n", "utf8");
  if (seed) await seed(root);
  execFileSync("git", ["-C", root, "add", "."], { stdio: "ignore" });
  execFileSync("git", ["-C", root, "commit", "-q", "--allow-empty", "-m", "init"], {
    stdio: "ignore",
  });
  return root;
}

afterEach(async () => {
  while (fixtures.length > 0) {
    const root = fixtures.pop() as string;
    await rm(root, { recursive: true, force: true }).catch(() => {});
  }
});

/** In-process CLI session against one fixture root (demo-test pattern). */
function sessionFor(root: string) {
  return async function run(args: string[]): Promise<CliResult> {
    const chunks: string[] = [];
    const errChunks: string[] = [];
    const originalWrite = process.stdout.write;
    const originalErr = process.stderr.write;
    process.stdout.write = ((chunk: string) => {
      chunks.push(String(chunk));
      return true;
    }) as typeof process.stdout.write;
    process.stderr.write = ((chunk: string) => {
      errChunks.push(String(chunk));
      return true;
    }) as typeof process.stderr.write;
    try {
      const code = await runCli(["node", "ackit", "--root", root, ...args]);
      return { code, stdout: chunks.join(""), stderr: errChunks.join("") };
    } finally {
      process.stdout.write = originalWrite;
      process.stderr.write = originalErr;
    }
  };
}

function sha256(content: string): string {
  return createHash("sha256").update(content).digest("hex");
}

describe("init/sync user-file preservation (getting-started)", () => {
  it("refuses an unmanaged AGENTS.md byte-for-byte and still creates shims", async () => {
    const userAgents = "# My own instructions\nDo not touch this.\n";
    const root = await makeFixture(async (r) => {
      await writeFile(path.join(r, "AGENTS.md"), userAgents, "utf8");
    });
    const run = sessionFor(root);

    const dry = await run(["init", "--dry-run"]);
    expect(dry.code).toBe(EXIT_CODES.securityBoundary);
    expect(`${dry.stdout}${dry.stderr}`).toContain("refused-non-managed");

    const real = await run(["init"]);
    expect(real.code).toBe(EXIT_CODES.securityBoundary);
    const after = await readFile(path.join(root, "AGENTS.md"), "utf8");
    expect(sha256(after)).toBe(sha256(userAgents));
    // Other surfaces are still onboarded.
    const claude = await readFile(path.join(root, "CLAUDE.md"), "utf8");
    expect(claude).toContain("ackit:managed:start");

    const check = await run(["sync", "--check"]);
    expect(check.code).toBe(1);
  });

  it("fills empty managed markers without touching surrounding bytes, then is idempotent", async () => {
    const seeded =
      "# Team rules\nKeep this line.\n\n<!-- ackit:managed:start (codex) -->\n<!-- ackit:managed:end (codex) -->\n\nTrailing user line.\n";
    const root = await makeFixture(async (r) => {
      await writeFile(path.join(r, "AGENTS.md"), seeded, "utf8");
    });
    const run = sessionFor(root);

    const first = await run(["init", "--agents", "codex"]);
    expect(first.code).toBe(EXIT_CODES.ok);
    const filled = await readFile(path.join(root, "AGENTS.md"), "utf8");
    expect(filled.startsWith("# Team rules\nKeep this line.\n")).toBe(true);
    expect(filled.endsWith("Trailing user line.\n")).toBe(true);
    expect(filled).toContain("ackit:managed:start (codex)");

    const second = await run(["init", "--agents", "codex"]);
    expect(second.code).toBe(EXIT_CODES.ok);
    expect(`${second.stdout}${second.stderr}`).toContain("unchanged");
    expect(sha256(await readFile(path.join(root, "AGENTS.md"), "utf8"))).toBe(sha256(filled));
  });

  it("sync --check gates a locally modified owned skill", async () => {
    const root = await makeFixture();
    const run = sessionFor(root);
    expect((await run(["init"])).code).toBe(EXIT_CODES.ok);
    expect((await run(["sync", "--check"])).code).toBe(EXIT_CODES.ok);
    const skillPath = path.join(root, ".agents", "skills", "ackit-workflow", "SKILL.md");
    const original = await readFile(skillPath, "utf8");
    await writeFile(skillPath, `${original}\nlocal edit\n`, "utf8");
    const gated = await run(["sync", "--check"]);
    expect(gated.code).toBe(1);
    expect(`${gated.stdout}${gated.stderr}`).toContain("conflict-user-modified");
  });
});

describe("scan --ci threshold semantics (config reference)", () => {
  it("defaults to low: a low finding fails --ci while readiness passes; medium config passes", async () => {
    const root = await makeFixture(async (r) => {
      await writeFile(path.join(r, "notes.txt"), "// TODO something\n", "utf8");
    });
    const run = sessionFor(root);

    const gated = await run(["scan", "--ci"]);
    expect(gated.code).toBe(1);
    const combined = `${gated.stdout}${gated.stderr}`;
    expect(combined).toContain("ACKIT020");
    expect(combined).toContain("threshold 'low'");

    await writeFile(
      path.join(root, "ackit.yml"),
      "schemaVersion: 1\nscan:\n  severityThreshold: medium\n",
      "utf8",
    );
    const passed = await run(["scan", "--ci"]);
    expect(passed.code).toBe(EXIT_CODES.ok);
  });
});

describe("pack manifest inspection (context budget)", () => {
  it("records budget, secret and scrubbed reasons in full mode; compact is digest+counts", async () => {
    const root = await makeFixture(async (r) => {
      // Machine-local path shapes differ per platform: the pack scrubber
      // matches drive-letter/home shapes, not bare POSIX temp dirs.
      const localPath = process.platform === "win32" ? r : "/home/runner/work/local-fixture";
      await writeFile(
        path.join(r, "README.md"),
        `# fixture\nLocal checkout: ${localPath}\n`,
        "utf8",
      );
      await writeFile(path.join(r, "big.md"), `${"word ".repeat(400)}\n`, "utf8");
      // Fake AWS-shaped fixture key, assembled at runtime so the literal
      // pattern never appears in tracked source (push-protection hygiene);
      // the pack gate still sees the full shape at runtime.
      const fakeKey = ["AKIA", "IOSFODNN7EXAMPLE"].join("");
      await writeFile(path.join(r, "secretish.txt"), `aws_key = ${fakeKey}\n`, "utf8");
      execFileSync("git", ["-C", r, "add", "."], { stdio: "ignore" });
      execFileSync("git", ["-C", r, "commit", "-q", "-m", "fixture content"], { stdio: "ignore" });
    });
    const run = sessionFor(root);

    const full = await run([
      "pack",
      "--format",
      "json",
      "--manifest",
      "full",
      "--max-tokens",
      "30",
      "--profile",
      "generic",
    ]);
    expect(full.code).toBe(EXIT_CODES.ok);
    const doc = JSON.parse(full.stdout) as {
      manifest: { relativePath: string; action: string; reason: string }[];
      budget: { maxTokens: number };
    };
    expect(doc.budget.maxTokens).toBe(30);
    const secret = doc.manifest.find((e) => e.relativePath === "secretish.txt");
    expect(secret?.action).toBe("excluded");
    expect(secret?.reason).toContain("ACKIT001");
    const big = doc.manifest.find((e) => e.relativePath === "big.md");
    expect(big?.action).toBe("excluded");
    expect(big?.reason).toMatch(/^budget exhausted \(needs \d+, remaining \d+\)$/);
    // Exactly one entry per candidate: included scrubbed files carry the
    // scrubbed action; budget-excluded ones append the scrubbing fact to
    // the budget reason (platform-dependent which side of the tiny budget
    // the fixture lands on — either way the reason must record it).
    const readmeEntries = doc.manifest.filter((e) => e.relativePath === "README.md");
    expect(readmeEntries).toHaveLength(1);
    expect(readmeEntries[0]?.reason).toContain("machine-local absolute path");

    const compact = await run([
      "pack",
      "--format",
      "json",
      "--manifest",
      "compact",
      "--max-tokens",
      "500",
      "--profile",
      "generic",
    ]);
    expect(compact.code).toBe(EXIT_CODES.ok);
    const compactDoc = JSON.parse(compact.stdout) as {
      manifest: {
        mode: string;
        digest: string;
        counts: Record<string, number>;
        entries: Record<string, unknown>[];
      };
    };
    expect(compactDoc.manifest.mode).toBe("compact");
    expect(compactDoc.manifest.digest).toMatch(/^[0-9a-f]{64}$/);
    expect(compactDoc.manifest.counts["excluded"]).toBeGreaterThanOrEqual(1);
    expect(compactDoc.manifest.entries[0]).not.toHaveProperty("reason");

    const mdAlias = await run([
      "pack",
      "--format",
      "md",
      "--max-tokens",
      "500",
      "--profile",
      "generic",
    ]);
    expect(mdAlias.code).toBe(EXIT_CODES.ok);
    expect(mdAlias.stdout).toContain("# ACKit Context Pack");
  });
});

describe("workflow guide sequence (evidence-verification)", () => {
  it("blocks without proof, refuses markdown bundles and replays, completes with fresh JSON bundle + verdict", async () => {
    const { TaskStore, serialize } = await import("../../src/core/tasks/index.js");
    const root = await makeFixture();
    const run = sessionFor(root);

    expect((await run(["intent", "new", "Docs behavior flow"])).code).toBe(EXIT_CODES.ok);
    await mkdir(path.join(root, "docs", "plans"), { recursive: true });
    await writeFile(path.join(root, "docs", "plans", "behavior.md"), "# plan\n", "utf8");
    const created = await run([
      "task",
      "create",
      "Behavior fixture",
      "--intent",
      "INTENT-0001",
      "--plan",
      "docs/plans/behavior.md",
    ]);
    expect(created.code).toBe(EXIT_CODES.ok);
    const taskId = /TASK-\d{4}/.exec(created.stdout)?.[0] ?? "";
    expect(taskId).toMatch(/^TASK-\d{4}$/);

    const store = new TaskStore(root);
    const found = await store.find(taskId);
    if (found === null) throw new Error("task missing");
    const docAbs = path.join(root, ...found.doc.relativePath.split("/"));
    await writeFile(
      docAbs,
      serialize(
        found.doc.meta,
        [
          "## Acceptance criteria",
          "",
          "- [x] First behavior proven.",
          "- [x] Second behavior proven.",
          "",
          "## Completion notes",
          "",
          "Behaviors implemented; evidence recorded in this flow.",
        ].join("\n"),
      ),
      "utf8",
    );
    expect((await run(["workflow", "set", taskId, "--profile", "standard"])).code).toBe(
      EXIT_CODES.ok,
    );
    expect((await run(["task", "start", taskId])).code).toBe(EXIT_CODES.ok);
    for (let i = 0; i < 3; i++) {
      expect((await run(["workflow", "advance", taskId])).code).toBe(EXIT_CODES.ok);
    }

    // Negative: no evidence registry, no verdict.
    const blocked = await run(["task", "complete", taskId]);
    expect(blocked.code).toBe(EXIT_CODES.usage);
    expect(blocked.stderr).toContain("MISSING_REQUIRED_ARTIFACT");
    expect(blocked.stderr).toContain("MISSING_VERIFIER_VERDICT");

    expect((await run(["evidence", "sync", taskId])).code).toBe(EXIT_CODES.ok);
    for (const criterion of ["AC-001", "AC-002"]) {
      const verified = await run([
        "evidence",
        "verify",
        taskId,
        "--criterion",
        criterion,
        "--type",
        "test",
        "--ref",
        "docs-behavior flow (green)",
      ]);
      expect(verified.code).toBe(EXIT_CODES.ok);
    }
    expect((await run(["workflow", "advance", taskId, "--to", "verify"])).code).toBe(EXIT_CODES.ok);
    expect((await run(["workflow", "verify", taskId, "--outcome", "pass"])).code).toBe(
      EXIT_CODES.ok,
    );

    const verdictYaml = [
      'schemaId: "ackit.verdict.v1"',
      `taskId: "${taskId}"`,
      'verdict: "PASS"',
      "verifier:",
      '  agent: "docs-behavior-verifier/1.0"',
      '  context: "fresh"',
      '  issuedAt: "2026-09-01"',
      "findings: []",
      "checkedCriteria:",
      '  - "AC-001"',
      '  - "AC-002"',
      'summary: "criteria met with recorded evidence"',
    ].join("\n");
    await mkdir(path.join(root, ".ackit", "reviews"), { recursive: true });
    await writeFile(path.join(root, ".ackit", "reviews", "verdict-1.yaml"), verdictYaml, "utf8");

    // Negative: the old guide's markdown-bundle consumption path must fail.
    expect(
      (await run(["verification", "bundle", taskId, "--out", ".ackit/reviews/bundle-1.md"])).code,
    ).toBe(EXIT_CODES.ok);
    const markdownRecord = await run([
      "verification",
      "record",
      taskId,
      "--verdict",
      ".ackit/reviews/verdict-1.yaml",
      "--bundle",
      ".ackit/reviews/bundle-1.md",
    ]);
    expect(markdownRecord.code).toBe(EXIT_CODES.usage);
    expect(`${markdownRecord.stdout}${markdownRecord.stderr}`).toContain("v2 bundle digest");

    // Positive: JSON bundle (parent dirs auto-created) + fresh verdict.
    // Authoring the verdict under .ackit/ never stales the binding.
    await rm(path.join(root, ".ackit", "reviews"), { recursive: true, force: true });
    await mkdir(path.join(root, ".ackit", "reviews"), { recursive: true });
    await writeFile(path.join(root, ".ackit", "reviews", "verdict-1.yaml"), verdictYaml, "utf8");
    const bundled = await run([
      "verification",
      "bundle",
      taskId,
      "--format",
      "json",
      "--out",
      ".ackit/reviews/bundle-1.json",
    ]);
    expect(bundled.code).toBe(EXIT_CODES.ok);
    const recorded = await run([
      "--json",
      "verification",
      "record",
      taskId,
      "--verdict",
      ".ackit/reviews/verdict-1.yaml",
      "--bundle",
      ".ackit/reviews/bundle-1.json",
    ]);
    expect(recorded.code).toBe(EXIT_CODES.ok);
    const recordJson = JSON.parse(recorded.stdout) as { independent: boolean };
    expect(recordJson.independent).toBe(true);

    // Negative: replaying the identical verdict content is refused.
    const replay = await run([
      "verification",
      "record",
      taskId,
      "--verdict",
      ".ackit/reviews/verdict-1.yaml",
      "--bundle",
      ".ackit/reviews/bundle-1.json",
    ]);
    expect(replay.code).toBe(EXIT_CODES.usage);
    expect(`${replay.stdout}${replay.stderr}`).toMatch(/replay-rejected/i);

    const completed = await run(["task", "complete", taskId]);
    expect(completed.code).toBe(EXIT_CODES.ok);
    expect(completed.stdout).toContain("completed");
  }, 180_000);
});
