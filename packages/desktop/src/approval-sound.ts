/**
 * Explicit local-panel sound import (ADR-0036, ADR-0040). Not an MCP capability.
 * The sole outbound request is initiated by the authenticated local user.
 * Notifications use only validated, atomically cached PCM bytes.
 *
 * Shared offline decoder/validation path (ADR-0040): both the HTTPS URL
 * import and the panel file upload funnel through `validateAndNormalize`,
 * which enforces signature + full decode + CPU/time/memory bounds before
 * anything is cached:
 * - compressed input <= 2 MiB (WAV or MP3 container),
 * - decoded PCM <= 512 KiB and <= 5 seconds,
 * - WAV is normalized structurally (existing `normalizeWave`, metadata dropped),
 * - MP3 is decoded offline with the bundled mpg123 WASM decoder
 *   (`@audio/decode-mp3`, MIT, no runtime download/shell/cloud) after a
 *   structural frame-walk pre-check that bounds decode work,
 * - M4A/AAC/OGG/FLAC/playlist/video/remote-ref/malformed/oversize/polyglot
 *   inputs are explicitly rejected (never accepted by renamed extension).
 *
 * The normalized WAV cache (`approval-sound.json`) is written atomically;
 * a failed import never touches the previous cache or the stored prefs
 * (the caller only flips `approvalSound` to `"custom"` after success).
 * Old `{url, wave}` caches stay readable (backward-compatible); uploads
 * store `{fileName, wave}` and the basename alone is ever displayed.
 */
import { lookup } from "node:dns/promises";
import { lstatSync, readFileSync } from "node:fs";
import { request } from "node:https";
import path from "node:path";
import { atomicWrite, noLinks } from "@cynrath/ackit-local-tools";

const MAX_BYTES = 512 * 1024;
/** Compressed upload/import ceiling (MP3 or WAV container bytes). */
export const MAX_UPLOAD_BYTES = 2 * 1024 * 1024;
const MAX_CACHE = 720000;
/** Upper bound for one offline MP3 decode (async init + bounded PCM work). */
export const MAX_DECODE_MS = 10000;
const MAX_SECONDS = 5;
const MAX_BASENAME = 128;
const FILE = "approval-sound.json";

export function parseSoundUrl(value: unknown): URL {
  if (typeof value !== "string" || value.length > 2048) throw new Error("Invalid sound URL");
  const url = new URL(value.trim());
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    (url.port !== "" && url.port !== "443") ||
    !/^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z][a-z0-9-]*$/i.test(url.hostname) ||
    /(?:^|\.)(?:localhost|local|internal|test|invalid|onion)$/i.test(url.hostname)
  ) {
    throw new Error("Use a direct public HTTPS WAV URL without credentials or query parameters");
  }
  return url;
}

export function publicSoundAddress(value: string): boolean {
  if (!/^\d{1,3}(?:\.\d{1,3}){3}$/.test(value)) return false;
  const parts = value.split(".").map(Number);
  if (parts.some((v) => v > 255)) return false;
  const [a = 0, b = 0, c = 0] = parts;
  return !(
    a === 0 ||
    a === 10 ||
    a === 127 ||
    a >= 224 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && (b === 168 || (b === 0 && (c === 0 || c === 2)) || (b === 88 && c === 99))) ||
    (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) ||
    (a === 203 && b === 0 && c === 113)
  );
}

