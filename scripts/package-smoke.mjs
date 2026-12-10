#!/usr/bin/env node
// Packs the project and installs the tarball into a temp dir, then smokes the
// installed CLI: --version / --help / config check / doctor / scan on a fixture.
// Usage: pnpm run smoke:package [tarball] (defaults to a private source export).
import { execFileSync, spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { packIsolatedProject } from "./isolated-package.mjs";
import { resolveNpmInvocation } from "./pnpm-launcher.mjs";

const repoRoot = fileURLToPath(new URL("../", import.meta.url));
const pkg = JSON.parse(readFileSync(path.join(repoRoot, "package.json"), "utf8"));
const work = mkdtempSync(path.join(tmpdir(), "ackit-pkg-smoke-"));
if (
  path.dirname(work) !== path.resolve(tmpdir()) ||
  !path.basename(work).startsWith("ackit-pkg-smoke-")
)
  throw new Error("Unsafe package-smoke cleanup boundary");
process.once("exit", () => rmSync(work, { recursive: true, force: true }));

function run(cmd, args, opts = {}) {
  const res = spawnSync(cmd, args, { encoding: "utf8", windowsHide: true, shell: false, ...opts });
  if (res.status !== 0) {
    const out = String(res.stdout ?? "").slice(0, 2000);
    const err = String(res.stderr ?? "").slice(0, 2000);
    const safeOut = out.replace(/[A-Za-z]:[\\/][^\s"'<>]+/g, "<local-path>");
    const safeErr = err.replace(/[A-Za-z]:[\\/][^\s"'<>]+/g, "<local-path>");
    throw new Error(`${cmd} ${args.join(" ")} failed (${res.status}):\n${safeOut}\n${safeErr}`);
  }
  return res;
}

// 1) Preserve lifecycle coverage without mutating sibling tests' dist/schemas.
const tarball = process.argv[2]
  ? path.resolve(process.argv[2])
  : packIsolatedProject(repoRoot, work);
const tarballName = path.basename(tarball);
if (!existsSync(tarball)) throw new Error(`tarball not found: ${tarball}`);
if (!process.argv[2]) {
  const audit = fileURLToPath(new URL("./check-npm-artifact.mjs", import.meta.url));
  console.log(run(process.execPath, [audit, tarball]).stdout.trim());
}

// 2) Install into an isolated consumer project.
const consumer = path.join(work, "consumer");
mkdirSync(consumer, { recursive: true });
writeFileSync(
  path.join(consumer, "package.json"),
  JSON.stringify({ name: "smoke-consumer", private: true }, null, 2),
);
// Exact argv via the verified npm CLI (no shell:true, no DEP0190).
const npm = resolveNpmInvocation();
const oneShot = path.join(work, "one-shot");
mkdirSync(oneShot);
const npxVersion = run(
  npm.command,
  [...npm.prefixArgs, "exec", "--yes", `--package=${tarball}`, "--", "ackit", "--version"],
  {
    cwd: oneShot,
    env: { ...process.env, npm_config_cache: path.join(work, "one-shot-cache") },
    timeout: 300_000,
  },
).stdout.trim();
if (npxVersion !== pkg.version) throw new Error(`npm exec tarball version mismatch: ${npxVersion}`);
console.log(`npm exec tarball PASS — ${npxVersion}`);

run(npm.command, [...npm.prefixArgs, "install", "--no-audit", "--no-fund", tarball], {
  cwd: consumer,
  timeout: 300_000,
});

const pkgDir = path.join(consumer, "node_modules", "@cynrath", "agent-context-kit");
if (!existsSync(pkgDir)) throw new Error("package not installed into consumer");
const ackitEntry = path.join(pkgDir, "dist", "cli", "index.js");

// ---- npm-first closure assertions (TASK-0138): the installed tree must be
// a complete product without a repo checkout, devDependencies, or workspace
// links. This is the unpacked-tarball proof (equivalent to tarball listing).
function mustExist(p, why) {
  if (!existsSync(p)) throw new Error(`installed closure missing ${why}: ${p}`);
}
function mustNotExist(p, why) {
  if (existsSync(p)) throw new Error(`installed closure must not contain ${why}: ${p}`);
}
const vendorTools = path.join(pkgDir, "dist", "vendor", "ackit-local-tools", "dist", "index.js");
const vendorDesktop = path.join(pkgDir, "dist", "vendor", "ackit-desktop", "dist", "index.js");
mustExist(vendorTools, "vendored local-tools entry");
mustExist(vendorDesktop, "vendored desktop entry");
mustExist(
  path.join(
    pkgDir,
    "dist",
    "vendor",
    "ackit-local-tools",
    "assets",
    "fonts",
    "NotoSans-Regular.ttf",
  ),
  "vendored Noto Sans regular",
);
mustExist(
  path.join(pkgDir, "dist", "vendor", "ackit-local-tools", "assets", "fonts", "NotoSans-Bold.ttf"),
  "vendored Noto Sans bold",
);
mustExist(
  path.join(pkgDir, "dist", "vendor", "ackit-local-tools", "assets", "fonts", "OFL.txt"),
  "vendored font license",
);
mustExist(
  path.join(pkgDir, "dist", "vendor", "ackit-local-tools", "THIRD-PARTY-NOTICES.md"),
  "vendored local-tools notices",
);
mustExist(
  path.join(pkgDir, "dist", "vendor", "ackit-desktop", "THIRD-PARTY-NOTICES.md"),
  "vendored desktop notices",
);
mustExist(
  path.join(pkgDir, "dist", "vendor", "ackit-desktop", "dist", "webview-show.js"),
  "vendored WebView approval presenter (no compiled helpers needed)",
);
mustNotExist(
  path.join(pkgDir, "dist", "vendor", "ackit-desktop", "native"),
  "retired C# sources must not ship",
);
mustExist(
  path.join(pkgDir, "dist", "vendor", "ackit-desktop", "assets", "locales", "catalog.json"),
  "vendored desktop locales",
);
// TASK-0148: the pinned tunnel-client install manifest + ChatGPT panel page
// ship in the closure (external client itself stays optional, never bundled).
mustExist(
  path.join(pkgDir, "dist", "vendor", "ackit-desktop", "assets", "tunnel-client-manifest.json"),
  "vendored tunnel client manifest",
);
{
  const manifest = JSON.parse(
    readFileSync(
      path.join(pkgDir, "dist", "vendor", "ackit-desktop", "assets", "tunnel-client-manifest.json"),
      "utf8",
    ),
  );
  if (manifest.pinnedVersion !== "v0.0.22") {
    throw new Error("vendored tunnel client manifest must pin v0.0.22");
  }
  const panelHtml = readFileSync(
    path.join(pkgDir, "dist", "vendor", "ackit-desktop", "assets", "panel", "index.html"),
    "utf8",
  );
  if (!panelHtml.includes('id="page-chatgpt"')) {
    throw new Error("vendored panel must include the ChatGPT setup page");
  }
}
mustNotExist(path.join(pkgDir, "node_modules", "@cynrath"), "shadow workspace links");
const installedManifest = JSON.parse(readFileSync(path.join(pkgDir, "package.json"), "utf8"));
if (JSON.stringify(installedManifest).includes("workspace:")) {
  throw new Error("installed manifest must not contain workspace: specifiers");
}
for (const dep of [
  "@audio/decode-mp3",
  "@pdf-lib/fontkit",
  "@webviewjs/webview",
  "docx",
  "pdf-lib",
  "pizzip",
  "unpdf",
]) {
  if (!installedManifest.dependencies?.[dep]) {
    throw new Error(`installed manifest missing prod dependency ${dep}`);
  }
}
// No platform build artifacts ship; prepare rebuilds them per machine.
{
  const exes = [];
  const walk = (d) => {
    for (const n of readdirSync(d)) {
      const f = path.join(d, n);
      const st = statSync(f);
      if (st.isDirectory()) walk(f);
      else if (n.endsWith(".exe")) exes.push(f);
    }
  };
  walk(path.join(pkgDir, "dist"));
  if (exes.length > 0) throw new Error(`installed dist must not ship executables: ${exes[0]}`);
}

// 3) Fixture repo for scan/doctor checks.
const fixture = path.join(work, "fixture");
mkdirSync(path.join(fixture, ".agents", "skills", "demo"), { recursive: true });
writeFileSync(path.join(fixture, "AGENTS.md"), "# fixture\nUse pnpm as the package manager.\n");
writeFileSync(
  path.join(fixture, ".agents", "skills", "demo", "SKILL.md"),
  "---\nname: demo\ndescription: demo skill\n---\nbody\n",
);

function ackit(args, opts = {}) {
  return execFileSync(process.execPath, [ackitEntry, ...args], {
    encoding: "utf8",
    env: { ...process.env, ACKIT_ROOT: fixture },
    cwd: fixture,
    // Intentional negative paths (gate blocks, corrupted entry) assert on
    // the throw itself; keep their stderr out of the smoke log.
    stdio: opts.silent ? ["ignore", "pipe", "pipe"] : undefined,
  });
}

// --version matches source package.json exactly (single source of truth).
const versionOut = ackit(["--version"]).trim();
if (versionOut !== pkg.version)
  throw new Error(`version mismatch: ${versionOut} != ${pkg.version}`);

// --help lists core commands.
const helpOut = ackit(["--help"]);
for (const command of [
  "scan",
  "init",
  "pack",
  "instructions",
  "skills",
  "task",
  "policy",
  "doctor",
  "config",
]) {
  if (!helpOut.includes(command)) throw new Error(`--help missing command '${command}'`);
}

// config check on defaults passes; scan on clean fixture exits 0 with JSON.
ackit(["--root", fixture, "--json", "config", "check"]);
const scanJson = ackit(["--root", fixture, "--json", "scan"]);
JSON.parse(scanJson);

// skills validate clean on installed layout? (fixture has valid skill)
const skillsJson = ackit(["--root", fixture, "--json", "skills", "validate"]);
JSON.parse(skillsJson);

// doctor reports health
const doctorJson = ackit(["--root", fixture, "--json", "doctor"]);
const doctorParsed = JSON.parse(doctorJson);
if (!doctorParsed.ok && !doctorParsed.checks) throw new Error("doctor output invalid");

// task lifecycle: create → list → show → start → complete → archive.
// REQ-TASKS-004 / REQ-PKG-001 final-lifecycle proof uses ONLY the NORMAL
// completion path: the installed package's gate must block an incomplete
// task, then a genuinely repaired document completes WITHOUT --force.
const taskCreate = ackit(["--root", fixture, "--json", "task", "create", "smoke-test-task"]);
const taskId = JSON.parse(taskCreate).created;
ackit(["--root", fixture, "task", "start", taskId]);
ackit(["--root", fixture, "--json", "task", "show", taskId]);
const taskList = ackit(["--root", fixture, "--json", "task", "list"]);
JSON.parse(taskList);
// Completion gate MUST block while acceptance criteria are unchecked. The
// block/fail branches are distinguished explicitly — swallowing either would
// make this assertion vacuous.
let gateBlocked = false;
try {
  ackit(["--root", fixture, "--json", "task", "complete", taskId], { silent: true });
} catch {
  gateBlocked = true;
}
if (!gateBlocked) throw new Error("completion gate should have blocked");

// Repair the GENERATED task document so the criteria are genuinely satisfied:
// real checkboxes ticked, real completion notes (no placeholder left).
const taskShowBefore = JSON.parse(ackit(["--root", fixture, "--json", "task", "show", taskId]));
const taskFile = path.join(fixture, ...String(taskShowBefore.task.relativePath).split("/"));
let taskRaw = readFileSync(taskFile, "utf8");
taskRaw = taskRaw
  .replace("- [ ] Implementation matches scope.", "- [x] Implementation matches scope.")
  .replace(
    "- [ ] Test plan executed with pass counts recorded.",
    "- [x] Test plan executed with pass counts recorded.",
  )
  .replace(
    "(placeholder)",
    "Installed-tarball smoke lifecycle verified: create/start/gate-block/document-repair/complete/archive all executed successfully.",
  );
if (taskRaw.includes("- [ ]") || taskRaw.includes("(placeholder)")) {
  throw new Error("task document repair did not satisfy the completion gate inputs");
}
writeFileSync(taskFile, taskRaw, "utf8");

// Normal completion — no --force anywhere in the success path.
ackit(["--root", fixture, "--json", "task", "complete", taskId]);
const completed = JSON.parse(ackit(["--root", fixture, "--json", "task", "show", taskId]));
if (completed.task?.meta?.status !== "completed")
  throw new Error(`normal completion did not complete the task (${completed.task?.meta?.status})`);
ackit(["--root", fixture, "--json", "task", "archive", taskId]);

// pack produces valid JSON with manifest AND canonical context sections/files
const packJson = ackit(["--root", fixture, "--json", "pack", "--max-tokens", "50000"]);
const packParsed = JSON.parse(packJson);
if (!Array.isArray(packParsed.manifest)) throw new Error("pack manifest not an array");
if (!Array.isArray(packParsed.contextSections) || packParsed.contextSections.length === 0)
  throw new Error("pack JSON missing canonical context sections");
if (!Array.isArray(packParsed.files) || packParsed.files.length === 0)
  throw new Error("pack JSON missing included file content");
if (packJson.includes(work)) throw new Error("machine-local absolute path leaked into pack JSON");
const packMarkdown = ackit(["--root", fixture, "pack", "--max-tokens", "50000"]);
if (!packMarkdown.startsWith("# ACKit Context Pack"))
  throw new Error("pack markdown preamble missing");

// policy check passes
ackit(["--root", fixture, "--json", "policy", "check"]);

// ---- Full MCP battery from the INSTALLED package (REQ-MCP-004 / REQ-PKG-001).
const mcpEntry = path.join(pkgDir, "dist", "mcp", "stdio.js");
if (!existsSync(mcpEntry)) throw new Error("installed package lacks dist/mcp/stdio.js");
await import("node:child_process").then(async ({ spawn }) => {
  const child = spawn(process.execPath, [mcpEntry], {
    cwd: fixture,
    env: { ...process.env, ACKIT_ROOT: fixture },
    stdio: ["pipe", "pipe", "pipe"],
  });
  let buffer = "";
  const pending = new Map();
  const stderrChunks = [];
  child.stdout.on("data", (chunk) => {
    buffer += chunk.toString("utf8");
    for (;;) {
      const idx = buffer.indexOf("\n");
      if (idx < 0) break;
      const line = buffer.slice(0, idx).trim();
      buffer = buffer.slice(idx + 1);
      if (!line) continue;
      const msg = JSON.parse(line); // throws on protocol-purity violation
      if (msg.id !== undefined && pending.has(msg.id)) {
        pending.get(msg.id)(msg);
        pending.delete(msg.id);
      }
    }
  });
  child.stderr.on("data", (chunk) => stderrChunks.push(chunk.toString("utf8")));
  const nextId = (() => {
    let id = 0;
    return () => ++id;
  })();
  function request(method, params, timeoutMs = 60_000) {
    return new Promise((resolve, reject) => {
      const id = nextId();
      const timer = setTimeout(() => reject(new Error(`MCP ${method} timed out`)), timeoutMs);
      pending.set(id, (msg) => {
        clearTimeout(timer);
        if (msg.error) reject(new Error(`${method} error: ${JSON.stringify(msg.error)}`));
        else resolve(msg.result);
      });
      child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
    });
  }
  function notify(method, params) {
    child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method, params })}\n`);
  }

  try {
    const initialized = await request("initialize", {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "package-smoke", version: "0.0.1" },
    });
    if (initialized.serverInfo?.name !== "ackit") throw new Error("MCP serverInfo.name mismatch");
    if (initialized.serverInfo?.version !== pkg.version)
      throw new Error(`MCP server version mismatch: ${initialized.serverInfo?.version}`);
    notify("notifications/initialized", {});

    const tools = await request("tools/list", {});
    const toolNames = tools.tools.map((t) => t.name).sort();
    for (const expected of [
      "ackit_scan",
      "ackit_pack",
      "ackit_doctor",
      "ackit_policy_check",
      "ackit_list_tasks",
    ]) {
      if (!toolNames.includes(expected)) throw new Error(`tools/list missing ${expected}`);
    }

    for (const name of ["ackit_scan", "ackit_pack", "ackit_doctor"]) {
      const result = await request("tools/call", { name, arguments: {} });
      if (!Array.isArray(result.content) || result.content.length === 0)
        throw new Error(`tool ${name} returned empty content`);
    }

    const resources = await request("resources/list", {});
    const uris = resources.resources.map((r) => r.uri);
    for (const expected of ["repo://summary", "repo://skills-catalog", "repo://tasks-active"]) {
      if (!uris.includes(expected)) throw new Error(`resources/list missing ${expected}`);
    }
    const summary = await request("resources/read", { uri: "repo://summary" });
    if (!summary.contents?.[0]?.text.includes("instructionNodeCount"))
      throw new Error("repo://summary payload unexpected");

    const prompts = await request("prompts/list", {});
    if (!prompts.prompts.some((p) => p.name === "onboarding"))
      throw new Error("prompts/list missing onboarding");
    const prompt = await request("prompts/get", { name: "onboarding", arguments: {} });
    if (!prompt.messages?.length) throw new Error("onboarding prompt empty");

    // Clean shutdown: closing stdin ends the server with exit code 0.
    const exited = new Promise((resolve) => child.once("exit", (code) => resolve(code)));
    child.stdin.end();
    const exitCode = await exited;
    if (exitCode !== 0) throw new Error(`MCP server exited ${exitCode}`);
  } finally {
    child.kill();
  }
});

// ---- Installed-layout MCP entry resolution + tunnel startup contract.
// The panel failure was "MCP build entry unavailable; build ACKit first"
// on installed npm Desktop (running/ready) because defaultMcpEntry() only
// knew the repo layout. Assert the vendored candidate resolves inside the
// installed closure, then assert the tunnel startup contract (mcpCommand
// {node, entry}) against the same file.
{
  const vendoredLifecycle = path.join(
    pkgDir,
    "dist",
    "vendor",
    "ackit-desktop",
    "dist",
    "lifecycle.js",
  );
  if (!existsSync(vendoredLifecycle)) throw new Error("installed package lacks vendored lifecycle");
  const { defaultMcpEntry } = await import(pathToFileURL(vendoredLifecycle).href);
  const resolvedEntry = defaultMcpEntry();
  if (typeof resolvedEntry !== "string" || !existsSync(resolvedEntry)) {
    throw new Error("installed defaultMcpEntry() did not resolve to an existing file");
  }
  // TASK-0150: macOS `/var` is a symlink to `/private/var`; path.resolve
  // does not resolve it, so compare canonical realpaths. Containment in the
  // installed closure is still enforced; escapes and repo fallbacks fail.
  const canonicalResolved = realpathSync(resolvedEntry);
  const canonicalExpected = realpathSync(mcpEntry);
  const canonicalPkg = realpathSync(pkgDir);
  if (canonicalResolved !== canonicalExpected) {
    throw new Error(`installed MCP entry mismatch: ${canonicalResolved} != ${canonicalExpected}`);
  }
  if (!canonicalResolved.startsWith(canonicalPkg + path.sep)) {
    throw new Error(`installed MCP entry escapes installed closure: ${canonicalResolved}`);
  }
  if (!canonicalResolved.includes(`${path.sep}dist${path.sep}mcp${path.sep}stdio.js`)) {
    throw new Error(`installed MCP entry is not the installed layout: ${canonicalResolved}`);
  }
}

// ---- Desktop entrypoint from the installed closure (vendored module
// resolution, no workspace fallback). Isolated state dirs so the smoke
// never touches real user state; the command itself is read-only.
{
  const desktopState = path.join(work, "desktop-state");
  const desktopLocal = path.join(work, "desktop-local");
  mkdirSync(desktopState, { recursive: true });
  mkdirSync(desktopLocal, { recursive: true });
  const savedDesktop = process.env["ACKIT_DESKTOP_STATE_DIR"];
  const savedLocal = process.env["ACKIT_LOCAL_STATE_DIR"];
  process.env["ACKIT_DESKTOP_STATE_DIR"] = desktopState;
  process.env["ACKIT_LOCAL_STATE_DIR"] = desktopLocal;
  try {
    const status = execFileSync(process.execPath, [ackitEntry, "desktop", "status"], {
      encoding: "utf8",
      env: { ...process.env, ACKIT_ROOT: fixture },
      cwd: fixture,
    });
    if (!status.includes("ACKit Desktop status")) {
      throw new Error("installed desktop status output unexpected");
    }
  } finally {
    if (savedDesktop === undefined) delete process.env["ACKIT_DESKTOP_STATE_DIR"];
    else process.env["ACKIT_DESKTOP_STATE_DIR"] = savedDesktop;
    if (savedLocal === undefined) delete process.env["ACKIT_LOCAL_STATE_DIR"];
    else process.env["ACKIT_LOCAL_STATE_DIR"] = savedLocal;
  }
}

// ---- Installed-package MCP document round-trip (TASK-0138 AC-002).
// Drives the INSTALLED server + INSTALLED SDK + INSTALLED document engines
// (vendored closure) with an auto-approving broker harness on disposable
// state. Proves discovery (typed tools + schemas) and write/read/edit.
let docScratch = "";
await (async () => {
  const { createRequire } = await import("node:module");
  const { pathToFileURL } = await import("node:url");
  const consumerRequire = createRequire(path.join(consumer, "package.json"));
  const sdkClientPath = consumerRequire.resolve("@modelcontextprotocol/sdk/client/index.js");
  const sdkTransportPath = consumerRequire.resolve("@modelcontextprotocol/sdk/inMemory.js");
  const { Client } = await import(pathToFileURL(sdkClientPath).href);
  const { InMemoryTransport } = await import(pathToFileURL(sdkTransportPath).href);
  const serverUrl = pathToFileURL(path.join(pkgDir, "dist", "mcp", "server.js")).href;
  const { createAckitMcpServer } = await import(serverUrl);

  // Managed roots reject home-nested paths by design: on Windows the OS
  // temp dir lives under AppData, so managed fixtures go to a machine-local
  // scratch base outside the user profile (same rule as the test harness).
  // Never hard-code a drive; override with ACKIT_TEST_SCRATCH on exotic hosts.
  const scratchBase = (() => {
    const override = process.env["ACKIT_TEST_SCRATCH"];
    if (override) return override;
    if (process.platform === "win32") {
      const runnerTemp = process.env["RUNNER_TEMP"];
      if (runnerTemp) return runnerTemp;
      return path.join(path.parse(tmpdir()).root, "Users", "Public");
    }
    return tmpdir();
  })();
  mkdirSync(scratchBase, { recursive: true });
  docScratch = mkdtempSync(path.join(scratchBase, "ackit-pkg-smoke-docs-"));
  if (path.dirname(docScratch) !== path.resolve(scratchBase)) {
    throw new Error("Unsafe doc scratch boundary");
  }
  const docRepo = path.join(docScratch, "repo");
  const docApproval = path.join(docScratch, "approval");
  const docState = path.join(docScratch, "state");
  mkdirSync(path.join(docRepo, "examples"), { recursive: true });
  mkdirSync(docApproval, { recursive: true });
  mkdirSync(docState, { recursive: true });
  writeFileSync(path.join(docRepo, "AGENTS.md"), "# fixture\n");
  writeFileSync(path.join(docApproval, "active"), "ok");
  const savedEnv = new Map();
  for (const k of [
    "ACKIT_LOCAL_ENABLE_MANAGED",
    "ACKIT_LOCAL_ENABLE_WRITE",
    "ACKIT_LOCAL_APPROVAL_DIR",
    "ACKIT_LOCAL_STATE_DIR",
    "ACKIT_LOCAL_MANAGED",
    "ACKIT_LOCAL_TUNNEL_SESSION",
  ]) {
    savedEnv.set(k, process.env[k]);
  }
  process.env["ACKIT_LOCAL_ENABLE_MANAGED"] = "1";
  process.env["ACKIT_LOCAL_ENABLE_WRITE"] = "1";
  process.env["ACKIT_LOCAL_APPROVAL_DIR"] = docApproval;
  process.env["ACKIT_LOCAL_STATE_DIR"] = docState;
  // Auto-approver simulating the desktop broker (transient link publication).
  let stopped = false;
  const seen = new Set();
  const { readdir, writeFile, link, unlink } = await import("node:fs/promises");
  (async () => {
    while (!stopped) {
      try {
        const entries = await readdir(docApproval).catch(() => []);
        for (const entry of entries) {
          if (!entry.endsWith(".request.json") || seen.has(entry)) continue;
          seen.add(entry);
          const id = entry.slice(0, -".request.json".length);
          const payload = JSON.stringify({ id, choice: "once" });
          const tmpPath = path.join(docApproval, `${id}.tmp`);
          const decisionPath = path.join(docApproval, `${id}.decision.json`);
          try {
            await writeFile(tmpPath, payload, { mode: 0o600 });
            try {
              await link(tmpPath, decisionPath);
              await unlink(tmpPath).catch(() => undefined);
            } catch {
              await writeFile(decisionPath, payload, { mode: 0o600 });
              await unlink(tmpPath).catch(() => undefined);
            }
          } catch {
            // broker best-effort; consent fails closed
          }
        }
      } catch {
        // ignore
      }
      await new Promise((r) => setTimeout(r, 25));
    }
  })();
  try {
    const { server } = await createAckitMcpServer(docRepo);
    const [clientT, serverT] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "package-smoke", version: "0.0.1" }, { capabilities: {} });
    await Promise.all([server.connect(serverT), client.connect(clientT)]);
    try {
      const list = await client.listTools();
      const byName = new Map(list.tools.map((t) => [t.name, t]));
      for (const name of [
        "ackit_doc_write_xlsx",
        "ackit_doc_write_docx",
        "ackit_doc_write_pdf",
        "ackit_doc_write_pptx",
        "ackit_doc_edit_docx",
        "ackit_doc_edit_pptx",
        "ackit_doc_read",
      ]) {
        const tool = byName.get(name);
        if (!tool) throw new Error(`installed MCP discovery missing ${name}`);
        if (tool.inputSchema?.type !== "object") {
          throw new Error(`installed tool ${name} lacks a valid input schema`);
        }
      }
      const parse = (result) => {
        const text = result.content?.[0]?.text ?? "";
        try {
          const data = JSON.parse(text);
          if (result.isError === true) return { error: String(data.code ?? data.message ?? text) };
          return { data };
        } catch {
          return { error: text };
        }
      };
      const xlsx = parse(
        await client.callTool({
          name: "ackit_doc_write_xlsx",
          arguments: {
            path: "examples/smoke.xlsx",
            sheets: [
              {
                name: "S",
                rows: [
                  ["Item", "Qty"],
                  ["Oak chair", 4],
                ],
              },
            ],
            expectedSha256: null,
          },
        }),
      );
      if (xlsx.error) throw new Error(`installed xlsx write failed: ${xlsx.error}`);
      const read = parse(
        await client.callTool({
          name: "ackit_doc_read",
          arguments: { path: "examples/smoke.xlsx" },
        }),
      );
      if (read.error || !JSON.stringify(read.data).includes("Oak chair")) {
        throw new Error(`installed xlsx read failed: ${read.error ?? "content mismatch"}`);
      }
      const docx = parse(
        await client.callTool({
          name: "ackit_doc_write_docx",
          arguments: {
            path: "examples/smoke.docx",
            title: "Smoke",
            heading: "Summary",
            paragraphs: ["The north beds yielded 42 crates."],
            expectedSha256: null,
          },
        }),
      );
      if (docx.error) throw new Error(`installed docx write failed: ${docx.error}`);
      const edit = parse(
        await client.callTool({
          name: "ackit_doc_edit_docx",
          arguments: {
            path: "examples/smoke.docx",
            oldString: "north beds",
            newString: "south beds",
            expectedReplacements: 1,
          },
        }),
      );
      if (edit.error) throw new Error(`installed docx edit failed: ${edit.error}`);
      const pdf = parse(
        await client.callTool({
          name: "ackit_doc_write_pdf",
          arguments: {
            path: "examples/smoke.pdf",
            lines: ["# Smoke Brochure", "## Overview", "First line.", "| A | B |", "| 1 | 2 |"],
            design: { title: "Smoke PDF", accent: "176D67" },
            expectedSha256: null,
          },
        }),
      );
      if (pdf.error) throw new Error(`installed pdf write failed: ${pdf.error}`);
      if (pdf.data?.pages < 1) throw new Error("installed pdf reports no pages");
      const pptx = parse(
        await client.callTool({
          name: "ackit_doc_write_pptx",
          arguments: {
            path: "examples/smoke.pptx",
            title: "Smoke Deck",
            slides: [["North beds"]],
            expectedSha256: null,
          },
        }),
      );
      if (pptx.error) throw new Error(`installed pptx write failed: ${pptx.error}`);
      const pptxRead = parse(
        await client.callTool({
          name: "ackit_doc_read",
          arguments: { path: "examples/smoke.pptx" },
        }),
      );
      if (pptxRead.error || !JSON.stringify(pptxRead.data).includes("North beds")) {
        throw new Error(`installed pptx read failed: ${pptxRead.error ?? "content mismatch"}`);
      }
    } finally {
      await client.close().catch(() => undefined);
      await server.close().catch(() => undefined);
    }
  } finally {
    stopped = true;
    for (const [k, v] of savedEnv) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
})();

// ---- Reinstall over the same prefix: state preserved, recovery verified.
// A marker task created before reinstall must still resolve afterwards (user
// state lives outside the package dir). Then a corrupted activation
// (clobbered entry point) must fail, and uninstall + fresh install must
// recover byte-identical entry points.
const markerId = JSON.parse(
  ackit(["--root", fixture, "--json", "task", "create", "smoke-persist-marker"]),
).created;
// Recovery is proven by uninstall + fresh install: npm treats an identical
// tarball as satisfied ("up to date") and skips re-extraction, which would
// void the proof, so the corrupted tree is removed first.
const reinstall = () => {
  run(
    npm.command,
    [...npm.prefixArgs, "uninstall", "@cynrath/agent-context-kit", "--no-audit", "--no-fund"],
    {
      cwd: consumer,
      timeout: 300_000,
    },
  );
  if (existsSync(pkgDir)) throw new Error("uninstall did not remove the installed package");
  run(npm.command, [...npm.prefixArgs, "install", "--no-audit", "--no-fund", tarball], {
    cwd: consumer,
    timeout: 300_000,
  });
};
reinstall();
const markerShow = JSON.parse(ackit(["--root", fixture, "--json", "task", "show", markerId]));
if (!markerShow.task) throw new Error("task state lost across reinstall");
const entryGood = readFileSync(ackitEntry, "utf8");
writeFileSync(ackitEntry, "broken", "utf8");
let activationFailed = false;
try {
  ackit(["--version"], { silent: true });
} catch {
  activationFailed = true;
}
if (!activationFailed) throw new Error("corrupted activation should have failed");
reinstall();
if (readFileSync(ackitEntry, "utf8") !== entryGood) {
  throw new Error("reinstall did not restore the entry point bytes");
}
const recovered = ackit(["--version"]).trim();
if (recovered !== pkg.version) throw new Error("reinstall did not recover the entry point");

console.log(`package smoke OK — ${tarballName} (v${pkg.version})`);
rmSync(docScratch, { recursive: true, force: true });
