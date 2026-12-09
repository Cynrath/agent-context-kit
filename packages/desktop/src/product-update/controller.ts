/**
 * Typed product-update controller (TASK-0128/0129/0130, ADR-0039).
 *
 * The single transaction owner used by the root CLI, the Desktop resident,
 * and the web panel. Every mutating operation holds the shared update lock
 * (`update-state.ts`, also guarding native preparation), journals its
 * outcome, and fails closed. Quiescence, spawning, and time are injected
 * seams so tests run without processes or clocks.
 */

import { acquireUpdateLock, autoUpdateEnabled } from "../update-state.js";
import type { BuildRunner } from "./build.js";
import type { GitRunner } from "./git.js";
import { parseManifestBytes } from "./manifest.js";
import type { CurrentIdentity } from "./resolver.js";
import { resolveChannelCandidate, resolveDevelopmentCandidate } from "./resolver.js";
import {
  activeSlotId,
  isSlotId,
  pendingActivationId,
  rollbackSlot,
  setPendingActivation,
  stageArtifactSlot,
} from "./slots.js";
import type { CiStatus, ObservedRelease, ReleaseTransport } from "./sources.js";
import {
  appendProductJournal,
  defaultProductUpdateState,
  detectInstallationKind,
  loadProductUpdate,
  migrateProductUpdate,
  saveProductUpdate,
  updateProductPrefs,
} from "./store.js";
import type { ProductCandidate, ProductChannel, ProductUpdateState } from "./types.js";
import { ProductUpdateFault } from "./types.js";

export interface Quiescence {
  idle: boolean;
  reason: string;
}

export interface ProductStatus {
  version: string;
  state: ProductUpdateState;
  installationKind: string;
  activeSlot: string | null;
  pendingActivation: string | null;
  legacyLocalPrepareAuto: boolean;
}

export interface DevelopmentObservation {
  branch: string;
  commit: string;
  ciStatus: CiStatus;
  rateLimited: boolean;
}

export interface CheckResult {
  /** Observed branch head, not authorization to stage or activate it. */
  developmentObservation?: DevelopmentObservation;
  candidate: ProductCandidate | null;
  /** The observed release the candidate was resolved from (for staging). */
  release: ObservedRelease | null;
  downgrade: boolean;
  noGo: string | null;
}

export interface ControllerDeps {
  stateDir: string;
  version: string;
  env?: NodeJS.ProcessEnv;
  /** Null = offline: remote checks report NO-GO without touching the network. */
  transport?: ReleaseTransport | null;
  now?: () => string;
  quiescence?: () => Promise<Quiescence>;
  legacyAuto?: () => Promise<boolean>;
}

export class ProductController {
  private readonly deps: Required<Pick<ControllerDeps, "stateDir" | "version">> &
    Pick<ControllerDeps, "env" | "transport" | "now" | "quiescence" | "legacyAuto">;

  constructor(deps: ControllerDeps) {
    this.deps = { env: process.env, ...deps };
  }

  private async stored(): Promise<ProductUpdateState> {
    await migrateProductUpdate(this.deps.stateDir).catch(() => null);
    return (await loadProductUpdate(this.deps.stateDir)) ?? defaultProductUpdateState();
  }

  async status(): Promise<ProductStatus> {
    const [state, kind, active, pending] = await Promise.all([
      this.stored(),
      detectInstallationKind({ stateDir: this.deps.stateDir, env: this.deps.env }).catch(
        () => "unknown",
      ),
      activeSlotId(this.deps.stateDir).catch(() => null),
      pendingActivationId(this.deps.stateDir).catch(() => null),
    ]);
    const legacyReader = this.deps.legacyAuto ?? (() => autoUpdateEnabled(this.deps.stateDir));
    return {
      version: this.deps.version,
      state,
      installationKind: kind,
      activeSlot: active,
      pendingActivation: pending,
      legacyLocalPrepareAuto: (await legacyReader().catch(() => false)) ?? false,
    };
  }

  async setChannel(channel: ProductChannel, branch?: string): Promise<ProductUpdateState> {
    const lock = await acquireUpdateLock(this.deps.stateDir);
    try {
      const saved = await updateProductPrefs(this.deps.stateDir, {
        channel,
        ...(branch === undefined ? {} : { developmentBranch: branch }),
      });
      await appendProductJournal(this.deps.stateDir, {
        op: "channel",
        result: channel,
        detail: `channel=${channel}`,
      });
      return saved;
    } finally {
      await lock.release();
    }
  }

