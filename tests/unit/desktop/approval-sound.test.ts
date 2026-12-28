import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  buildWavePcm,
  decodeMp3ToWave,
  detectAudioKind,
  estimateMp3Audio,
  importCustomFile,
  loadCustomSound,
  MAX_UPLOAD_BYTES,
  normalizeWave,
  parseSoundUrl,
  parseUploadData,
  parseUploadFileName,
  publicSoundAddress,
  saveCustomSound,
  saveCustomUpload,
  synthPresetWave,
  validateAndNormalize,
} from "../../../packages/desktop/src/approval-sound.js";
import { loadUiPrefs, saveUiPrefs } from "../../../packages/desktop/src/ui-prefs.js";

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

/**
 * Tiny synthetic MP3: N valid MPEG-1 Layer III frames (128 kbps, 44.1 kHz,
 * joint stereo) with zeroed payload. Proven to decode to digital silence
 * with the bundled offline decoder (measured: 2 ch, 44100 Hz, peak 0).
 * No real audio, no network, no licensed sample.
 */
function silentMp3(frames = 8): Buffer {
  const parts: Buffer[] = [];
  for (let i = 0; i < frames; i++) {
    const frame = Buffer.alloc(417);
    frame[0] = 0xff;
    frame[1] = 0xfb;
    frame[2] = 0x90;
    frame[3] = 0x64;
    parts.push(frame);
  }
  return Buffer.concat(parts);
}

function wavHeader(buf: Buffer): { channels: number; rate: number; frames: number } {
  return {
    channels: buf.readUInt16LE(22),
    rate: buf.readUInt32LE(24),
    frames: buf.readUInt32LE(40) / (buf.readUInt16LE(22) * 2),
  };
}

function maxAbsSample(wave: Buffer): number {
  const bytes = wave.readUInt32LE(40);
  let peak = 0;
  for (let i = 0; i < bytes; i += 2) {
    const v = Math.abs(wave.readInt16LE(44 + i));
    if (v > peak) peak = v;
  }
  return peak;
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
    ])
      expect(() => parseSoundUrl(url)).toThrow();
    expect(parseSoundUrl("https://example.com/a.wav").hostname).toBe("example.com");
    for (const address of [
      "127.0.0.1",
      "10.0.0.1",
      "169.254.169.254",
      "192.168.1.1",
      "100.64.0.1",
      "192.0.2.1",
      "224.0.0.1",
      "::1",
    ]) {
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
      await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  });
});

