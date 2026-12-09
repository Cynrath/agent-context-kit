import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { resolveRepositoryRoot } from "../../../src/core/filesystem/root.js";
import { runScan } from "../../../src/core/scanner/pipeline.js";
import { builtinRegistry } from "../../../src/core/scanner/rules/catalog.js";

type CaseScan = Awaited<ReturnType<typeof runScan>>;

async function scanCaseFiles(files: Record<string, string>): Promise<CaseScan> {
  const rootPath = await mkdtemp(path.join(tmpdir(), "ackit-accept-matrix-"));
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
    (f) =>
      f.ruleId === ruleId && f.relativePath === relativePath && f.line === line && !f.suppressed,
  ).length;
}

function activeCount(result: CaseScan, ruleId: string, relativePath: string): number {
  return result.findings.filter(
    (f) => f.ruleId === ruleId && f.relativePath === relativePath && !f.suppressed,
  ).length;
}

// Clearly synthetic high-entropy literal (mixed case + digits, 48 chars).
const HIGH = "AbC123DeF456GhI789JkL012MnO345PqR678StU901VwX234";

describe("TASK-0143 acceptance matrix ACKIT003 (synthetic only)", () => {
  it("fires on dotted/paren/bracket data literals across formats", async () => {
    const result = await scanCaseFiles({
      ".env": "password=db.pass.2024x\n",
      "values.yaml": "password: hunter.2secret\n",
      "config.toml": 'password = "pa(ss)word-123"\n',
      "legacy.ini": "secret = abc[123]def-99\n",
      "data.yaml": "password: svc.account-key-99\n",
    });
    expect(activeOnLine(result, "ACKIT003", ".env", 1)).toBeGreaterThan(0);
    expect(activeOnLine(result, "ACKIT003", "values.yaml", 1)).toBeGreaterThan(0);
    expect(activeOnLine(result, "ACKIT003", "config.toml", 1)).toBeGreaterThan(0);
    expect(activeOnLine(result, "ACKIT003", "legacy.ini", 1)).toBeGreaterThan(0);
    expect(activeOnLine(result, "ACKIT003", "data.yaml", 1)).toBeGreaterThan(0);
  });

  it("fires on quoted whitespace/escaped literals", async () => {
    const result = await scanCaseFiles({
      "creds.yaml": 'password: "my secret value 123"\n',
      "creds.toml": 'password = "my secret value 123"\n',
      "esc.py": 'password = "ab\\"cd-ef1234"\n',
    });
    expect(activeOnLine(result, "ACKIT003", "creds.yaml", 1)).toBeGreaterThan(0);
    expect(activeOnLine(result, "ACKIT003", "creds.toml", 1)).toBeGreaterThan(0);
    expect(activeOnLine(result, "ACKIT003", "esc.py", 1)).toBeGreaterThan(0);
  });

  it("fires on underscore-compound keys and keeps bare user excluded", async () => {
    const result = await scanCaseFiles({
      "a.env": "db_password = hunter2secret\n",
      "b.env": "app_secret=hunter2secret\n",
      "c.py": "user = normalname\n",
      "d.py": "username = operator-01\n",
    });
    expect(activeOnLine(result, "ACKIT003", "a.env", 1)).toBeGreaterThan(0);
    expect(activeOnLine(result, "ACKIT003", "b.env", 1)).toBeGreaterThan(0);
    expect(activeCount(result, "ACKIT003", "c.py")).toBe(0);
    expect(activeCount(result, "ACKIT003", "d.py")).toBe(0);
  });

  it("judges every assignment on one line (no first-match masking)", async () => {
    const result = await scanCaseFiles({
      "multi.py": "secret = generated; password = hunter2secret\n",
      "two.py": "password = hunter2secret; api_key = another-secret-99\n",
    });
    expect(activeOnLine(result, "ACKIT003", "multi.py", 1)).toBe(1);
    expect(activeOnLine(result, "ACKIT003", "two.py", 1)).toBe(2);
  });

  it("stays silent on code references, interpolation and same-name refs", async () => {
    const result = await scanCaseFiles({
      "a.js": "token = process.env.MY_TOKEN\n",
      "b.py": 'key = config.get("k")\n',
      "c.cs": 'options.ClientSecret = configuration["ConnectionStrings:Default"]\n',
      "d.cs": "secret = Convert.FromHexString(stored[..64])\n",
      "e.py": "secret = generated\n",
      "f.sh": "password = $" + "{DB_PASSWORD}\n",
      "g.ps1": "$password = $env:DB_PASS\n",
      "h.py": "connect(password=password)\n",
      "i.js": "secret = mySecretValue\n",
      "j.py": "secret: config.value\n",
    });
    for (const f of [
      "a.js",
      "b.py",
      "c.cs",
      "d.cs",
      "e.py",
      "f.sh",
      "g.ps1",
      "h.py",
      "i.js",
      "j.py",
    ]) {
      expect(activeCount(result, "ACKIT003", f)).toBe(0);
    }
  });

  it("covers C#/JS/TS/Python/PHP/shell/PowerShell literal shapes", async () => {
    const result = await scanCaseFiles({
      "App.cs": 'options.Password = "quoted-value-abc123";\n',
      "app.js": 'const secret = "quoted-value-abc123";\n',
      "app.py": 'password = "quoted-value-abc123"\n',
      "app.php": '$secret = "quoted-value-abc123";\n',
      "run.sh": "export PASSWORD=hunter2secret\n",
      "run.ps1": '$password = "quoted-value-abc123"\n',
    });
    for (const f of ["App.cs", "app.js", "app.py", "app.php", "run.sh", "run.ps1"]) {
      expect(activeCount(result, "ACKIT003", f)).toBeGreaterThan(0);
    }
  });
});

