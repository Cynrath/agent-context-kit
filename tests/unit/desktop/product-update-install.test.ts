import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  collectInstallPayload,
  installAdoptBase,
  ProductController,
  ProductUpdateFault,
  resolveEnclosingProductRoot,
} from "../../../packages/desktop/src/product-update/index.js";

async function fixtureTree(root: string, version = "0.5.6"): Promise<void> {
  await writeFile(
    path.join(root, "package.json"),
    JSON.stringify({ name: "@cynrath/agent-context-kit", version }),
  );
  for (const dir of [
    "dist/cli",
    "templates",
    "schemas",
    "packages/desktop/dist",
    "packages/desktop/assets",
    "packages/desktop/tray",
    "packages/local-tools/dist",
  ]) {
    await mkdir(path.join(root, dir), { recursive: true });
  }
  for (const file of ["README.md", "CHANGELOG.md", "LICENSE"]) {
    await writeFile(path.join(root, file), `${file}\n`);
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
    await writeFile(path.join(root, file), `${file}\n`);
  }
  await writeFile(path.join(root, "dist/cli/index.js"), "cli");
  await writeFile(path.join(root, "packages/desktop/dist/cli.js"), "desktop-cli");
  await writeFile(path.join(root, "packages/local-tools/dist/index.js"), "local-tools");
}

describe("product-update managed install (explicit tree, allowlisted payload)", () => {
  let dir = "";
  let state = "";
  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "ackit-install-tree-"));
    state = await mkdtemp(path.join(tmpdir(), "ackit-install-state-"));
    await fixtureTree(dir);
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    await rm(state, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });

  it("collects the runtime allowlist and refuses foreign trees", async () => {
    const payload = await collectInstallPayload(dir);
    expect(payload.version).toBe("0.5.6");
    const names = payload.files.map((f) => f.relative);
    expect(names).toContain("dist/cli/index.js");
    expect(names).toContain("packages/desktop/dist/cli.js");
    // Every in-repo workspace the slot entries import must be collected.
    expect(names).toContain("packages/local-tools/dist/index.js");
    expect(names).toContain("packages/local-tools/package.json");
    expect(names.some((n) => n.includes("node_modules") || n.includes(".git"))).toBe(false);
    await expect(collectInstallPayload(path.join(dir, "dist"))).rejects.toThrow(ProductUpdateFault);
  });

  it("refuses symlinked payload entries", async () => {
    try {
      await symlink(path.join(dir, "README.md"), path.join(dir, "templates", "link.md"));
    } catch {
      return;
    }
    await expect(collectInstallPayload(dir)).rejects.toThrow(/unsafe/);
  });

  it("installs and activates the first slot, then refuses a second install", async () => {
    const sha = "a".repeat(40);
    const ctrl = new ProductController({ stateDir: state, version: "0.5.6" });
    const first = await ctrl.installManaged({
      fromDir: dir,
      commit: sha,
      git: async () => ({ code: 1, stdout: "", stderr: "no git" }),
    });
    expect(first.active).toContain("0.5.6");
    const status = await ctrl.status();
    expect(status.installationKind).toBe("managed");
    expect(status.activeSlot).toBe(first.active);
    await expect(
      ctrl.installManaged({
        fromDir: dir,
        commit: sha,
        git: async () => ({ code: 1, stdout: "", stderr: "" }),
      }),
    ).rejects.toThrow(/already a managed runtime/);
  });

  it("resolves the enclosing product root and rejects bad commits", async () => {
    const found = await resolveEnclosingProductRoot(path.join(dir, "dist", "cli", "index.js"));
    expect(found).toBe(dir);
    expect(
      await resolveEnclosingProductRoot(path.join(tmpdir(), "definitely-missing-xyz", "f.js")),
    ).toBeNull();
    expect(() =>
      installAdoptBase({ version: "0.5.6", commit: "HEAD", os: "win32", arch: "x64" }),
    ).toThrow(/40-hex/);
  });
});
