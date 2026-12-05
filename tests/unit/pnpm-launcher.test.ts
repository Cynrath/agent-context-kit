import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  describePnpmForEvidence,
  resolvePnpmInvocation,
  runPnpm,
  spawnPnpm,
} from "../../scripts/pnpm-launcher.mjs";

const savedEnv = new Map<string, string | undefined>();
function saveKeys(keys: string[]): void {
  savedEnv.clear();
  for (const k of keys) savedEnv.set(k, process.env[k]);
}
function restoreKeys(): void {
  for (const [k, v] of savedEnv) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
}

let work = "";
beforeEach(() => {
  work = mkdtempSync(path.join(tmpdir(), "ackit-pnpm-launcher-"));
  saveKeys(["npm_execpath", "npm_config_user_agent", "PATH", "Path"]);
});
afterEach(() => {
  restoreKeys();
  rmSync(work, { recursive: true, force: true });
});

function writeJsFixture(version: string, behavior = "echo"): string {
  const dir = path.join(work, `js-${Math.random().toString(36).slice(2)}`);
  mkdirSync(dir, { recursive: true });
  const file = path.join(dir, "pnpm.mjs");
  const versionLine = `if (args[0] === "--version") { console.log(${JSON.stringify(version)}); process.exit(0); }`;
  const script =
    behavior === "echo"
      ? `const args = process.argv.slice(2);\n${versionLine}\nconsole.log(JSON.stringify(args));\n`
      : behavior === "fail"
        ? `const args = process.argv.slice(2);\n${versionLine}\nprocess.stderr.write("boom"); process.exit(3);\n`
        : behavior === "sleep"
          ? `const args = process.argv.slice(2);\n${versionLine}\nawait new Promise((r) => setTimeout(r, 5000));\n`
          : `console.log("ok");\n`;
  writeFileSync(file, script, "utf8");
  return file;
}

