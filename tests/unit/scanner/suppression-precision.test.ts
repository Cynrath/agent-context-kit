import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { compareBaseline, toBaselineEntries } from "../../../src/core/cache/baseline.js";
import { createRoot } from "../../../src/core/filesystem/root.js";
import { renderScanTerminal } from "../../../src/core/reporting/terminal.js";
import { executeConfiguredScan, runScan } from "../../../src/core/scanner/index.js";
import { ackit010AbsolutePathLeakage } from "../../../src/core/scanner/rules/repo-rules.js";
import { ackit003GenericCredentialAssignment } from "../../../src/core/scanner/rules/secret-rules.js";

const assignment = 'const password = "fixture-value-only";';
const marker = "// # ackit-ignore:ACKIT003 reviewed test credential";

async function fixture(body: string, run: (root: string) => Promise<void>, name = "fixture.ts") {
  const root = await mkdtemp(path.join(tmpdir(), "ackit-inline-"));
  try {
    await writeFile(path.join(root, name), body);
    await run(root);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

async function scan(root: string) {
  return runScan(await createRoot(root), {
    rules: [ackit003GenericCredentialAssignment, ackit010AbsolutePathLeakage],
  });
}

describe("inline suppression boundaries", () => {
  it("recognizes a rule marker in a multi-line source comment", async () => {
    await fixture(
      ["const symbol = /`/;", "/**", ` * ${assignment}  ${marker}`, " */"].join("\r\n"),
      async (root) => {
        const { findings } = await scan(root);
        expect(findings.find((f) => f.ruleId === "ACKIT003")?.suppressionReason).toBe(
          "inline ackit-ignore on line 3",
        );
        expect(findings.find((f) => f.ruleId === "ACKIT099")?.line).toBe(3);
      },
    );
  });

  it("keeps path-specific findings and diagnostics when scanning cached copies", async () => {
    await fixture([marker, assignment, marker].join("\n"), async (root) => {
      await writeFile(path.join(root, "copy.ts"), [marker, assignment, marker].join("\n"));
      const first = (await executeConfiguredScan(root)).result;
      const second = (await executeConfiguredScan(root)).result;
      expect(second).toEqual(first);
      expect(
        second.findings.filter((f) => f.ruleId === "ACKIT003").map((f) => f.relativePath),
      ).toEqual(["copy.ts", "fixture.ts"]);
      expect(second.diagnostics.filter((d) => d.code === "SCAN-SUPPRESSION-UNUSED")).toHaveLength(
        2,
      );
    });
  });
  it.each(["\n", "\r\n"])(
    "reports positions and suppresses only the current and next line (%j)",
    async (eol) => {
      const lines = [
        "\uFEFF// açıklama 😀",
        marker,
        assignment,
        assignment,
        `${assignment} ${marker}`,
        assignment,
      ];
      await fixture(lines.join(eol), async (root) => {
        const { findings } = await scan(root);
        expect(
          findings
            .filter((f) => f.ruleId === "ACKIT003")
            .map((f) => [f.line, f.column, f.suppressed, f.suppressionReason]),
        ).toEqual([
          [3, 7, true, "inline ackit-ignore on line 2"],
          [4, 7, false, null],
          [5, 7, true, "inline ackit-ignore on line 5"],
          [6, 7, true, "inline ackit-ignore on line 5"],
        ]);
        expect(findings.filter((f) => f.ruleId === "ACKIT099").map((f) => f.line)).toEqual([
          2, 5, 5,
        ]);
      });
    },
  );

  it.each([
    ["quoted string", [`const note = "${marker}";`, assignment].join("\n")],
    [
      "multiline literal",
      [
        `const note = ${String.fromCharCode(96)}`,
        marker,
        assignment,
        `${String.fromCharCode(96)};`,
      ].join("\n"),
    ],
    ["missing reason", ["// ackit-ignore:ACKIT003", assignment].join("\n")],
    ["invalid id", ["// ackit-ignore:ACKIT003x reviewed", assignment].join("\n")],
    [
      "unrelated rule",
      ["// ackit-ignore:ACKIT010 note mentioning ACKIT003", assignment].join("\n"),
    ],
    ["unregistered id", ["// ackit-ignore:ACKIT998 reviewed", assignment].join("\n")],
  ])("keeps the credential active with %s", async (_label, body) => {
    await fixture(body, async (root) => {
      const { findings } = await scan(root);
      expect(findings.find((f) => f.ruleId === "ACKIT003")?.suppressed).toBe(false);
      expect(findings.some((f) => f.ruleId === "ACKIT099")).toBe(false);
    });
  });

  it("treats Markdown fenced comments as examples", async () => {
    const fence = String.fromCharCode(96).repeat(3);
    await fixture(
      [`${fence}ts`, marker, assignment, fence].join("\n"),
      async (root) => {
        expect((await scan(root)).findings.find((f) => f.ruleId === "ACKIT003")?.suppressed).toBe(
          false,
        );
      },
      "guide.md",
    );
  });

  it("exposes active, suppressed and advisory counts and keeps audit evidence out of severity gates", async () => {
    await fixture([marker, assignment].join("\n"), async (root) => {
      const before = await executeConfiguredScan(root);
      expect(before.exceededThreshold).toBe(false);
      expect(renderScanTerminal(before.result)).toContain(
        "0 active, 1 suppressed, 1 suppression audit",
      );
      const baseline = {
        schemaVersion: 1,
        generatedBy: "test",
        createdAt: "",
        findings: toBaselineEntries(before.findings),
      };
      expect(compareBaseline(before.findings, { ...baseline, findings: [] }).newFindings).toEqual(
        [],
      );

      await writeFile(
        path.join(root, "ackit.yml"),
        "schemaVersion: 1\npolicy:\n  extends: [ackit-policy.yml]\n",
      );
      await writeFile(
        path.join(root, "ackit-policy.yml"),
        "schemaVersion: 1\nrules:\n  - ruleId: ACKIT099\n    severity: high\nsuppressions:\n  - ruleId: ACKIT099\n    reason: test refusal\n",
      );
      const policy = await executeConfiguredScan(root);
      expect(policy.exceededThreshold).toBe(true);
      expect(policy.findings.find((f) => f.ruleId === "ACKIT099")?.suppressed).toBe(false);

      await writeFile(
        path.join(root, "fixture.ts"),
        ["// reviewed test credential", assignment].join("\n"),
      );
      const after = await executeConfiguredScan(root);
      expect(after.exceededThreshold).toBe(true);
      expect(compareBaseline(after.findings, baseline).newFindings.map((f) => f.ruleId)).toContain(
        "ACKIT003",
      );
    });
  });
});
