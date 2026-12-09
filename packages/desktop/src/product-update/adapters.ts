/**
 * Installation-kind adapters (TASK-0129, ADR-0039).
 *
 * Every flow returns a typed plan or an explanatory refusal — the updater
 * never overwrites foreign state:
 * - managed: create or adopt slots (real operations on owned state);
 * - source-checkout: refuse to touch the dev tree; offer owned-clone staging;
 * - npm-consumer: package-manager guidance text (never executed here);
 * - vscode/action/sdk: native-mechanism explanations (Marketplace, pinned
 *   tag/SHA, package manager).
 */

import type { InstallationKind } from "./types.js";
import { ProductUpdateFault } from "./types.js";

export interface InstallPlan {
  kind: InstallationKind;
  steps: string[];
  warnings: string[];
}

function fail(code: string, message: string): never {
  throw new ProductUpdateFault(code, message);
}

/**
 * Plan the first managed-runtime bootstrap for an ambiguous installation.
 * `adoptPayload` stages the running install as the baseline slot
 * (TASK-0130 wires the file enumeration); unknown kinds refuse safely.
 */
export function planManagedBootstrap(kind: InstallationKind): InstallPlan {
  switch (kind) {
    case "managed":
      return {
        kind,
        steps: [
          "Inventory owned slots",
          "Adopt the running install as the baseline slot",
          "Set the active pointer",
        ],
        warnings: [],
      };
    case "source-checkout":
      fail(
        "install-source-checkout",
        "This is a developer source checkout and stays owned by the developer: the updater never overwrites, resets, or cleans it. Migrate explicitly to a managed runtime to let the updater own an installation.",
      );
      break;
    case "npm-consumer":
      return {
        kind,
        steps: [
          "Update through the native package manager (npm or pnpm), or migrate explicitly to a managed runtime",
        ],
        warnings: ["The updater never overwrites global or project-local packages by itself"],
      };
    case "vscode":
      return {
        kind,
        steps: ["Update the extension through VS Code or the Marketplace (native mechanism)"],
        warnings: [],
      };
    case "action":
      return {
        kind,
        steps: ["Pin the GitHub Action to a released tag or commit SHA in the consumer workflow"],
        warnings: ["The updater never commits to consumer repositories"],
      };
    case "sdk":
      return {
        kind,
        steps: ["Update the SDK through the consumer package manager"],
        warnings: [],
      };
    case "unknown":
      fail(
        "install-kind-unknown",
        "Installation kind is unknown: refusing to guess. Set ACKIT_UPDATE_KIND explicitly or migrate to a managed runtime.",
      );
      break;
    default:
      fail("install-kind-invalid", "Unknown installation kind");
  }
}

/** Native package-manager guidance for npm/pnpm consumers (text, not executed). */
export function npmUpdateGuidance(packageName: string, version: string): string[] {
  if (!/^@cynrath\/agent-context-kit$/.test(packageName)) {
    fail("install-package", "Refusing guidance for an unexpected package identity");
  }
  if (!/^[0-9]+\.[0-9]+\.[0-9]+(?:-[0-9A-Za-z.-]+)?$/.test(version)) {
    fail("install-version", "Refusing guidance for an invalid version");
  }
  return [
    `npm install --global ${packageName}@${version}`,
    `npx --yes ${packageName}@${version} --version`,
  ];
}
