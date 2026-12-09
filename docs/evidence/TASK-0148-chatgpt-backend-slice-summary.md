# TASK-0148 Evidence — backend slice (redacted, no secrets)

Scope of this round: backend foundation only (no panel UI yet). Panel
Settings → ChatGPT section, Overview slimming, locale additions, and live
user acceptance remain pending in TASK-0148 (not claimed).

## Upstream verification (research, not product egress)

- Source: `https://github.com/openai/tunnel-client` (`v0.0.22`, published
  2026-12-02), README + `docs/configuration.md` fetched 2026-12-08.
- Contract kept: `init --sample <sample> --profile <name> --tunnel-id
  <tunnel_id> --mcp-command ...`, `profiles list`, `doctor --profile
  [--explain]`, `run --profile <name> --mcp.command="..." 
  --mcp.stdio-failure-policy=exit`; `--config`/`--profile`/`--profile-file`
  mutually exclusive; profile dir `%APPDATA%\tunnel-client` on Windows,
  XDG/`~/.config/tunnel-client` on POSIX; key via `env:CONTROL_PLANE_API_KEY`
  (never plaintext YAML); full client required for init/profiles
  (runtime-only flavors rejected by the installer).
- Pinned `v0.0.22` full-client archives + SHA256 (release API digests,
  2026-12-08): win32-x64 `20dc2578…5e685727b1`, win32-arm64 `f49618f4…4dd1ddf`,
  linux-x64 `67056179…08295db644f60`, linux-arm64 `cc2a5778…5656f21661`,
  darwin-x64 `22a3988c…ca134930b02`, darwin-arm64 `85541db3…1d44f2d6a`
  (manifest carries exact names/sizes/URLs; macOS direct-ZIP refused,
  Homebrew-only with no bypass).

## Implementation (this round)

- `packages/desktop/assets/tunnel-client-manifest.json` (shipped via
  `assets`, vendored into the npm closure): pinned version, allowlisted base
  URL, per-platform asset/sha256/size/URL, archive limits, contract notes,
  verification + license notes.
- `packages/desktop/src/tunnel-client.ts` (new): canonical resolver
  (managed record → managed path → existing `locateTunnelClient` order),
  `describeTunnelClient` status (`missing/ready/incompatible/unverified`,
  status-only), `validateExternalClient` (absolute/basename/regular-file/
  pinned `--version`, rejects traversal/UNC), `installTunnelClient`
  (explicit-only; allowlist + no off-host redirect + size + SHA256 + ZIP
  traversal/symlink/entry guards + staging + executable/version verify +
  atomic activation + rollback; macOS refused; secrets never handled).
  Minimal stored/deflated ZIP reader (no new runtime dep).
- `packages/desktop/src/tunnel-profile.ts`: `tunnelId` field
  (`tunnel_…` full + namespaced), validated on save/load/resolve; absent in
  old profiles (backward compatible); never confused with the runtime key.
- `packages/desktop/src/settings-ui.ts`: snapshot profile type carries
  `tunnelId` through to the panel snapshot.
- `packages/desktop/src/index.ts`: narrow `tunnel-client` exports for the
  upcoming lifecycle/panel wiring.
- `docs/decisions/ADR-0042-explicit-tunnel-client-install.md`: supplements
  ADR-0038 — automatic download stays forbidden; explicit user-initiated
  install only, under the guards above.

## Tests (this round, fixture-only)

- `tests/unit/desktop/tunnel-client.test.ts` 11/11: manifest pin + hash
  spot-check, platform keys, version parse, managed-first + env fallback +
  missing, external accept/reject matrix, ZIP traversal/absolute rejection,
  install success + hash/redirect/version/macOS fail-closed.
- `tests/unit/desktop/tunnel-profile.test.ts` 8/8 (+1 new): tunnelId
  save/snapshot/reject/clear; old profiles stay valid.
- Regression: `webview-show` 12/12, `settings-ui` + `lifecycle` 34/34.
- Gates: `lint`/`format:check`/`typecheck`/`build` clean; `scan --ci` exit 0
  (Security 100/100, Readiness 98, only pre-existing duplicate-doc HIGH);
  `doctor` + `task doctor` PASS; `git diff --check` clean. No full `pnpm test`
  (broad matrix to CI). No live tunnel/key/user-state touched; no network in
  product code (research fetches only).
