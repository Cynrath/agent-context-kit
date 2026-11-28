/**
 * ACKit Desktop deterministic native preparation/build.
 *
 * Ported from the reviewed `chatgpt-local-mcp` `control/native-build.mjs`
 * (MIT, Eduard Ruzga and Desktop Commander Contributors). Deliberate
 * differences (ADR-0036):
 * - sources live under `packages/desktop/native/` (`Approval.cs`,
 *   `approval.manifest`); the executable is bound to
 *   `packages/desktop/dist/native/approval-<digest>.exe`;
 * - the digest, executable path and staleness helpers are exported so the
 *   lifecycle launcher can detect a same-checkout stale revision after a
 *   source update and demand re-preparation instead of running a stale binary;
 * - no network, no hosted update, no live-state access.
 */

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs, { existsSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const packageRoot = path.resolve(here, "..");
const sourcePath = path.join(packageRoot, "native", "Approval.cs");
const manifestPath = path.join(packageRoot, "native", "approval.manifest");
const settingsSourcePath = path.join(packageRoot, "native", "Settings.cs");
const settingsManifestPath = path.join(packageRoot, "native", "settings.manifest");

const REFERENCES = [
  "System.dll",
  "System.Core.dll",
  "System.Drawing.dll",
  "System.Windows.Forms.dll",
  "System.Web.Extensions.dll",
  "System.Security.dll",
];

export function digestSources(
  source: string = sourcePath,
  manifest: string = manifestPath,
): string {
  return createHash("sha256")
    .update(readFileSync(source))
    .update(readFileSync(manifest))
    .digest("hex")
    .slice(0, 24);
}

// Pin the native executable identity when the operator modules load. A manual
// fast-forward must not redirect a running operator to an unprepared binary.
// The digest covers both GUI helpers (approval + settings) so either source
// changing invalidates the prepared stamp.
function digestAll(
  approvalSource: string = sourcePath,
  approvalManifest: string = manifestPath,
  settingsSource: string = settingsSourcePath,
  settingsManifest: string = settingsManifestPath,
): string {
  return createHash("sha256")
    .update(readFileSync(approvalSource))
    .update(readFileSync(approvalManifest))
    .update(readFileSync(settingsSource))
    .update(readFileSync(settingsManifest))
    .digest("hex")
    .slice(0, 24);
}

export function digestSettingsSources(
  source: string = settingsSourcePath,
  manifest: string = settingsManifestPath,
): string {
  return createHash("sha256")
    .update(readFileSync(source))
    .update(readFileSync(manifest))
    .digest("hex")
    .slice(0, 24);
}

// Pinned per-helper digests (checked at compile time) plus the combined stamp
// digest (checked for staleness). Either helper changing invalidates the stamp.
const loadedApprovalDigest = digestSources();
const loadedSettingsDigest = digestSettingsSources();
const loadedDigest = digestAll();

export function loadedNativeDigest(): string {
  return loadedDigest;
}

export function currentNativeDigest(): string {
  return digestAll();
}

/** Non-empty when the checked-out native sources differ from the loaded revision. */
export function staleNativeReason(): string {
  try {
    const current = currentNativeDigest();
    if (current !== loadedDigest) {
      return (
        `Native sources changed after load (loaded ${loadedDigest}, checkout ${current}); ` +
        `re-run preparation before launching approvals.`
      );
    }
  } catch (error) {
    return `Native sources unreadable: ${(error as Error).message}`;
  }
  return "";
}

export function approvalExecutable(): string {
  return path.join(packageRoot, "dist", "native", `approval-${loadedDigest}.exe`);
}

export function settingsExecutable(): string {
  return path.join(packageRoot, "dist", "native", `settings-${loadedDigest}.exe`);
}

export function guiProblem(file: string): string | null {
  try {
    const b = readFileSync(file);
    if (b.length < 64 || b.toString("ascii", 0, 2) !== "MZ") return "invalid DOS header";
    const pe = b.readUInt32LE(0x3c);
    const optional = pe + 24;
    if (pe < 64 || optional + 70 > b.length || b.readUInt32LE(pe) !== 0x4550) {
      return "invalid PE header";
    }
    const size = b.readUInt16LE(pe + 20);
    const flags = b.readUInt16LE(pe + 22);
    if (size < 70 || optional + size > b.length) return "invalid PE optional header size";
    if (![0x10b, 0x20b].includes(b.readUInt16LE(optional))) {
      return "invalid PE optional header magic";
    }
    if (!(flags & 2) || flags & 0x2000) return "not an executable image";
    const subsystem = b.readUInt16LE(optional + 68);
    return subsystem === 2 ? null : `expected Windows GUI subsystem 2, got ${subsystem}`;
  } catch (error) {
    return `cannot read executable: ${(error as { code?: string; message?: string }).code ?? (error as Error).message}`;
  }
}

export function isGuiExecutable(file: string): boolean {
  return guiProblem(file) === null;
}

export type CompileRun = typeof spawnSync;

export function compileNativeApproval(options: {
  exe: string;
  frameworks: string[];
  env: NodeJS.ProcessEnv;
  run?: CompileRun;
  tempRoot?: string;
  sourcePath?: string;
  manifestPath?: string;
  expectedDigest?: string;
}): string {
  const {
    exe,
    frameworks,
    env,
    run = spawnSync,
    tempRoot = os.tmpdir(),
    sourcePath: fromSource = sourcePath,
    manifestPath: fromManifest = manifestPath,
    expectedDigest,
  } = options;
  fs.mkdirSync(path.dirname(exe), { recursive: true });
  const failures: string[] = [];
  const work = fs.mkdtempSync(path.join(tempRoot, "ackit-approval-"));
  let staging: string | undefined;
  try {
    const localSource = path.join(work, "Approval.cs");
    const localManifest = path.join(work, "approval.manifest");
    fs.copyFileSync(fromSource, localSource, fs.constants.COPYFILE_EXCL);
    fs.copyFileSync(fromManifest, localManifest, fs.constants.COPYFILE_EXCL);
    if (expectedDigest && digestSources(localSource, localManifest) !== expectedDigest) {
      throw new Error("Native sources changed; restart preparation");
    }
    for (const framework of frameworks) {
      const compiler = path.join(framework, "csc.exe");
      const output = path.join(work, "approval.exe");
      if (!existsSync(compiler)) {
        failures.push(`${framework}: compiler not found`);
        continue;
      }
      const missing = REFERENCES.filter((x) => !existsSync(path.join(framework, x)));
      if (missing.length > 0) {
        failures.push(`${framework}: missing references: ${missing.join(", ")}`);
        continue;
      }
      fs.rmSync(output, { force: true });
      const args = [
        "/nologo",
        "/noconfig",
        "/target:winexe",
        "/optimize+",
        "/codepage:65001",
        `/out:${output}`,
        `/win32manifest:${localManifest}`,
        ...REFERENCES.map((x) => `/reference:${path.join(framework, x)}`),
        localSource,
      ];
      const result = run(compiler, args, {
        cwd: work,
        env,
        windowsHide: true,
        shell: false,
        encoding: "utf8",
        timeout: 60000,
      });
      const problem = guiProblem(output);
      if (result.error || result.status !== 0 || problem) {
        failures.push(
          [
            framework,
            `exit=${result.status}`,
            `signal=${result.signal ?? "none"}`,
            result.error &&
              `spawn=${(result.error as NodeJS.ErrnoException).code ?? (result.error as Error).message}`,
            problem,
            result.stdout && `stdout=${String(result.stdout).trim().slice(0, 4000)}`,
            result.stderr && `stderr=${String(result.stderr).trim().slice(0, 4000)}`,
          ]
            .filter(Boolean)
            .join("; "),
        );
        continue;
      }
      staging = fs.mkdtempSync(path.join(path.dirname(exe), ".approval-stage-"));
      const staged = path.join(staging, "approval.exe");
      fs.copyFileSync(output, staged, fs.constants.COPYFILE_EXCL);
      const stagedProblem = guiProblem(staged);
      if (stagedProblem) throw new Error(`Native approval staging failed: ${stagedProblem}`);
      // Another verified build of the same source may have completed first.
      if (isGuiExecutable(exe)) return exe;
      try {
        fs.renameSync(staged, exe);
      } catch (error) {
        if (!isGuiExecutable(exe)) throw error;
      }
      const finalProblem = guiProblem(exe);
      if (finalProblem) throw new Error(`Native approval publication failed: ${finalProblem}`);
      return exe;
    }
    throw new Error(`Native approval compilation failed:\n${failures.join("\n")}`);
  } finally {
    if (staging) {
      try {
        fs.rmSync(staging, { recursive: true, force: true });
      } catch {
        // Owned staging cleanup is best-effort; the exe validity was checked.
      }
    }
    try {
      fs.rmSync(work, { recursive: true, force: true });
    } catch {
      // Owned workdir cleanup is best-effort.
    }
  }
}

export function dotnetFrameworks(): string[] {
  const windows = process.env["SystemRoot"] ?? process.env["SYSTEMROOT"] ?? "C:\\Windows";
  return ["Framework64", "Framework"].map((x) =>
    path.join(windows, "Microsoft.NET", x, "v4.0.30319"),
  );
}

export function safeNativeEnv(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  return Object.fromEntries(
    Object.entries(env).filter(([k]) =>
      /^(SYSTEMROOT|WINDIR|PATH|PATHEXT|TEMP|TMP|USERPROFILE|LOCALAPPDATA|APPDATA|SYSTEMDRIVE|HOMEDRIVE|HOMEPATH|COMSPEC)$/i.test(
        k,
      ),
    ),
  );
}

export function buildNativeApproval(): string | null {
  if (process.platform !== "win32") return null;
  const exe = approvalExecutable();
  if (isGuiExecutable(exe)) return exe;
  return compileNativeApproval({
    exe,
    frameworks: dotnetFrameworks(),
    env: safeNativeEnv(),
    expectedDigest: loadedApprovalDigest,
  });
}

export function compileNativeSettings(options: {
  exe: string;
  frameworks: string[];
  env: NodeJS.ProcessEnv;
  run?: CompileRun;
  tempRoot?: string;
  sourcePath?: string;
  manifestPath?: string;
  expectedDigest?: string;
}): string {
  const {
    exe,
    frameworks,
    env,
    run = spawnSync,
    tempRoot = os.tmpdir(),
    sourcePath: fromSource = settingsSourcePath,
    manifestPath: fromManifest = settingsManifestPath,
    expectedDigest,
  } = options;
  fs.mkdirSync(path.dirname(exe), { recursive: true });
  const failures: string[] = [];
  const work = fs.mkdtempSync(path.join(tempRoot, "ackit-settings-"));
  let staging: string | undefined;
  try {
    const localSource = path.join(work, "Settings.cs");
    const localManifest = path.join(work, "settings.manifest");
    fs.copyFileSync(fromSource, localSource, fs.constants.COPYFILE_EXCL);
    fs.copyFileSync(fromManifest, localManifest, fs.constants.COPYFILE_EXCL);
    if (expectedDigest && digestSettingsSources(localSource, localManifest) !== expectedDigest) {
      throw new Error("Native sources changed; restart preparation");
    }
    for (const framework of frameworks) {
      const compiler = path.join(framework, "csc.exe");
      const output = path.join(work, "settings.exe");
      if (!existsSync(compiler)) {
        failures.push(`${framework}: compiler not found`);
        continue;
      }
      const missing = REFERENCES.filter((x) => !existsSync(path.join(framework, x)));
      if (missing.length > 0) {
        failures.push(`${framework}: missing references: ${missing.join(", ")}`);
        continue;
      }
      fs.rmSync(output, { force: true });
      const args = [
        "/nologo",
        "/noconfig",
        "/target:winexe",
        "/optimize+",
        "/codepage:65001",
        `/out:${output}`,
        `/win32manifest:${localManifest}`,
        ...REFERENCES.map((x) => `/reference:${path.join(framework, x)}`),
        localSource,
      ];
      const result = run(compiler, args, {
        cwd: work,
        env,
        windowsHide: true,
        shell: false,
        encoding: "utf8",
        timeout: 120000,
      });
      const problem = guiProblem(output);
      if (result.error || result.status !== 0 || problem) {
        failures.push(
          [
            framework,
            `exit=${result.status}`,
            `signal=${result.signal ?? "none"}`,
            result.error &&
              `spawn=${(result.error as NodeJS.ErrnoException).code ?? (result.error as Error).message}`,
            problem,
            result.stdout && `stdout=${String(result.stdout).trim().slice(0, 4000)}`,
            result.stderr && `stderr=${String(result.stderr).trim().slice(0, 4000)}`,
          ]
            .filter(Boolean)
            .join("; "),
        );
        continue;
      }
      staging = fs.mkdtempSync(path.join(path.dirname(exe), ".settings-stage-"));
      const staged = path.join(staging, "settings.exe");
      fs.copyFileSync(output, staged, fs.constants.COPYFILE_EXCL);
      const stagedProblem = guiProblem(staged);
      if (stagedProblem) throw new Error(`Native settings staging failed: ${stagedProblem}`);
      // Another verified build of the same source may have completed first.
      if (isGuiExecutable(exe)) return exe;
      try {
        fs.renameSync(staged, exe);
      } catch (error) {
        if (!isGuiExecutable(exe)) throw error;
      }
      const finalProblem = guiProblem(exe);
      if (finalProblem) throw new Error(`Native settings publication failed: ${finalProblem}`);
      return exe;
    }
    throw new Error(`Native settings compilation failed:\n${failures.join("\n")}`);
  } finally {
    if (staging) {
      try {
        fs.rmSync(staging, { recursive: true, force: true });
      } catch {
        // Owned staging cleanup is best-effort; the exe validity was checked.
      }
    }
    try {
      fs.rmSync(work, { recursive: true, force: true });
    } catch {
      // Owned workdir cleanup is best-effort.
    }
  }
}

export function buildNativeSettings(): string | null {
  if (process.platform !== "win32") return null;
  const exe = settingsExecutable();
  if (isGuiExecutable(exe)) return exe;
  return compileNativeSettings({
    exe,
    frameworks: dotnetFrameworks(),
    env: safeNativeEnv(),
    expectedDigest: loadedSettingsDigest,
  });
}
