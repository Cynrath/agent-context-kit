import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  loadCustomSound,
  normalizeWave,
  parseSoundUrl,
  publicSoundAddress,
  saveCustomSound,
} from "../../../packages/desktop/src/approval-sound.js";

function fixture(): Buffer {
  const wave = Buffer.alloc(44 + 1600);
  wave.write("RIFF", 0);
  wave.writeUInt32LE(wave.length - 8, 4);
  wave.write("WAVEfmt ", 8);
  wave.writeUInt32LE(16, 16);
  wave.writeUInt16LE(1, 20);
  wave.writeUInt16LE(1, 22);
  wave.writeUInt32LE(8000, 24);
  wave.writeUInt32LE(16000, 28);
  wave.writeUInt16LE(2, 32);
  wave.writeUInt16LE(16, 34);
  wave.write("data", 36);
  wave.writeUInt32LE(1600, 40);
  return wave;
}

describe("explicit notification audio import", () => {
  it("rejects local, credentialed, non-HTTPS and nonstandard-port URLs", () => {
    for (const url of [
      "http://example.com/a.wav",
      "https://127.0.0.1/a.wav",
      "https://localhost/a.wav",
      "https://example.com:8443/a.wav",
      "https://user:pass@example.com/a.wav",
      "https://example.com/a.wav?private=yes",
      "https://example.com/a.wav#fragment",
    ]) expect(() => parseSoundUrl(url)).toThrow();
    expect(parseSoundUrl("https://example.com/a.wav").hostname).toBe("example.com");
    for (const address of ["127.0.0.1", "10.0.0.1", "169.254.169.254", "192.168.1.1", "100.64.0.1", "192.0.2.1", "224.0.0.1", "::1"]) {
      expect(publicSoundAddress(address)).toBe(false);
    }
    expect(publicSoundAddress("8.8.8.8")).toBe(true);
  });
  it("validates PCM and keeps a good local cache on invalid replacement", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "ackit-sound-"));
    try {
      const wave = fixture();
      const url = parseSoundUrl("https://example.com/a.wav");
      expect(normalizeWave(wave)).toEqual(wave);
      expect(() => normalizeWave(Buffer.from("not a wave"))).toThrow();
      await saveCustomSound(dir, url, wave);
      expect(loadCustomSound(dir)?.wave).toEqual(wave);
      await expect(saveCustomSound(dir, url, Buffer.from("broken"))).rejects.toThrow();
      expect(loadCustomSound(dir)?.wave).toEqual(wave);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