/** Rebuild a minimal PCM container, dropping all non-audio metadata. */
export function normalizeWave(input: Buffer): Buffer {
  const invalid = () => new Error("Use a valid PCM WAV sound, at most five seconds and 512 KiB");
  if (
    input.length < 44 ||
    input.length > MAX_BYTES ||
    input.toString("ascii", 0, 4) !== "RIFF" ||
    input.toString("ascii", 8, 12) !== "WAVE" ||
    input.readUInt32LE(4) !== input.length - 8
  )
    throw invalid();
  let format: Buffer | undefined;
  let audio: Buffer | undefined;
  let offset = 12;
  while (offset < input.length) {
    if (offset + 8 > input.length) throw invalid();
    const id = input.toString("ascii", offset, offset + 4);
    const size = input.readUInt32LE(offset + 4);
    const start = offset + 8;
    const end = start + size;
    if (end + (size % 2) > input.length) throw invalid();
    if (id === "fmt ") {
      if (format || size !== 16) throw invalid();
      format = input.subarray(start, end);
    } else if (id === "data") {
      if (audio) throw invalid();
      audio = input.subarray(start, end);
    }
    offset = end + (size % 2);
  }
  if (!format || !audio || audio.length === 0) throw invalid();
  const channels = format.readUInt16LE(2);
  const rate = format.readUInt32LE(4);
  const bytesPerSecond = format.readUInt32LE(8);
  const alignment = format.readUInt16LE(12);
  const bits = format.readUInt16LE(14);
  if (
    format.readUInt16LE(0) !== 1 ||
    (channels !== 1 && channels !== 2) ||
    (bits !== 8 && bits !== 16) ||
    rate < 8000 ||
    rate > 48000 ||
    alignment !== channels * (bits / 8) ||
    bytesPerSecond !== rate * alignment ||
    audio.length % alignment !== 0 ||
    audio.length > bytesPerSecond * 5
  )
    throw invalid();
  const output = Buffer.alloc(44 + audio.length + (audio.length % 2));
  if (output.length > MAX_BYTES) throw invalid();
  output.write("RIFF", 0, "ascii");
  output.writeUInt32LE(output.length - 8, 4);
  output.write("WAVEfmt ", 8, "ascii");
  output.writeUInt32LE(16, 16);
  format.copy(output, 20);
  output.write("data", 36, "ascii");
  output.writeUInt32LE(audio.length, 40);
  audio.copy(output, 44);
  return output;
}

// ---------------------------------------------------------------------------
// Shared offline MP3/WAV decoder path (ADR-0040, task-6). Every import — URL
// or panel file upload — funnels through `validateAndNormalize`, so the same
// signature checks, size/duration bounds and PCM rebuild apply everywhere.
// ---------------------------------------------------------------------------

/** Container kind accepted by the shared path. Anything else throws. */
export type AudioKind = "wav" | "mp3";

function byteAt(bytes: Buffer, index: number): number {
  return bytes[index] ?? 0;
}

/**
 * Identify the container by magic bytes and frame sync — never by file
 * extension. Playlists, stream manifests, video containers, remote
 * references and unsupported codecs throw an explicit error naming the
 * problem instead of being probed as audio.
 */
