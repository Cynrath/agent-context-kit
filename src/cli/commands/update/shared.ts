import path from "node:path";
import process from "node:process";
import { getPackageIdentity } from "../../../shared/version.js";

/**
 * Structural view of the shared product-update engine owned by
 * `@cynrath/ackit-desktop` (`packages/desktop/src/product-update/`).
 * Declared structurally (not `typeof import(...)`) so the root typecheck
 * stays independent of the desktop `dist` freshness; the Desktop resident
 * and web panel consume the same engine directly. Field-for-field
 * compatibility with the engine is covered by the CLI contract tests.
 */

export interface ProductCandidateLike {
  channel: string;
  version: string;
  tag: string;
  commit: string;
  draft: boolean;
  prerelease: boolean;
  os: string;
  arch: string;
}

export interface ObservedReleaseLike {
  tag: string;
  draft: boolean;
  prerelease: boolean;
  commit: string;
  assets: { name: string; os: string; arch: string; size: number; url: string }[];
  notes: string;
  publishedAt: string;
}

export interface CheckResultLike {
  developmentObservation?: {
    branch: string;
    commit: string;
    ciStatus: "success" | "failure" | "queued" | "unknown" | "missing";
    rateLimited: boolean;
  };
  candidate: ProductCandidateLike | null;
  release: ObservedReleaseLike | null;
  downgrade: boolean;
  noGo: string | null;
}

export interface ControllerLike {
  status(): Promise<{
    version: string;
    state: {
      channel: string;
      developmentBranch: string;
      autoUpdate: boolean;
      autoIntervalHours: 1 | 6 | 12 | 24;
      autoRestart: boolean;
      lastCheck: { at: string; result: string } | null;
      lastResult: { state: string; at: string; version: string | null } | null;
      activeSlot: string | null;
      previousSlot: string | null;
    };
    installationKind: string;
    activeSlot: string | null;
    pendingActivation: string | null;
    legacyLocalPrepareAuto: boolean;
  }>;
  setChannel(channel: "stable" | "preview" | "development", branch?: string): Promise<unknown>;
  setAuto(patch: {
    autoUpdate: boolean;
    autoIntervalHours?: 1 | 6 | 12 | 24;
    autoRestart?: boolean;
  }): Promise<{
    autoUpdate: boolean;
    autoIntervalHours: 1 | 6 | 12 | 24;
    autoRestart: boolean;
    channel: string;
    developmentBranch: string;
  }>;
  check(options?: { allowDowngrade?: boolean }): Promise<CheckResultLike>;
  stageRelease(release: ObservedReleaseLike, candidate: ProductCandidateLike): Promise<string>;
  stageDevelopment(options: { branch: string; sha?: string }): Promise<string>;
  installManaged(options: { fromDir?: string; commit?: string; entryFile?: string }): Promise<{
    slotId: string;
    active: string;
  }>;
  applyStaged(slotId: string): Promise<{ active: string; previous: string | null }>;
  rollback(): Promise<{ active: string }>;
  setPending(slotId: string | null): Promise<void>;
}

export interface AdoptBaseLike {
  version: string;
  commit: string;
  tag: string;
  channel: "stable" | "preview" | "development";
  os: string;
  arch: string;
  minimumRuntime: string;
  components: { cli: string; desktop: string; mcp: string; helper: string };
  stateSchema: { min: number; max: number };
}

export interface ParsedManifestLike {
  version: string;
  commit: string;
  tag: string;
  channel: string;
  os: string;
  arch: string;
  artifact: { filename: string; size: number; digest: string };
  components: Record<string, string>;
}

export interface ProductUpdateEngine {
  desktopStateDir(env: NodeJS.ProcessEnv): string;
  isResidentLive(stateDir: string): Promise<boolean>;
  launchDetached(options: {
    stateDir: string;
    env?: NodeJS.ProcessEnv;
    cliEntry?: string;
  }): Promise<{
    pid: number;
  }>;
  slotsDir(stateDir: string): string;
  SLOT_ENTRY_REL: string;
  activateSlot(
    stateDir: string,
    slotId: string,
  ): Promise<{ active: string; previous: string | null }>;
  adoptSlotDir(
    stateDir: string,
    base: AdoptBaseLike,
    payloadDir: string,
    slotId?: string,
  ): Promise<string>;
  stageArtifactSlot(stateDir: string, artifact: Uint8Array, manifest: unknown): Promise<string>;
  parseManifestBytes(bytes: Uint8Array): ParsedManifestLike;
  ProductController: new (deps: {
    stateDir: string;
    version: string;
    env?: NodeJS.ProcessEnv;
    transport?: unknown;
  }) => ControllerLike;
  createGitHubTransport(options?: { timeoutMs?: number }): unknown;
  isProductChannel(value: unknown): value is "stable" | "preview" | "development";
  npmUpdateGuidance(packageName: string, version: string): string[];
  MAX_MANIFEST_BYTES: number;
  ProductUpdateFault: new (code: string, message: string) => Error;
}

export async function loadProductUpdate(): Promise<ProductUpdateEngine | null> {
  try {
    const module = (await import(
      "@cynrath/ackit-desktop"
    )) as unknown as Partial<ProductUpdateEngine>;
    if (
      typeof module.desktopStateDir !== "function" ||
      typeof module.isResidentLive !== "function" ||
      typeof module.ProductController !== "function" ||
      typeof module.createGitHubTransport !== "function" ||
      typeof module.parseManifestBytes !== "function" ||
      typeof module.npmUpdateGuidance !== "function"
    ) {
      return null;
    }
    return module as ProductUpdateEngine;
  } catch {
    return null;
  }
}

export interface UpdateBase {
  json: boolean;
  quiet: boolean;
  debug: boolean;
}

export function emitJson(value: unknown): void {
  process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
}

export function emitLine(base: UpdateBase, line: string): void {
  if (!base.quiet) process.stdout.write(`${line}\n`);
}

/** Absolute paths and secrets never reach stdout: basenames only. */
export function safeName(p: string): string {
  return path.basename(p).slice(0, 128);
}

export const ENGINE_MISSING_CODE = "engine-unavailable";
export const ENGINE_MISSING_REASON =
  "The managed product-update engine is not installed in this checkout. " +
  "Status shown is local-only; install the optional ACKit Desktop package to manage product updates.";

export function controllerOf(
  engine: ProductUpdateEngine,
  dir: string,
  offline: boolean,
): ControllerLike {
  const version = getPackageIdentity().version;
  const transport = offline ? null : (engine.createGitHubTransport() as unknown);
  return new engine.ProductController({ stateDir: dir, version, env: process.env, transport });
}

export function stateDirOf(engine: ProductUpdateEngine | null): string | null {
  if (!engine) return null;
  try {
    return engine.desktopStateDir(process.env);
  } catch {
    return null;
  }
}
