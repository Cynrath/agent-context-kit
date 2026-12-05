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

const CS_MARKER = "// ackit-ignore:ACKIT003 reviewed test credential";
const CS_BLOCK_MARKER = "/* ackit-ignore:ACKIT003 reviewed test credential */";
const CS_CREDENTIAL = 'var password = "fixture-value-only";';

describe("inline suppression: C-style languages (TASK-0142)", () => {
  it.each([
    ["line comment on the next line", [CS_MARKER, CS_CREDENTIAL].join("\n")],
    ["line comment on the same line", `${CS_CREDENTIAL} ${CS_MARKER}`],
    ["block comment on the next line", [CS_BLOCK_MARKER, CS_CREDENTIAL].join("\n")],
    ["block comment on the same line", `${CS_CREDENTIAL} ${CS_BLOCK_MARKER}`],
  ])("suppresses ACKIT003 with %s", async (_label, body) => {
    await fixture(
      body,
      async (root) => {
        const { findings } = await scan(root);
        const hit = findings.find((f) => f.ruleId === "ACKIT003");
        expect(hit?.suppressed).toBe(true);
        expect(hit?.suppressionReason).toContain("ackit-ignore on line");
        expect(findings.some((f) => f.ruleId === "ACKIT099")).toBe(true);
      },
      "App.cs",
    );
  });

  it("does not suppress findings past the next line", async () => {
    await fixture(
      [CS_MARKER, CS_CREDENTIAL, CS_CREDENTIAL].join("\n"),
      async (root) => {
        const { findings } = await scan(root);
        expect(
          findings.filter((f) => f.ruleId === "ACKIT003").map((f) => [f.line, f.suppressed]),
        ).toEqual([
          [2, true],
          [3, false],
        ]);
      },
      "App.cs",
    );
  });
});

const PS1_MARKER = "# ackit-ignore:ACKIT003 reviewed test credential";
const PS1_BLOCK_MARKER = "<# ackit-ignore:ACKIT003 reviewed test credential #>";
const PS1_CREDENTIAL = '$password = "fixture-value-only"';

describe("inline suppression: PowerShell (TASK-0142)", () => {
  it.each([
    ["hash comment on the next line", [PS1_MARKER, PS1_CREDENTIAL].join("\n")],
    ["hash comment on the same line", `${PS1_CREDENTIAL} ${PS1_MARKER}`],
    ["block comment on the next line", [PS1_BLOCK_MARKER, PS1_CREDENTIAL].join("\n")],
    ["block comment on the same line", `${PS1_CREDENTIAL} ${PS1_BLOCK_MARKER}`],
  ])("suppresses ACKIT003 with %s", async (_label, body) => {
    await fixture(
      body,
      async (root) => {
        const { findings } = await scan(root);
        const hit = findings.find((f) => f.ruleId === "ACKIT003");
        expect(hit?.suppressed).toBe(true);
        expect(hit?.suppressionReason).toContain("ackit-ignore on line");
        expect(findings.some((f) => f.ruleId === "ACKIT099")).toBe(true);
      },
      "Script.ps1",
    );
  });

  it("does not suppress findings past the next line", async () => {
    await fixture(
      [PS1_MARKER, PS1_CREDENTIAL, PS1_CREDENTIAL].join("\n"),
      async (root) => {
        const { findings } = await scan(root);
        expect(
          findings.filter((f) => f.ruleId === "ACKIT003").map((f) => [f.line, f.suppressed]),
        ).toEqual([
          [2, true],
          [3, false],
        ]);
      },
      "Script.ps1",
    );
  });
});

describe("inline suppression: hash-config languages (TASK-0142)", () => {
  it("still detects unquoted YAML values when no marker is present", async () => {
    await fixture(
      "password: hunter2secret\n",
      async (root) => {
        const { findings } = await scan(root);
        const hit = findings.find((f) => f.ruleId === "ACKIT003");
        expect(hit?.suppressed).toBe(false);
        expect(hit?.line).toBe(1);
      },
      "values.yaml",
    );
  });

  it.each([
    [
      "YAML next line",
      "values.yaml",
      ["# ackit-ignore:ACKIT003 reviewed test credential", 'password: "fixture-value-only"'].join(
        "\n",
      ),
    ],
    [
      "YAML same line",
      "values.yaml",
      'password: "fixture-value-only" # ackit-ignore:ACKIT003 reviewed test credential',
    ],
    [
      "TOML next line",
      "settings.toml",
      ["# ackit-ignore:ACKIT003 reviewed test credential", 'password = "fixture-value-only"'].join(
        "\n",
      ),
    ],
    [
      "TOML same line",
      "settings.toml",
      'password = "fixture-value-only" # ackit-ignore:ACKIT003 reviewed test credential',
    ],
    [
      "INI next line",
      "settings.ini",
      ["# ackit-ignore:ACKIT003 reviewed test credential", "password = hunter2secret"].join("\n"),
    ],
    [
      "INI same line",
      "settings.ini",
      "password = hunter2secret # ackit-ignore:ACKIT003 reviewed test credential",
    ],
  ])("suppresses ACKIT003 in %s with a hash marker", async (_label, name, body) => {
    await fixture(
      body,
      async (root) => {
        const { findings } = await scan(root);
        const hit = findings.find((f) => f.ruleId === "ACKIT003");
        expect(hit?.suppressed).toBe(true);
        expect(hit?.suppressionReason).toContain("ackit-ignore on line");
        expect(findings.some((f) => f.ruleId === "ACKIT099")).toBe(true);
      },
      name,
    );
  });
});