export function detectAudioKind(bytes: Buffer): AudioKind {
  if (bytes.length === 0) throw new Error("Empty sound file: use a WAV or MP3 file");
  // Text first: playlists (M3U/PLS), manifests (XML/JSON), stream/video
  // references and bare URLs are rejected before any audio probing.
  const head = bytes.subarray(0, Math.min(bytes.length, 512)).toString("latin1");
  // BOM/whitespace-tolerant text check; leading NUL bytes are never a text
  // reference and fall through to the explicit unsupported-format error.
  const text = head.replace(/^\uFEFF/, "").trimStart();
  if (
    text.startsWith("#") ||
    text.startsWith("[") ||
    text.startsWith("<") ||
    text.startsWith("{") ||
    /^(https?:|rtsp:|mms:|File1\s*=|Title1\s*=|EXTM3U|\[playlist\])/i.test(text)
  ) {
    throw new Error(
      "Playlists, streams and video references are not accepted: use a direct WAV or MP3 file",
    );
  }
  const b0 = byteAt(bytes, 0);
  const b1 = byteAt(bytes, 1);
  const b2 = byteAt(bytes, 2);
  const b3 = byteAt(bytes, 3);
  // WAV container.
  if (bytes.length >= 12 && b0 === 0x52 && b1 === 0x49 && b2 === 0x46 && b3 === 0x46) {
    if (bytes.toString("ascii", 8, 12) !== "WAVE") {
      throw new Error(
        "Unsupported RIFF container: use a PCM WAV or MP3 file (video/images rejected)",
      );
    }
    return "wav";
  }
  // MP3 with ID3v2 tag.
  if (b0 === 0x49 && b1 === 0x44 && b2 === 0x33) return "mp3";
  // MP4/M4A/MOV (ftyp at offset 4) — never decoded, even renamed to .mp3.
  if (bytes.length >= 12 && bytes.toString("ascii", 4, 8) === "ftyp") {
    throw new Error("M4A/MP4 video containers are not supported: use WAV or MP3");
  }
  // OGG / FLAC / AIFF / WMA containers — explicit reject, never by extension.
  if (bytes.length >= 4 && bytes.toString("ascii", 0, 4) === "OggS") {
    throw new Error("OGG/Vorbis/Opus is not supported: use WAV or MP3");
  }
  if (bytes.length >= 4 && bytes.toString("ascii", 0, 4) === "fLaC") {
    throw new Error("FLAC is not supported: use WAV or MP3");
  }
  if (bytes.length >= 4 && bytes.toString("ascii", 0, 4) === "FORM") {
    throw new Error("AIFF is not supported: use WAV or MP3");
  }
  if (bytes.length >= 8 && b0 === 0x30 && b1 === 0x26 && b2 === 0xb2 && b3 === 0x75) {
    throw new Error("WMA is not supported: use WAV or MP3");
  }
  // MPEG audio frame sync: 11 sync bits, then version/layer. Layer 00 is
  // AAC/ADTS (M4A family) — explicitly rejected; Layer I/II are not decoded.
  if (bytes.length >= 4 && b0 === 0xff && (b1 & 0xe0) === 0xe0) {
    const version = (b1 >> 3) & 0x03;
    const layer = (b1 >> 1) & 0x03;
    const bitrateIndex = (byteAt(bytes, 2) >> 4) & 0x0f;
    const samplingIndex = (byteAt(bytes, 2) >> 2) & 0x03;
    if (version === 0x01 || layer === 0x00 || bitrateIndex === 0x00 || bitrateIndex === 0x0f) {
      if (layer === 0x00) {
        throw new Error("AAC/M4A is not supported: use WAV or MP3");
      }
      throw new Error("Malformed MP3 frame: use a valid WAV or MP3 file");
    }
    if (layer !== 0x01) {
      throw new Error("Only MPEG Layer III (MP3) is supported: use WAV or MP3");
    }
    if (samplingIndex === 0x03) throw new Error("Malformed MP3 frame: use a valid WAV or MP3 file");
    return "mp3";
  }
  throw new Error("Unsupported audio format: use a WAV or MP3 file (M4A/AAC/OGG/FLAC rejected)");
}

const MP3_BITRATE_MPEG1 = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 0];
const MP3_BITRATE_MPEG2 = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160, 0];
const MP3_RATE_MPEG1 = [44100, 48000, 32000, 0];
const MP3_RATE_MPEG2 = [22050, 24000, 16000, 0];
const MP3_RATE_MPEG25 = [11025, 12000, 8000, 0];

/**
 * Structural MP3 pre-check: walks every frame header (skipping ID3v2/ID3v1)
 * and bounds the decode work before the WASM decoder runs. Rejects
 * truncated streams, bad sync chains, mixed/unsupported rates and anything
 * longer than five seconds or larger than the PCM budget. This keeps CPU,
 * time and memory bounded: at most ~5 s of audio ever reaches the decoder.
 */