describe("TASK-0143 acceptance matrix ACKIT005 (synthetic only)", () => {
  it("fires in credential slots even when prose/SHA-shaped", async () => {
    // Prose-shaped but high-entropy: every segment is letters + trailing
    // digits (so looksProseShaped is true), yet digit+upper+lower with 16+
    // uniques passes entropy. Outside a credential slot it stays silent;
    // inside `password:` the credential boost keeps it advisory-visible.
    const PROSE_HIGH = "AbC123-DeF456-GhI789-JkL012-MnO345-PqR678";
    const result = await scanCaseFiles({
      "a.py": `password = "${HIGH}"\n`,
      "b.yaml": `password: ${PROSE_HIGH}\n`,
      "c.yaml": "password_hash: 9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c4d3e2f1a0b\n",
      "plain.txt": `note ${PROSE_HIGH}\n`,
    });
    expect(activeOnLine(result, "ACKIT005", "a.py", 1)).toBeGreaterThan(0);
    expect(activeOnLine(result, "ACKIT005", "b.yaml", 1)).toBeGreaterThan(0);
    expect(activeOnLine(result, "ACKIT005", "c.yaml", 1)).toBeGreaterThan(0);
    expect(activeCount(result, "ACKIT005", "plain.txt")).toBe(0);
  });

  it("suppresses GUID/SHA/digest outside credential slots", async () => {
    const result = await scanCaseFiles({
      "sln.txt": 'Project("{9F4E2A1B-7C3D-4E5F-8A0B-1C2D3E4F5A6B}") = "App"\n',
      "sha.yaml": "commit: 9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c4d3e2f1a0b\n",
      "digest.yaml": "digest: sha256:9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c4d3e2f1a0b\n",
    });
    // 40-hex alphabet-complete SHA still fires today when no label allows it;
    // GUID shape and digest-labelled SHA must stay silent.
    expect(activeCount(result, "ACKIT005", "sln.txt")).toBe(0);
    expect(activeCount(result, "ACKIT005", "digest.yaml")).toBe(0);
  });

  it("suppresses markdown link targets, generic file paths and data keys", async () => {
    const result = await scanCaseFiles({
      "doc.md": `[token](api/v2/${HIGH})\n`,
      "path.txt": `see src/assets/${HIGH}/logo\n`,
      "data.json": `{ "data": "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==" }\n`,
      "test.js": `const expected = "${HIGH}"\n`,
    });
    expect(activeCount(result, "ACKIT005", "doc.md")).toBe(0);
    expect(activeCount(result, "ACKIT005", "data.json")).toBe(0);
    expect(activeCount(result, "ACKIT005", "test.js")).toBe(0);
  });

  it("keeps existing value-position guards", async () => {
    const result = await scanCaseFiles({
      "models.py": `session.${HIGH}\n`,
      "client.ts": `report_for_${HIGH}_Q4 = done\n`,
    });
    expect(activeCount(result, "ACKIT005", "models.py")).toBe(0);
    expect(activeCount(result, "ACKIT005", "client.ts")).toBe(0);
  });
});

describe("TASK-0150 ACKIT003 TS type-annotation guard (synthetic only)", () => {
  it("stays silent on TS type/union declarations, fires on real literals", async () => {
    const result = await scanCaseFiles({
      "decl.ts": "let apiKey: string | undefined =\n",
      "iface.ts": "apiKey?: string;\n",
      "plain.ts": "apiKey: string\n",
      "typed-lit.ts": 'const apiKey: string = "quoted-value-abc123";\n',
      "bare-lit.ts": 'apiKey: "quoted-value-abc123"\n',
      "yaml.yaml": "api_key: unquoted-yaml-value-9\n",
      "obj.js": 'connect({ apiKey: "quoted-value-abc123" })\n',
    });
    expect(activeCount(result, "ACKIT003", "decl.ts")).toBe(0);
    expect(activeCount(result, "ACKIT003", "iface.ts")).toBe(0);
    expect(activeCount(result, "ACKIT003", "plain.ts")).toBe(0);
    expect(activeOnLine(result, "ACKIT003", "typed-lit.ts", 1)).toBeGreaterThan(0);
    expect(activeOnLine(result, "ACKIT003", "bare-lit.ts", 1)).toBeGreaterThan(0);
    expect(activeOnLine(result, "ACKIT003", "yaml.yaml", 1)).toBeGreaterThan(0);
    expect(activeOnLine(result, "ACKIT003", "obj.js", 1)).toBeGreaterThan(0);
  });
});