describe("inline suppression: strict JSON fails closed (TASK-0142)", () => {
  it("keeps the finding active and emits SCAN-SUPPRESSION-UNSUPPORTED", async () => {
    const body = [
      "{",
      '  "_note": "ackit-ignore:ACKIT003 reviewed test credential",',
      '  "note": "password = hunter2secret"',
      "}",
    ].join("\n");
    await fixture(
      body,
      async (root) => {
        const { findings, diagnostics } = await scan(root);
        const hit = findings.find((f) => f.ruleId === "ACKIT003");
        expect(hit?.suppressed).toBe(false);
        expect(hit?.line).toBe(3);
        expect(diagnostics.some((d) => d.code === "SCAN-SUPPRESSION-UNSUPPORTED")).toBe(true);
      },
      "config.json",
    );
  });

  it("treats unknown extensions fail-closed as well", async () => {
    const body = [
      "# ackit-ignore:ACKIT003 reviewed test credential",
      'password = "fixture-value-only"',
    ].join("\n");
    await fixture(
      body,
      async (root) => {
        const { findings, diagnostics } = await scan(root);
        const hit = findings.find((f) => f.ruleId === "ACKIT003");
        expect(hit?.suppressed).toBe(false);
        expect(diagnostics.some((d) => d.code === "SCAN-SUPPRESSION-UNSUPPORTED")).toBe(true);
      },
      "snippet.unknown-ext",
    );
  });
});

describe("inline suppression: HTML and SQL (TASK-0142)", () => {
  it.each([
    [
      "html comment on the next line",
      [
        "<!-- ackit-ignore:ACKIT003 reviewed test credential -->",
        "<p>password = hunter2secret</p>",
      ].join("\n"),
      "page.html",
    ],
    [
      "html comment on the same line",
      "<p>password = hunter2secret</p> <!-- ackit-ignore:ACKIT003 reviewed test credential -->",
      "page.html",
    ],
    [
      "sql comment on the next line",
      [
        "-- ackit-ignore:ACKIT003 reviewed test credential",
        "SET password = 'fixture-value-only';",
      ].join("\n"),
      "seed.sql",
    ],
    [
      "sql comment on the same line",
      "SET password = 'fixture-value-only'; -- ackit-ignore:ACKIT003 reviewed test credential",
      "seed.sql",
    ],
  ])("suppresses ACKIT003 with %s", async (_label, body, name) => {
    await fixture(
      body,
      async (root) => {
        const { findings } = await scan(root);
        const hit = findings.find((f) => f.ruleId === "ACKIT003");
        expect(hit?.suppressed).toBe(true);
        expect(hit?.suppressionReason).toContain("ackit-ignore on line");
        expect(findings.some((f) => f.ruleId === "ACKIT099")).toBe(true);
      },
      name,
    );
  });
});

describe("inline suppression masquerades stay active (TASK-0142)", () => {
  it.each([
    [
      "marker inside a quoted string",
      [`$note = "${PS1_MARKER}";`, PS1_CREDENTIAL].join("\n"),
      "Script.ps1",
    ],
    [
      "marker inside a sql string literal",
      ["SELECT '-- ackit-ignore:ACKIT003 reviewed';", "SET password = 'fixture-value-only';"].join(
        "\n",
      ),
      "seed.sql",
    ],
    [
      "marker inside a markdown fence",
      ["```ps1", PS1_MARKER, PS1_CREDENTIAL, "```"].join("\n"),
      "guide.md",
    ],
    [
      "unrelated rule",
      ["# ackit-ignore:ACKIT010 note mentioning ACKIT003", PS1_CREDENTIAL].join("\n"),
      "Script.ps1",
    ],
    ["missing reason", ["# ackit-ignore:ACKIT003", PS1_CREDENTIAL].join("\n"), "Script.ps1"],
    [
      "ACKIT099 attempt",
      ["# ackit-ignore:ACKIT099 reviewed test credential", PS1_CREDENTIAL].join("\n"),
      "Script.ps1",
    ],
  ])("keeps the credential active with %s", async (_label, body, name) => {
    await fixture(
      body,
      async (root) => {
        const { findings } = await scan(root);
        expect(findings.find((f) => f.ruleId === "ACKIT003")?.suppressed).toBe(false);
        expect(findings.some((f) => f.ruleId === "ACKIT099")).toBe(false);
      },
      name,
    );
  });
});

describe("inline suppression lifecycle (TASK-0142)", () => {
  it("re-fires after the marker is removed", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "ackit-inline-"));
    try {
      const file = path.join(root, "App.cs");
      await writeFile(file, [CS_MARKER, CS_CREDENTIAL].join("\n"));
      const before = await scan(root);
      expect(before.findings.find((f) => f.ruleId === "ACKIT003")?.suppressed).toBe(true);
      await writeFile(file, CS_CREDENTIAL);
      const after = await scan(root);
      const hit = after.findings.find((f) => f.ruleId === "ACKIT003");
      expect(hit?.suppressed).toBe(false);
      expect(hit?.line).toBe(1);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("handles BOM, CRLF and unicode offsets in hash-comment files", async () => {
    const lines = [
      "\uFEFF# açıklama 😀",
      "# ackit-ignore:ACKIT003 reviewed test credential",
      'password: "fixture-value-only"',
      'password: "fixture-value-only"',
    ];
    await fixture(
      lines.join("\r\n"),
      async (root) => {
        const { findings } = await scan(root);
        expect(
          findings.filter((f) => f.ruleId === "ACKIT003").map((f) => [f.line, f.suppressed]),
        ).toEqual([
          [3, true],
          [4, false],
        ]);
        expect(findings.filter((f) => f.ruleId === "ACKIT099").map((f) => f.line)).toEqual([2]);
      },
      "values.yaml",
    );
  });
});
