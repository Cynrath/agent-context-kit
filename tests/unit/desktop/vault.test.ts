import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  deleteSealed,
  hasSealed,
  loadSealed,
  saveSealed,
} from "../../../packages/desktop/src/vault.js";

describe("ackit desktop sealed vault (DPAPI, no plaintext fallback)", () => {
  let dir = "";

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "ackit-vault-"));
  });

  afterEach(async () => {
    // Retry-tolerant cleanup (convention in lifecycle/controller tests):
    // DPAPI child processes can still hold/flush files briefly after a
    // test ends, and Windows rm then fails ENOTEMPTY without retries.
    await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });

  it.runIf(process.platform === "win32")(
    "round-trips a sealed blob in isolated state",
    async () => {
      try {
        await saveSealed("probe", Buffer.from("probe", "utf8"), process.env, dir);
        await deleteSealed("probe", process.env, dir).catch(() => {});
      } catch (error) {
        // GH Windows runners may run without a loaded user profile, so
        // ProtectedData (CurrentUser scope) fails: assert fail-closed and
        // skip the round-trip (product never falls back to plaintext).
        expect(String(error instanceof Error ? error.message : error)).toMatch(
          /DPAPI|unavailable/i,
        );
        return;
      }
      const secret = Buffer.from("fixture-permission-scope:read-only", "utf8");
      expect(await saveSealed("permissions", secret, process.env, dir)).toBe(true);
      expect(await hasSealed("permissions", process.env, dir)).toBe(true);
      const loaded = await loadSealed("permissions", process.env, dir);
      expect(loaded?.toString("utf8")).toBe("fixture-permission-scope:read-only");
      expect(secret.toString("utf8")).toBe("fixture-permission-scope:read-only");
      expect(await deleteSealed("permissions", process.env, dir)).toBe(true);
      expect(await loadSealed("permissions", process.env, dir)).toBeNull();
      expect(await hasSealed("permissions", process.env, dir)).toBe(false);
    },
  );

  it.runIf(process.platform === "win32")("rejects tampered vaults and invalid names", async () => {
    try {
      await saveSealed("probe", Buffer.from("probe", "utf8"), process.env, dir);
      await deleteSealed("probe", process.env, dir).catch(() => {});
    } catch (error) {
      expect(String(error instanceof Error ? error.message : error)).toMatch(/DPAPI|unavailable/i);
      return;
    }
    await saveSealed("settings", Buffer.from("{}", "utf8"), process.env, dir);
    const { appendFile } = await import("node:fs/promises");
    await appendFile(path.join(dir, "settings.dpapi"), Buffer.from([0x41]));
    await expect(loadSealed("settings", process.env, dir)).rejects.toThrow();
    await expect(saveSealed("../escape", Buffer.from("x"), process.env, dir)).rejects.toThrow();
    await expect(saveSealed("empty", Buffer.alloc(0), process.env, dir)).rejects.toThrow();
    await expect(saveSealed("huge", Buffer.alloc(16385), process.env, dir)).rejects.toThrow();
  });

  it.runIf(process.platform !== "win32")("never substitutes plaintext off Windows", async () => {
    await expect(saveSealed("permissions", Buffer.from("x"), process.env, dir)).rejects.toThrow(
      /unavailable/i,
    );
    expect(await loadSealed("permissions", process.env, dir)).toBeNull();
    await expect(deleteSealed("permissions", process.env, dir)).rejects.toThrow(/unavailable/i);
    expect(await hasSealed("permissions", process.env, dir)).toBe(false);
  });
});
