#!/usr/bin/env node
/**
 * Vendor private workspace outputs into the root dist closure (npm-first).
 *
 * Root `dist/` keeps importing `@cynrath/ackit-local-tools` and
 * `@cynrath/ackit-desktop` as bare specifiers, but those packages are
 * private workspaces that are NEVER published to the registry. This script
 * (run from `prepack`, after `pnpm build`) copies the built workspace trees
 * into `dist/vendor/<name>/` — preserving each package's internal relative
 * layout (dist, assets, native, tray subtrees) so every relative
 * `import.meta.url`, asset, and C# source lookup keeps working untouched —
 * and rewrites only the cross-package bare specifiers to relative paths.
 *
 * Design notes (ADR-0039 npm-first addendum track):
 * - native exe files under the vendor tree are excluded: platform build
 *   artifacts are rebuilt on the consumer machine by `prepare` from the
 *   shipped C# sources (digest-pinned, offline, Windows csc built-in).
 * - sourcemap `.map` files are shipped (debug only, never executed).
 * - `package.json` is NOT modified here: the root manifest permanently
 *   declares the workspace prod dependencies in `dependencies` (verified
 *   below against the workspace manifests), so the packed manifest is
 *   publish-clean with zero `workspace:` entries.
 * - Idempotent: the vendor dir is rebuilt from scratch every run; rewrites
 *   only match bare specifiers, so re-running over an already-vendored
 *   tree is a no-op for imports.
 *
 * Fails closed (non-zero exit, no partial vendor dir) when:
 * - a workspace prod dependency is missing from (or range-mismatched with)
 *   the root `dependencies`;
 * - a vendored file is missing (fonts, notices, entry points);
 * - any bare `@cynrath/ackit-*` specifier remains in shipped `.js`/`.d.ts`.
 */
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = fileURLToPath(new URL("../", import.meta.url));
const DIST = path.join(repoRoot, "dist");
const VENDOR = path.join(DIST, "vendor");

const WORKSPACES = [
  {
    name: "@cynrath/ackit-local-tools",
    src: "local-tools",
    dir: "ackit-local-tools",
    entry: "dist/index.js",
    copy: [
      { from: "dist", to: "dist", pruneExe: true },
      { from: "assets", to: "assets" },
      { from: "THIRD-PARTY-NOTICES.md", to: "THIRD-PARTY-NOTICES.md" },
      { from: "LICENSE", to: "LICENSE" },
      { from: "README.md", to: "README.md" },
    ],
  },
  {
    name: "@cynrath/ackit-desktop",
    src: "desktop",
    dir: "ackit-desktop",
    entry: "dist/index.js",
    copy: [
      { from: "dist", to: "dist", pruneExe: true },
      { from: "assets", to: "assets" },
      { from: "native", to: "native" },
      { from: "tray", to: "tray" },
      { from: "THIRD-PARTY-NOTICES.md", to: "THIRD-PARTY-NOTICES.md" },
      { from: "LICENSE", to: "LICENSE" },
      { from: "README.md", to: "README.md" },
    ],
  },
];

function fail(message) {
  console.error(`ackit:vendor-workspaces: ${message}`);
  process.exit(1);
}

function readJson(p) {
  return JSON.parse(readFileSync(p, "utf8"));
}

function listJsFiles(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) {
      if (name === "node_modules") continue;
      listJsFiles(full, out);
    } else if (name.endsWith(".js") || name.endsWith(".d.ts")) {
      out.push(full);
    }
  }
  return out;
}

function pruneExeFiles(dir) {
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) pruneExeFiles(full);
    else if (name.endsWith(".exe")) rmSync(full, { force: true });
  }
}

