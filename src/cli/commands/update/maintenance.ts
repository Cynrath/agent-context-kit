import path from "node:path";
import process from "node:process";
import { emitDiagnostic } from "../../../shared/diagnostics.js";
import { EXIT_CODES, type ExitCodeValue } from "../../../shared/exit-codes.js";
import { getPackageIdentity } from "../../../shared/version.js";
import type { UpdateBase } from "./shared.js";
import {
  ENGINE_MISSING_CODE,
  ENGINE_MISSING_REASON,
  emitJson,
  emitLine,
  loadProductUpdate,
  safeName,
  stateDirOf,
} from "./shared.js";

/**
 * `ackit update install` — one-time managed-runtime bootstrap from an
 * explicit product tree (defaults to the enclosing product root of the
 * running CLI). Refuses when the state is already managed; never touches
 * the source tree.
 */
export async function runInstall(
  base: UpdateBase,
  options: { fromDir?: string; commit?: string },
): Promise<ExitCodeValue> {
  const engine = await loadProductUpdate();
  if (!engine) {
    emitDiagnostic({ code: ENGINE_MISSING_CODE, message: ENGINE_MISSING_REASON }, base);
    return EXIT_CODES.environment;
  }
  const dir = stateDirOf(engine);
  if (!dir) {
    emitDiagnostic(
      { code: "environment-error", message: "Unable to resolve the owned state directory" },
      base,
    );
    return EXIT_CODES.environment;
  }
  try {
    const version = getPackageIdentity().version;
    const result = await new engine.ProductController({
      stateDir: dir,
      version,
      env: process.env,
    }).installManaged({
      ...(options.fromDir === undefined ? {} : { fromDir: options.fromDir }),
      ...(options.commit === undefined ? {} : { commit: options.commit }),
      entryFile: process.argv[1],
    });
    if (base.json)
      emitJson({ command: "install", ok: true, slotId: result.slotId, active: result.active });
    else {
      emitLine(base, `Managed runtime installed: ${result.active}.`);
      emitLine(base, "  Start (or restart) the resident to run from the managed slot.");
    }
    return EXIT_CODES.ok;
  } catch (error) {
    const message = error instanceof Error ? error.message : "Install failed";
    if (message.includes("already a managed runtime")) {
      if (base.json)
        emitJson({ command: "install", ok: false, code: "already-managed", reason: message });
      else emitLine(base, `Product install: NO-GO (already-managed). ${message}`);
      return EXIT_CODES.thresholdExceeded;
    }
    if (error instanceof engine.ProductUpdateFault) {
      if (base.json)
        emitJson({ command: "install", ok: false, code: "install-refused", reason: message });
      else emitDiagnostic({ code: "install-refused", message }, base);
      return EXIT_CODES.securityBoundary;
    }
    emitDiagnostic({ code: "install-failed", message }, base);
    return EXIT_CODES.environment;
  }
}

/** `ackit update rollback` — only to the owned previous-good product slot. */
export async function runRollback(base: UpdateBase): Promise<ExitCodeValue> {
  const engine = await loadProductUpdate();
  if (!engine) {
    emitDiagnostic({ code: ENGINE_MISSING_CODE, message: ENGINE_MISSING_REASON }, base);
    return EXIT_CODES.environment;
  }
  const dir = stateDirOf(engine);
  if (!dir) {
    emitDiagnostic(
      { code: "environment-error", message: "Unable to resolve the owned state directory" },
      base,
    );
    return EXIT_CODES.environment;
  }
  try {
    const version = getPackageIdentity().version;
    const result = await new engine.ProductController({
      stateDir: dir,
      version,
      env: process.env,
    }).rollback();
    if (base.json) emitJson({ command: "rollback", ok: true, active: result.active });
    else emitLine(base, `Rolled back to owned previous-good slot ${result.active}.`);
    return EXIT_CODES.ok;
  } catch (error) {
    const message = error instanceof Error ? error.message : "Rollback failed";
    if (base.json) {
      emitJson({ command: "rollback", ok: false, code: "no-previous-product", reason: message });
    } else {
      emitLine(base, `Product rollback: NO-GO (no-previous-product). ${message}`);
    }
    return EXIT_CODES.thresholdExceeded;
  }
}

/**
 * `ackit update import <path>` — offline verified import. A manifest JSON
 * file validates without activating; a `.tar.gz` with a companion
 * `.manifest.json` sidecar stages a slot; a directory with `manifest.json`
 * + `payload/` stages a slot. Nothing auto-activates.
 */
