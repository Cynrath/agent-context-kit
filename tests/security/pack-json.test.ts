import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { assertNoJsonSecretShapes, buildContextPack } from "../../src/core/context/pack.js";
import {
  ackit005EntropyAssisted as entropy,
  ackit003GenericCredentialAssignment as rule,
} from "../../src/core/scanner/rules/secret-rules.js";
import { buildProjectPack } from "../../src/mcp/project-tools.js";

const testLiteral = "synthetic-value-419";
const assignment = ["password", JSON.stringify(testLiteral)].join(": ");
const tally = ["PASS", "104/104 tests passed"].join(": ");
const benign = [
  "interface Test { pass: boolean; }",
  "gate.pass = false;",
  "let apiKey: string; const label = 'Welcome';",
  "const result = {pass:false};",
  "password===expected",
  "secret = readSecret();",
  tally,
  "- PASS: 17 tests passed",
  "apiKey: opts.apiKey,",
  "gate.pass = !failed;",
];

describe("credential precision across raw input and emitted data", () => {
  it.each(benign)("keeps benign code and reports clean (%s)", (content) => {
    expect(rule.evaluate({ content, relativePath: "sample.ts" })).toHaveLength(0);
    expect(() => assertNoJsonSecretShapes(JSON.stringify({ content }))).not.toThrow();
  });

  it.each(["\n", "\r\n"])("preserves source line boundaries and exclusions (%j)", async (eol) => {
    const canonicalPath = await mkdtemp(path.join(tmpdir(), "ackit-pack-"));
    try {
      await writeFile(path.join(canonicalPath, "gate.ts"), benign.join(eol));
      await writeFile(path.join(canonicalPath, "secret.env"), assignment);
      await writeFile(path.join(canonicalPath, "skip.txt"), "excluded text");
      for (const manifest of ["compact", "full"] as const) {
        const output = await buildContextPack(
          { canonicalPath },
          { format: "json", userExcludeGlobs: ["skip.txt"], manifest },
        );
        const action = (name: string) =>
          output.manifest.find((entry) => entry.relativePath === name)?.action;
        expect(action("gate.ts")).toBe("included");
        expect(action("secret.env")).toBe("excluded");
        expect(action("skip.txt")).toBeUndefined();
        for (const text of [output.markdown, output.json]) {
          expect(text).not.toContain(testLiteral);
          expect(text).not.toContain("excluded text");
        }
      }
    } finally {
      await rm(canonicalPath, { recursive: true, force: true });
    }
  });

  it("detects quoted fields, mixed lines, duplicate fields and escaped keys", () => {
    for (const content of [
      assignment,
      JSON.stringify({ password: testLiteral }),
      `let secret: string; const ${assignment.replace(": ", " = ")};`,
      ["const apiKey: string | undefined", JSON.stringify(testLiteral)].join(" = "),
      `${tally}; ${assignment}`,
      ["pass", JSON.stringify(testLiteral)].join(" = "),
    ]) {
      expect(rule.evaluate({ content, relativePath: "input" })).toHaveLength(1);
      const json = JSON.stringify({ nested: [{ content }] });
      expect(() => assertNoJsonSecretShapes(json)).toThrow(/ACKIT003/);
    }
    const duplicate = `{"pass\\u0077ord":"${testLiteral}","password":false}`;
    expect(() => assertNoJsonSecretShapes(duplicate)).toThrow(/ACKIT003/);
    expect(() => assertNoJsonSecretShapes("{invalid")).toThrow(/invalid JSON/);
  });

  it("detects credential assignments hidden one JSON encoding level deeper", () => {
    const inner = ["line1", `password = ${JSON.stringify(testLiteral)}`, "line3"].join("\n");
    const outer = JSON.stringify({ body: JSON.stringify({ note: inner }) });
    expect(() => assertNoJsonSecretShapes(outer)).toThrow(/ACKIT003/);
  });

  it("excludes JSON candidates whose decoded string values carry credential assignments", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "ackit-pack-decoded-"));
    try {
      const inner = ["line1", `password = ${JSON.stringify(testLiteral)}`, "line3"].join("\n");
      await writeFile(path.join(dir, "data.json"), `${JSON.stringify({ note: inner })}\n`);
      await writeFile(
        path.join(dir, "benign.json"),
        `${JSON.stringify({ note: "hello world" })}\n`,
      );
      const output = await buildContextPack({ canonicalPath: dir }, { format: "json" });
      const byPath = (name: string) => output.manifest.find((entry) => entry.relativePath === name);
      expect(byPath("data.json")?.action).toBe("excluded");
      expect(byPath("data.json")?.reason).toContain("ACKIT003");
      expect(byPath("benign.json")?.action).toBe("included");
      expect(output.json).not.toContain(testLiteral);
      expect(output.markdown).not.toContain(testLiteral);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("keeps all secret families gated without disclosing raw values", () => {
    const samples = [
      ["ghp_", "a".repeat(36)].join(""),
      ["-----BEGIN ", "PRIVATE KEY-----\\nabc\\n-----END ", "PRIVATE KEY-----"].join(""),
      assignment,
      ["postgres://", "user:", testLiteral, "@host/db"].join(""),
    ];
    for (const [index, value] of samples.entries()) {
      const check = () => assertNoJsonSecretShapes(JSON.stringify({ body: value }));
      expect(check).toThrow(`ACKIT00${index + 1}`);
      expect(check).not.toThrow(value);
    }
  });

  // Ek B 35-case matrix (TASK-0166): raw ACKIT003 expected counts, LF + CRLF.
  const ekbRows: ReadonlyArray<readonly [string, string, number]> = [
    ["interface", "interface Result { pass: boolean;\n count: number; }", 0],
    ["assignment", "gate.pass = false;\nreturn gate;", 0],
    ["transcript", "PASS: 42\nSummary", 0],
    ["TS unrelated", 'let apiKey: string; const label = "Message text";', 0],
    ["TS union", "const secret: string | undefined = process.env.KEY;", 0],
    ["JS comparison", 'if (password === "prefix") {}', 0],
    ["C# property", 'options.Password = config.GetValue<string>("Field");', 0],
    ["JS reference", "secret = readSecret();", 0],
    ["Markdown", "- PASS: 17 tests passed", 0],
    ["CI result", "PASS: 24/24 tests passed", 0],
    ["test status", "pass: true, fail: false", 0],
    ["assertion", "expect(result.pass).toBe(true)", 0],
    ["compact bool", "{pass:false}", 0],
    ["alternate", "apiKey: boolean;\nstatus: 1", 0],
    ["actual", 'password: "fixture-value-127"', 1],
    ["typed", 'const apiKey: string = "fixture-value-127";', 1],
    ["json", '{"password":"fixture-value-127"}', 1],
    ["data", "db_password=synthetic-9293", 1],
    ["mixed", "secret = generated; password = fixture-987", 1],
    ["literal pass", 'pass = "fixture-value-127"', 1],
    ["compound", "app_secret = fixture-123", 1],
    ["mixed typed", 'let secret: string; const password = "fixture-value-127";', 1],
    ["ts boolean", "const pass: boolean = false;", 0],
    ["TS same line", 'interface Foo { pass: boolean; } const label = "okay okay";', 0],
    ["call", "password = provider.getSecret();", 0],
    ["code type", "apiKey: string | undefined = suppliedValue;", 0],
    ["code member", "apiKey: opts.apiKey,", 0],
    ["bool expr", "pass: result.ok && ready,", 0],
    ["token", 'client_secret="sample-token-value"', 1],
    ["config", "password=abc.def.123", 1],
    ["alt comparison", "pass == expected", 0],
    ["comparison", "password===expected", 0],
    ["negated", "gate.pass = !failed;", 0],
    ["inline md", "`pass: boolean;`", 0],
    ["evidence", "PASS: 104/104 tests", 0],
  ];

  it.each(ekbRows)("Ek B raw case %s expects %i finding(s)", (_id, body, expected) => {
    for (const eol of ["\n", "\r\n"]) {
      const content = body.replaceAll("\n", eol);
      expect(rule.evaluate({ content, relativePath: "test.ts" }).length).toBe(expected);
    }
  });

  it("keeps the same verdicts across representative extensions and BOM", () => {
    const extensions = [
      "ts",
      "js",
      "py",
      "cs",
      "ps1",
      "sh",
      "json",
      "yml",
      "toml",
      "ini",
      "env",
      "md",
      "sql",
      "xml",
      "log",
      "unknownxyz",
    ];
    for (const ext of extensions) {
      const relativePath = `sample.${ext}`;
      expect(rule.evaluate({ content: tally, relativePath })).toHaveLength(0);
      expect(rule.evaluate({ content: assignment, relativePath })).toHaveLength(1);
      expect(rule.evaluate({ content: `\uFEFF${tally}`, relativePath })).toHaveLength(0);
    }
  });

  it("does not reinterpret ternary state labels as quoted credential keys", () => {
    for (const content of [
      'overall.iconPath = new vscode.ThemeIcon(r.overall >= 80 ? "pass" : "warning");',
      'head.iconPath = new vscode.ThemeIcon(status.blockerCount === 0 ? "pass" : "warning");',
      "const icon = ready ? 'pass' : 'warning';",
    ]) {
      expect(rule.evaluate({ content, relativePath: "extension.ts" })).toHaveLength(0);
    }
    // Quoted object/JSON keys remain positive controls.
    expect(
      rule.evaluate({ content: '{"pass":"fixture-value-127"}', relativePath: "data.json" }),
    ).toHaveLength(1);
    expect(
      rule.evaluate({
        content: 'const cfg = { "pass": "fixture-value-127" };',
        relativePath: "cfg.ts",
      }),
    ).toHaveLength(1);
  });

  // TASK-0175: the tally exception now covers quoted tallies too (a quoted
  // structured tally in a log/Markdown result line is output, not a
  // credential); unit-less pass literals still fire.
  it("tally exception covers quoted tallies but not unit-less pass literals", () => {
    expect(
      rule.evaluate({ content: `2026-12-26T00:00:00 ${tally}`, relativePath: "ci.log" }),
    ).toHaveLength(0);
    expect(
      rule.evaluate({ content: 'pass: "104/104 tests passed"', relativePath: "ci.log" }),
    ).toHaveLength(0);
    expect(rule.evaluate({ content: "pass: 104/104", relativePath: "ci.log" })).toHaveLength(1);
    expect(() => assertNoJsonSecretShapes('{"password":123456789}')).toThrow(/ACKIT003/);
  });

  it("honors scan.exclude on the MCP project pack path", async () => {
    const canonicalPath = await mkdtemp(path.join(tmpdir(), "ackit-mcp-pack-"));
    try {
      await writeFile(path.join(canonicalPath, "gate.ts"), benign.join("\n"));
      await writeFile(path.join(canonicalPath, "skip.txt"), "mcp excluded text");
      await writeFile(
        path.join(canonicalPath, "ackit.yml"),
        "schemaVersion: 1\nscan:\n  exclude:\n    - skip.txt\n",
      );
      const output = await buildProjectPack(
        { canonicalPath },
        { format: "json", signal: new AbortController().signal },
      );
      const paths = output.manifest.map((entry) => entry.relativePath);
      expect(paths).toContain("gate.ts");
      expect(paths).not.toContain("skip.txt");
      expect(output.json).not.toContain("mcp excluded text");
    } finally {
      await rm(canonicalPath, { recursive: true, force: true });
    }
  });

  it("keeps entropy checks for credential fields but avoids boosting test metrics", () => {
    const hash = "0123456789abcdef".repeat(2);
    for (const key of ["passed", "passCount", "pass_rate", "password_hash", "secret_key"]) {
      const content = `${key}: "${hash}"`;
      const expected = key === "password_hash" || key === "secret_key" ? 1 : 0;
      expect(entropy.evaluate({ content, relativePath: "report.md" })).toHaveLength(expected);
    }
  });
});