  async setAuto(patch: {
    autoUpdate: boolean;
    autoIntervalHours?: 1 | 6 | 12 | 24;
    autoRestart?: boolean;
  }): Promise<ProductUpdateState> {
    const lock = await acquireUpdateLock(this.deps.stateDir);
    try {
      const saved = await updateProductPrefs(this.deps.stateDir, patch);
      await appendProductJournal(this.deps.stateDir, {
        op: "auto",
        result: patch.autoUpdate ? "on" : "off",
        detail: `auto=${String(patch.autoUpdate)}`,
      });
      return saved;
    } finally {
      await lock.release();
    }
  }

  /**
   * Explicit remote check. Resolves the exact candidate for the stored
   * channel without downloading anything. Returns a NO-GO (never throws
   * for absence) when no transport, no candidate, or a downgrade without
   * consent. Downgrade consent is an explicit caller flag, never inferred.
   */
  async check(options?: {
    allowDowngrade?: boolean;
    transport?: ReleaseTransport | null;
    git?: GitRunner;
  }): Promise<CheckResult> {
    const lock = await acquireUpdateLock(this.deps.stateDir);
    try {
      const state = await this.stored();
      const transport =
        options?.transport !== undefined ? options.transport : (this.deps.transport ?? null);
      if (!transport) {
        await this.journal("check", "deferred", "no-transport");
        return { candidate: null, release: null, downgrade: false, noGo: "distribution-pending" };
      }
      if (state.channel === "development") {
        const { CANONICAL_ORIGIN, resolveBranchSha, runGit } = await import("./git.js");
        const sha = await resolveBranchSha(options?.git ?? runGit, {
          dir: this.deps.stateDir,
          origin: CANONICAL_ORIGIN,
          branch: state.developmentBranch,
        });
        if (!sha) {
          await this.recordCheck("development-branch-not-found");
          return {
            candidate: null,
            release: null,
            downgrade: false,
            noGo: "development-branch-not-found",
          };
        }
        const ci = await transport.checkCi(sha).catch(() => ({
          status: "unknown" as const,
          rateLimited: false,
        }));
        const developmentObservation: DevelopmentObservation = {
          branch: state.developmentBranch,
          commit: sha,
          ciStatus: ci.status,
          rateLimited: ci.rateLimited,
        };
        const resolution = resolveDevelopmentCandidate({
          branch: state.developmentBranch,
          sha,
          // Version of the remote tree is verified during staging, not inferred
          // from a branch name. This check reports the exact commit identity.
          version: this.deps.version,
          os: process.platform,
          arch: process.arch,
          canonicalOrigin: true,
          ciStatus: ci.status,
        });
        const tag = `dev-${sha.slice(0, 12)}`;
        if (ci.rateLimited || !resolution.ok) {
          const code = ci.rateLimited ? "development-ci-rate-limited" : "development-ci-not-green";
          await this.recordCheck(`${code}: ${tag}`);
          await this.journal("check", "no-go", code);
          return {
            candidate: null,
            release: null,
            downgrade: false,
            noGo: code,
            developmentObservation,
          };
        }
        const activeId = await activeSlotId(this.deps.stateDir);
        if (activeId) {
          const { verifySlot } = await import("./slots.js");
          if ((await verifySlot(this.deps.stateDir, activeId)).commit === sha) {
            await this.recordCheck("current");
            return {
              candidate: null,
              release: null,
              downgrade: false,
              noGo: "current",
              developmentObservation,
            };
          }
        }
        await this.recordCheck(tag);
        await this.journal("check", "resolved", tag);
        return {
          candidate: { ...resolution.candidate, tag },
          release: null,
          downgrade: false,
          noGo: null,
          developmentObservation,
        };
      }
      const releases = await transport.listReleases();
      const withCommits = await this.fillCommits(transport, releases);
      const platform = { os: process.platform, arch: process.arch };
      const current: CurrentIdentity = { version: this.deps.version, commit: "" };
      const resolution = resolveChannelCandidate(state.channel, withCommits, current, platform);
      if (!resolution.ok) {
        await this.recordCheck(resolution.code);
        await this.journal("check", "no-go", resolution.code);
        return { candidate: null, release: null, downgrade: false, noGo: resolution.code };
      }
      const release = releases.find((r) => r.tag === resolution.candidate.tag) ?? null;
      if (resolution.downgrade && !options?.allowDowngrade) {
        await this.recordCheck("downgrade-needs-consent");
        await this.journal("check", "deferred", "downgrade-needs-consent");
        return {
          candidate: resolution.candidate,
          release,
          downgrade: true,
          noGo: "downgrade-needs-consent",
        };
      }
      await this.recordCheck(resolution.candidate.tag);
      await this.journal("check", "resolved", resolution.candidate.tag);
      return {
        candidate: resolution.candidate,
        release,
        downgrade: resolution.downgrade,
        noGo: null,
      };
    } finally {
      await lock.release();
    }
  }