export async function runImport(base: UpdateBase, input: string): Promise<ExitCodeValue> {
  const engine = await loadProductUpdate();
  if (!engine) {
    emitDiagnostic({ code: ENGINE_MISSING_CODE, message: ENGINE_MISSING_REASON }, base);
    return EXIT_CODES.environment;
  }
  const { readFile, lstat, readdir } = await import("node:fs/promises");
  const join = path.join;
  try {
    const st = await lstat(input);
    if (st.isSymbolicLink()) {
      throw new engine.ProductUpdateFault("import-link", "Refusing a symlinked import path");
    }
    const dir = stateDirOf(engine);
    if (!dir) {
      emitDiagnostic(
        { code: "environment-error", message: "Unable to resolve the owned state directory" },
        base,
      );
      return EXIT_CODES.environment;
    }
    const version = getPackageIdentity().version;
    const controller = new engine.ProductController({ stateDir: dir, version, env: process.env });
    if (st.isDirectory()) {
      const manifestPath = join(input, "manifest.json");
      const payloadDir = join(input, "payload");
      for (const p of [manifestPath, payloadDir]) {
        const pst = await lstat(p).catch(() => null);
        if (!pst || pst.isSymbolicLink()) {
          throw new engine.ProductUpdateFault(
            "import-layout",
            `Directory import needs manifest.json + payload/ (got ${safeName(input)}).`,
          );
        }
      }
      const manifest = engine.parseManifestBytes(new Uint8Array(await readFile(manifestPath)));
      const names = (await readdir(payloadDir)).sort();
      if (names.length === 0) {
        throw new engine.ProductUpdateFault("import-empty", "Import payload is empty");
      }
      const slotId = await engine.adoptSlotDir(
        dir,
        {
          version: manifest.version,
          commit: manifest.commit,
          tag: manifest.tag,
          channel: manifest.channel as "stable" | "preview" | "development",
          os: manifest.os,
          arch: manifest.arch,
          minimumRuntime: "node>=22",
          components: {
            cli: manifest.version,
            desktop: manifest.version,
            mcp: manifest.version,
            helper: manifest.version,
          },
          stateSchema: { min: 1, max: 1 },
        },
        payloadDir,
      );
      await controller.setPending(slotId);
      if (base.json) emitJson({ command: "import", ok: true, slotId, pending: true });
      else {
        emitLine(
          base,
          `Imported ${safeName(input)} as staged slot ${slotId}; restart to activate.`,
        );
      }
      return EXIT_CODES.ok;
    }
    if (!st.isFile() || st.size > 512 * 1024 * 1024) {
      throw new engine.ProductUpdateFault(
        "import-file",
        "Manifest file is missing, unsafe, or oversized",
      );
    }
    if (input.endsWith(".tar.gz")) {
      const sidecar = input.replace(/\.tar\.gz$/, ".manifest.json");
      const sst = await lstat(sidecar).catch(() => null);
      const sidecarUsable = sst?.isFile() === true && !sst.isSymbolicLink();
      if (!sidecarUsable) {
        throw new engine.ProductUpdateFault(
          "import-manifest",
          `Tarball import needs a companion manifest (${safeName(sidecar)}).`,
        );
      }
      const manifest = engine.parseManifestBytes(new Uint8Array(await readFile(sidecar)));
      const artifact = new Uint8Array(await readFile(input));
      const slotId = await engine.stageArtifactSlot(dir, artifact, manifest);
      await controller.setPending(slotId);
      if (base.json) emitJson({ command: "import", ok: true, slotId, pending: true });
      else {
        emitLine(
          base,
          `Imported ${safeName(input)} as staged slot ${slotId}; restart to activate.`,
        );
      }
      return EXIT_CODES.ok;
    }
    if (!input.endsWith(".json")) {
      const reason = `Only manifest JSON, artifact tarballs with a companion manifest, or bundle directories import offline (${safeName(input)} refused).`;
      if (base.json) {
        emitJson({ command: "import", ok: false, code: "import-kind-pending", reason });
      } else {
        emitLine(base, `Product import: NO-GO (import-kind-pending). ${reason}`);
      }
      return EXIT_CODES.thresholdExceeded;
    }
    const manifest = engine.parseManifestBytes(
      new Uint8Array(await readFile(input).catch(() => Buffer.alloc(0))),
    );
    if (base.json) {
      emitJson({
        command: "import",
        ok: true,
        version: manifest.version,
        commit: manifest.commit,
        tag: manifest.tag,
        channel: manifest.channel,
        activated: false,
      });
    } else {
      emitLine(
        base,
        `Imported manifest ${safeName(input)}: version ${manifest.version}, channel ${manifest.channel} — validated, not activated.`,
      );
    }
    return EXIT_CODES.ok;
  } catch (error) {
    const message = error instanceof Error ? error.message : "Import failed";
    if (error instanceof engine.ProductUpdateFault) {
      if (base.json) {
        emitJson({ command: "import", ok: false, code: "manifest-rejected", reason: message });
      } else {
        emitDiagnostic(
          { code: "manifest-rejected", message: `${safeName(input)}: ${message}` },
          base,
        );
      }
      return EXIT_CODES.securityBoundary;
    }
    if (base.json) {
      emitJson({ command: "import", ok: false, code: "import-failed", reason: message });
    } else {
      emitDiagnostic({ code: "import-failed", message: `${safeName(input)}: ${message}` }, base);
    }
    return EXIT_CODES.usage;
  }
}
