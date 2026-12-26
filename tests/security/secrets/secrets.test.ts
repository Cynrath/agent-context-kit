import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { resolveRepositoryRoot } from "../../../src/core/filesystem/root.js";
import { renderScanJson, renderScanTerminal } from "../../../src/core/reporting/index.js";
import { runScan } from "../../../src/core/scanner/pipeline.js";
import { builtinRegistry } from "../../../src/core/scanner/rules/catalog.js";

let repo: { rootPath: string; cleanup(): Promise<void> };

const AWS_KEY = "AKIAIOSFODNN7EXAMPLE";
const RAW_SECRET = "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY";

beforeAll(async () => {
  const rootPath = await mkdtemp(path.join(tmpdir(), "ackit-secrets-"));
  repo = { rootPath, cleanup: () => rm(rootPath, { recursive: true, force: true }) };
  const r = rootPath;

  // Unknown extension must NOT be excluded (REQ-FS-004 / v1 lesson #3).
  await writeFile(
    path.join(r, "deploy.settings.bak"),
    `aws_access_key_id=${AWS_KEY}\naws_secret_access_key=${RAW_SECRET}\n`,
    "utf8",
  );
  // Private key block.
  await writeFile(
    path.join(r, "id_rsa.enc"),
    "-----BEGIN RSA PRIVATE KEY-----\nMIIEowIBAAKCAQEA\n-----END RSA PRIVATE KEY-----\n",
    "utf8",
  );
  // Connection string with credentials.
  await writeFile(
    path.join(r, "config.txt"),
    "DATABASE=postgres://admin:s3cr3t-pass@db.internal:5432/prod\n",
    "utf8",
  );
  // Generic credential assignment + inline suppression on next line usage.
  await writeFile(path.join(r, "settings.ini"), "password = hunter2secret\n", "utf8");
  await writeFile(
    path.join(r, "suppressed.env"),
    "# ackit-ignore:ACKIT003 reviewed: placeholder for local dev only\npassword = not-a-real-secret-value\n",
    "utf8",
  );
  // Absolute path leakage.
  await writeFile(
    path.join(r, "notes.md"),
    "Build cache lives at C:\\Users\\fixture-user\\AppData\\Local\\Temp\\build\n",
    "utf8",
  );
  // Unpinned workflow action.
  await mkdir(path.join(r, ".github", "workflows"), { recursive: true });
  await writeFile(
    path.join(r, ".github", "workflows", "ci.yml"),
    "jobs:\n  build:\n    steps:\n      - uses: actions/checkout@v4\n",
    "utf8",
  );
  // Binary file with embedded secret-like bytes → classifier decision path.
  await writeFile(
    path.join(r, "blob.bin"),
    Buffer.concat([Buffer.from([0x00, 0x01, 0x02]), Buffer.from(`token=${RAW_SECRET}`)]),
  );
});

afterAll(async () => {
  await repo.cleanup();
});

async function scan() {
  const resolved = await resolveRepositoryRoot(repo.rootPath);
  if (!resolved.ok) throw new Error(resolved.diagnostic.message);
  return runScan(resolved.root, { rules: builtinRegistry().getAll() });
}

function ids(result: Awaited<ReturnType<typeof scan>>): Set<string> {
  return new Set(result.findings.map((finding) => finding.ruleId));
}