export function estimateMp3Audio(bytes: Buffer): { frames: number; samples: number; rate: number } {
  const malformed = () =>
    new Error("Malformed MP3: use a valid MP3 file at most five seconds long");
  let offset = 0;
  if (
    bytes.length >= 10 &&
    byteAt(bytes, 0) === 0x49 &&
    byteAt(bytes, 1) === 0x44 &&
    byteAt(bytes, 2) === 0x33
  ) {
    const size =
      ((byteAt(bytes, 6) & 0x7f) << 21) |
      ((byteAt(bytes, 7) & 0x7f) << 14) |
      ((byteAt(bytes, 8) & 0x7f) << 7) |
      (byteAt(bytes, 9) & 0x7f);
    const total = 10 + size;
    if (total <= 10 || total > bytes.length) throw malformed();
    offset = total;
  }
  let end = bytes.length;
  if (
    end >= 128 &&
    byteAt(bytes, end - 128) === 0x54 &&
    byteAt(bytes, end - 127) === 0x41 &&
    byteAt(bytes, end - 126) === 0x47
  ) {
    end -= 128;
  }
  let frames = 0;
  let samples = 0;
  let rate = 0;
  while (offset < end) {
    if (end - offset < 4) throw malformed();
    const h0 = byteAt(bytes, offset);
    const h1 = byteAt(bytes, offset + 1);
    const h2 = byteAt(bytes, offset + 2);
    if (h0 !== 0xff || (h1 & 0xe0) !== 0xe0) throw malformed();
    const versionBits = (h1 >> 3) & 0x03;
    const layerBits = (h1 >> 1) & 0x03;
    const bitrateIndex = (h2 >> 4) & 0x0f;
    const samplingIndex = (h2 >> 2) & 0x03;
    const padding = (h2 >> 1) & 0x01;
    if (versionBits === 0x01 || layerBits !== 0x01) throw malformed();
    if (bitrateIndex === 0x00 || bitrateIndex === 0x0f || samplingIndex === 0x03) {
      throw malformed();
    }
    const mpeg1 = versionBits === 0x03;
    const bitrate = (mpeg1 ? MP3_BITRATE_MPEG1 : MP3_BITRATE_MPEG2)[bitrateIndex] ?? 0;
    const sampleRate =
      (versionBits === 0x03
        ? MP3_RATE_MPEG1
        : versionBits === 0x02
          ? MP3_RATE_MPEG2
          : MP3_RATE_MPEG25)[samplingIndex] ?? 0;
    if (bitrate <= 0 || sampleRate < 8000 || sampleRate > 48000) throw malformed();
    if (rate === 0) rate = sampleRate;
    else if (rate !== sampleRate) throw malformed();
    const frameLength = mpeg1
      ? Math.floor((144000 * bitrate) / sampleRate) + padding
      : Math.floor((72000 * bitrate) / sampleRate) + padding;
    if (frameLength < 1 || offset + frameLength > end) throw malformed();
    frames += 1;
    samples += mpeg1 ? 1152 : 576;
    if (frames > 4096 || samples > sampleRate * MAX_SECONDS) {
      throw new Error("MP3 too long: decoded audio must be at most five seconds (PCM ≤ 512 KiB)");
    }
    offset += frameLength;
  }
  if (frames === 0 || rate === 0) throw malformed();
  return { frames, samples, rate };
}

/** Injectable MP3 PCM source for tests (offline WASM decoder by default). */
export type Mp3DecodeResult = { channelData: ArrayLike<number>[]; sampleRate: number };
export type Mp3DecodeFn = (bytes: Uint8Array) => Promise<Mp3DecodeResult>;

function withDeadline<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => {
    if (timer !== undefined) clearTimeout(timer);
  });
}

/** Build a minimal PCM WAV from decoded samples (metadata dropped). */
export function buildWavePcm(input: {
  channels: number;
  rate: number;
  samples: Int16Array;
  frames: number;
}): Buffer {
  const { channels, rate, samples, frames } = input;
  if (
    (channels !== 1 && channels !== 2) ||
    rate < 8000 ||
    rate > 48000 ||
    frames <= 0 ||
    samples.length !== frames * channels ||
    samples.length > (MAX_BYTES - 44) / 2
  ) {
    throw new Error("Decoded audio exceeds the five second / 512 KiB PCM budget");
  }
  const audioBytes = samples.length * 2;
  const output = Buffer.alloc(44 + audioBytes);
  output.write("RIFF", 0, "ascii");
  output.writeUInt32LE(output.length - 8, 4);
  output.write("WAVEfmt ", 8, "ascii");
  output.writeUInt32LE(16, 16);
  output.writeUInt16LE(1, 20);
  output.writeUInt16LE(channels, 22);
  output.writeUInt32LE(rate, 24);
  output.writeUInt32LE(rate * channels * 2, 28);
  output.writeUInt16LE(channels * 2, 32);
  output.writeUInt16LE(16, 34);
  output.write("data", 36, "ascii");
  output.writeUInt32LE(audioBytes, 40);
  for (let i = 0; i < samples.length; i++) {
    output.writeInt16LE(samples[i] ?? 0, 44 + i * 2);
  }
  return output;
}

/**
 * Decode MP3 bytes to a normalized WAV via the bundled offline decoder.
 * Structural pre-check bounds the work; the WASM decode itself runs under
 * a strict deadline and the PCM result is re-checked against the ≤512 KiB
 * / ≤5 s budget before it is accepted.
 */
