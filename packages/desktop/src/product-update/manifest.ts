/**
 * Product manifest production and parsing (TASK-0129).
 *
 * `produceManifest` builds a v1 manifest from explicit, caller-supplied
 * build identity (CI dry-run or release tooling): nothing is guessed from
 * the network, the commit is never inferred, and the result always passes
 * through `validateManifest`. `parseManifestBytes` bounds and validates
 * offline or downloaded manifest bytes for the import path.
 */

import type { ProductChannel, UpdateManifest } from "./types.js";
import { isProductChannel, ProductUpdateFault } from "./types.js";
import { MAX_MANIFEST_BYTES, validateManifest } from "./verify.js";

export interface ManifestInputs {
  version: string;
  commit: string;
  tag: string;
  channel: ProductChannel;
  os: string;
  arch: string;
  minimumRuntime: string;
  artifactFilename: string;
  artifactSize: number;
  artifactDigest: string;
  components: { cli: string; desktop: string; mcp: string; helper: string };
  stateSchema: { min: number; max: number };
}

/** Build a v1 manifest from explicit inputs; throws when invalid. */
export function produceManifest(inputs: ManifestInputs): UpdateManifest {
  if (!isProductChannel(inputs.channel)) {
    throw new ProductUpdateFault("manifest-channel", "Manifest channel is invalid");
  }
  return validateManifest({
    schemaVersion: 1,
    product: "agent-context-kit",
    version: inputs.version,
    commit: inputs.commit,
    tag: inputs.tag,
    channel: inputs.channel,
    os: inputs.os,
    arch: inputs.arch,
    minimumRuntime: inputs.minimumRuntime,
    artifact: {
      filename: inputs.artifactFilename,
      size: inputs.artifactSize,
      digest: inputs.artifactDigest,
    },
    components: { ...inputs.components },
    stateSchema: { ...inputs.stateSchema },
  });
}

/** Parse bounded manifest bytes (offline import or verified download). */
export function parseManifestBytes(bytes: Uint8Array): UpdateManifest {
  if (bytes.length === 0 || bytes.length > MAX_MANIFEST_BYTES) {
    throw new ProductUpdateFault(
      "manifest-size",
      "Manifest bytes are empty or over the size bound",
    );
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(bytes).toString("utf8"));
  } catch {
    throw new ProductUpdateFault("manifest-json", "Manifest bytes are not valid JSON");
  }
  return validateManifest(parsed);
}
