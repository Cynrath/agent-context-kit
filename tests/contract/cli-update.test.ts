import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runCli } from "../../src/cli/index.js";
import { EXIT_CODES } from "../../src/shared/exit-codes.js";
import { getPackageIdentity } from "../../src/shared/version.js";

const ARGV_PREFIX = ["node", "ackit"] as const;
const STATE_ENV = "ACKIT_DESKTOP_STATE_DIR";

let dir = "";
let savedEnv: string | undefined;

function captureStdout(): { text(): string; restore(): void } {
  const chunks: string[] = [];
  vi.spyOn(process.stdout, "write").mockImplementation(((chunk: string) => {
    chunks.push(String(chunk));
    return true;
  }) as typeof process.stdout.write);
  return {
    text: () => chunks.join(""),
    restore: () => {
      vi.restoreAllMocks();
    },
  };
}

async function runJson(
  args: readonly string[],
): Promise<{ code: number; payload: unknown; output: string }> {
  const captured = captureStdout();
  const code = await runCli([...ARGV_PREFIX, "--json", ...args]);
  const output = captured.text();
  captured.restore();
  return { code, payload: JSON.parse(output) as unknown, output };
}

beforeEach(async () => {
  savedEnv = process.env[STATE_ENV];
  dir = await mkdtemp(path.join(tmpdir(), "ackit-update-cli-"));
  process.env[STATE_ENV] = dir;
});

afterEach(async () => {
  vi.restoreAllMocks();
  if (savedEnv === undefined) delete process.env[STATE_ENV];
  else process.env[STATE_ENV] = savedEnv;
  await rm(dir, { recursive: true, force: true });
});