export async function decodeMp3ToWave(
  bytes: Buffer,
  opts?: { decode?: Mp3DecodeFn; timeoutMs?: number },
): Promise<Buffer> {
  estimateMp3Audio(bytes);
  let decode = opts?.decode;
  if (!decode) {
    try {
      const mod = (await import("@audio/decode-mp3")) as {
        default: (input: Uint8Array) => Promise<Mp3DecodeResult>;
      };
      const run = mod.default;
      decode = (input) => run(input);
    } catch {
      throw new Error("MP3 decoder unavailable in this installation: use a WAV file");
    }
  }
  const timeoutMs = opts?.timeoutMs ?? MAX_DECODE_MS;
  let result: Mp3DecodeResult;
  try {
    result = await withDeadline(
      decode(
        new Uint8Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)),
      ),
      timeoutMs,
      "MP3 decoding timed out: use a shorter WAV or MP3 file",
    );
  } catch (error) {
    // Injected test doubles (no-decoder/timeout stubs) propagate verbatim so
    // failures stay distinguishable; built-in decoder faults map to a
    // generic malformed error with no path or byte content.
    if (opts?.decode) throw error;
    if (error instanceof Error && /timed out|unavailable/.test(error.message)) throw error;
    throw new Error("Malformed MP3: the file could not be decoded");
  }
  const channels = result.channelData.length;
  const rate = result.sampleRate;
  if ((channels !== 1 && channels !== 2) || rate < 8000 || rate > 48000) {
    throw new Error("Decoded MP3 has unsupported channels or sample rate (mono/stereo, 8–48 kHz)");
  }
  const frames = result.channelData[0]?.length ?? 0;
  for (const ch of result.channelData) {
    if (ch.length !== frames) throw new Error("Malformed MP3: the file could not be decoded");
  }
  if (frames === 0 || frames > rate * MAX_SECONDS || frames * channels * 2 > MAX_BYTES) {
    throw new Error("MP3 too long: decoded audio must be at most five seconds (PCM ≤ 512 KiB)");
  }
  const pcm = new Int16Array(frames * channels);
  for (let i = 0; i < frames; i++) {
    for (let c = 0; c < channels; c++) {
      const sample = result.channelData[c]?.[i] ?? 0;
      const clamped = Math.max(-1, Math.min(1, sample));
      pcm[i * channels + c] = Math.round(clamped * 32767);
    }
  }
  return buildWavePcm({ channels, rate, samples: pcm, frames });
}

/**
 * Shared entry point for URL imports and file uploads: detects the
 * container by signature and returns a normalized WAV, enforcing the
 * ≤2 MiB compressed / ≤512 KiB PCM / ≤5 s budgets on every path.
 */
export async function validateAndNormalize(
  bytes: Buffer,
  opts?: { decode?: Mp3DecodeFn; timeoutMs?: number },
): Promise<Buffer> {
  const input = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes);
  if (input.length === 0) throw new Error("Empty sound file: use a WAV or MP3 file");
  if (input.length > MAX_UPLOAD_BYTES) {
    throw new Error("Sound file too large: compressed audio must be 2 MiB or less");
  }
  const kind = detectAudioKind(input);
  if (kind === "wav") return normalizeWave(input);
  return decodeMp3ToWave(input, opts);
}

/**
 * Basename-only file identity for uploads. Rejects paths, traversal,
 * absolute/UNC/drive forms and non-WAV/MP3 extensions. The signature is
 * still verified by `detectAudioKind` — the extension is a display hint,
 * never a format proof.
 */