describe("security fixtures over the catalog", () => {
  it("detects secrets in unknown-extension files", async () => {
    const result = await scan();
    expect(ids(result)).toContain("ACKIT001");
    const finding = result.findings.find(
      (f) => f.ruleId === "ACKIT001" && f.relativePath === "deploy.settings.bak",
    );
    expect(finding).toBeDefined();
    // Redaction regression: raw values never reach any renderer.
    const json = renderScanJson(result);
    const terminal = renderScanTerminal(result);
    for (const output of [json, terminal]) {
      expect(output).not.toContain(RAW_SECRET);
      expect(output).not.toContain(AWS_KEY);
      expect(output).not.toContain("s3cr3t-pass");
      expect(output).not.toContain("hunter2secret");
    }
  });

  it("detects private key blocks and connection strings", async () => {
    const result = await scan();
    expect(ids(result)).toContain("ACKIT002");
    expect(ids(result)).toContain("ACKIT004");
    expect(ids(result)).toContain("ACKIT003"); // settings.ini password assignment
  });

  it("handles binary secret-bearing file per classifier decision with diagnostic", async () => {
    const result = await scan();
    const diagnostic = result.diagnostics.find(
      (entry) => entry.code === "SCAN-BINARY-SKIPPED" && entry.relativePath === "blob.bin",
    );
    expect(diagnostic).toBeDefined();
    // No text rule findings attributed to the binary blob itself.
    expect(result.findings.some((f) => f.relativePath === "blob.bin")).toBe(false);
  });

  it("applies inline suppression but emits the non-suppressible ACKIT099 advisory", async () => {
    const result = await scan();
    const suppressed = result.findings.find(
      (finding) =>
        finding.relativePath === "suppressed.env" &&
        finding.suppressed &&
        finding.ruleId !== "ACKIT099",
    );
    expect(suppressed?.ruleId).toBe("ACKIT003");
    expect(suppressed?.suppressionReason).toContain("ackit-ignore on line 1");
    const advisory = result.findings.find((finding) => finding.ruleId === "ACKIT099");
    expect(advisory).toBeDefined();
    expect(advisory?.suppressed).toBe(false);
  });

  it("flags absolute path leakage and unpinned CI actions", async () => {
    const result = await scan();
    expect(ids(result)).toContain("ACKIT010");
    expect(ids(result)).toContain("ACKIT070");
  });

  it("ACKIT080 flags floating specs in pretty and compact package.json dependency sections", async () => {
    const pretty = await scanCaseFiles({
      "package.json": `${JSON.stringify({ dependencies: { "left-pad": "latest" } }, null, 2)}\n`,
    });
    expect(pretty.findings.some((f) => f.ruleId === "ACKIT080")).toBe(true);
    const compact = await scanCaseFiles({
      "package.json": '{"dependencies":{"left-pad":"latest"}}\n',
    });
    expect(compact.findings.some((f) => f.ruleId === "ACKIT080")).toBe(true);
    const devGit = await scanCaseFiles({
      "package.json": `${JSON.stringify({ devDependencies: { tool: "github:org/tool#main" } }, null, 2)}\n`,
    });
    expect(devGit.findings.some((f) => f.ruleId === "ACKIT080")).toBe(true);
  });

  it("scan decodes JSON string values: escaped credential assignment fires ACKIT003 (pack parity)", async () => {
    const inner = ["line1", 'password = "fixture-value-127"', "line3"].join("\n");
    const result = await scanCaseFiles({
      "data.json": `${JSON.stringify({ note: inner })}\n`,
    });
    const hits = result.findings.filter(
      (f) => f.ruleId === "ACKIT003" && f.relativePath === "data.json",
    );
    expect(hits.length).toBeGreaterThanOrEqual(1);
    expect(hits.every((f) => !f.suppressed)).toBe(true);
  });

  it("scan decodes \\u-escaped credential keys in JSON (adjacency)", async () => {
    const result = await scanCaseFiles({
      "data.json": '{"pass\\u0077ord":"fixture-value-127","password":false}\n',
    });
    const hits = result.findings.filter(
      (f) => f.ruleId === "ACKIT003" && f.relativePath === "data.json",
    );
    expect(hits.length).toBeGreaterThanOrEqual(1);
  });

  it("decoded pass does not double-report raw JSON credential findings", async () => {
    const result = await scanCaseFiles({
      "data.json": '{"password":"fixture-value-127"}\n',
    });
    const hits = result.findings.filter(
      (f) => f.ruleId === "ACKIT003" && f.relativePath === "data.json",
    );
    expect(hits).toHaveLength(1);
  });

  it("decoded pass keeps benign JSON clean", async () => {
    const result = await scanCaseFiles({
      "data.json": `${JSON.stringify({ note: "hello world", count: 3 })}\n`,
    });
    expect(
      result.findings.some((f) =>
        ["ACKIT001", "ACKIT002", "ACKIT003", "ACKIT004"].includes(f.ruleId),
      ),
    ).toBe(false);
  });

  it("final accuracy matrix: corrected seeded expectations hold per rule family", async () => {
    // One scan over a seeded file set. Expectations encode verified rule
    // definitions (shape lengths, section scopes, decoded-JSON parity);
    // benign counterparts must stay silent in the same scan.
    const result = await scanCaseFiles({
      "aws.txt": "k = AKIAIOSFODNN7EXAMPLE\n",
      "gh.txt": `t = ghp_${"a".repeat(36)}\n`,
      "key.txt": "-----BEGIN PRIVATE KEY-----\nZm9vYmFy\n-----END PRIVATE KEY-----\n",
      "lit.ts": 'const password = "fixture-value-127";\n',
      "cmp.ts": "if (password === expected) {}\n",
      "call.ts": "const secret = readSecret();\n",
      "user.txt": 'username = "fixture-value-127"\n',
      "uri.txt": "url = postgres://appuser:fixture-123@db.internal:5432/app\n",
      "guid.txt": 'request_id = "3f2504e0-4f89-41d3-9a0c-0305e82c3301"\n',
      "sha.txt": 'commit = "da39a3ee5e6b4b0d3255bfef95601890afd80709"\n',
      "win.txt": "path = C:\\Users\\alice\\secret.txt\n",
      "todo.txt": "TODO: fix later\n",
      "big.md": `# Big\n\n${"lorem ipsum dolor sit amet consectetur adipiscing elit sed do eiusmod tempor\n".repeat(420)}`,
      "small.md": "# Small\n\nhello\n",
      ".github/workflows/mut.yml":
        "name: ci\njobs:\n  a:\n    steps:\n      - uses: actions/checkout@v4\n",
      ".github/workflows/pin.yml": `name: ci\njobs:\n  a:\n    steps:\n      - uses: actions/checkout@${"a".repeat(40)}\n`,
      "decoded.json": `${JSON.stringify({ note: 'x\npassword = "fixture-value-127"\ny' })}\n`,
      "benign.json": `${JSON.stringify({ note: "hello world" })}\n`,
    });
    const rulesOn = (file: string): string[] =>
      result.findings.filter((f) => f.relativePath === file && !f.suppressed).map((f) => f.ruleId);
    expect(rulesOn("aws.txt")).toContain("ACKIT001");
    expect(rulesOn("gh.txt")).toContain("ACKIT001");
    expect(rulesOn("key.txt")).toContain("ACKIT002");
    expect(rulesOn("lit.ts")).toContain("ACKIT003");
    expect(rulesOn("cmp.ts")).not.toContain("ACKIT003");
    expect(rulesOn("call.ts")).not.toContain("ACKIT003");
    expect(rulesOn("user.txt")).not.toContain("ACKIT003");
    expect(rulesOn("uri.txt")).toContain("ACKIT004");
    expect(rulesOn("guid.txt")).not.toContain("ACKIT005");
    expect(rulesOn("sha.txt")).not.toContain("ACKIT005");
    expect(rulesOn("win.txt")).toContain("ACKIT010");
    expect(rulesOn("todo.txt")).toContain("ACKIT020");
    expect(rulesOn("big.md")).toContain("ACKIT040");
    expect(rulesOn("small.md")).not.toContain("ACKIT040");
    expect(rulesOn(".github/workflows/mut.yml")).toContain("ACKIT070");
    expect(rulesOn(".github/workflows/pin.yml")).not.toContain("ACKIT070");
    expect(rulesOn("decoded.json")).toContain("ACKIT003");
    expect(
      ["ACKIT001", "ACKIT002", "ACKIT003", "ACKIT004"].filter((r) =>
        rulesOn("benign.json").includes(r),
      ),
    ).toEqual([]);
  });

  it("ACKIT080 ignores non-dependency sections and pinned specs", async () => {
    const scripts = await scanCaseFiles({
      "package.json": `${JSON.stringify({ name: "x", scripts: { tag: "latest" } }, null, 2)}\n`,
    });
    expect(scripts.findings.some((f) => f.ruleId === "ACKIT080")).toBe(false);
    const pinned = await scanCaseFiles({
      "package.json": `${JSON.stringify({ dependencies: { "left-pad": "1.3.0" } }, null, 2)}\n`,
    });
    expect(pinned.findings.some((f) => f.ruleId === "ACKIT080")).toBe(false);
  });

  it("output stays deterministic across runs (byte-identical JSON)", async () => {
    const first = await scan();
    const second = await scan();
    expect(renderScanJson(second)).toBe(renderScanJson(first));
  });
});

