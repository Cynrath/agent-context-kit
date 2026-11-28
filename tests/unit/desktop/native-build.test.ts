import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  approvalExecutable,
  buildNativeApproval,
  buildNativeSettings,
  compileNativeApproval,
  compileNativeSettings,
  currentNativeDigest,
  dotnetFrameworks,
  guiProblem,
  isGuiExecutable,
  loadedNativeDigest,
  safeNativeEnv,
  settingsExecutable,
  staleNativeReason,
} from "../../../packages/desktop/src/native-build.js";

const packageRoot = path.resolve(__dirname, "../../../packages/desktop");

describe("ackit desktop native build (digest-pinned, headless-safe)", () => {
  it("binds the loaded executable identity to the checked-out native sources", () => {
    const expected = createHash("sha256")
      .update(readFileSync(path.join(packageRoot, "native", "Approval.cs")))
      .update(readFileSync(path.join(packageRoot, "native", "approval.manifest")))
      .update(readFileSync(path.join(packageRoot, "native", "Settings.cs")))
      .update(readFileSync(path.join(packageRoot, "native", "settings.manifest")))
      .digest("hex")
      .slice(0, 24);
    expect(loadedNativeDigest()).toBe(expected);
    expect(currentNativeDigest()).toBe(loadedNativeDigest());
    expect(staleNativeReason()).toBe("");
    expect(approvalExecutable()).toContain(`approval-${expected}.exe`);
    expect(settingsExecutable()).toContain(`settings-${expected}.exe`);
  });

  it("rejects GUI validation for non-executable files", () => {
    const tmp = mkdtempSync(path.join(tmpdir(), "ackit-gui-"));
    try {
      const text = path.join(tmp, "plain.txt");
      writeFileSync(text, "not a PE image");
      expect(isGuiExecutable(text)).toBe(false);
      expect(guiProblem(text)).toContain("DOS header");
      expect(guiProblem(path.join(tmp, "missing.exe"))).toContain("cannot read executable");
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("refuses to compile when the sources changed after load", () => {
    const tmp = mkdtempSync(path.join(tmpdir(), "ackit-stale-"));
    try {
      const fromSource = path.join(packageRoot, "native", "Approval.cs");
      const fromManifest = path.join(packageRoot, "native", "approval.manifest");
      const changed = path.join(tmp, "approval.manifest");
      writeFileSync(changed, `${readFileSync(fromManifest, "utf8")}\n<!-- changed -->\n`);
      expect(() =>
        compileNativeApproval({
          exe: path.join(tmp, "out.exe"),
          frameworks: [],
          env: {},
          sourcePath: fromSource,
          manifestPath: changed,
          expectedDigest: loadedNativeDigest(),
        }),
      ).toThrow("restart preparation");
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("fails closed with compiler diagnostics when no framework matches", () => {
    const tmp = mkdtempSync(path.join(tmpdir(), "ackit-nofw-"));
    try {
      expect(() =>
        compileNativeApproval({
          exe: path.join(tmp, "out.exe"),
          frameworks: [path.join(tmp, "missing-framework")],
          env: {},
        }),
      ).toThrow("compilation failed");
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("keeps only the safe native environment allowlist", () => {
    const env = safeNativeEnv({
      PATH: "C:\\Windows\\System32",
      SystemRoot: "C:\\Windows",
      ACKIT_SECRET: "must-not-pass",
      LOCAL_MCP_UPDATE_OWNER: "must-not-pass",
    });
    expect(env["PATH"]).toBe("C:\\Windows\\System32");
    expect(env["ACKIT_SECRET"]).toBeUndefined();
    expect(env["LOCAL_MCP_UPDATE_OWNER"]).toBeUndefined();
  });

  it("reports no native helper outside Windows", () => {
    if (process.platform === "win32") return;
    expect(buildNativeApproval()).toBeNull();
  });

  it.runIf(process.platform === "win32" && dotnetFrameworks().some((f) => existsFramework(f)))(
    "compiles a verified Windows GUI executable from the pinned sources",
    { timeout: 120_000 },
    () => {
      const exe = buildNativeApproval();
      expect(exe).not.toBeNull();
      expect(isGuiExecutable(exe as string)).toBe(true);
    },
  );

  it.runIf(process.platform === "win32" && dotnetFrameworks().some((f) => existsFramework(f)))(
    "compiles a verified Windows GUI settings executable from the pinned sources",
    { timeout: 120_000 },
    () => {
      const exe = buildNativeSettings();
      expect(exe).not.toBeNull();
      expect(isGuiExecutable(exe as string)).toBe(true);
    },
  );

  it("refuses settings compilation when the settings sources changed after load", () => {
    const tmp = mkdtempSync(path.join(tmpdir(), "ackit-settings-stale-"));
    try {
      const fromSource = path.join(packageRoot, "native", "Settings.cs");
      const fromManifest = path.join(packageRoot, "native", "settings.manifest");
      const changed = path.join(tmp, "settings.manifest");
      writeFileSync(changed, `${readFileSync(fromManifest, "utf8")}\n<!-- changed -->\n`);
      expect(() =>
        compileNativeSettings({
          exe: path.join(tmp, "out.exe"),
          frameworks: [],
          env: {},
          sourcePath: fromSource,
          manifestPath: changed,
          expectedDigest: "0".repeat(24),
        }),
      ).toThrow("restart preparation");
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});

function existsFramework(framework: string): boolean {
  try {
    readFileSync(path.join(framework, "csc.exe"));
    return true;
  } catch {
    return false;
  }
}
