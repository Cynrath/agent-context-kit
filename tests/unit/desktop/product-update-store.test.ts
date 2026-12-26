import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  appendProductJournal,
  defaultProductUpdateState,
  detectInstallationKind,
  loadProductUpdate,
  migrateProductUpdate,
  ProductUpdateFault,
  saveProductUpdate,
  updateProductPrefs,
} from "../../../packages/desktop/src/product-update/index.js";
import { autoUpdateEnabled, setAutoUpdate } from "../../../packages/desktop/src/update-state.js";

describe("product-update store (durable, versioned, legacy-safe)", () => {
  let dir = "";

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "ackit-prod-upd-"));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });

  it("starts from safe defaults: stable channel, manual, no slots", () => {
    const d = defaultProductUpdateState();
    expect(d.channel).toBe("stable");
    expect(d.autoUpdate).toBe(false);
    expect(d.autoIntervalHours).toBe(24);
    expect(d.autoRestart).toBe(false);
    expect(d.activeSlot).toBeNull();
    expect(d.previousSlot).toBeNull();
  });

  it("round-trips prefs atomically", async () => {
    expect(await loadProductUpdate(dir)).toBeNull();
    const saved = await updateProductPrefs(dir, { channel: "preview" });
    expect(saved.channel).toBe("preview");
    expect(await loadProductUpdate(dir)).toMatchObject({ channel: "preview" });
  });

  it("validates channel prefs and development branch rules", async () => {
    await expect(updateProductPrefs(dir, { channel: "nope" as never })).rejects.toThrow();
    await expect(
      updateProductPrefs(dir, { channel: "development", developmentBranch: "" }),
    ).rejects.toThrow(/branch/);
    await expect(updateProductPrefs(dir, { channel: "development" })).rejects.toThrow(/branch/);
    const dev = await updateProductPrefs(dir, {
      channel: "development",
      developmentBranch: "feat/unified-local-toolkit",
    });
    expect(dev.developmentBranch).toBe("feat/unified-local-toolkit");
    // Leaving development clears the branch field.
    const back = await updateProductPrefs(dir, { channel: "stable" });
    expect(back.developmentBranch).toBe("");
  });

  it("persists auto schedule (1/6/12/24h) and restart consent separately", async () => {
    const s = await updateProductPrefs(dir, {
      autoUpdate: true,
      autoIntervalHours: 6,
      autoRestart: false,
    });
    expect(s.autoUpdate).toBe(true);
    expect(s.autoIntervalHours).toBe(6);
    await expect(updateProductPrefs(dir, { autoIntervalHours: 5 as never })).rejects.toThrow();
  });

  it("never migrates the legacy local-prepare flag into remote consent", async () => {
    // Legacy local-prepare preference on: product updater must stay manual.
    await setAutoUpdate(dir, true);
    expect(await autoUpdateEnabled(dir)).toBe(true);
    // Nothing product-owned to migrate yet: null, not a converted consent.
    expect(await migrateProductUpdate(dir)).toBeNull();
    const fresh = await updateProductPrefs(dir, {});
    expect(fresh.autoUpdate).toBe(false);
    expect(fresh.channel).toBe("stable");
    // Legacy file untouched by the product store.
    expect(await autoUpdateEnabled(dir)).toBe(true);
  });

  it("refuses newer-than-build schemas instead of guessing", async () => {
    await writeFile(path.join(dir, "product-update.json"), JSON.stringify({ version: 99 }), {
      mode: 0o600,
    });
    await expect(migrateProductUpdate(dir)).rejects.toThrow(ProductUpdateFault);
  });

  it("refuses to persist invalid states", async () => {
    await expect(
      saveProductUpdate(dir, { ...defaultProductUpdateState(), channel: "x" as never }),
    ).rejects.toThrow(ProductUpdateFault);
  });

  it("journals transitions without failing the operation", async () => {
    await appendProductJournal(dir, {
      op: "check",
      result: "no-stable-artifact",
      detail: "fixture",
    });
    const saved = await updateProductPrefs(dir, { channel: "stable" });
    expect(saved.channel).toBe("stable");
  });
});

describe("product-update installation detection (explicit, fail-closed)", () => {
  let dir = "";

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "ackit-prod-kind-"));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });

  it("reports unknown instead of guessing", async () => {
    await expect(detectInstallationKind({ stateDir: dir, env: {} })).resolves.toBe("unknown");
  });

  it("honors the explicit kind override and rejects unknown kinds", async () => {
    await expect(
      detectInstallationKind({ stateDir: dir, env: { ACKIT_UPDATE_KIND: "managed" } }),
    ).resolves.toBe("managed");
    await expect(
      detectInstallationKind({ stateDir: dir, env: { ACKIT_UPDATE_KIND: "bogus" } }),
    ).rejects.toThrow(ProductUpdateFault);
  });
});