type CaseScan = Awaited<ReturnType<typeof runScan>>;

async function scanCaseFiles(files: Record<string, string>): Promise<CaseScan> {
  const rootPath = await mkdtemp(path.join(tmpdir(), "ackit-secrets-case-"));
  try {
    for (const [name, body] of Object.entries(files)) {
      const full = path.join(rootPath, name);
      await mkdir(path.dirname(full), { recursive: true });
      await writeFile(full, body, "utf8");
    }
    const resolved = await resolveRepositoryRoot(rootPath);
    if (!resolved.ok) throw new Error(resolved.diagnostic.message);
    return await runScan(resolved.root, { rules: builtinRegistry().getAll() });
  } finally {
    await rm(rootPath, { recursive: true, force: true });
  }
}

function activeOnLine(
  result: CaseScan,
  ruleId: string,
  relativePath: string,
  line: number,
): number {
  return result.findings.filter(
    (finding) =>
      finding.ruleId === ruleId &&
      finding.relativePath === relativePath &&
      finding.line === line &&
      !finding.suppressed,
  ).length;
}

describe("ACKIT003 literal-vs-reference guard (TASK-0142)", () => {
  it("does not fire ACKIT003 on non-literal right-hand sides", async () => {
    const result = await scanCaseFiles({
      "app.py": ["secret = generated", 'key = config.get("k")'].join("\n"),
      "App.cs": [
        "secret = Convert.FromHexString(stored[..64])",
        'options.ClientSecret = configuration["ConnectionStrings:Default"]',
      ].join("\n"),
      "app.js": ["token = process.env.MY_TOKEN"].join("\n"),
    });
    const hits = result.findings.filter((finding) => finding.ruleId === "ACKIT003");
    expect(hits.map((finding) => `${finding.relativePath}:${finding.line}`)).toEqual([]);
  });

  it("never fires on a bare user assignment", async () => {
    const result = await scanCaseFiles({ "app.py": "user = normalname\n" });
    expect(result.findings.filter((finding) => finding.line === 1)).toEqual([]);
  });

  it("still fires ACKIT003 on literal credential values", async () => {
    const result = await scanCaseFiles({
      "settings.py": 'password = "quoted-value-abc123"\n',
      "legacy.ini": "password = hunter2secret\n",
      "values.yaml": "api_key: unquoted-yaml-value-9\n",
      "config.txt": "DATABASE=postgres://admin:s3cr3t-pass@db.internal:5432/prod\n",
    });
    expect(activeOnLine(result, "ACKIT003", "settings.py", 1)).toBeGreaterThan(0);
    expect(activeOnLine(result, "ACKIT003", "legacy.ini", 1)).toBeGreaterThan(0);
    expect(activeOnLine(result, "ACKIT003", "values.yaml", 1)).toBeGreaterThan(0);
    // The connection-string rule keeps reporting its own family alongside ACKIT003.
    expect(activeOnLine(result, "ACKIT004", "config.txt", 1)).toBeGreaterThan(0);
  });
});