export function parseUploadFileName(value: unknown): string {
  if (typeof value !== "string") throw new Error("Sound file name is missing");
  const name = value.normalize("NFC");
  if (name.length === 0 || name.length > MAX_BASENAME) {
    throw new Error("Sound file name must be 1–128 characters");
  }
  // Display basename: printable characters only (no C0 controls, no DEL).
  if (/[^\x20-\x7E\u00A0-\uFFFF]/.test(name)) {
    throw new Error("Sound file name contains unsupported characters");
  }
  if (
    name.includes("/") ||
    name.includes("\\") ||
    name === "." ||
    name === ".." ||
    path.isAbsolute(name) ||
    /^[a-zA-Z]:/.test(name) ||
    name.startsWith("\\\\")
  ) {
    throw new Error("Use only the file name without any folder path");
  }
  const dot = name.lastIndexOf(".");
  if (dot <= 0 || dot === name.length - 1) {
    throw new Error("Sound file must have a .wav or .mp3 extension");
  }
  const ext = name.slice(dot).toLowerCase();
  if (ext !== ".wav" && ext !== ".mp3") {
    throw new Error(
      `Unsupported sound format "${ext}": use .wav or .mp3 (M4A/AAC/OGG/FLAC are not supported)`,
    );
  }
  return name;
}

/** Accept panel-provided upload bytes (base64 text or raw bytes), bounded. */
export function parseUploadData(value: unknown): Buffer {
  if (Buffer.isBuffer(value)) {
    if (value.length === 0) throw new Error("Empty sound file: use a WAV or MP3 file");
    if (value.length > MAX_UPLOAD_BYTES) {
      throw new Error("Sound file too large: compressed audio must be 2 MiB or less");
    }
    return value;
  }
  if (value instanceof Uint8Array) {
    return parseUploadData(Buffer.from(value));
  }
  if (typeof value === "string") {
    const text = value.trim();
    if (text.length === 0) throw new Error("Empty sound file: use a WAV or MP3 file");
    if (text.length > Math.ceil(MAX_UPLOAD_BYTES / 3) * 4 + 16) {
      throw new Error("Sound file too large: compressed audio must be 2 MiB or less");
    }
    if (!/^[A-Za-z0-9+/]*={0,2}$/.test(text)) {
      throw new Error("Malformed upload data: expected base64 WAV or MP3 bytes");
    }
    return parseUploadData(Buffer.from(text, "base64"));
  }
  throw new Error("Malformed upload data: expected base64 WAV or MP3 bytes");
}

export type CachedSound = { url: string | null; fileName: string | null; wave: Buffer };

export function loadCustomSound(stateDir: string): CachedSound | null {
  try {
    const file = path.join(stateDir, FILE);
    const st = lstatSync(file);
    if (!st.isFile() || st.isSymbolicLink() || st.nlink !== 1 || st.size > MAX_CACHE) return null;
    const cached = JSON.parse(readFileSync(file, "utf8")) as {
      url?: unknown;
      fileName?: unknown;
      wave?: unknown;
    };
    if (typeof cached.wave !== "string" || cached.wave.length > Math.ceil(MAX_BYTES / 3) * 4) {
      return null;
    }
    let url: string | null = null;
    if (cached.url !== undefined) {
      url = parseSoundUrl(cached.url).href;
    }
    let fileName: string | null = null;
    if (cached.fileName !== undefined) {
      fileName = parseUploadFileName(cached.fileName);
    }
    if (url === null && fileName === null) return null;
    return { url, fileName, wave: normalizeWave(Buffer.from(cached.wave, "base64")) };
  } catch {
    return null;
  }
}

export async function saveCustomSound(stateDir: string, url: URL, bytes: Buffer): Promise<void> {
  const normalized = await validateAndNormalize(bytes);
  const file = path.join(stateDir, FILE);
  await noLinks(stateDir);
  await noLinks(file);
  await atomicWrite(
    file,
    JSON.stringify({ url: parseSoundUrl(url.href).href, wave: normalized.toString("base64") }),
  );
}

/** Cache a validated panel file upload under its basename (no URL). */
export async function saveCustomUpload(
  stateDir: string,
  fileName: string,
  bytes: Buffer,
): Promise<string> {
  const base = parseUploadFileName(fileName);
  const normalized = await validateAndNormalize(bytes);
  const file = path.join(stateDir, FILE);
  await noLinks(stateDir);
  await noLinks(file);
  await atomicWrite(file, JSON.stringify({ fileName: base, wave: normalized.toString("base64") }));
  return base;
}

/**
 * Explicit panel file upload: basename + bytes share the same offline
 * decoder/validation path as URL imports. Validates before writing, so a
 * failed upload keeps the previous cache untouched.
 */