describe("ackit update CLI contract (offline-first, stable schema)", () => {
  it("status is local-only with safe defaults and redacted paths", async () => {
    const { code, payload, output } = await runJson(["update", "status"]);
    expect(code).toBe(EXIT_CODES.ok);
    const report = payload as Record<string, unknown>;
    expect(report["command"]).toBe("status");
    expect(report["ok"]).toBe(true);
    expect(report["version"]).toBe(getPackageIdentity().version);
    expect(report["channel"]).toBe("stable");
    expect(report["autoUpdate"]).toBe(false);
    expect(report["installationKind"]).toBe("unknown");
    expect(output).not.toContain(dir);
    expect(output).not.toMatch(/https?:\/\//);
  });

  it("channel and auto prefs persist through the shared store", async () => {
    const captured = captureStdout();
    const channelCode = await runCli([...ARGV_PREFIX, "update", "channel", "preview"]);
    captured.restore();
    expect(channelCode).toBe(EXIT_CODES.ok);

    const auto = await runJson(["update", "auto", "on", "--interval-hours", "6"]);
    expect(auto.code).toBe(EXIT_CODES.ok);
    expect((auto.payload as Record<string, unknown>)["autoIntervalHours"]).toBe(6);

    const status = await runJson(["update", "status"]);
    const report = status.payload as Record<string, unknown>;
    expect(report["channel"]).toBe("preview");
    expect(report["autoUpdate"]).toBe(true);
  });

  it("rejects unknown channels and bad intervals with usage errors", async () => {
    const captured = captureStdout();
    const badChannel = await runCli([...ARGV_PREFIX, "update", "channel", "bogus"]);
    captured.restore();
    expect(badChannel).toBe(EXIT_CODES.usage);

    const captured2 = captureStdout();
    const badInterval = await runCli([
      ...ARGV_PREFIX,
      "update",
      "auto",
      "on",
      "--interval-hours",
      "5",
    ]);
    captured2.restore();
    expect(badInterval).toBe(EXIT_CODES.usage);
  });

  it("check/apply/rollback report honest NO-GO without touching the install", async () => {
    // --offline keeps the contract suite free of network use; the live
    // network path is covered by controller unit tests with fake transports
    // plus one explicit manual check recorded in evidence.
    const check = await runJson(["update", "check", "--offline"]);
    expect(check.code).toBe(EXIT_CODES.thresholdExceeded);
    expect((check.payload as Record<string, unknown>)["code"]).toBe("distribution-pending");

    const apply = await runJson(["update", "apply", "--offline"]);
    expect(apply.code).toBe(EXIT_CODES.thresholdExceeded);

    const rollback = await runJson(["update", "rollback"]);
    expect(rollback.code).toBe(EXIT_CODES.thresholdExceeded);
    expect((rollback.payload as Record<string, unknown>)["code"]).toBe("no-previous-product");
  });

  it("import validates a manifest offline without activating it", async () => {
    const file = path.join(dir, "candidate.json");
    await writeFile(
      file,
      JSON.stringify({
        schemaVersion: 1,
        product: "agent-context-kit",
        version: "0.5.6",
        commit: "a".repeat(40),
        tag: "v0.5.6",
        channel: "stable",
        os: "win32",
        arch: "x64",
        minimumRuntime: "node>=22",
        artifact: { filename: "ackit-0.5.6-win32-x64.zip", size: 1024, digest: "f".repeat(64) },
        components: { cli: "0.5.6", desktop: "0.5.6", mcp: "0.5.6", helper: "0.5.6" },
        stateSchema: { min: 1, max: 1 },
      }),
    );
    const imported = await runJson(["update", "import", file]);
    expect(imported.code).toBe(EXIT_CODES.ok);
    const report = imported.payload as Record<string, unknown>;
    expect(report["version"]).toBe("0.5.6");
    expect(report["activated"]).toBe(false);
    expect(imported.output).not.toContain(dir);

    const bad = path.join(dir, "bad.json");
    await writeFile(bad, JSON.stringify({ schemaVersion: 99 }));
    const captured = captureStdout();
    const badCode = await runCli([...ARGV_PREFIX, "update", "import", bad]);
    captured.restore();
    expect(badCode).toBe(EXIT_CODES.securityBoundary);
  });

  it("imports a bundle directory as a staged slot without activating", async () => {
    const { mkdir, writeFile: write } = await import("node:fs/promises");
    const bundle = path.join(dir, "bundle");
    await mkdir(path.join(bundle, "payload", "packages", "desktop", "dist"), { recursive: true });
    const manifest = {
      schemaVersion: 1,
      product: "agent-context-kit",
      version: "0.5.6",
      commit: "a".repeat(40),
      tag: "v0.5.6",
      channel: "stable",
      os: process.platform,
      arch: process.arch,
      minimumRuntime: "node>=22",
      artifact: { filename: "payload", size: 5, digest: "0".repeat(64) },
      components: { cli: "0.5.6", desktop: "0.5.6", mcp: "0.5.6", helper: "0.5.6" },
      stateSchema: { min: 1, max: 1 },
    };
    await write(path.join(bundle, "manifest.json"), JSON.stringify(manifest));
    await write(path.join(bundle, "payload", "packages", "desktop", "dist", "cli.js"), "entry");
    const imported = await runJson(["update", "import", bundle]);
    expect(imported.code).toBe(EXIT_CODES.ok);
    const report = imported.payload as Record<string, unknown>;
    expect(typeof report["slotId"]).toBe("string");
    expect(report["pending"]).toBe(true);
    const status = await runJson(["update", "status"]);
    expect((status.payload as Record<string, unknown>)["pendingActivation"]).toBe(report["slotId"]);
  });

  it("bootstraps a managed runtime from an explicit tree and refuses a second install", async () => {
    const { mkdir, writeFile: write } = await import("node:fs/promises");
    const tree = path.join(dir, "tree");
    await mkdir(tree, { recursive: true });
    for (const sub of [
      "dist/cli",
      "templates",
      "schemas",
      "packages/desktop/dist",
      "packages/desktop/assets",
      "packages/desktop/tray",
      "packages/local-tools/dist",
    ]) {
      await mkdir(path.join(tree, sub), { recursive: true });
    }
    await write(
      path.join(tree, "package.json"),
      JSON.stringify({ name: "@cynrath/agent-context-kit", version: "0.5.6" }),
    );
    for (const file of ["README.md", "CHANGELOG.md", "LICENSE"]) {
      await write(path.join(tree, file), `${file}\n`);
    }
    for (const file of [
      "packages/desktop/package.json",
      "packages/desktop/README.md",
      "packages/desktop/LICENSE",
      "packages/desktop/THIRD-PARTY-NOTICES.md",
      "packages/local-tools/package.json",
      "packages/local-tools/README.md",
      "packages/local-tools/LICENSE",
      "packages/local-tools/THIRD-PARTY-NOTICES.md",
    ]) {
      await write(path.join(tree, file), `${file}\n`);
    }
    await write(path.join(tree, "dist/cli/index.js"), "cli");
    await write(path.join(tree, "packages/desktop/dist/cli.js"), "desktop-cli");
    await write(path.join(tree, "packages/local-tools/dist/index.js"), "local-tools");
    const installed = await runJson([
      "update",
      "install",
      "--from",
      tree,
      "--commit",
      "a".repeat(40),
    ]);
    expect(installed.code).toBe(EXIT_CODES.ok);
    expect(typeof (installed.payload as Record<string, unknown>)["active"]).toBe("string");
    const status = await runJson(["update", "status"]);
    expect((status.payload as Record<string, unknown>)["installationKind"]).toBe("managed");
    const again = await runJson(["update", "install", "--from", tree, "--commit", "a".repeat(40)]);
    expect(again.code).toBe(EXIT_CODES.thresholdExceeded);
  });

  it("keeps the legacy local-prepare flag separate from product consent", async () => {
    const { setAutoUpdate } = await import("../../packages/desktop/src/update-state.js");
    await setAutoUpdate(dir, true);
    const { payload } = await runJson(["update", "status"]);
    const report = payload as Record<string, unknown>;
    expect(report["legacyLocalPrepareAuto"]).toBe(true);
    expect(report["autoUpdate"]).toBe(false);
  });
});