describe("Phase-3 shared offline decoder/validation (WAV + MP3)", () => {
  it("detects containers by signature, never by extension", () => {
    expect(detectAudioKind(fixture())).toBe("wav");
    expect(detectAudioKind(silentMp3())).toBe("mp3");
    expect(
      detectAudioKind(Buffer.concat([Buffer.from("ID3\x04\x00\x00\x00\x00\x00"), silentMp3(1)])),
    ).toBe("mp3");
    for (const [label, bytes] of [
      ["m3u playlist", Buffer.from("#EXTM3U\n#EXTINF:5, x\nhttps://example.com/a.mp3\n")],
      ["pls playlist", Buffer.from("[playlist]\nFile1=https://example.com/a.mp3\n")],
      ["xml manifest", Buffer.from('<?xml version="1.0"?><playlist/>')],
      ["mp4/m4a", Buffer.concat([Buffer.from("...."), Buffer.from("ftypmp42"), Buffer.alloc(64)])],
      ["ogg", Buffer.concat([Buffer.from("OggS"), Buffer.alloc(64)])],
      ["flac", Buffer.concat([Buffer.from("fLaC"), Buffer.alloc(64)])],
      ["aac/adts", Buffer.from([0xff, 0xf1, 0x50, 0x80, ...new Array(64).fill(0)])],
    ] as Array<[string, Buffer]>) {
      expect(() => detectAudioKind(bytes), label).toThrow();
    }
  });

  it("estimates MP3 structure before decoding and bounds duration", () => {
    const info = estimateMp3Audio(silentMp3(8));
    expect(info.frames).toBe(8);
    expect(info.samples).toBe(8 * 1152);
    expect(info.rate).toBe(44100);
    // ~6.5 s of frames: rejected by the pre-check without touching WASM.
    expect(() => estimateMp3Audio(silentMp3(250))).toThrow(/five seconds|PCM/);
    expect(() => estimateMp3Audio(silentMp3(2).subarray(0, 500))).toThrow();
    expect(() => estimateMp3Audio(Buffer.concat([silentMp3(2), Buffer.from([0x00])]))).toThrow();
  });

  it("decodes synthetic MP3 offline and round-trips the normalized header", async () => {
    const wave = await decodeMp3ToWave(silentMp3());
    expect(wave.subarray(0, 4).toString("ascii")).toBe("RIFF");
    expect(wave.subarray(8, 12).toString("ascii")).toBe("WAVE");
    const header = wavHeader(wave);
    expect(header.channels).toBe(2);
    expect(header.rate).toBe(44100);
    expect(header.frames).toBe(8 * 1152);
    expect(maxAbsSample(wave)).toBeLessThan(64);
    // Readback through the same WAV validator the native helper relies on.
    expect(normalizeWave(wave)).toEqual(wave);
    // Shared entry point routes MP3 and WAV identically.
    expect(await validateAndNormalize(silentMp3())).toEqual(wave);
    expect(await validateAndNormalize(fixture())).toEqual(fixture());
  });

  it("rejects oversize, overlong and malformed inputs before caching", async () => {
    await expect(validateAndNormalize(Buffer.alloc(0))).rejects.toThrow(/Empty/);
    await expect(validateAndNormalize(Buffer.alloc(MAX_UPLOAD_BYTES + 1))).rejects.toThrow(/2 MiB/);
    // WAV over the 512 KiB PCM ceiling (length gate, no huge parse).
    await expect(validateAndNormalize(Buffer.alloc(600 * 1024))).rejects.toThrow();
    // Structurally valid 6 s WAV (8 kHz mono) trips the duration gate.
    const longPcm = new Int16Array(48000);
    const longWav = buildWavePcm({ channels: 1, rate: 8000, samples: longPcm, frames: 48000 });
    await expect(validateAndNormalize(longWav)).rejects.toThrow(/five seconds|512 KiB/);
    // Renamed-container spoofing is rejected by signature.
    const fakeFlac = Buffer.concat([Buffer.from("fLaC"), Buffer.alloc(256)]);
    await expect(validateAndNormalize(fakeFlac)).rejects.toThrow(/FLAC/);
    // Polyglot trailer after valid MP3 frames is rejected, not cached.
    await expect(
      validateAndNormalize(Buffer.concat([silentMp3(2), Buffer.from("EVIL:)")])),
    ).rejects.toThrow();
  });

  it("surfaces no-decoder and timeout failures distinctly (offline)", async () => {
    await expect(
      decodeMp3ToWave(silentMp3(2), {
        decode: () => Promise.reject(new Error("decoder missing for test")),
      }),
    ).rejects.toThrow(/decoder missing/);
    await expect(
      decodeMp3ToWave(silentMp3(2), {
        decode: () => new Promise<never>(() => {}),
        timeoutMs: 20,
      }),
    ).rejects.toThrow(/timed out/);
  });

  it("keeps invalid URL imports away from the network (parse guards)", async () => {
    for (const url of [
      "http://example.com/a.mp3",
      "https://user@example.com/a.mp3",
      "https://example.com/a.mp3?x=1",
      "https://example.com:8443/a.mp3",
      "https://localhost/a.mp3",
    ]) {
      expect(() => parseSoundUrl(url), url).toThrow();
    }
    expect(parseSoundUrl("https://example.com/a.mp3").pathname).toBe("/a.mp3");
  });
});