export async function importCustomFile(
  stateDir: string,
  fileName: unknown,
  data: unknown,
  opts?: { decode?: Mp3DecodeFn; timeoutMs?: number },
): Promise<string> {
  const base = parseUploadFileName(fileName);
  const bytes = parseUploadData(data);
  const normalized = await validateAndNormalize(bytes, opts);
  const file = path.join(stateDir, FILE);
  await noLinks(stateDir);
  await noLinks(file);
  await atomicWrite(file, JSON.stringify({ fileName: base, wave: normalized.toString("base64") }));
  return base;
}

/**
 * Offline preset synthesis for panel preview (mirrors the native helper
 * two-note chime math in native/Approval.cs: 22050 Hz mono, 7938 frames).
 * Preview bytes never reach the broker; muting (off) yields no bytes.
 */
export function synthPresetWave(sound: "chime" | "soft" | "single"): Buffer {
  const rate = 22050;
  const count = 7938;
  const tone = (t: number, hz: number, duration: number): number => {
    if (t < 0 || t >= duration) return 0;
    const attack = Math.sin(Math.min(1, t / 0.018) * (Math.PI / 2));
    const envelope = attack * (1 - t / duration) ** 2;
    return envelope * (Math.sin(2 * Math.PI * hz * t) + 0.045 * Math.sin(4 * Math.PI * hz * t));
  };
  const pcm = new Int16Array(count);
  for (let i = 0; i < count; i++) {
    const t = i / rate;
    const first = tone(t, sound === "soft" ? 440 : 523.251, 0.24);
    const second =
      sound === "single" ? 0 : tone(t - 0.085, sound === "soft" ? 554.365 : 659.255, 0.27);
    const amp = sound === "soft" ? 0.19 : 0.34;
    pcm[i] = Math.round(32767 * amp * (first + second));
  }
  return buildWavePcm({ channels: 1, rate, samples: pcm, frames: count });
}

async function resolvePublicAddress(url: URL): Promise<string> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const addresses = await Promise.race([
      lookup(url.hostname, { family: 4, all: true }),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("Sound host resolution timed out")), 4000);
      }),
    ]);
    if (addresses.length === 0 || addresses.some(({ address }) => !publicSoundAddress(address))) {
      throw new Error("Sound host must resolve to a public IPv4 address");
    }
    const selected = addresses[0]?.address;
    if (!selected) throw new Error("Sound host unavailable");
    return selected;
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

export async function importCustomSound(stateDir: string, value: unknown): Promise<void> {
  const url = parseSoundUrl(value);
  const address = await resolvePublicAddress(url);
  // Pin the validated address to the socket, but retain TLS certificate and
  // Host verification for the original hostname. No redirects or proxy.
  const bytes = await new Promise<Buffer>((resolve, reject) => {
    const req = request(
      {
        hostname: address,
        servername: url.hostname,
        port: 443,
        path: url.pathname,
        method: "GET",
        agent: false,
        rejectUnauthorized: true,
        headers: {
          Host: url.hostname,
          Accept: "audio/wav, audio/x-wav, audio/mpeg, application/octet-stream",
          "Accept-Encoding": "identity",
        },
      },
      (res) => {
        const length = Number(res.headers["content-length"] ?? 0);
        if (
          res.statusCode !== 200 ||
          !Number.isSafeInteger(length) ||
          length < 0 ||
          length > MAX_UPLOAD_BYTES ||
          (res.headers["content-encoding"] !== undefined &&
            res.headers["content-encoding"] !== "identity")
        ) {
          res.destroy();
          reject(new Error("Sound response rejected"));
          return;
        }
        const chunks: Buffer[] = [];
        let received = 0;
        res.on("data", (chunk: Buffer) => {
          received += chunk.length;
          if (received > MAX_UPLOAD_BYTES) {
            res.destroy(new Error("Sound exceeds size limit"));
            return;
          }
          chunks.push(chunk);
        });
        res.on("end", () => resolve(Buffer.concat(chunks)));
        res.on("error", reject);
        res.on("aborted", () => reject(new Error("Sound response interrupted")));
      },
    );
    const timer = setTimeout(() => req.destroy(new Error("Sound import timed out")), 10000);
    req.on("close", () => clearTimeout(timer));
    req.on("error", reject);
    req.end();
  });
  await saveCustomSound(stateDir, url, bytes);
}