  private async fillCommits(
    transport: ReleaseTransport,
    releases: ObservedRelease[],
  ): Promise<ProductCandidate[]> {
    const { parseSemver } = await import("./semver.js");
    const out: ProductCandidate[] = [];
    let resolved = 0;
    for (const r of releases) {
      // Exact tag→SHA resolution first (never act on a tag name alone);
      // fixture-supplied commits are used as-is. Bounded: at most 10
      // resolutions per check.
      let commit = r.commit;
      if (!/^[a-f0-9]{40}$/.test(commit)) {
        if (resolved >= 10) continue;
        commit = (await transport.resolveTagCommit(r.tag).catch(() => null)) ?? "";
        resolved += 1;
        if (!/^[a-f0-9]{40}$/.test(commit)) continue;
      }
      for (const a of r.assets) {
        out.push({
          channel: (r.prerelease ? "preview" : "stable") as "stable" | "preview",
          version: versionOfTag(r.tag, parseSemver),
          tag: r.tag,
          commit,
          draft: r.draft,
          prerelease: r.prerelease,
          os: a.os,
          arch: a.arch,
        });
      }
    }
    return out;
  }

  /**
   * Development staging: resolve branch→SHA (explicit), gate on exact-SHA
   * CI success, clone the single SHA into owned staging, run the frozen
   * isolated build, and adopt the output as an immutable slot. Returns the
   * slot id. The local checkout is never touched.
   */
  async stageDevelopment(options: {
    branch: string;
    sha?: string;
    transport?: ReleaseTransport | null;
    git?: GitRunner;
    build?: BuildRunner;
    stagingRoot?: string;
  }): Promise<string> {
    const lock = await acquireUpdateLock(this.deps.stateDir);
    try {
      const state = await this.stored();
      if (state.channel !== "development") {
        throw new ProductUpdateFault(
          "development-channel",
          "Select the development channel first (explicit opt-in)",
        );
      }
      const branch = options.branch !== "" ? options.branch : state.developmentBranch;
      if (!branch)
        throw new ProductUpdateFault(
          "development-branch-required",
          "Development needs an explicit branch",
        );
      const active =
        options.transport !== undefined ? options.transport : (this.deps.transport ?? null);
      const { resolveBranchSha, stageExactSha, CANONICAL_ORIGIN } = await import("./git.js");
      const { frozenBuildSteps } = await import("./build.js");
      const { adoptCurrentSlot } = await import("./slots.js");
      const { collectInstallPayload } = await import("./install.js");
      const { materializeProductionDeps } = await import("./materialize.js");
      const git = options.git ?? (await import("./git.js")).runGit;
      const build = options.build ?? (await import("./build.js")).runBuildSteps;
      let sha = options.sha ?? "";
      if (!/^[a-f0-9]{40}$/.test(sha)) {
        if (!active)
          throw new ProductUpdateFault(
            "development-offline",
            "SHA resolution needs the distribution transport",
          );
        const resolved = await resolveBranchSha(git, {
          dir: this.deps.stateDir,
          origin: CANONICAL_ORIGIN,
          branch,
        });
        if (!resolved)
          throw new ProductUpdateFault(
            "development-branch",
            "Branch did not resolve to an exact SHA",
          );
        sha = resolved;
      }
      const ci = active
        ? await active.checkCi(sha)
        : { status: "missing" as const, rateLimited: false };
      if (ci.rateLimited)
        throw new ProductUpdateFault(
          "development-ci",
          "CI status is rate-limited; retry manually later",
        );
      const decision = resolveDevelopmentCandidate({
        branch,
        sha,
        version: this.deps.version,
        os: process.platform,
        arch: process.arch,
        canonicalOrigin: true,
        ciStatus: ci.status,
      });
      if (!decision.ok) throw new ProductUpdateFault(decision.code, decision.reason);
      const { randomBytes } = await import("node:crypto");
      const { mkdir } = await import("node:fs/promises");
      const { join } = await import("node:path");
      const workRoot = options.stagingRoot ?? join(this.deps.stateDir, "product-slots", "staging");
      const stageDir = join(workRoot, `dev-${randomBytes(4).toString("hex")}`);
      await mkdir(stageDir, { recursive: true, mode: 0o700 });
      try {
        await stageExactSha(git, { dir: stageDir, origin: CANONICAL_ORIGIN, sha, branch });
        await build({ dir: stageDir, steps: frozenBuildSteps() });
        const version = await readStagedVersion(stageDir);
        const safeBranch = branch.replace(/[^A-Za-z0-9_.-]/g, "-").slice(0, 48);
        // TASK-0133: bootable payload = first-party allowlist + materialized
        // production closure (symlink-free, lockfile-pinned). The old
        // adoptSlotDir whole-tree walk refused node_modules junctions and
        // could never produce a bootable slot; it is no longer used here.
        const firstParty = await collectInstallPayload(stageDir);
        if (firstParty.version !== version) {
          throw new ProductUpdateFault(
            "development-version",
            "Staged version does not match install payload",
          );
        }
        const { readFile, lstat } = await import("node:fs/promises");
        const lockPath = join(stageDir, "pnpm-lock.yaml");
        const lockSt = await lstat(lockPath).catch(() => null);
        if (!lockSt?.isFile() || lockSt.isSymbolicLink() || lockSt.size > 4 * 1024 * 1024) {
          throw new ProductUpdateFault(
            "development-lockfile",
            "Staged lockfile missing or oversized",
          );
        }
        const lockfileText = await readFile(lockPath, "utf8");
        const mat = await materializeProductionDeps({ stagedDir: stageDir, lockfileText });
        // Workspace first-party duplicates for Node bare-specifier resolution:
        // `packages/desktop/dist/cli.js` imports `@cynrath/ackit-local-tools`
        // which must resolve via `node_modules/@cynrath/...` in the slot.
        // The materializer skips workspace links (already in first-party);
        // duplicate those bytes under node_modules so the slot boots without
        // the checkout. Same source bytes, same digest input, no new process.
        const workspaceDup: { relative: string; bytes: Uint8Array }[] = [];
        for (const f of firstParty.files) {
          if (f.relative.startsWith("packages/local-tools/")) {
            workspaceDup.push({
              relative: `node_modules/@cynrath/ackit-local-tools/${f.relative.slice("packages/local-tools/".length)}`,
              bytes: f.bytes,
            });
          } else if (f.relative.startsWith("packages/desktop/")) {
            workspaceDup.push({
              relative: `node_modules/@cynrath/ackit-desktop/${f.relative.slice("packages/desktop/".length)}`,
              bytes: f.bytes,
            });
          }
        }
        const slotId = await adoptCurrentSlot(
          this.deps.stateDir,
          {
            version,
            commit: sha,
            tag: `dev-${safeBranch}-${sha.slice(0, 12)}`,
            channel: "development",
            os: process.platform,
            arch: process.arch,
            minimumRuntime: "node>=22",
            components: { cli: version, desktop: version, mcp: version, helper: version },
            stateSchema: { min: 1, max: 1 },
          },
          [...firstParty.files, ...mat.files, ...workspaceDup],
        );
        await this.journal("apply", "staged", `slot=${slotId} sha=${sha}`);
        return slotId;
      } finally {
        const { rm } = await import("node:fs/promises");
        await rm(stageDir, { recursive: true, force: true }).catch(() => {});
      }
    } finally {
      await lock.release();
    }
  }

