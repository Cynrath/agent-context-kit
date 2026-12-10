#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { checkArtifactDocs } from "./check-version-parity.mjs";

const file = process.argv[2];
if (!file) throw new Error("Usage: node scripts/check-npm-artifact.mjs <package.tgz>");

function tar(mode, ...entries) {
  return execFileSync("tar", [mode, file, ...entries], {
    encoding: "utf8",
    maxBuffer: 4 * 1024 * 1024,
    windowsHide: true,
  });
}

const listing = tar("-tzf").split(/\r?\n/).filter(Boolean);
function content(name) {
  const entry = `package/${name}`;
  if (listing.filter((item) => item === entry).length !== 1) {
    throw new Error(`Expected exactly one npm entry: ${name}`);
  }
  return tar("-xOzf", entry);
}

const source = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
const manifest = JSON.parse(content("package.json"));
if (
  manifest.name !== "@cynrath/agent-context-kit" ||
  manifest.version !== source.version ||
  manifest.bin?.ackit !== "./dist/cli/index.js" ||
  Object.keys(manifest.bin).length !== 1
) {
  throw new Error("npm identity or CLI bin mismatch");
}
if (!/^#!.*\bnode\b/.test(content("dist/cli/index.js")))
  throw new Error("npm CLI lacks Node shebang");

for (const workspace of ["ackit-desktop", "ackit-local-tools"]) {
  content(`dist/vendor/${workspace}/dist/index.js`);
}

const readme = content("README.md");
const canonical = readFileSync(new URL("../README.md", import.meta.url), "utf8");
if (readme.replaceAll("\r\n", "\n") !== canonical.replaceAll("\r\n", "\n")) {
  throw new Error("npm README differs from the canonical README");
}
const failures = checkArtifactDocs(readme, content("CHANGELOG.md"), source.version);
if (failures.length) throw new Error(`npm documentation mismatch: ${failures.join("\n")}`);

const digest = createHash("sha256").update(readFileSync(file)).digest("hex");
console.log(`npm artifact PASS (${source.version}; ${listing.length} entries; SHA-256 ${digest})`);
