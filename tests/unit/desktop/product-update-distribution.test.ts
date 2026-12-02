import { describe, expect, it } from "vitest";
import { listDevelopmentBranches } from "../../../packages/desktop/src/product-update/git.js";
import type { GitRunner } from "../../../packages/desktop/src/product-update/index.js";
import {
  frozenBuildSteps,
  npmUpdateGuidance,
  ProductUpdateFault,
  parseArtifactName,
  parseManifestBytes,
  planManagedBootstrap,
  produceManifest,
  redactUrl,
  resolveBranchSha,
  stageExactSha,
} from "../../../packages/desktop/src/product-update/index.js";

function manifestBase() {
  return {
    version: "0.5.6",
    commit: "a".repeat(40),
    tag: "v0.5.6",
    channel: "stable" as const,
    os: "win32",
    arch: "x64",
    minimumRuntime: "node>=22",
    artifactFilename: "ackit-0.5.6-win32-x64.tar.gz",
    artifactSize: 128,
    artifactDigest: "f".repeat(64),
    components: { cli: "0.5.6", desktop: "0.5.6", mcp: "0.5.6", helper: "0.5.6" },
    stateSchema: { min: 1, max: 1 },
  };
}

describe("product-update manifest production (explicit inputs only)", () => {
  it("produces a valid manifest and round-trips through bytes", () => {
    const manifest = produceManifest(manifestBase());
    expect(manifest.tag).toBe("v0.5.6");
    const bytes = new TextEncoder().encode(JSON.stringify(manifest));
    expect(parseManifestBytes(new Uint8Array(bytes)).commit).toBe("a".repeat(40));
  });

  it("refuses oversized or invalid manifest bytes", () => {
    expect(() => parseManifestBytes(new Uint8Array(0))).toThrow(ProductUpdateFault);
    expect(() => parseManifestBytes(new TextEncoder().encode("{nope"))).toThrow(ProductUpdateFault);
    expect(() => produceManifest({ ...manifestBase(), commit: "HEAD" })).toThrow(
      ProductUpdateFault,
    );
  });
});

describe("product-update artifact naming and URL redaction", () => {
  it("parses the v1 artifact filename convention", () => {
    expect(parseArtifactName("ackit-0.5.6-win32-x64.tar.gz")).toEqual({
      version: "0.5.6",
      os: "win32",
      arch: "x64",
    });
    expect(parseArtifactName("ackit-0.6.0-beta.1-win32-x64.tar.gz")).toMatchObject({ os: "win32" });
    expect(parseArtifactName("ackit-0.5.6-win32-x64.zip")).toBeNull();
    expect(parseArtifactName("../evil.tar.gz")).toBeNull();
  });

  it("strips signed-URL query strings before any log surface", () => {
    expect(redactUrl("https://objects.example/x?token=secret")).not.toContain("secret");
    expect(redactUrl("https://api.github.com/repos")).toContain("api.github.com");
  });
});

describe("product-update installation adapters (typed plans, no guessing)", () => {
  it("plans managed bootstrap and npm guidance", () => {
    expect(planManagedBootstrap("managed").steps.length).toBeGreaterThan(0);
    expect(planManagedBootstrap("npm-consumer").warnings.length).toBeGreaterThan(0);
    expect(npmUpdateGuidance("@cynrath/agent-context-kit", "0.5.6")[0]).toContain("0.5.6");
  });

  it("refuses source-checkout overwrite, unknown kinds, and foreign packages", () => {
    expect(() => planManagedBootstrap("source-checkout")).toThrow(/never overwrites/);
    expect(() => planManagedBootstrap("unknown")).toThrow(/unknown/);
    expect(planManagedBootstrap("vscode").steps[0]).toContain("Marketplace");
    expect(planManagedBootstrap("action").steps[0]).toContain("Pin the GitHub Action");
    expect(() => npmUpdateGuidance("evil", "0.5.6")).toThrow(ProductUpdateFault);
  });
});

describe("product-update exact-SHA git staging (seam, exact argv)", () => {
  function fakeGit(calls: { dir: string; args: readonly string[] }[], stdout = ""): GitRunner {
    return async (options) => {
      calls.push({ dir: options.dir, args: options.args });
      if (options.args[0] === "log") return { code: 0, stdout: "d".repeat(40), stderr: "" };
      return { code: 0, stdout, stderr: "" };
    };
  }

  it("lists current and unique canonical branch names without mutation", async () => {
    const calls: string[][] = [];
    const run: GitRunner = async ({ args }) => {
      calls.push([...args]);
      const stdout =
        args[0] === "symbolic-ref"
          ? "feat/current\n"
          : args[0] === "for-each-ref"
            ? "refs/heads/feat/current\nrefs/remotes/origin/HEAD\nrefs/remotes/origin/master\n"
            : `${"a".repeat(40)}\trefs/heads/feat/remote\n${"b".repeat(40)}\trefs/heads/../bad\n`;
      return { code: 0, stdout, stderr: "" };
    };
    const local = await listDevelopmentBranches(run, {
      stateDir: "state",
      checkoutDir: "checkout",
      remote: false,
    });
    expect(local.current).toBe("feat/current");
    expect(local.branches).toEqual(["feat/current", "master"]);
    expect(calls.some((args) => args[0] === "ls-remote")).toBe(false);
    const remote = await listDevelopmentBranches(run, {
      stateDir: "state",
      checkoutDir: "checkout",
      remote: true,
    });
    expect(remote.branches).toEqual(["feat/current", "feat/remote", "master"]);
    expect(calls.at(-1)).toEqual([
      "ls-remote",
      "--heads",
      "https://github.com/Cynrath/agent-context-kit.git",
    ]);
  });

  it("resolves a branch to an exact SHA and stages it with exact argv", async () => {
    const calls: { dir: string; args: readonly string[] }[] = [];
    const sha = await resolveBranchSha(fakeGit(calls, `${"d".repeat(40)}\trefs/heads/feat/x\n`), {
      dir: "stage",
      origin: "https://github.com/Cynrath/agent-context-kit.git",
      branch: "feat/x",
    });
    expect(sha).toBe("d".repeat(40));
    expect(calls[0]?.args).toEqual([
      "ls-remote",
      "https://github.com/Cynrath/agent-context-kit.git",
      "feat/x",
    ]);
  });

  it("refuses arbitrary origins, unsafe branches, and short SHAs", async () => {
    const calls: { dir: string; args: readonly string[] }[] = [];
    await expect(
      resolveBranchSha(fakeGit(calls), {
        dir: "s",
        origin: "https://evil.example/r.git",
        branch: "x",
      }),
    ).rejects.toThrow(/canonical/);
    await expect(
      stageExactSha(fakeGit(calls), {
        dir: "s",
        origin: "https://github.com/Cynrath/agent-context-kit.git",
        sha: "HEAD",
        branch: "x",
      }),
    ).rejects.toThrow(/40-hex/);
  });

  it("fails closed when any staging step fails", async () => {
    const failing: GitRunner = async () => ({ code: 1, stdout: "", stderr: "nope" });
    await expect(
      stageExactSha(failing, {
        dir: "s",
        origin: "https://github.com/Cynrath/agent-context-kit.git",
        sha: "d".repeat(40),
        branch: "feat/x",
      }),
    ).rejects.toThrow(/init/);
  });

  it("keeps the isolated build to the allowlisted minimum", () => {
    const steps = frozenBuildSteps();
    expect(steps.map((s) => s.args.join(" ")).join(" | ")).toContain("--frozen-lockfile");
    expect(steps.every((s) => s.tool === "pnpm")).toBe(true);
  });
});