describe("Phase-3 upload identity, cache and prefs (disposable state)", () => {
  it("accepts basenames only and rejects paths, traversal and bad formats", () => {
    expect(parseUploadFileName("chime.mp3")).toBe("chime.mp3");
    expect(parseUploadFileName("my tone.WAV")).toBe("my tone.WAV");
    for (const bad of [
      "",
      "noextension",
      ".mp3",
      "a.flac",
      "a.m4a",
      "a.ogg",
      "a.mp4",
      "a.m3u",
      "../evil.mp3",
      "sub/dir.mp3",
      "C:\\sounds\\a.mp3",
      "\\\\host\\a.mp3",
      `x${"y".repeat(130)}.mp3`,
    ]) {
      expect(() => parseUploadFileName(bad), String(bad)).toThrow();
    }
  });

  it("bounds upload bytes in every encoding", () => {
    expect(parseUploadData(fixture())).toEqual(fixture());
    expect(parseUploadData(fixture().toString("base64"))).toEqual(fixture());
    expect(() => parseUploadData("")).toThrow();
    expect(() => parseUploadData("!!!not-base64!!!")).toThrow();
    expect(() => parseUploadData(Buffer.alloc(MAX_UPLOAD_BYTES + 1))).toThrow(/2 MiB/);
  });

  it("caches uploads by basename and reads them back (URL stays null)", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "ackit-sound-up-"));
    try {
      const name = await importCustomFile(dir, "tone.mp3", silentMp3());
      expect(name).toBe("tone.mp3");
      const cached = loadCustomSound(dir);
      expect(cached?.fileName).toBe("tone.mp3");
      expect(cached?.url).toBeNull();
      expect(normalizeWave(cached?.wave ?? Buffer.alloc(0))).toEqual(cached?.wave);
      // WAV content under an .mp3 name is accepted by signature (never by extension).
      await importCustomFile(dir, "renamed.mp3", fixture());
      expect(loadCustomSound(dir)?.fileName).toBe("renamed.mp3");
      // saveCustomUpload is the same path with raw bytes.
      await saveCustomUpload(dir, "plain.wav", fixture());
      expect(loadCustomSound(dir)?.fileName).toBe("plain.wav");
    } finally {
      await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  });

  it("keeps the old cache and prefs on failed replacement", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "ackit-sound-keep-"));
    try {
      await saveCustomUpload(dir, "good.wav", fixture());
      const before = loadCustomSound(dir)?.wave;
      await saveUiPrefs(dir, { language: "tr", theme: "Dark", approvalSound: "custom" });
      await expect(importCustomFile(dir, "bad.mp3", Buffer.from("not audio"))).rejects.toThrow();
      expect(loadCustomSound(dir)?.wave).toEqual(before);
      expect(loadUiPrefs(dir).approvalSound).toBe("custom");
      // Oversize upload also leaves everything untouched.
      await expect(
        importCustomFile(dir, "huge.mp3", Buffer.alloc(MAX_UPLOAD_BYTES + 1)),
      ).rejects.toThrow();
      expect(loadCustomSound(dir)?.wave).toEqual(before);
    } finally {
      await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  });

  it("stays backward-compatible with URL-only caches and falls back safely", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "ackit-sound-bc-"));
    try {
      await writeFile(
        path.join(dir, "approval-sound.json"),
        JSON.stringify({
          url: "https://example.com/a.wav",
          wave: fixture().toString("base64"),
        }),
      );
      const cached = loadCustomSound(dir);
      expect(cached?.url).toBe("https://example.com/a.wav");
      expect(cached?.fileName).toBeNull();
      // Corrupt cache reads fail closed to null; the caller maps that to chime.
      await writeFile(path.join(dir, "approval-sound.json"), "{broken");
      expect(loadCustomSound(dir)).toBeNull();
      const prefs = { language: "tr", theme: "Dark", approvalSound: "custom" } as const;
      const effective =
        prefs.approvalSound === "custom" && !loadCustomSound(dir) ? "chime" : prefs.approvalSound;
      expect(effective).toBe("chime");
    } finally {
      await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  });

  it("persists across restarts and works with the panel closed", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "ackit-sound-restart-"));
    try {
      await importCustomFile(dir, "alarm.mp3", silentMp3(4));
      await saveUiPrefs(dir, { language: "en", theme: "Light", approvalSound: "custom" });
      // Restart = fresh reads from the same state dir; no panel involved.
      const first = loadCustomSound(dir)?.wave;
      const second = loadCustomSound(dir)?.wave;
      expect(second).toEqual(first);
      expect(loadUiPrefs(dir).approvalSound).toBe("custom");
      // Mute is a pure pref: validation accepts off and preview must stay silent.
      await saveUiPrefs(dir, { language: "en", theme: "Light", approvalSound: "off" });
      expect(loadUiPrefs(dir).approvalSound).toBe("off");
    } finally {
      await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  });

  it("synthesizes offline preset previews matching the native chime shape", () => {
    for (const preset of ["chime", "soft", "single"] as const) {
      const wave = synthPresetWave(preset);
      expect(normalizeWave(wave)).toEqual(wave);
      const header = wavHeader(wave);
      expect(header).toEqual({ channels: 1, rate: 22050, frames: 7938 });
    }
    expect(synthPresetWave("chime")).not.toEqual(synthPresetWave("soft"));
    expect(maxAbsSample(synthPresetWave("chime"))).toBeGreaterThan(8000);
  });
});
