import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";

const WORKFLOW = path.join(process.cwd(), ".github", "workflows", "ci.yml");
const RELEASE_WORKFLOW = path.join(process.cwd(), ".github", "workflows", "release.yml");

/** Supply-chain gate (REQ-SEC-004): every `uses:` must be a full commit SHA
 * with a human-readable version comment on the same or previous line. */
describe("CI workflow hardening", () => {
  const raw = readFileSync(WORKFLOW, "utf8");

  it("pins every action to a full 40-char commit SHA", () => {
    const usesLines = [...raw.matchAll(/^\s*-?\s*uses:\s*(\S+)\s*$/gm)].map(
      (match) => match[1] ?? "",
    );
    expect(usesLines.length).toBeGreaterThan(0);
    for (const ref of usesLines) {
      const [action, sha] = ref.split("@");
      expect(action, `unpinned action: ${ref}`).toBeTruthy();
      expect(sha, `action '${action}' not SHA-pinned: '${sha}'`).toMatch(/^[0-9a-f]{40}$/);
    }
  });

  it("carries a version comment for each pinned action", () => {
    expect(raw).toContain("# actions/checkout@v4");
    expect(raw).toContain("# actions/setup-node@v4");
    expect(raw).toContain("# pnpm/action-setup@v4");
  });

  it("scopes permissions to contents: read and has no publish/release workflow", () => {
    expect(raw).toContain("permissions:");
    expect(raw).toMatch(/contents:\s*read/);
    expect(raw).not.toMatch(/^\s*release:/m);
    // allow `publisher` field in manifest contract but forbid publish workflow steps
    expect(raw).not.toMatch(/\bpublish\b\s*:/i);
    expect(raw).not.toMatch(/\bvsce\s+publish\b/i);
    expect(raw.toLowerCase()).not.toContain("npm publish");
  });

  it("triggers only on master push/PR after the rebuild branch is retired", () => {
    const doc = parse(raw) as {
      on?: {
        push?: { branches?: string[] };
        pull_request?: { branches?: string[] };
      };
    };
    expect(doc.on?.push?.branches).toEqual(["master"]);
    expect(doc.on?.pull_request?.branches).toEqual(["master"]);
    expect(raw).not.toContain("rebuild/**");
  });

  it("covers the required matrix and hardening jobs", () => {
    type MatrixJob = {
      name?: string;
      "runs-on"?: string;
      needs?: string[];
      strategy?: {
        "fail-fast"?: boolean;
        matrix?: {
          os?: string[];
          node?: string[];
          event?: string[];
          exclude?: Record<string, string>[];
        };
      };
      steps: {
        name?: string;
        uses?: string;
        if?: string;
        shell?: string;
        env?: Record<string, string>;
        with?: Record<string, string>;
        run?: string;
      }[];
    };
    const doc = parse(raw) as { jobs: Record<string, MatrixJob> };
    const verify = doc.jobs["verify"];
    const packageSmoke = doc.jobs["package-smoke"];
    expect(verify, "verify job missing from ci.yml").toBeDefined();
    expect(packageSmoke, "package-smoke job missing from ci.yml").toBeDefined();

    // Expand the parsed matrix axes for one concrete event, then apply
    // the parsed excludes exactly as GitHub would. The event axis holds
    // the `${{ github.event_name }}` expression, so it is bound to the
    // event under test instead of taken as a literal value.
    const expand = (job: MatrixJob, eventName: string): Record<string, string>[] => {
      const matrix = job.strategy?.matrix ?? {};
      const axes = Object.entries(matrix).filter(
        (entry): entry is [string, string[]] => entry[0] !== "exclude" && Array.isArray(entry[1]),
      );
      let combos: Record<string, string>[] = [{}];
      for (const [axis, values] of axes) {
        combos = combos.flatMap((combo) =>
          values.map((value) =>
            axis === "event" ? { ...combo, [axis]: eventName } : { ...combo, [axis]: value },
          ),
        );
      }
      const excludes = matrix.exclude ?? [];
      return combos.filter(
        (combo) =>
          !excludes.some((excluded) =>
            Object.entries(excluded).every(([key, value]) => combo[key] === value),
          ),
      );
    };

    // Rendered check name: the templates asserted below map the real
    // `macos-15-intel` runner onto the historical `macos-latest` name.
    const renderVerifyName = (combo: Record<string, string>): string =>
      `verify ${combo["os"] === "macos-15-intel" ? "macos-latest" : combo["os"]} / node-${combo["node"]}`;
    const renderPackageSmokeName = (combo: Record<string, string>): string =>
      `package-smoke ${combo["os"] === "macos-15-intel" ? "macos-latest" : combo["os"]}`;

    for (const [label, job] of [
      ["verify", verify],
      ["package-smoke", packageSmoke],
    ] as const) {
      expect(job?.strategy?.matrix?.os, `${label} os axis`).toEqual([
        "ubuntu-latest",
        "windows-latest",
        "macos-15-intel",
        "macos-15",
      ]);
      expect(job?.strategy?.matrix?.event, `${label} event axis`).toEqual([
        "$" + "{{ github.event_name }}",
      ]);
      expect(job?.strategy?.matrix?.exclude, `${label} exclude`).toEqual([
        { os: "macos-15", event: "pull_request" },
      ]);
      expect(job?.["runs-on"], `${label} runs-on`).toBe("$" + "{{ matrix.os }}");
      expect(job?.strategy?.["fail-fast"], `${label} fail-fast`).toBe(false);
      expect(job?.needs, `${label} needs`).toEqual(["scope"]);
    }

    expect(verify?.strategy?.matrix?.node, "verify node axis").toEqual(["22", "24"]);
    expect(packageSmoke?.strategy?.matrix?.node, "package-smoke has no node axis").toBeUndefined();
    expect(verify?.name).toBe(
      "verify " +
        "$" +
        "{{ matrix.os == 'macos-15-intel' && 'macos-latest' || matrix.os }} / node-" +
        "$" +
        "{{ matrix.node }}",
    );
    expect(packageSmoke?.name).toBe(
      "package-smoke " + "$" + "{{ matrix.os == 'macos-15-intel' && 'macos-latest' || matrix.os }}",
    );

    const verifyPr = expand(verify as MatrixJob, "pull_request");
    const verifyPush = expand(verify as MatrixJob, "push");
    const smokePr = expand(packageSmoke as MatrixJob, "pull_request");
    const smokePush = expand(packageSmoke as MatrixJob, "push");

    expect(verifyPr).toHaveLength(6);
    expect(verifyPush).toHaveLength(8);
    expect(smokePr).toHaveLength(3);
    expect(smokePush).toHaveLength(4);

    const pairs = (combos: Record<string, string>[]): string[] =>
      combos.map((combo) => `${combo["os"]}/${combo["node"] ?? "22"}`).sort();
    expect(pairs(verifyPr)).toEqual([
      "macos-15-intel/22",
      "macos-15-intel/24",
      "ubuntu-latest/22",
      "ubuntu-latest/24",
      "windows-latest/22",
      "windows-latest/24",
    ]);
    expect(pairs(verifyPush)).toEqual([
      "macos-15-intel/22",
      "macos-15-intel/24",
      "macos-15/22",
      "macos-15/24",
      "ubuntu-latest/22",
      "ubuntu-latest/24",
      "windows-latest/22",
      "windows-latest/24",
    ]);
    expect(smokePr.map((combo) => combo["os"] ?? "").sort()).toEqual([
      "macos-15-intel",
      "ubuntu-latest",
      "windows-latest",
    ]);
    expect(smokePush.map((combo) => combo["os"] ?? "").sort()).toEqual([
      "macos-15",
      "macos-15-intel",
      "ubuntu-latest",
      "windows-latest",
    ]);

    // ARM64 (`macos-15`) only ever appears on push; Intel appears in both.
    for (const combo of [...verifyPr, ...smokePr]) {
      expect(combo["os"], "no ARM64 job may run on pull_request").not.toBe("macos-15");
      expect(combo["event"]).toBe("pull_request");
    }
    for (const combo of [...verifyPush, ...smokePush]) {
      expect(combo["event"]).toBe("push");
    }

    const verifyPrNames = verifyPr.map(renderVerifyName);
    const verifyPushNames = verifyPush.map(renderVerifyName);
    const smokePrNames = smokePr.map(renderPackageSmokeName);
    const smokePushNames = smokePush.map(renderPackageSmokeName);
    expect([...verifyPrNames].sort()).toEqual([
      "verify macos-latest / node-22",
      "verify macos-latest / node-24",
      "verify ubuntu-latest / node-22",
      "verify ubuntu-latest / node-24",
      "verify windows-latest / node-22",
      "verify windows-latest / node-24",
    ]);
    expect([...verifyPushNames].sort()).toEqual([
      "verify macos-15 / node-22",
      "verify macos-15 / node-24",
      "verify macos-latest / node-22",
      "verify macos-latest / node-24",
      "verify ubuntu-latest / node-22",
      "verify ubuntu-latest / node-24",
      "verify windows-latest / node-22",
      "verify windows-latest / node-24",
    ]);
    expect([...smokePrNames].sort()).toEqual([
      "package-smoke macos-latest",
      "package-smoke ubuntu-latest",
      "package-smoke windows-latest",
    ]);
    expect([...smokePushNames].sort()).toEqual([
      "package-smoke macos-15",
      "package-smoke macos-latest",
      "package-smoke ubuntu-latest",
      "package-smoke windows-latest",
    ]);
    for (const names of [verifyPrNames, verifyPushNames, smokePrNames, smokePushNames]) {
      expect(new Set(names).size, "check names must be unique").toBe(names.length);
    }

    // Both jobs prove the real runner/arch after setup-node, macOS only.
    for (const [label, job] of [
      ["verify", verify],
      ["package-smoke", packageSmoke],
    ] as const) {
      const steps = job?.steps ?? [];
      const setupNodeIndex = steps.findIndex((step) => step.uses?.includes("setup-node"));
      const archIndex = steps.findIndex((step) => step.name === "Verify native macOS architecture");
      expect(setupNodeIndex, `${label} setup-node step`).toBeGreaterThan(-1);
      expect(archIndex, `${label} arch step after setup-node`).toBeGreaterThan(setupNodeIndex);
      const archStep = steps[archIndex];
      expect(archStep?.if, `${label} arch step condition`).toBe("runner.os == 'macOS'");
      expect(archStep?.shell, `${label} arch step shell`).toBe("bash");
      expect(archStep?.env?.["TARGET_OS"], `${label} arch step env`).toBe("$" + "{{ matrix.os }}");
      const archRun = archStep?.run ?? "";
      for (const marker of [
        "set -euo pipefail",
        "$RUNNER_ARCH",
        "uname -m",
        "process.arch",
        "sw_vers -productVersion",
        "GITHUB_STEP_SUMMARY",
        "macos-15-intel) expected='X64/x86_64/x64'",
        "macos-15) expected='ARM64/arm64/arm64'",
        "*) exit 1",
        'test "$actual" = "$expected"',
      ])
        expect(archRun, `${label} arch step`).toContain(marker);
    }

    // Full Node 22/24 tests and the Node 22 tarball smoke stay intact.
    const verifyRuns = (verify?.steps ?? []).map((step) => step.run ?? "").join("\n");
    expect(verifyRuns).toContain("pnpm test");
    const smokeSetupNode = (packageSmoke?.steps ?? []).find((step) =>
      step.uses?.includes("setup-node"),
    );
    expect(smokeSetupNode?.with?.["node-version"]).toBe("22");
    const smokeRuns = (packageSmoke?.steps ?? []).map((step) => step.run ?? "").join("\n");
    expect(smokeRuns).toContain("smoke:package");

    const selfScan = doc.jobs["self-scan"];
    expect(selfScan, "self-scan job missing").toBeDefined();
    const selfScanRuns = (selfScan?.steps ?? []).map((step) => step.run ?? "").join("\n");
    expect(selfScanRuns).toContain("scan --ci");
  });

  it("enforces schema/CLI/version gates and real extension failures", () => {
    const doc = parse(raw) as {
      jobs: Record<string, { steps: { run?: string; "continue-on-error"?: boolean }[] }>;
    };
    const runs = doc.jobs["verify"]?.steps.map((step) => step.run ?? "").join("\n") ?? "";
    for (const marker of [
      "pnpm gen:schemas",
      "git diff --exit-code -- schemas",
      "pnpm smoke:cli",
      "node scripts/check-version-parity.mjs",
    ])
      expect(runs).toContain(marker);
    const extension = doc.jobs["extension"]?.steps ?? [];
    for (const step of extension) {
      expect(step["continue-on-error"]).not.toBe(true);
      expect(step.run ?? "").not.toMatch(/\|\|\s*(?:true|echo)|--diagnostic-level=warn/);
    }
    const commands = extension.map((step) => step.run ?? "").join("\n");
    for (const marker of [
      "run lint",
      "run typecheck",
      "run test:unit",
      "xvfb-run -a pnpm --filter ackit-vscode test",
      "node scripts/check-vsix.mjs",
      "pkg.version!==root.version",
    ])
      expect(commands).toContain(marker);
    expect(commands).not.toMatch(/ackit-vscode-\d+\.\d+\.\d+\.vsix/);
  });
});