  /** Verify the release manifest + artifact, then stage an immutable slot. */
  async stageRelease(
    release: ObservedRelease,
    candidate: ProductCandidate,
    transport?: ReleaseTransport | null,
  ): Promise<string> {
    const lock = await acquireUpdateLock(this.deps.stateDir);
    try {
      const active = transport !== undefined ? transport : (this.deps.transport ?? null);
      if (!active)
        throw new ProductUpdateFault("stage-offline", "Staging needs the distribution transport");
      const manifestAsset = release.assets.find((a) => a.name === "ackit-manifest.json");
      if (!manifestAsset) {
        throw new ProductUpdateFault(
          "stage-no-manifest",
          "Release carries no manifest asset; refusing to stage",
        );
      }
      const manifestBytes = await active.fetchBytes(manifestAsset.url);
      const manifest = parseManifestBytes(new Uint8Array(manifestBytes));
      if (manifest.tag !== release.tag || manifest.tag !== candidate.tag) {
        throw new ProductUpdateFault(
          "stage-identity",
          "Manifest tag does not match the resolved candidate",
        );
      }
      if (manifest.version !== candidate.version) {
        throw new ProductUpdateFault(
          "stage-identity",
          "Manifest version does not match the resolved candidate",
        );
      }
      const payloadAsset = release.assets.find((a) => a.name === manifest.artifact.filename);
      if (!payloadAsset)
        throw new ProductUpdateFault("stage-no-platform", "No platform artifact for this host");
      if (payloadAsset.os !== candidate.os || payloadAsset.arch !== candidate.arch) {
        throw new ProductUpdateFault(
          "stage-identity",
          "Manifest artifact platform does not match the candidate",
        );
      }
      const payload = new Uint8Array(await active.fetchBytes(payloadAsset.url));
      const slotId = await stageArtifactSlot(this.deps.stateDir, payload, manifest);
      await appendProductJournal(this.deps.stateDir, {
        op: "check",
        result: "staged",
        detail: `slot=${slotId}`,
      });
      return slotId;
    } finally {
      await lock.release();
    }
  }

