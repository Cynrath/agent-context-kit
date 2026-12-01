/**
 * Explicit local-panel sound import (ADR-0036). Not an MCP capability.
 * The sole outbound request is initiated by the authenticated local user.
 * Notifications use only validated, atomically cached PCM bytes.
 */
import { lookup } from "node:dns/promises";
import { lstatSync, readFileSync } from "node:fs";
import { request } from "node:https";
import path from "node:path";
import { atomicWrite, noLinks } from "@cynrath/ackit-local-tools";

const MAX_BYTES = 512 * 1024;
const MAX_CACHE = 720000;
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
  ) throw invalid();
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
  ) throw invalid();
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

type CachedSound = { url: string; wave: Buffer };

export function loadCustomSound(stateDir: string): CachedSound | null {
  try {
    const file = path.join(stateDir, FILE);
    const st = lstatSync(file);
    if (!st.isFile() || st.isSymbolicLink() || st.nlink !== 1 || st.size > MAX_CACHE) return null;
    const cached = JSON.parse(readFileSync(file, "utf8")) as { url?: unknown; wave?: unknown };
    if (typeof cached.wave !== "string" || cached.wave.length > Math.ceil(MAX_BYTES / 3) * 4) {
      return null;
    }
    return { url: parseSoundUrl(cached.url).href, wave: normalizeWave(Buffer.from(cached.wave, "base64")) };
  } catch {
    return null;
  }
}

export async function saveCustomSound(stateDir: string, url: URL, bytes: Buffer): Promise<void> {
  const normalized = normalizeWave(bytes);
  const file = path.join(stateDir, FILE);
  await noLinks(stateDir);
  await noLinks(file);
  await atomicWrite(file, JSON.stringify({ url: parseSoundUrl(url.href).href, wave: normalized.toString("base64") }));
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
    const req = request({
      hostname: address,
      servername: url.hostname,
      port: 443,
      path: url.pathname,
      method: "GET",
      agent: false,
      rejectUnauthorized: true,
      headers: { Host: url.hostname, Accept: "audio/wav, audio/x-wav, application/octet-stream", "Accept-Encoding": "identity" },
    }, (res) => {
      const length = Number(res.headers["content-length"] ?? 0);
      if (res.statusCode !== 200 || !Number.isSafeInteger(length) || length < 0 || length > MAX_BYTES ||
          (res.headers["content-encoding"] !== undefined && res.headers["content-encoding"] !== "identity")) {
        res.destroy();
        reject(new Error("Sound response rejected"));
        return;
      }
      const chunks: Buffer[] = [];
      let received = 0;
      res.on("data", (chunk: Buffer) => {
        received += chunk.length;
        if (received > MAX_BYTES) {
          res.destroy(new Error("Sound exceeds size limit"));
          return;
        }
        chunks.push(chunk);
      });
      res.on("end", () => resolve(Buffer.concat(chunks)));
      res.on("error", reject);
      res.on("aborted", () => reject(new Error("Sound response interrupted")));
    });
    const timer = setTimeout(() => req.destroy(new Error("Sound import timed out")), 10000);
    req.on("close", () => clearTimeout(timer));
    req.on("error", reject);
    req.end();
  });
  await saveCustomSound(stateDir, url, bytes);
}