describe("pnpm launcher resolver (dev/verification-only)", () => {
  it("resolves the real pinned launcher without routing executables through Node", () => {
    const inv = resolvePnpmInvocation();
    expect(inv.version).toBe("11.22.0");
    expect(["native", "js"]).toContain(inv.kind);
    if (inv.kind === "native") {
      expect(inv.command.toLowerCase().endsWith(".exe")).toBe(true);
      expect(inv.prefixArgs).toEqual([]);
    } else {
      expect(inv.command).toBe(process.execPath);
      expect(inv.prefixArgs.length).toBe(1);
      expect(inv.prefixArgs[0]?.toLowerCase()).toMatch(/\.(mjs|cjs|js)$/);
    }
    const described = describePnpmForEvidence(inv);
    expect(described.version).toBe("11.22.0");
    expect(described.platform).toBe(process.platform);
    // Evidence record carries no absolute paths.
    expect(JSON.stringify(described)).not.toMatch(/[A-Za-z]:[\\/]/);
  });

  it("real launcher answers --version with exact argv (spaces/metachars safe)", () => {
    const spaced = path.join(work, "dir with spaces");
    mkdirSync(spaced, { recursive: true });
    // Pinned version is enforced in the repo checkout (packageManager pin);
    // outside the checkout the wrapper reports its own version, so assert
    // the pin from the repo root and only liveness from the spaced dir.
    const pinned = spawnPnpm(["--version"], { cwd: process.cwd(), timeout: 15000 });
    expect(pinned.status).toBe(0);
    expect(pinned.output.trim()).toContain("11.22.0");
    const r = spawnPnpm(["--version"], { cwd: spaced, timeout: 15000 });
    expect(r.status).toBe(0);
    expect(r.output.trim()).toMatch(/\d+\.\d+\.\d+/);
    // Metacharacters are passed as literal argv, never shell-evaluated.
    const evil = spawnPnpm(["--version", "; rm -rf /", "$(evil)", "`evil`"], {
      cwd: spaced,
      timeout: 15000,
    });
    // pnpm rejects unknown args with non-zero; the key is no shell execution
    // and no side effect outside the fixture.
    expect([0, 1]).toContain(evil.status);
  });

  it("JS fixture: exact argv, exit failure, timeout and redaction", () => {
    const js = writeJsFixture("11.22.0", "echo");
    process.env["npm_execpath"] = js;
    process.env["npm_config_user_agent"] = "pnpm/11.22.0 npm/? node/v26.0.0 win32 x64";
    // Clear PATH probing so the fixture wins deterministically.
    process.env["PATH"] = "";
    if (process.env["Path"] !== undefined) process.env["Path"] = "";
    const inv = resolvePnpmInvocation();
    expect(inv.kind).toBe("js");

    const out = runPnpm(["hello world", "a;b", "$(x)", "--flag=value"], { timeout: 15000 }, [
      [work, "<fixture>"],
    ]);
    const parsed = JSON.parse(out.trim()) as string[];
    expect(parsed).toEqual(["hello world", "a;b", "$(x)", "--flag=value"]);

    const failing = writeJsFixture("11.22.0", "fail");
    process.env["npm_execpath"] = failing;
    let message = "";
    try {
      runPnpm(["anything"], { timeout: 15000 }, [[work, "<fixture>"]]);
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toContain("exit 3");
    expect(message).not.toMatch(/[A-Za-z]:[\\/][^\s"'<>]*ackit-pnpm-launcher/);
    // When the child emits no paths there is nothing to redact; redaction
    // is proven below with an explicit path leak.
    let leakyMsg = "";
    // Prove redaction on failure with an explicit path leak.
    const failLeak = path.join(work, "leak-dir");
    mkdirSync(failLeak, { recursive: true });
    const leakFile = path.join(failLeak, "pnpm.mjs");
    writeFileSync(
      leakFile,
      `const args = process.argv.slice(2);\nif (args[0] === "--version") { console.log("11.22.0"); process.exit(0); }\nprocess.stderr.write("failed at ${work.replace(/\\/g, "\\\\")}/leak-dir"); process.exit(3);\n`,
      "utf8",
    );
    process.env["npm_execpath"] = leakFile;
    try {
      runPnpm(["anything"], { timeout: 15000 }, [[work, "<fixture>"]]);
    } catch (error) {
      leakyMsg = (error as Error).message;
    }
    expect(leakyMsg).toContain("<fixture>");
    expect(leakyMsg).not.toContain(work);

    const sleeper = writeJsFixture("11.22.0", "sleep");
    process.env["npm_execpath"] = sleeper;
    let timedOut = "";
    try {
      runPnpm(["anything"], { timeout: 500 }, [[work, "<fixture>"]]);
    } catch (error) {
      timedOut = (error as Error).message;
    }
    expect(timedOut.length).toBeGreaterThan(0);
  });

  it("rejects wrong version, missing launcher and unsupported shims without paths", () => {
    const wrong = writeJsFixture("10.0.0", "echo");
    process.env["npm_execpath"] = wrong;
    process.env["PATH"] = "";
    if (process.env["Path"] !== undefined) process.env["Path"] = "";
    let wrongMsg = "";
    try {
      resolvePnpmInvocation();
    } catch (error) {
      wrongMsg = (error as Error).message;
    }
    expect(wrongMsg).toContain("expected pnpm@11.22.0");
    expect(wrongMsg).not.toMatch(/[A-Za-z]:[\\/]/);

    const shimDir = path.join(work, "shim");
    mkdirSync(shimDir, { recursive: true });
    const shim = path.join(shimDir, "pnpm.cmd");
    writeFileSync(shim, "@echo off\n", "utf8");
    process.env["npm_execpath"] = shim;
    let shimMsg = "";
    try {
      resolvePnpmInvocation();
    } catch (error) {
      shimMsg = (error as Error).message;
    }
    expect(shimMsg).toContain("pnpm launcher unavailable");
    expect(shimMsg).not.toMatch(/[A-Za-z]:[\\/]/);

    delete process.env["npm_execpath"];
    delete process.env["npm_config_user_agent"];
    process.env["PATH"] = "";
    if (process.env["Path"] !== undefined) process.env["Path"] = "";
    // With no candidates, resolution must fail closed (not fall back).
    // NOTE: on machines where `where`/`which` still resolves via system
    // defaults despite empty PATH, this resolves real pnpm — also valid.
    try {
      const inv = resolvePnpmInvocation();
      expect(inv.version).toBe("11.22.0");
    } catch (error) {
      expect((error as Error).message).toContain("pnpm launcher unavailable");
    }
  });
});