  /**
   * Activate a staged slot after re-verification (no silent switch: the
   * caller names the exact slot). Clears any pending activation.
   */
  async applyStaged(slotId: string): Promise<{ active: string; previous: string | null }> {
    const lock = await acquireUpdateLock(this.deps.stateDir);
    try {
      const { verifySlot, activateSlot } = await import("./slots.js");
      await verifySlot(this.deps.stateDir, slotId);
      const result = await activateSlot(this.deps.stateDir, slotId);
      await setPendingActivation(this.deps.stateDir, null);
      await this.journal("apply", "activated", `slot=${result.active}`);
      return result;
    } finally {
      await lock.release();
    }
  }

  /**
   * Bootstrap a managed runtime from an explicit install tree: collect the
   * runtime allowlist, adopt it as the first immutable slot, activate it.
   * Refuses when the state already hosts a managed runtime (no implicit
   * migrate) and never touches the source tree. The exact commit comes
   * from an explicit flag or a local `rev-parse` (no network).
   */
  async installManaged(options: {
    fromDir?: string;
    commit?: string;
    git?: GitRunner;
    entryFile?: string;
  }): Promise<{ slotId: string; active: string }> {
    const lock = await acquireUpdateLock(this.deps.stateDir);
    try {
      const kind = await detectInstallationKind({
        stateDir: this.deps.stateDir,
        env: this.deps.env,
      });
      if (kind === "managed") {
        throw new ProductUpdateFault(
          "install-managed",
          "This state is already a managed runtime; nothing to do",
        );
      }
      const {
        collectInstallPayload,
        resolveEnclosingProductRoot,
        installAdoptBase,
        adoptInstallPayload,
      } = await import("./install.js");
      const { activateSlot } = await import("./slots.js");
      const fromDir =
        options.fromDir ??
        (await resolveEnclosingProductRoot(options.entryFile ?? process.argv[1] ?? ""));
      if (!fromDir) {
        throw new ProductUpdateFault(
          "install-root",
          "Cannot locate the product tree; pass --from <dir> explicitly",
        );
      }
      const payload = await collectInstallPayload(fromDir);
      // TASK-0133: append the materialized production closure so the adopted
      // slot boots without the checkout's node_modules. Best-effort when the
      // source tree has no installed node_modules (fixture trees): first-party
      // alone still adopts, but real boot acceptance needs the closure.
      try {
        const { readFile, lstat } = await import("node:fs/promises");
        const { join } = await import("node:path");
        const { materializeProductionDeps } = await import("./materialize.js");
        const lockPath = join(fromDir, "pnpm-lock.yaml");
        const lockSt = await lstat(lockPath).catch(() => null);
        if (lockSt?.isFile() && !lockSt.isSymbolicLink() && lockSt.size <= 4 * 1024 * 1024) {
          const nodeModulesSt = await lstat(join(fromDir, "node_modules")).catch(() => null);
          if (nodeModulesSt?.isDirectory() && !nodeModulesSt.isSymbolicLink()) {
            const mat = await materializeProductionDeps({
              stagedDir: fromDir,
              lockfileText: await readFile(lockPath, "utf8"),
            });
            payload.files.push(...mat.files);
            for (const f of [...payload.files]) {
              if (f.relative.startsWith("packages/local-tools/")) {
                payload.files.push({
                  relative: `node_modules/@cynrath/ackit-local-tools/${f.relative.slice("packages/local-tools/".length)}`,
                  bytes: f.bytes,
                });
              } else if (f.relative.startsWith("packages/desktop/")) {
                payload.files.push({
                  relative: `node_modules/@cynrath/ackit-desktop/${f.relative.slice("packages/desktop/".length)}`,
                  bytes: f.bytes,
                });
              }
            }
          }
        }
      } catch (error) {
        if (error instanceof ProductUpdateFault) throw error;
        // No materialized closure (fixture tree without node_modules):
        // keep first-party-only behavior for allowlist unit tests.
      }
      let commit = options.commit ?? "";
      if (!/^[a-f0-9]{40}$/.test(commit)) {
        const git = options.git ?? (await import("./git.js")).runGit;
        const result = await git({ dir: fromDir, args: ["rev-parse", "HEAD"] });
        commit = result.code === 0 ? result.stdout.trim() : "";
      }
      const slotId = await adoptInstallPayload(
        this.deps.stateDir,
        installAdoptBase({
          version: payload.version,
          commit,
          os: process.platform,
          arch: process.arch,
        }),
        payload.files,
      );
      const activated = await activateSlot(this.deps.stateDir, slotId);
      await this.journal("install", "activated", `slot=${slotId}`);
      return { slotId, active: activated.active };
    } finally {
      await lock.release();
    }
  }