describe("ACKIT005 value-position guard (TASK-0142)", () => {
  // Clearly-fake synthetic literal: mixed case + digits, 48 chars, high entropy.
  const HIGH = "AbC123DeF456GhI789JkL012MnO345PqR678StU901VwX234";

  it("fires without a trailing semicolon in value position", async () => {
    const result = await scanCaseFiles({
      "token_store.py": `token = "${HIGH}"\n`,
      "values.yaml": `backup_key: ${HIGH}\n`,
      "config.json": `{ "token": "${HIGH}" }\n`,
    });
    expect(activeOnLine(result, "ACKIT005", "token_store.py", 1)).toBeGreaterThan(0);
    expect(activeOnLine(result, "ACKIT005", "values.yaml", 1)).toBeGreaterThan(0);
    expect(activeOnLine(result, "ACKIT005", "config.json", 1)).toBeGreaterThan(0);
  });

  it("does not fire on long identifiers outside value position", async () => {
    const result = await scanCaseFiles({
      // Member access: `.` is not a value prefix, so the run is not value-positioned.
      "models.py": `session.${HIGH}\n`,
      // Assignment target: the run starts the line, so no value prefix precedes it.
      "client.ts": `report_for_${HIGH}_Q4 = done\n`,
    });
    const hits = result.findings.filter((finding) => finding.ruleId === "ACKIT005");
    expect(hits.map((finding) => `${finding.relativePath}:${finding.line}`)).toEqual([]);
  });
});
