import { describe, expect, it } from "vitest";
import { classifyScope, splitNulList } from "../../scripts/ci-scope.mjs";

describe("ci-scope classifier", () => {
  it("prose-only task/evidence/decision notes are DOCS_ONLY", () => {
    const r = classifyScope([
      "docs/tasks/active/TASK-0136-note.md",
      "docs/evidence/TASK-0136-sample.md",
      "docs/decisions/ADR-0041-scope.md",
    ]);
    expect(r.scope).toBe("DOCS_ONLY");
    expect(r.reason).toBe("prose-only");
  });

  it("docs + code mix is FULL", () => {
    expect(classifyScope(["docs/tasks/active/note.md", "src/cli/program.ts"]).scope).toBe("FULL");
  });

  it("task file plus lockfile is FULL", () => {
    expect(classifyScope(["docs/tasks/active/note.md", "pnpm-lock.yaml"]).scope).toBe("FULL");
  });

  it("templates/schema/skills/instructions inputs are FULL", () => {
    for (const f of [
      "templates/cli-TASK.md",
      "schemas/task.schema.json",
      ".agents/skills/ackit-workflow/SKILL.md",
      "AGENTS.md",
      "CLAUDE.md",
      ".github/copilot-instructions.md",
      "packages/desktop/assets/locales/catalog.json",
    ]) {
      expect(classifyScope([f]).scope, f).toBe("FULL");
    }
  });

  it("workflow and classifier changes are FULL", () => {
    expect(classifyScope([".github/workflows/ci.yml"]).scope).toBe("FULL");
    expect(classifyScope(["scripts/ci-scope.mjs"]).scope).toBe("FULL");
  });

  it("source/test/package/extension changes are FULL", () => {
    for (const f of [
      "src/core/tasks/store.ts",
      "packages/desktop/src/broker.ts",
      "tests/unit/tasks/store.test.ts",
      "extensions/vscode/package.json",
      "package.json",
      "scripts/check-text-hygiene.mjs",
    ]) {
      expect(classifyScope([f]).scope, f).toBe("FULL");
    }
  });

  it("root README/CHANGELOG and product docs are FULL", () => {
    for (const f of [
      "README.md",
      "CHANGELOG.md",
      "docs/reference/cli.md",
      "docs/guides/getting-started.md",
      "docs/architecture/overview.md",
      "docs/roles/reviewer.yaml",
      "docs/intent/INTENT-0001-x.md",
      "examples/mcp-acceptance.md",
    ]) {
      expect(classifyScope([f]).scope, f).toBe("FULL");
    }
  });

  it("rename/delete touching code is FULL (both sides listed via --no-renames)", () => {
    // rename src/foo.ts -> docs/tasks/foo.md lists both sides with --no-renames
    expect(classifyScope(["src/foo.ts", "docs/tasks/foo.md"]).scope).toBe("FULL");
    // delete of a source file still lists the source path
    expect(classifyScope(["packages/desktop/src/tray.ts"]).scope).toBe("FULL");
  });

  it("empty, uncertain, and truncated inputs are FULL", () => {
    expect(classifyScope([]).scope).toBe("FULL");
    expect(classifyScope(["docs/tasks/a.md"], { uncertain: true }).scope).toBe("FULL");
    expect(classifyScope(["docs/tasks/a.md"], { truncated: true }).scope).toBe("FULL");
    expect(classifyScope(new Array(501).fill("docs/tasks/n.md")).scope).toBe("FULL");
  });

  it("unsafe paths are FULL", () => {
    expect(classifyScope([""]).scope).toBe("FULL");
    expect(classifyScope(["../escape.md"]).scope).toBe("FULL");
    expect(classifyScope(["/abs/path.md"]).scope).toBe("FULL");
    expect(classifyScope(["docs\\tasks\\win.md"]).scope).toBe("FULL");
  });

  it("case-only collision is FULL", () => {
    expect(classifyScope(["docs/tasks/Note.md", "docs/tasks/note.md"]).scope).toBe("FULL");
  });

  it("non-prose extension under safe prefix is FULL", () => {
    expect(classifyScope(["docs/evidence/data.json"]).scope).toBe("FULL");
    expect(classifyScope(["docs/tasks/script.mjs"]).scope).toBe("FULL");
  });

  it("multi-commit PR with early code + late docs is FULL", () => {
    // merge-base->head file list contains the earlier code change too
    const r = classifyScope(["src/core/scan.ts", "docs/evidence/TASK-0136-note.md"]);
    expect(r.scope).toBe("FULL");
  });

  it("master push range with code is FULL; prose-only push is DOCS_ONLY", () => {
    expect(classifyScope(["packages/desktop/src/locale.ts"]).scope).toBe("FULL");
    expect(
      classifyScope(["docs/evidence/TASK-0136-a.md", "docs/tasks/active/TASK-0136-x.md"]).scope,
    ).toBe("DOCS_ONLY");
  });

  it("NUL list splitting tolerates the trailing NUL from git -z", () => {
    const buf = Buffer.from("docs/tasks/a.md\0docs/evidence/b.md\0", "utf8");
    expect(splitNulList(buf)).toEqual(["docs/tasks/a.md", "docs/evidence/b.md"]);
    const r = classifyScope(splitNulList(buf));
    expect(r.scope).toBe("DOCS_ONLY");
  });
});
