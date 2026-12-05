import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { EXIT_CODES } from "../../../src/shared/exit-codes.js";

let root: string;
let allowConfig: string;
let denyConfig: string;

beforeAll(async () => {
  root = await mkdtemp(path.join(tmpdir(), "ackit-force-"));
  allowConfig = path.join(root, "allow.yml");
  denyConfig = path.join(root, "deny.yml");
  await writeFile(allowConfig, "schemaVersion: 1\nautonomy:\n  tier2: allow\n", "utf8");
  await writeFile(denyConfig, "schemaVersion: 1\nautonomy:\n  tier2: deny\n", "utf8");
});

afterAll(async () => {
  await rm(root, { recursive: true, force: true });
});

describe("task complete --force honors global --config (audit run-1 fix 5)", () => {
  it("applies tier2 from the operator-specified config file", async () => {
    const { checkForceCompletionTier } = await import("../../../src/cli/commands/task.js");
    // Out-of-repo allow config governs the force path (would be refused
    // under the in-repo default ask in a non-TTY context).
    expect(await checkForceCompletionTier({ root, config: allowConfig, quiet: true })).toBeNull();
    // Out-of-repo deny config refuses outright.
    expect(await checkForceCompletionTier({ root, config: denyConfig, quiet: true })).toBe(
      EXIT_CODES.securityBoundary,
    );
  });

  it("falls back to the in-repo default when no --config is given", async () => {
    const { checkForceCompletionTier } = await import("../../../src/cli/commands/task.js");
    // No ackit.yml in the fixture repo: default tier2 ask + non-TTY test
    // runner denies without prompting (no silent bypass).
    expect(await checkForceCompletionTier({ root, quiet: true })).toBe(EXIT_CODES.securityBoundary);
  });
});
