import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
} from "node:fs";
import path from "node:path";
import { runConsumerCommand } from "./consumer-command.mjs";
import { assertPnpmLifecycle, runPnpm } from "./pnpm-launcher.mjs";

/** Build and lifecycle-pack current source without rewriting a shared checkout. */
export function packIsolatedProject(repoRoot, work) {
  const root = realpathSync(repoRoot);
  const fixture = realpathSync(work);
  const relative = path.relative(root, fixture);
  if (!relative || (!path.isAbsolute(relative) && !relative.startsWith(`..${path.sep}`)))
    throw new Error("Package fixture must be outside the source checkout");
  const source = path.join(fixture, "package-source");
  mkdirSync(source);
  // Lifecycle gate preserved: bare `pnpm exec` (no npm_execpath/user-agent)
  // is refused rather than fabricated. The verified launcher below then
  // distinguishes native executables (direct) from JS entrypoints (via Node).
  assertPnpmLifecycle(root);
  const manifest = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8"));
  const redactions = [
    [fixture, "<fixture>"],
    [root, "<source>"],
  ];
  const run = (command, args, options = {}) =>
    runConsumerCommand(command, args, { cwd: root, ...options }, redactions);
  const inputs = [
    "src",
    "templates",
    "schemas",
    "package.json",
    "pnpm-lock.yaml",
    "pnpm-workspace.yaml",
    "tsconfig.json",
    "tsconfig.build.json",
    "packages/local-tools",
    "packages/desktop",
    "extensions/vscode/package.json",
    "scripts/generate-schemas.mjs",
    "scripts/clean-dist.mjs",
    "scripts/vendor-workspaces.mjs",
    "README.md",
    "CHANGELOG.md",
    "LICENSE",
  ];
  const files = run("git", [
    "ls-files",
    "--cached",
    "--others",
    "--exclude-standard",
    "-z",
    "--",
    ...inputs,
  ])
    .split("\0")
    .filter(Boolean);
  for (const file of files) {
    const origin = realpathSync(path.resolve(root, file));
    const destination = path.resolve(source, file);
    if (!origin.startsWith(`${root}${path.sep}`) || !destination.startsWith(`${source}${path.sep}`))
      throw new Error("Package input escapes its export boundary");
    mkdirSync(path.dirname(destination), { recursive: true });
    copyFileSync(origin, destination);
  }
  if (existsSync(path.join(source, "dist")) || existsSync(path.join(source, "node_modules")))
    throw new Error("Package export must start without ignored runtime files");
  runPnpm(
    ["install", "--frozen-lockfile", "--ignore-scripts", "--filter", manifest.name],
    { cwd: source, repoRoot: root },
    redactions,
  );
  // Do not skip prepack: its real build/schema hooks run in the private export.
  runPnpm(["pack", "--pack-destination", fixture], { cwd: source, repoRoot: root }, redactions);
  const tarball = readdirSync(fixture).find((file) => file.endsWith(".tgz"));
  if (!tarball) throw new Error("Isolated pack produced no tarball");
  return path.join(fixture, tarball);
}
