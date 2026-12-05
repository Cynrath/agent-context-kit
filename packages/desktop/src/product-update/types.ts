/**
 * Shared product-update vocabulary (TASK-0128, ADR-0039).
 *
 * One vocabulary for the root CLI (`ackit update`), the Desktop resident,
 * and the web panel. No network, no process control, no paths here: pure
 * types plus narrow validation used by the resolver, verifier, and store.
 *
 * The retired local-prepare flow (`updateLocal` / `rollbackLocal`,
 * removed with the C# helpers in TASK-0141) kept its own vocabulary and
 * semantics; nothing here changed it.
 */

/** Product distribution channels (ADR-0039). Default is `stable`. */
export type ProductChannel = "stable" | "preview" | "development";

export const PRODUCT_CHANNELS: readonly ProductChannel[] = [
  "stable",
  "preview",
  "development",
] as const;

export function isProductChannel(value: unknown): value is ProductChannel {
  return value === "stable" || value === "preview" || value === "development";
}

/**
 * How this copy of ACKit is installed. `unknown` is explicit and fails
 * closed: commands that need a managed slot refuse with guidance instead
 * of guessing.
 */
export type InstallationKind =
  | "managed"
  | "source-checkout"
  | "npm-consumer"
  | "vscode"
  | "action"
  | "sdk"
  | "unknown";

export function isInstallationKind(value: unknown): value is InstallationKind {
  return (
    value === "managed" ||
    value === "source-checkout" ||
    value === "npm-consumer" ||
    value === "vscode" ||
    value === "action" ||
    value === "sdk" ||
    value === "unknown"
  );
}

/** A release candidate as observed from release metadata (no network here). */
export interface ProductCandidate {
  channel: ProductChannel;
  /** Package version, e.g. `0.5.6` or `0.6.0-beta.1`. */
  version: string;
  /** Exact release tag, e.g. `v0.5.6`. */
  tag: string;
  /** Exact immutable commit SHA (40 lowercase hex). */
  commit: string;
  draft: boolean;
  prerelease: boolean;
  os: string;
  arch: string;
}

/** Result of channel resolution: a verified-exact candidate or a NO-GO. */
export type ChannelResolution =
  | { readonly ok: true; readonly candidate: ProductCandidate; readonly downgrade: boolean }
  | { readonly ok: false; readonly code: string; readonly reason: string };

/** Verified product artifact manifest (schema version 1). */
export interface UpdateManifest {
  readonly schemaVersion: 1;
  readonly product: "agent-context-kit";
  readonly version: string;
  readonly commit: string;
  readonly tag: string;
  readonly channel: ProductChannel;
  readonly os: string;
  readonly arch: string;
  readonly minimumRuntime: string;
  readonly artifact: {
    readonly filename: string;
    readonly size: number;
    readonly digest: string;
  };
  readonly components: {
    readonly cli: string;
    readonly desktop: string;
    readonly mcp: string;
    readonly helper: string;
  };
  readonly stateSchema: { readonly min: number; readonly max: number };
}

/** Durable product-update state, schema version 1. */
export interface ProductUpdateState {
  readonly version: 1;
  readonly channel: ProductChannel;
  /** Development branch; meaningful only when channel is `development`. */
  readonly developmentBranch: string;
  readonly autoUpdate: boolean;
  /** Hours between automatic checks: 1 | 6 | 12 | 24. */
  readonly autoIntervalHours: 1 | 6 | 12 | 24;
  /** Restart automatically after staging when the scheduler applies. */
  readonly autoRestart: boolean;
  readonly lastCheck: { readonly at: string; readonly result: string } | null;
  readonly lastResult: {
    readonly state: string;
    readonly at: string;
    readonly version: string | null;
  } | null;
  /** Active managed slot id, when installed as a managed runtime. */
  readonly activeSlot: string | null;
  /** Previous-good managed slot id; the only rollback target. */
  readonly previousSlot: string | null;
}

export const PRODUCT_UPDATE_SCHEMA_VERSION = 1;

/** Machine-readable NO-GO / refusal from any product-update operation. */
export class ProductUpdateFault extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = "ProductUpdateFault";
    this.code = code;
  }
}
