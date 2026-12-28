# CI Guide

## Recommended pipeline (implemented in `.github/workflows/ci.yml`)

Matrix: **ubuntu + windows + macos × Node 22 + 24**.

The required `verify macos-latest …` / `package-smoke macos-latest` check
names run on the real **`macos-15-intel`** runner label (the historical
name is kept so branch-protection rules keep matching); a
`Verify native macOS architecture` step proves the real label tuple
(`X64/x86_64/x64`) in the job log and step summary. Real **`macos-15`**
ARM64 jobs (`ARM64/arm64/arm64`) run only on `master` push — they are
excluded from pull requests — so PR feedback stays Intel-only while
master CI exercises both Mac architectures with the same steps.

```yaml
- uses: pnpm/action-setup@v4 # installed first (pinned SHA in ci.yml)
- uses: actions/setup-node@v4 # with `cache: 'pnpm'` (pinned SHA in ci.yml)
- run: pnpm install --frozen-lockfile --prefer-offline
- run: pnpm lint
- run: pnpm format:check
- run: pnpm typecheck
- run: pnpm build
- run: pnpm test
```

Single content-addressable pnpm store cache per job (lockfile + OS/arch
keyed, resolved via `pnpm store path`). No second cache layer; a cache
miss falls back to a normal frozen install. `--prefer-offline` reuses the
warm store when possible without ever forcing `--offline` on a cold miss.
`node_modules`, approval state, vault, test results and build output are
never cached. Remote warm-run savings are still under observation and no
percentage gain is claimed.

The committed `ci.yml` additionally pins every action by full commit SHA and
runs package smoke, a dogfood self-scan (`doctor` + `scan --ci`), and the
full test suite (including MCP conformance tests) on every matrix job.

## GitHub Action distribution

The Action keeps `command`, `args`, `fail-threshold`, `upload-sarif` and the
`findings-json` / `sarif-path` outputs. Pin a published tag or full commit SHA.
It sets up Node 24 and the exact pnpm version from its own `package.json`, then
installs the frozen lockfile and builds in the Action checkout. Setup requires
registry access; the resulting CLI execution is offline and scans the consumer's
working directory. Consumer dependencies and scripts are never installed or run.

`fail-threshold` is inclusive (`low|medium|high|critical`) for scan findings and
optimize suggestions, ignores explicitly policy-suppressed findings, and cannot
clear a nonzero CLI exit code. The original command JSON stays intact. SARIF is
generated only when requested and is not uploaded automatically. Consumers need
`contents: read`; SARIF upload is a separate opt-in step with its own permissions.
Use the Action outputs to locate generated files rather than guessing paths.

For `drift check`, blocking maps to high and warning maps to medium for the
Action threshold; CLI `--ci` errors are still preserved independently. Its
task-level SARIF results have no fabricated file location. SARIF file paths are
URI-encoded, including spaces, reserved characters and Unicode.

`pnpm run smoke:action` exports clean source into a separate Action checkout,
installs/builds it and scans an unrelated Git fixture without consumer runtime
files. `pnpm run smoke:action --ref vX.Y.Z` repeats the check from a release tag.
ADR-0034 records the source distribution decision; generated `dist` is untracked.

## Using ACKit as a gate in your repo

```bash
ackit scan --ci                      # exit 1 at/over severityThreshold
ackit scan --changed --ci            # only working-tree changes
ackit scan --baseline ackit-baseline.json   # fail on NEW findings only
```

Write a baseline after triaging an existing backlog:

```bash
ackit scan --write-baseline ackit-baseline.json
```

Commit the baseline; it stores fingerprints/paths only — never evidence text,
so no secret can leak through it.

## Caching

Scan cache lives under `.ackit/cache` keyed by content hash + rule version +
config/policy digests. `ackit cache clean` removes ONLY that tree. Add
`.ackit/` to your `.gitignore`.

## Local branch-switch build hygiene

`dist/` is git-ignored and survives `git switch`. After switching branches
(especially between release lines, e.g. maintenance and development), run
`pnpm build` before using the repository-built CLI (`node dist/cli/index.js`)
so validation never runs one branch's source against another branch's stale
`dist/`.

## Controlled release publication

Only an explicitly authorized annotated version tag triggers `release.yml`.
The maintainer configures Marketplace Trusted Publishing for the repository
and workflow once; npm Trusted Publishing is configured separately. The
workflow audits the exact VSIX and npm tarball, checks their documentation
against the candidate version, and runs a fresh tarball consumer. It uses
pinned `@vscode/vsce@4.1.1 publish --oidc` and verifies Marketplace before npm
OIDC/provenance. It then verifies both registries and isolated npm and npx
consumers before attaching the audited VSIX to the GitHub Release. No PAT or
long-lived token is needed. A duplicate target or failed gate is a blocker,
not permission to republish or move a tag. See ADR-0033's latest amendment.


## Protected-branch documentation changes

The master ruleset requires the named platform matrix checks
(`verify …`, `package-smoke …`, `extension / node-22`, `self-scan`,
action smoke). To keep docs-only PRs mergeable without running code
checks for prose changes, those jobs no longer skip on `DOCS_ONLY`: they
run a disclosed **light mode** (frozen install, lint/format, text hygiene,
docs contract tests for `verify`; build + version probe for
`package-smoke`; manifest contract + version parity for `extension`) and
state in the step summary that full build/test/smoke was intentionally
skipped. Light success is docs-scope proof only — never quote it as full
product proof. Any code, test, script, or mixed change classifies FULL
(`scripts/ci-scope.mjs`, fail-closed on uncertainty) and runs everything.
Changes to this CI guide or the workflow itself require FULL validation.