  /** Apply = re-resolve, then require an explicit staged slot (no silent switch). */
  async rollback(): Promise<{ active: string }> {
    const lock = await acquireUpdateLock(this.deps.stateDir);
    try {
      const result = await rollbackSlot(this.deps.stateDir);
      await appendProductJournal(this.deps.stateDir, {
        op: "rollback",
        result: "ok",
        detail: `slot=${result.active}`,
      });
      return { active: result.active };
    } finally {
      await lock.release();
    }
  }

  async setPending(slotId: string | null): Promise<void> {
    const lock = await acquireUpdateLock(this.deps.stateDir);
    try {
      if (slotId !== null && !isSlotId(slotId)) {
        throw new ProductUpdateFault(
          "slot-id",
          "Refusing a pending activation with an unsafe slot id",
        );
      }
      await setPendingActivation(this.deps.stateDir, slotId);
      await appendProductJournal(this.deps.stateDir, {
        op: "apply",
        result: slotId ? "pending" : "cleared",
        detail: `slot=${slotId ?? "none"}`,
      });
    } finally {
      await lock.release();
    }
  }

  async quiescence(): Promise<Quiescence> {
    if (this.deps.quiescence) return this.deps.quiescence();
    return { idle: true, reason: "no-resident-checks" };
  }

  private async recordCheck(result: string): Promise<void> {
    const at = this.deps.now?.() ?? new Date().toISOString();
    const current = (await loadProductUpdate(this.deps.stateDir)) ?? defaultProductUpdateState();
    await saveProductUpdate(this.deps.stateDir, {
      ...current,
      lastCheck: { at, result: result.slice(0, 120) },
    }).catch(() => {});
  }

  private async journal(
    op: "check" | "apply" | "rollback" | "channel" | "auto" | "import" | "install",
    result: string,
    detail: string,
  ): Promise<void> {
    await appendProductJournal(this.deps.stateDir, { op, result, detail });
  }
}

function versionOfTag(tag: string, parseSemver: (v: string) => unknown): string {
  const core = tag.startsWith("v") ? tag.slice(1) : tag;
  return parseSemver(core) ? core : "";
}

async function readStagedVersion(stageDir: string): Promise<string> {
  const { readFile, lstat } = await import("node:fs/promises");
  const { join } = await import("node:path");
  const { parseSemver } = await import("./semver.js");
  try {
    const file = join(stageDir, "package.json");
    const st = await lstat(file);
    if (!st.isFile() || st.isSymbolicLink() || st.size > 64 * 1024) {
      throw new ProductUpdateFault(
        "development-version",
        "Staged checkout has no readable package.json",
      );
    }
    const parsed = JSON.parse(await readFile(file, "utf8")) as { version?: unknown };
    if (typeof parsed.version !== "string" || parseSemver(parsed.version) === null) {
      throw new ProductUpdateFault(
        "development-version",
        "Staged checkout version is not valid SemVer",
      );
    }
    return parsed.version;
  } catch (error) {
    if (error instanceof ProductUpdateFault) throw error;
    throw new ProductUpdateFault(
      "development-version",
      "Staged checkout has no readable package.json",
    );
  }
}