/** Controlled-release gate: release.yml must stay a tags-only, npm-OIDC +
 * Marketplace-OIDC-gate, no-long-lived-token pipeline whose ordering
 * guarantees the Marketplace OIDC gate passes BEFORE npm publish and the
 * GitHub Release is created only after every publish + verification
 * (REQ-SEC-004/005, REQ-GOV-010). */
describe("release workflow hardening", () => {
  const raw = readFileSync(RELEASE_WORKFLOW, "utf8");

  it("exists and pins every action to a full 40-char commit SHA", () => {
    const usesLines = [...raw.matchAll(/^\s*-?\s*uses:\s*(\S+)\s*$/gm)].map(
      (match) => match[1] ?? "",
    );
    expect(usesLines.length).toBeGreaterThan(0);
    for (const ref of usesLines) {
      const [action, sha] = ref.split("@");
      expect(action, `unpinned action: ${ref}`).toBeTruthy();
      expect(sha, `action '${action}' not SHA-pinned: '${sha}'`).toMatch(/^[0-9a-f]{40}$/);
    }
  });

  it("triggers on version tags only — never on branch pushes", () => {
    expect(raw).toMatch(/tags:\s*\n\s*-\s*"v\*\.\*\.\*"/);
    const pushBlock = /on:\s*\n\s*push:\s*\n(?:.*\n)*?\s*permissions:/m.exec(raw)?.[0] ?? "";
    expect(pushBlock).not.toMatch(/branches:/);
  });

  it("grants exactly contents:write + id-token:write and nothing else", () => {
    expect(raw).toMatch(/permissions:\s*\n\s*contents:\s*write\s*\n\s*id-token:\s*write/);
    expect(raw).not.toMatch(/packages:\s*(read|write)/);
    expect(raw).not.toMatch(/deployments:\s*(?! )\S+/);
  });

  it("depends on no long-lived npm publish token or OTP secret", () => {
    expect(raw).not.toContain("NODE_AUTH_TOKEN");
    expect(raw).not.toContain("NPM_TOKEN");
    expect(raw).not.toContain("secrets.");
    expect(raw).not.toMatch(/\bOTP\b/i);
    expect(raw).toContain("--provenance");
  });

  it("gates on an anchored exact-tag regex, checkout identity, and package/version parity", () => {
    expect(raw).not.toContain("v[0-9]*.[0-9]*.[0-9]*)");
    expect(raw).toContain(
      'if [[ ! "' + "$" + "{TAG_NAME}" + '" =~ ^v[0-9]+\\.[0-9]+\\.[0-9]+$ ]]; then',
    );
    expect(raw).toContain('"' + "$" + "{TAG_COMMIT}" + '" != "' + "$" + "{HEAD_COMMIT}" + '"');
    expect(raw).toContain("'" + "$" + "{PKG_VERSION}" + "' does not match tag");
    expect(raw).toContain("@cynrath/agent-context-kit");
  });

  it("rejects malformed tags and accepts only exact vX.Y.Z releases (behavioral)", () => {
    const guard = raw.match(/if \[\[ ! "\$\{TAG_NAME\}" =~ (.+?) \]\]; then/);
    expect(guard, "release.yml must gate TAG_NAME on an anchored regex").not.toBeNull();
    const tagRule = new RegExp(guard?.[1] ?? "(?!)");
    const accepted = ["v0.1.1", "v1.0.0", "v12.34.56"];
    const rejected = ["v0.1.1foo", "v0.1.1-beta", "v0.1", "0.1.1", "v1.2.3.4", "v1a.2.3"];
    for (const tag of accepted) {
      expect(tagRule.test(tag), `exact tag '${tag}' must pass the shape gate`).toBe(true);
    }
    for (const tag of rejected) {
      expect(tagRule.test(tag), `malformed tag '${tag}' must fail the shape gate`).toBe(false);
    }
    expect(raw).toMatch(/::error::tag/);
    expect(raw).toContain("is not an exact vX.Y.Z release tag");
  });

  it("runs gates, VSIX build + preflight, and registry-absence check BEFORE npm publish", () => {
    const order = (marker: string): number => {
      const index = raw.indexOf(marker);
      expect(index, `release.yml missing marker '${marker}'`).toBeGreaterThan(-1);
      return index;
    };
    const tests = order("run: pnpm test");
    const vsixBuild = order("Build exact VSIX from tagged source");
    const preflight = order("- name: VSIX preflight");
    const audit = order('node scripts/check-npm-artifact.mjs "' + "$" + '{TARBALL_PATH}"');
    const smoke = order("run: pnpm run smoke:package");
    const absence = order("Confirm exact version is absent from the npm registry");
    const marketplace = order("Marketplace OIDC publish gate");
    const digest = order("Verify audited tarball digest before npm publication");
    const publish = order('run: npm publish "' + "$" + "{TARBALL_PATH}" + '" --access public');
    expect(tests).toBeLessThan(vsixBuild);
    expect(vsixBuild).toBeLessThan(preflight);
    expect(preflight).toBeLessThan(publish);
    expect(audit).toBeLessThan(smoke);
    expect(smoke).toBeLessThan(marketplace);
    expect(marketplace).toBeLessThan(digest);
    expect(digest).toBeLessThan(publish);
    expect(raw).toContain('run: pnpm run smoke:package "' + "$" + '{TARBALL_PATH}"');
    expect(absence).toBeLessThan(publish);
  });

  it("creates the GitHub Release only AFTER Marketplace OIDC gate + npm + re-verifications", () => {
    const publish = raw.indexOf(
      'run: npm publish "' + "$" + "{TARBALL_PATH}" + '" --access public',
    );
    const verify = raw.indexOf("Verify registry metadata, shasum, and dist-tag");
    const npxSmoke = raw.indexOf("npx consumer smoke");
    const mktGate = raw.indexOf("Marketplace OIDC publish gate");
    const mktVerify = raw.indexOf("Verify Marketplace still live after npm");
    const release = raw.indexOf("gh release create");
    expect(mktGate).toBeGreaterThan(-1);
    expect(mktVerify).toBeGreaterThan(-1);
    // Fail-closed ordering (TASK-0094): Marketplace must be live BEFORE npm
    // publishes, so npm can never run ahead of Marketplace again.
    expect(mktGate).toBeLessThan(publish);
    expect(publish).toBeGreaterThan(-1);
    expect(npxSmoke).toBeGreaterThan(publish);
    expect(verify).toBeGreaterThan(publish);
    expect(mktVerify).toBeGreaterThan(npxSmoke);
    expect(mktVerify).toBeGreaterThan(verify);
    expect(release).toBeGreaterThan(mktVerify);
  });

  it("publishes the recorded tarball and parses registry metadata safely", () => {
    expect(raw).toContain('npm publish "' + "$" + "{TARBALL_PATH}" + '"');
    expect(raw).toContain("dist.shasum --json");
    expect(raw).toContain("JSON.parse(require('fs').readFileSync(0,'utf8'))");
    expect(raw).toMatch(/seq 1 30/);
  });

  it.each([
    {
      scenario: "delayed visibility",
      visibleAfter: 46,
      shasum: "audited",
      latest: "0.0.1",
      exit: 0,
    },
    {
      scenario: "permanent absence",
      visibleAfter: 999,
      shasum: "audited",
      latest: "0.0.1",
      exit: 20,
    },
    {
      scenario: "tarball trails visible metadata",
      visibleAfter: 1,
      tarballAfter: 46,
      shasum: "audited",
      latest: "0.0.1",
      exit: 0,
    },
    {
      scenario: "visible metadata with missing tarball",
      visibleAfter: 1,
      tarballAfter: 999,
      shasum: "audited",
      latest: "0.0.1",
      exit: 20,
    },
    {
      scenario: "downloaded bytes differ",
      visibleAfter: 1,
      badBytes: true,
      shasum: "audited",
      latest: "0.0.1",
      exit: 23,
    },
    { scenario: "wrong shasum", visibleAfter: 1, shasum: "different", latest: "0.0.1", exit: 21 },
    { scenario: "wrong latest", visibleAfter: 1, shasum: "audited", latest: "0.0.0", exit: 22 },
  ])("runs the npm processing gate: $scenario", (fixture) => {
    const doc = parse(raw) as { jobs: { release: { steps: { name?: string; run?: string }[] } } };
    const step = doc.jobs.release.steps.find((item) =>
      item.name?.startsWith("Verify registry metadata, shasum, and dist-tag"),
    );
    if (!step?.run) throw new Error("Registry verification step missing");
    const bash =
      process.platform === "win32"
        ? path.resolve(
            execFileSync("git", ["--exec-path"], { encoding: "utf8", windowsHide: true }).trim(),
            "../../../bin/bash.exe",
          )
        : "bash";
    // Execute the actual workflow shell; replace only network calls and waits.
    // The delayed case exceeds the old 30-attempt budget without real sleeps.
    const stubs = String.raw`
attempts=0
npm() {
  case "$*" in
    "view @cynrath/agent-context-kit@$RELEASE_VERSION version")
      attempts=$((attempts + 1))
      [ "$attempts" -ge "$MOCK_VISIBLE_AFTER" ] ;;
    "view @cynrath/agent-context-kit@$RELEASE_VERSION dist.shasum --json")
      printf '"%s"\n' "$MOCK_SHASUM" ;;
    "view @cynrath/agent-context-kit dist-tags.latest")
      printf '%s\n' "$MOCK_LATEST" ;;
    *) return 99 ;;
  esac
}
curl() {
  local output=""
  while [ "$#" -gt 0 ]; do
    if [ "$1" = "--output" ]; then
      output="$2"
      break
    fi
    shift
  done
  if [ "$attempts" -lt "$MOCK_TARBALL_AFTER" ]; then
    printf '404'
  else
    printf '%s' "$MOCK_BYTES" > "$output"
    printf '200'
  fi
}
TARBALL_SHA256=$(node -e 'process.stdout.write(require("crypto").createHash("sha256").update("audited bytes", "utf8").digest("hex"))')
sleep() { :; }
`;
    const result = spawnSync(bash, ["--noprofile", "--norc", "-c", `${stubs}\n${step.run}`], {
      encoding: "utf8",
      windowsHide: true,
      // Stubbed shell only (sleeps replaced); 10s was tight on loaded
      // macOS runners (ETIMEDOUT flake in CI). Assertions unchanged.
      timeout: 30_000,
      env: {
        ...process.env,
        RELEASE_VERSION: "0.0.1",
        TARBALL_SHASUM: "audited",
        MOCK_VISIBLE_AFTER: String(fixture.visibleAfter),
        MOCK_TARBALL_AFTER: String(fixture.tarballAfter ?? 1),
        MOCK_BYTES: fixture.badBytes ? "wrong bytes" : "audited bytes",
        MOCK_SHASUM: fixture.shasum,
        MOCK_LATEST: fixture.latest,
      },
    });
    expect(result.error).toBeUndefined();
    expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(fixture.exit);
  });

  it("verifies registry tarball bytes with portable Node crypto (no GNU sha256sum --check)", () => {
    const doc = parse(raw) as { jobs: { release: { steps: { name?: string; run?: string }[] } } };
    const step = doc.jobs.release.steps.find((item) =>
      item.name?.startsWith("Verify registry metadata, shasum, and dist-tag"),
    );
    if (!step?.run) throw new Error("Registry verification step missing");
    const run = step.run;
    expect(run).not.toContain("sha256sum --check");
    expect(run).toContain('require("crypto")');
    expect(run).toContain('createHash("sha256")');
    expect(run).toContain("REGISTRY_ACTUAL_SHA");
    expect(run).toContain('"' + "$" + '{REGISTRY_DOWNLOAD}"');
    expect(run).toContain(
      "::error::downloaded npm tarball SHA-256 differs from the audited artifact",
    );
    expect(run).toContain("exit 23");
  });

  it("keeps GitHub Release after every publish and final verification last (failed publish aborts first)", () => {
    const releaseStep = raw.indexOf("- name: Create GitHub Release and attach audited VSIX");
    expect(releaseStep).toBeGreaterThan(-1);
    const finalStep = raw.indexOf("- name: Final public-surface verification");
    expect(finalStep).toBeGreaterThan(releaseStep);
    expect(finalStep).toBe(raw.lastIndexOf("- name:"));
    // No publish may occur after the Release (verification-only tail).
    const tail = raw.slice(releaseStep);
    const releaseCreateAt = tail.indexOf("gh release create");
    const afterRelease = tail.slice(releaseCreateAt + "gh release create".length);
    expect(afterRelease).not.toMatch(/npm publish/);
    expect(afterRelease).not.toMatch(/vsce publish/);
    expect(raw).toContain("set -euo pipefail");
  });

  it("publishes one audited VSIX with pinned Marketplace OIDC, before npm, without PAT", () => {
    const doc = parse(raw) as { jobs: { release: { steps: { name?: string; run?: string }[] } } };
    const steps = doc.jobs.release.steps;
    const gateIndex = steps.findIndex((step) =>
      step.name?.startsWith("Marketplace OIDC publish gate"),
    );
    const npmIndex = steps.findIndex((step) => step.name?.startsWith("Publish to npm via OIDC"));
    const preflight = steps.findIndex((step) => step.name?.startsWith("VSIX preflight"));
    const absence = steps.findIndex((step) =>
      step.name?.startsWith("Confirm exact version is absent"),
    );
    expect(gateIndex).toBeGreaterThan(preflight);
    expect(gateIndex).toBeGreaterThan(absence);
    expect(gateIndex).toBeLessThan(npmIndex);
    const gate = steps[gateIndex]?.run ?? "";
    const publish =
      'npx --yes @vscode/vsce@4.1.1 publish --oidc --packagePath "' + "$" + '{VSIX_PATH}"';
    expect(gate.split(publish)).toHaveLength(2);
    expect(raw.split(publish)).toHaveLength(2);
    expect(gate.indexOf("VSIX SHA changed before Marketplace publish")).toBeLessThan(
      gate.indexOf(publish),
    );
    expect(gate.indexOf("Marketplace target already exists")).toBeLessThan(gate.indexOf(publish));
    expect(gate.indexOf("Marketplace OIDC gate PASS")).toBeGreaterThan(gate.indexOf(publish));
    expect(gate).toContain("set -euo pipefail");
    expect(gate).toContain("seq 1 75");
    expect(gate).toContain("npm publication blocked");
    expect(raw).not.toContain("--skip-duplicate");
    expect(raw).not.toContain("--skipDuplicate");
    expect(raw).not.toContain("secrets.");
    expect(raw).not.toContain("--azure-credential");
    expect(raw).not.toMatch(/--pat(\s|=|$)/);
    expect(raw).not.toMatch(/\bvsce login\b/i);
    expect(raw).toContain("VSCE_PAT must not be set");
  });

  it.each([
    {
      scenario: "success",
      existing: "0.5.5",
      publishExit: "0",
      visible: "1",
      sha: "audited",
      exit: 0,
      published: true,
    },
    {
      scenario: "OIDC rejection",
      existing: "0.5.5",
      publishExit: "17",
      visible: "1",
      sha: "audited",
      exit: 17,
      published: true,
    },
    {
      scenario: "duplicate target",
      existing: "0.6.0",
      publishExit: "0",
      visible: "1",
      sha: "audited",
      exit: 64,
      published: false,
    },
    {
      scenario: "newer target",
      existing: "0.7.0",
      publishExit: "0",
      visible: "1",
      sha: "audited",
      exit: 64,
      published: false,
    },
    {
      scenario: "SHA mismatch",
      existing: "0.5.5",
      publishExit: "0",
      visible: "1",
      sha: "wrong",
      exit: 61,
      published: false,
    },
    {
      scenario: "visibility timeout",
      existing: "0.5.5",
      publishExit: "0",
      visible: "0",
      sha: "audited",
      exit: 66,
      published: true,
    },
  ])(
    "runs Marketplace OIDC shell gate: $scenario",
    (fixture) => {
      const doc = parse(raw) as { jobs: { release: { steps: { name?: string; run?: string }[] } } };
      const step = doc.jobs.release.steps.find((item) =>
        item.name?.startsWith("Marketplace OIDC publish gate"),
      );
      if (!step?.run) throw new Error("Marketplace OIDC gate missing");
      const bash =
        process.platform === "win32"
          ? path.resolve(
              execFileSync("git", ["--exec-path"], { encoding: "utf8", windowsHide: true }).trim(),
              "../../../bin/bash.exe",
            )
          : "bash";
      const stubs = String.raw`
published=0
sha256sum() { printf '%s  fixture\n' "$MOCK_SHA"; }
sleep() { :; }
npx() {
  case "$1 $2 $3" in
    "--yes @vscode/vsce@4.1.1 show")
      ver="$MOCK_EXISTING"
      if [ "$published" -eq 1 ] && [ "$MOCK_VISIBLE" -eq 1 ]; then ver="$RELEASE_VERSION"; fi
      printf '{"publisher":{"publisherName":"Cynrath"},"extensionName":"ackit-vscode","versions":[{"version":"%s"}]}\n' "$ver" ;;
    "--yes @vscode/vsce@4.1.1 publish")
      [ "$#" -eq 6 ] && [ "$4" = '--oidc' ] && [ "$5" = '--packagePath' ] && [ "$6" = "$VSIX_PATH" ] || return 98
      printf 'OIDC_PUBLISH\n'
      published=1
      return "$MOCK_PUBLISH_EXIT" ;;
    *) return 99 ;;
  esac
}
`;
      const result = spawnSync(bash, ["--noprofile", "--norc", "-c", `${stubs}\n${step.run}`], {
        encoding: "utf8",
        windowsHide: true,
        timeout: 45_000,
        env: {
          ...process.env,
          VSCE_PAT: "",
          VSIX_PATH: RELEASE_WORKFLOW.replaceAll("\\", "/"),
          VSIX_SHA256: "audited",
          RELEASE_VERSION: "0.6.0",
          MOCK_EXISTING: fixture.existing,
          MOCK_PUBLISH_EXIT: fixture.publishExit,
          MOCK_VISIBLE: fixture.visible,
          MOCK_SHA: fixture.sha,
        },
      });
      expect(result.error).toBeUndefined();
      expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(fixture.exit);
      expect((result.stdout.match(/OIDC_PUBLISH/g) ?? []).length).toBe(fixture.published ? 1 : 0);
    },
    60_000,
  );

  it("keeps the post-npm Marketplace verification read-only", () => {
    const mktGate = raw.indexOf("Marketplace OIDC publish gate");
    const npmPublish = raw.indexOf('run: npm publish "' + "$" + '{TARBALL_PATH}" --access public');
    const mktVerify = raw.indexOf("Verify Marketplace still live after npm");
    expect(mktGate).toBeGreaterThan(-1);
    expect(mktGate).toBeLessThan(npmPublish);
    expect(mktVerify).toBeGreaterThan(npmPublish);
    const verifyBlock = raw.slice(
      mktVerify,
      raw.indexOf("Create GitHub Release and attach audited VSIX"),
    );
    expect(verifyBlock).not.toMatch(/\bnpx[^\n]*\bpublish\b/);
    expect(verifyBlock).not.toContain("run: npm publish");
    expect(verifyBlock).not.toContain("run: vsce publish");
    expect(verifyBlock).toContain("show Cynrath.ackit-vscode --json");
  });

  it("audits the exact VSIX before any publish and binds its SHA-256 to publish + Release", () => {
    const preflight = raw.indexOf("- name: VSIX preflight");
    const npmPublish = raw.indexOf(
      'run: npm publish "' + "$" + "{TARBALL_PATH}" + '" --access public',
    );
    expect(preflight).toBeGreaterThan(-1);
    expect(preflight).toBeLessThan(npmPublish);
    expect(raw).toContain("VSIX_SHA256");
    expect(raw).toContain('sha256sum "' + "$" + '{VSIX_PATH}"');
    expect(raw).toContain("extension/package.json");
    expect(raw).toContain("extension/readme.md");
    expect(raw).toContain("extension/changelog.md");
    expect(raw).toContain("publisher");
    expect(raw).toContain("Cynrath");
    expect(raw).toContain("node_modules");
    expect(raw).toContain("2097152");
    expect(raw).toContain("check-offline-egress.mjs");
    // Release attaches the exact audited artifact and proves SHA equality.
    expect(raw).toContain('"' + "$" + '{VSIX_PATH}"');
    expect(raw).toContain("gh release download");
    expect(raw).toContain("Release asset SHA");
  });

  it("prevents duplicate simultaneous releases via a concurrency group", () => {
    expect(raw).toMatch(/concurrency:\s*\n\s*group:\s*release-/);
    expect(raw).toMatch(/cancel-in-progress:\s*false/);
  });

  it("parses as strict YAML with tags-only push semantics (startup-failure guard)", () => {
    const doc = parse(raw) as {
      on?: {
        push?: { tags?: string[]; branches?: string[] };
        pull_request?: unknown;
        workflow_dispatch?: unknown;
      };
      jobs?: Record<string, unknown>;
      permissions?: Record<string, string>;
    };
    expect(doc.on?.push?.tags).toContain("v*.*.*");
    expect(doc.on?.push?.branches).toBeUndefined();
    expect(doc.on?.pull_request).toBeUndefined();
    expect(doc.on?.workflow_dispatch).toBeUndefined();
    expect(Object.keys(doc.jobs ?? {})).toEqual(["release"]);
    expect(doc.permissions).toEqual({ contents: "write", "id-token": "write" });
  });

  it("uses a fresh isolated consumer with unique cache, no global mutation, and bounded retries", () => {
    expect(raw).toContain("Fresh isolated registry consumer");
    expect(raw).toContain("mktemp -d");
    expect(raw).toContain("npm_config_cache");
    expect(raw).toContain('npm install --prefix "' + "$" + "{CONSUMER_TMP}" + '"');
    expect(raw).toContain("@cynrath/agent-context-kit@" + "$" + "{RELEASE_VERSION}");
    expect(raw).toContain('node_modules/.bin/ackit" --version');
    expect(raw).toContain('grep -qx "' + "$" + "{RELEASE_VERSION}" + '"');
    expect(raw).toContain("--help");
    // No direct global install step (echo in release notes is fine, but no `run: npm install --global`)
    expect(raw).not.toMatch(/\n\s*run:\s*npm install --global/);
    expect(raw).not.toMatch(/\n\s*run:\s*npm install -g/);
    expect(raw).toMatch(/seq 1 6/);
    // Fresh consumer must be before secondary npx and before release
    const fresh = raw.indexOf("Fresh isolated registry consumer");
    const secondary = raw.indexOf("Required npx consumer smoke");
    const release = raw.indexOf("gh release create");
    expect(fresh).toBeGreaterThan(-1);
    expect(secondary).toBeGreaterThan(fresh);
    expect(release).toBeGreaterThan(secondary);
    const npxStep = raw.slice(secondary, raw.indexOf("Verify Marketplace still live after npm"));
    expect(npxStep).toContain('cd "' + "$" + '{NPX_TMP}/consumer"');
    expect(npxStep).toContain('npm_config_cache="' + "$" + '{NPX_TMP}/cache"');
    expect(npxStep).toContain("set -euo pipefail");
    expect(npxStep).not.toMatch(/warning|\|\|\s*true/);
  });

  it("keeps release summary version-neutral (no hard-coded v0.2.0)", () => {
    expect(raw).not.toContain("v0.2.0");
    expect(raw).toContain("v" + "$" + "{RELEASE_VERSION}");
    expect(raw).toContain("AgentContextKit v" + "$" + "{RELEASE_VERSION}" + " release");
  });

  it("bounds final Marketplace stale-read retries and still fails closed", () => {
    const doc = parse(raw) as { jobs: { release: { steps: { name?: string; run?: string }[] } } };
    const final = doc.jobs.release.steps.at(-1);
    expect(final?.name).toContain("Final public-surface verification");
    const run = final?.run ?? "";
    expect(run).toMatch(/for attempt in \$\(seq 1 6\); do/);
    expect(run).toContain('if [ "' + "$" + '{attempt}" -lt 6 ]; then sleep 10; fi');
    expect(run).toContain('"' + "$" + '{MKT_FINAL}" = "' + "$" + '{RELEASE_VERSION}"');
    expect(run).toContain("exit 91");
    expect(run).not.toMatch(/\|\|\s*true|vsce.*publish/);
  });
});
