import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildTaskPackContext } from "../../../src/core/context/orchestrate.js";
import { buildContextPack } from "../../../src/core/context/pack.js";
import { resolveRepositoryRoot } from "../../../src/core/filesystem/root.js";

/**
 * TASK-0174 pack-efficacy acceptance (replayable, synthetic).
 *
 * Pre-registered tasks on a fixed fixture:
 *  A — small code fix: required [src/target.ts, AGENTS.md]
 *  C — archive decision recall: required [docs/tasks/archive/old-decision.md]
 * Fixture sizes (measured): target.ts ≈7089 tok, archive ≈11377 tok,
 * AGENTS.md ≈990 tok. Expectations below separate SIZE overflow (file
 * alone exceeds the remaining budget; manifest says "budget exhausted")
 * from RANKING misses. Real-agent A/B/C/D trials remain BLOCKED without
 * comparable traces; this suite pins the deterministic engine behaviour
 * those trials would build on (no billing claims).
 */

let rootPath = "";
let fixtureRoot: Awaited<ReturnType<typeof resolveRepositoryRoot>>;

const body = (label: string, lines: number): string =>
  Array.from(
    { length: lines },
    (_, i) => `${label} line ${i} with enough words to estimate tokens reasonably\n`,
  ).join("");

function taskDoc(id: string, title: string, affectedBullet: string): string {
  return [
    "---",
    `id: "${id}"`,
    `title: "${title}"`,
    "status: pending",
    "schemaVersion: 2",
    "dependencies: []",
    'createdAt: "2026-12-27"',
    "completedAt: null",
    "---",
    "",
    "## Purpose",
    "",
    "Pre-registered efficacy fixture task.",
    "",
    "## Affected files",
    "",
    affectedBullet,
    "",
    "## Acceptance criteria",
    "",
    "- [ ] Done.",
    "",
    "## Completion notes",
    "",
    "(placeholder)",
    "",
  ].join("\n");
}

beforeAll(async () => {
  rootPath = await mkdtemp(path.join(tmpdir(), "ackit-pack-efficacy-"));
  const put = async (rel: string, content: string): Promise<void> => {
    const full = path.join(rootPath, rel);
    await mkdir(path.dirname(full), { recursive: true });
    await writeFile(full, content, "utf8");
  };
  await put("AGENTS.md", `# Agents\n${body("repo rule", 60)}`);
  await put("src/target.ts", `export const target = 1;\n${body("target implementation", 360)}\n`);
  await put(
    "docs/tasks/archive/old-decision.md",
    `# Decision 2024\n${body("archived rationale", 600)}\n`,
  );
  for (let i = 0; i < 3; i++) {
    await put(`docs/filler-${i}.md`, `# Filler ${i}\n${body("filler text", 200)}`);
  }
  await put(
    "docs/tasks/active/TASK-0001-fix-target.md",
    taskDoc("TASK-0001", "Fix target", "- `src/target.ts` — the fix site"),
  );
  await put(
    "docs/tasks/active/TASK-0002-archive-recall.md",
    taskDoc(
      "TASK-0002",
      "Recall decision",
      "- `docs/tasks/archive/old-decision.md` — decision source",
    ),
  );
  fixtureRoot = await resolveRepositoryRoot(rootPath);
  if (!fixtureRoot.ok) throw new Error(fixtureRoot.diagnostic.message);
});

afterAll(async () => {
  await rm(rootPath, { recursive: true, force: true });
});

async function packWithTask(taskId: string, maxTokens: number) {
  if (!fixtureRoot.ok) throw new Error("fixture root unresolved");
  const tp = await buildTaskPackContext(fixtureRoot.root, taskId);
  if (!tp.ok) throw new Error(tp.diagnostic.message);
  return buildContextPack(fixtureRoot.root, {
    format: "json",
    maxTokens,
    taskContext: tp.taskContext,
  });
}

describe("pack efficacy acceptance (TASK-0174)", () => {
  it("C: archive recall is size-excluded at 4K even when task-boosted", async () => {
    const pack = await packWithTask("TASK-0002", 4096);
    const entry = pack.manifest.find(
      (e) => e.relativePath === "docs/tasks/archive/old-decision.md",
    );
    expect(entry?.action).toBe("excluded");
    // Size overflow, not ranking: the file alone exceeds the budget.
    expect(entry?.reason.startsWith("budget exhausted")).toBe(true);
    expect(entry?.estimatedTokens).toBeGreaterThan(4096);
  });

  it("C: archive recall succeeds at 16K under its task context", async () => {
    const pack = await packWithTask("TASK-0002", 16384);
    const entry = pack.manifest.find(
      (e) => e.relativePath === "docs/tasks/archive/old-decision.md",
    );
    expect(entry?.action).toBe("included");
  });

  it("C: archive stays excluded at 16K without task context (penalty characterization)", async () => {
    if (!fixtureRoot.ok) throw new Error("fixture root unresolved");
    const pack = await buildContextPack(fixtureRoot.root, { format: "json", maxTokens: 16384 });
    const entry = pack.manifest.find(
      (e) => e.relativePath === "docs/tasks/archive/old-decision.md",
    );
    expect(entry?.action).toBe("excluded");
  });

  it("A: declared scope puts the fix site in at 8K (task mode beats docs fillers)", async () => {
    const pack = await packWithTask("TASK-0001", 8192);
    const entry = pack.manifest.find((e) => e.relativePath === "src/target.ts");
    expect(entry?.action).toBe("included");
  });

  it("compact manifest serializes fewer bytes than full at equal tokens", async () => {
    if (!fixtureRoot.ok) throw new Error("fixture root unresolved");
    const full = await buildContextPack(fixtureRoot.root, { format: "json", maxTokens: 16384 });
    const compact = await buildContextPack(fixtureRoot.root, {
      format: "json",
      maxTokens: 16384,
      manifest: "compact",
    });
    expect(compact.totalIncludedTokens).toBe(full.totalIncludedTokens);
    expect(Buffer.byteLength(compact.json)).toBeLessThan(Buffer.byteLength(full.json));
  });

  it("manifest carries exactly one entry per candidate (no duplicates)", async () => {
    const pack = await packWithTask("TASK-0002", 16384);
    const paths = pack.manifest.map((e) => e.relativePath);
    expect(new Set(paths).size).toBe(paths.length);
  });
});