function main() {
  const rootPkg = readJson(path.join(repoRoot, "package.json"));
  // 1) Closure check: every workspace prod dep must be a root dependency
  // with the identical range (single source of truth, enforced here).
  for (const ws of WORKSPACES) {
    const wsPkg = readJson(path.join(repoRoot, "packages", ws.src, "package.json"));
    const deps = wsPkg.dependencies ?? {};
    for (const [dep, range] of Object.entries(deps)) {
      if (dep.startsWith("@cynrath/")) continue; // vendored, not installed
      const rootRange = rootPkg.dependencies?.[dep];
      if (rootRange === undefined) {
        fail(`root dependencies missing workspace dep ${dep} (required by ${ws.name})`);
      }
      if (rootRange !== range) {
        fail(
          `range mismatch for ${dep}: root ${JSON.stringify(rootRange)} vs ${ws.name} ${JSON.stringify(range)} (align both manifests)`,
        );
      }
    }
  }
  // `devDependencies` may keep workspace: links (dev/pack-time only; pnpm
  // pack drops them from the published manifest — verified by the closure
  // smoke test). `dependencies` must be registry-clean.
  for (const section of ["dependencies", "bundledDependencies"]) {
    for (const [dep, range] of Object.entries(rootPkg[section] ?? {})) {
      if (String(range).includes("workspace:")) {
        fail(`packed ${section} must not contain workspace: specifiers (${dep})`);
      }
    }
  }

  // 2) Rebuild the vendor tree from the freshly built workspace dists.
  rmSync(VENDOR, { recursive: true, force: true });
  mkdirSync(VENDOR, { recursive: true });
  for (const ws of WORKSPACES) {
    const srcBase = path.join(repoRoot, "packages", ws.src);
    const dstBase = path.join(VENDOR, ws.dir);
    if (!existsSync(path.join(srcBase, "dist", "index.js"))) {
      fail(`missing built entry ${ws.dir}/dist/index.js (run pnpm build first)`);
    }
    for (const item of ws.copy) {
      const from = path.join(srcBase, item.from);
      const to = path.join(dstBase, item.to);
      if (!existsSync(from)) fail(`missing vendored input ${ws.dir}/${item.from}`);
      mkdirSync(path.dirname(to), { recursive: true });
      cpSync(from, to, { recursive: true });
    }
    // Platform build artifacts are never shipped: prepare rebuilds them
    // on the consumer machine from the shipped C# sources.
    pruneExeFiles(dstBase);
  }
  // Required runtime assets (fonts for pdf-lib embedding, locales/panel).
  for (const f of [
    ["ackit-local-tools", "assets/fonts/NotoSans-Regular.ttf"],
    ["ackit-local-tools", "assets/fonts/NotoSans-Bold.ttf"],
    ["ackit-local-tools", "assets/fonts/OFL.txt"],
    ["ackit-desktop", "assets/locales/catalog.json"],
  ]) {
    if (!existsSync(path.join(VENDOR, f[0], f[1]))) fail(`missing vendored asset ${f[0]}/${f[1]}`);
  }
  for (const ws of WORKSPACES) {
    if (!existsSync(path.join(VENDOR, ws.dir, "THIRD-PARTY-NOTICES.md"))) {
      fail(`missing vendored notices for ${ws.name}`);
    }
  }

  // 3) Rewrite cross-package bare specifiers to relative paths.
  // (Relative to DIST, so: vendor/<name>/dist/index.js.)
  const targets = {};
  for (const ws of WORKSPACES) targets[ws.name] = `vendor/${ws.dir}/${ws.entry}`;
  const rootFiles = listJsFiles(DIST).filter((f) => !f.startsWith(VENDOR + path.sep));
  const vendorDesktopFiles = listJsFiles(path.join(VENDOR, "ackit-desktop"));
  const rewriteFile = (file) => {
    let text = readFileSync(file, "utf8");
    if (text.includes("../dist/vendor/") || text.includes("./dist/vendor/")) {
      fail(
        `stale vendored import in ${path.relative(repoRoot, file)} (run pnpm build before vendoring)`,
      );
    }
    let changed = false;
    for (const [name, rel] of Object.entries(targets)) {
      const abs = path.join(DIST, rel);
      let relPath = path.relative(path.dirname(file), abs).replace(/\\/g, "/");
      if (!relPath.startsWith(".")) relPath = `./${relPath}`;
      const before = text;
      text = text.split(`from "${name}"`).join(`from "${relPath}"`);
      text = text.split(`from '${name}'`).join(`from '${relPath}'`);
      text = text.split(`import("${name}")`).join(`import("${relPath}")`);
      text = text.split(`import('${name}')`).join(`import('${relPath}')`);
      text = text.split(`require("${name}")`).join(`require("${relPath}")`);
      text = text.split(`require('${name}')`).join(`require('${relPath}')`);
      if (text !== before) changed = true;
    }
    if (changed) writeFileSync(file, text);
    return changed;
  };
  let rewritten = 0;
  for (const f of rootFiles) if (rewriteFile(f)) rewritten++;
  for (const f of vendorDesktopFiles) if (rewriteFile(f)) rewritten++;

  // 4) Verify: no bare workspace specifier survives in shipped JS/d.ts,
  // and every rewritten target exists on disk.
  const leftovers = [];
  for (const f of [...rootFiles, ...listJsFiles(VENDOR)]) {
    const text = readFileSync(f, "utf8");
    if (text.includes("@cynrath/ackit-local-tools") || text.includes("@cynrath/ackit-desktop")) {
      // Comments may name the packages; only imports matter.
      const lines = text.split("\n");
      for (const line of lines) {
        const t = line.trim();
        if (t.startsWith("*") || t.startsWith("//") || t.startsWith("/*")) continue;
        if (
          /from\s+["']@cynrath\/ackit-(local-tools|desktop)["']/.test(line) ||
          /import\(["']@cynrath\/ackit-(local-tools|desktop)["']\)/.test(line) ||
          /require\(["']@cynrath\/ackit-(local-tools|desktop)["']\)/.test(line)
        ) {
          leftovers.push(`${path.relative(repoRoot, f)}: ${t.slice(0, 120)}`);
        }
      }
    }
  }
  if (leftovers.length > 0) {
    rmSync(VENDOR, { recursive: true, force: true });
    fail(`unresolved workspace imports remain:\n${leftovers.slice(0, 10).join("\n")}`);
  }
  for (const ws of WORKSPACES) {
    if (!existsSync(path.join(DIST, targets[ws.name]))) {
      rmSync(VENDOR, { recursive: true, force: true });
      fail(`vendored entry missing: ${targets[ws.name]}`);
    }
  }
  console.log(
    `ackit: vendor closure ready (${WORKSPACES.length} workspaces, ${rewritten} files rewritten)`,
  );
}

main();
