# ADR-0040: Desktop custom sound upload and URL import (WAV + MP3)

Status: Proposed · Date: 2026-12-01 · Scope: TASK-0132 Phase-3 (team task-6)

## Context

TASK-0132 requires Phase-3 local MP3/WAV upload plus the existing HTTPS URL
import, sharing one offline decoder/validation path, with M4A/AAC/OGG/FLAC
explicitly rejected unless a safe local decode is proven. The prior
implementation (`packages/desktop/src/approval-sound.ts`) accepted only PCM
WAV over HTTPS. No FFmpeg download, third-party binary, shell, cloud service,
or ambient egress may be introduced; any new dependency needs a
license/size/packaging/offline/security note (this record).

## Decision

1. One shared offline path: `validateAndNormalize` in
   `packages/desktop/src/approval-sound.ts`. Both the `import-sound` (URL)
   and the new `upload-sound` (panel file picker, basename + base64 over the
   authed loopback) funnel through signature detection + full decode before
   anything is cached.
2. Bounds (fail-closed, same for both paths): compressed input ≤ 2 MiB;
   decoded PCM ≤ 512 KiB and ≤ 5 s; mono/stereo, 8–48 kHz, 16-bit PCM; MP3
   decode under a 10 s deadline. A structural MP3 frame-walk (ID3v2/ID3v1
   aware) pre-bounds the WASM work so at most ~5 s of audio is ever decoded.
3. Format policy: WAV normalized structurally (non-audio chunks dropped);
   MP3 (MPEG Layer III frame sync or ID3) decoded to PCM and rebuilt as a
   minimal WAV. M4A/MP4 (`ftyp`), AAC/ADTS (Layer-00), OGG (`OggS`), FLAC
   (`fLaC`), AIFF (`FORM`), WMA, playlists/manifests (`#`, `[`, `<`, `{`,
   `EXTM3U`, `File1=`), video and remote references are explicitly rejected
   — never accepted by renamed extension. Polyglot/trailers are rejected by
   exact RIFF-size accounting (WAV) and full frame-chain consumption (MP3);
   decoded PCM never carries container metadata.
4. Cache: atomic `approval-sound.json` (`noLinks` + `atomicWrite`) holding
   `{url, wave}` (URL imports, backward-compatible with existing caches) or
   `{fileName, wave}` (uploads, basename only — no server-side path is ever
   opened). Validation precedes the write, so a failed import keeps the old
   cache and the old `approvalSound` pref. Invalid cache reads fail closed
   to `null`; the resident approval path (`lifecycle.ts` `show` wrapper)
   falls back to the safe default chime, and keeps working with the panel
   closed (state-dir read, no panel involvement).
5. Panel: presets stay (`chime`/`soft`/`single`/`off`, select option relabeled
   to the existing `Özel ses dosyası` key) plus `Custom sound file` upload
   (file picker, ≤2 MiB client pre-check) and the existing URL import (HTTPS
   guards unchanged: public host/DNS pin, TLS + Host verification, no
   redirect/credential/query, strict deadline/size, no ambient creds).
   `preview-sound` returns one-shot WAV bytes (custom cache or offline
   preset synthesis mirroring the native two-note chime math); the panel
   plays them through a single `Audio` element (stop/replay sane, no
   overlap), never touches the broker (no approval side-effects), and plays
   nothing when muted (`off`) or when the cache is invalid.
6. Native helper (`native/Approval.cs`) is unchanged: it already plays only
   validated WAV bytes via `SoundPlayer`, mutes on `off`, and falls back to
   the built-in chime when custom bytes fail validation.

## New dependency evaluation: `@audio/decode-mp3@1.3.1`

Required because Node has no built-in MP3 decoder and the constraints forbid
FFmpeg downloads, third-party binaries, shells, and cloud services. A
bundled pure-offline WASM build of mpg123 is the only option that keeps the
decode local, deterministic, and unit-testable on every platform (including
Linux CI, where no Windows OS codec exists).

- License: MIT (`audiojs/decode`), transitive `mpg123-decoder` MIT (Ethan
  Halsall) + `@wasm-audio-decoders/common` MIT. No copyleft; no attribution
  beyond the bundled LICENSE files. Consumer `pnpm licenses` surface stays
  MIT-only for this subtree.
- Size: `@audio/decode-mp3` ~102 KiB unpacked, `mpg123-decoder` ~191 KiB
  (of which the embedded WASM build `dist/mpg123-decoder.min.js` ~79 KiB),
  `@wasm-audio-decoders/common` ~59 KiB. Total ≈ 350 KiB unpacked, shipped
  inside `@cynrath/ackit-desktop/dist` via the normal `pnpm`/`tsc` bundle —
  no separate download, installer step, or system codec dependency.
- Packaging: regular npm dependency of `@cynrath/ackit-desktop`
  (`packages/desktop/package.json`); pinned `1.3.1` in `pnpm-lock.yaml`.
  Loaded by dynamic `import("@audio/decode-mp3")` only on the MP3 path, so
  WAV-only installs never pay init cost; import failure fails closed with
  "use a WAV file" (covered by the `no-decoder` test via injected stub).
- Offline: the WASM module is embedded in the published package; decode
  performs zero network I/O (verified by `scan --ci` / offline-egress gate:
  product code opens sockets only to the pinned sound host for explicit URL
  imports and to loopback for the panel).
- Security: input bounded (≤2 MiB, frame-walk pre-check ≤5 s) before WASM
  entry; decoder output re-validated (channels/rate/frames/PCM budget)
  before caching; decoder errors map to generic "malformed MP3" failures
  with no path, host, or byte content in messages; no shell, no child
  process, no ambient credentials (URL path reuses the pinned-address HTTPS
  fetch with `agent: false`).

## Alternatives rejected

- FFmpeg download / system `ffmpeg` shell-out: violates the no-download /
  no-shell / no-third-party-binary constraint and is untestable offline.
- Windows-only OS codec (Media Foundation/MCI) in the native helper:
  leaves the server-side validation without a decoder, is untestable on
  Linux CI, and still needs an MP3→WAV step the helper cannot do with
  `SoundPlayer` alone.
- Accepting M4A/AAC/OGG/FLAC by extension or by partial sniffing: rejected —
  explicit error until a safe local decode is proven with tests (none is
  bundled by this change).

## Consequences and verification

- `tests/unit/desktop/approval-sound.test.ts` (+ new upload/preview/persist
  cases): tiny synthetic fixtures only — generated silent MP3 frames
  (valid MPEG-1 Layer III headers + zeroed payload, decoded to silence by
  the bundled decoder) and synthetic PCM WAVs. No real audio, no network.
- Bounds/failure matrix: bad header, oversize (>2 MiB in / >512 KiB PCM /
  >5 s), fake-renamed FLAC/OGG/MP4/playlist/polyglot, no-decoder stub,
  decode timeout stub, invalid/private/credentialed/non-HTTPS URLs,
  failed-replace-keeps-old-cache, mute/off, custom persist + restart
  re-read, panel-closed read, invalid-cache fallback — all offline.
- Panel contract (`panel.js` `__ackitSoundPreview` hook): single-play, no
  overlap, stop/replay, mute-plays-nothing, preview-never-decides.
