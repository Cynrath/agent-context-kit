import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadRulePacks } from "../../../src/core/policy/packs/load.js";

const DIR_LINK_TYPE = process.platform === "win32" ? ("junction" as const) : ("dir" as const);

function packYaml(packId: string): string {
  return [
    "schemaVersion: 1",
    `packId: ${packId}`,
    "namespace: test.ns",
    "version: 1.0.0",
    "severity: medium",
    "rules:",
    "  - id: test-rules:r001",
    "    type: presence",
    '    message: "test rule"',
    '    glob: "**/*.ts"',
  ].join("\n");
}

let root: string;

beforeAll(async () => {
  root = await mkdtemp(path.join(tmpdir(), "ackit-pack-"));
  await writeFile(path.join(root, "package.json"), '{"name":"fixture","version":"1.0.0"}', "utf8");
  await mkdir(path.join(root, "node_modules", "stub-pkg"), { recursive: true });
  await writeFile(
    path.join(root, "node_modules", "stub-pkg", "package.json"),
    '{"name":"stub-pkg","version":"1.0.0"}',
    "utf8",
  );
  await writeFile(
    path.join(root, "node_modules", "stub-pkg", "pack.yml"),
    packYaml("stub-pack"),
    "utf8",
  );
  await writeFile(path.join(root, "evil.yml"), packYaml("evil-pack"), "utf8");
});

afterAll(async () => {
  await rm(root, { recursive: true, force: true });
});

describe("rule-pack npm spec containment (audit run-1 fix 2)", () => {
  it("loads a pack that stays inside the installed package", async () => {
    const { packs, diagnostics } = await loadRulePacks({ canonicalPath: root }, [
      "npm:stub-pkg/pack.yml",
    ]);
    expect(diagnostics.filter((d) => d.code === "POL-ROOT-ESCAPE")).toHaveLength(0);
    expect(packs.map((p) => p.packId)).toContain("stub-pack");
  });

  it("refuses a dot-dot subPath escape with POL-ROOT-ESCAPE", async () => {
    const { packs, diagnostics } = await loadRulePacks({ canonicalPath: root }, [
      "npm:stub-pkg/../../evil.yml",
    ]);
    expect(packs).toHaveLength(0);
    expect(diagnostics.some((d) => d.code === "POL-ROOT-ESCAPE")).toBe(true);
  });

  it("refuses a symlink escape with POL-ROOT-ESCAPE", async () => {
    const outside = path.join(root, "outside");
    await mkdir(outside, { recursive: true });
    await writeFile(path.join(outside, "outside-pack.yml"), packYaml("outside-pack"), "utf8");
    await symlink(outside, path.join(root, "node_modules", "stub-pkg", "leak"), DIR_LINK_TYPE);
    const { packs, diagnostics } = await loadRulePacks({ canonicalPath: root }, [
      "npm:stub-pkg/leak/outside-pack.yml",
    ]);
    expect(packs).toHaveLength(0);
    expect(diagnostics.some((d) => d.code === "POL-ROOT-ESCAPE")).toBe(true);
  });
});
