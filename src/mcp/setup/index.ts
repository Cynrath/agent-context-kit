import { createHash } from "node:crypto";
import { lstat, realpath, stat } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { stableStringify } from "../../core/config/load.js";
import { bindMcpWorkspace } from "../workspace.js";
import { readSetupFile, replaceSetupFile, withSetupLock } from "./files.js";
import {
  CLIENT_CONFIGS,
  type ClientConfig,
  configFragment,
  createServerEntry,
  editConfig,
  readConfigEntry,
  SETUP_CLIENTS,
  type SetupClient,
  SetupError,
} from "./formats.js";

export { SETUP_CLIENTS, SetupError } from "./formats.js";

const stateSchema = z.strictObject({
  version: z.literal(1),
  config: z.string(),
  ownedHashes: z
    .array(z.string().regex(/^[0-9a-f]{64}$/))
    .min(1)
    .max(2),
  backup: z.string().nullable(),
  installedHash: z.string().regex(/^[0-9a-f]{64}$/),
});

interface SetupOptions {
  client: SetupClient;
  root?: string | undefined;
  scope: "project" | "global";
  mode: "preview" | "status" | "apply" | "uninstall";
  /** Caller-provided private state directory for isolated programmatic use. */
  stateBase?: string | undefined;
}

function hash(value: unknown): string {
  return createHash("sha256").update(stableStringify(value)).digest("hex");
}

function globalConfig(client: SetupClient): string | undefined {
  if (client === "codex" || client === "cursor" || client === "gemini") {
    return CLIENT_CONFIGS[client].relativePath;
  }
  if (client === "claude-desktop" && process.platform === "darwin") {
    return "Library/Application Support/Claude/claude_desktop_config.json";
  }
  if (client === "claude-desktop" && process.platform === "win32") {
    return "Claude/claude_desktop_config.json";
  }
  if (client === "opencode") return ".config/opencode/opencode.jsonc";
  if (client === "vscode") return ".copilot/mcp-config.json";
  return undefined;
}

async function hasExecutable(name: string): Promise<boolean> {
  const extensions = process.platform === "win32" ? [".exe", ".cmd", ".ps1"] : [""];
  for (const directory of (process.env["PATH"] ?? "").split(path.delimiter)) {
    if (!path.isAbsolute(directory) || /^[\\/]{2}/.test(directory)) continue;
    for (const extension of extensions) {
      if ((await stat(path.join(directory, name + extension)).catch(() => null))?.isFile())
        return true;
    }
  }
  return false;
}

function detectClient(client: SetupClient): Promise<boolean | null> {
  // On Windows the CLI and Desktop share a case-insensitive executable name.
  if (client === "claude-desktop") return Promise.resolve(null);
  return hasExecutable(CLIENT_CONFIGS[client].executable);
}

export function discoverMcpSetupClients() {
  return Promise.all(
    SETUP_CLIENTS.map(async (client) => ({
      client,
      installed: await detectClient(client),
      project: client !== "claude-desktop",
      global: globalConfig(client) !== undefined,
    })),
  );
}

export async function setupMcpClient(options: SetupOptions) {
  const { client, scope, mode } = options;
  const writes = mode === "apply" || mode === "uninstall";
  if (writes && options.root === undefined) {
    throw new SetupError("SETUP_ROOT_REQUIRED", "Apply and uninstall require an explicit --root.");
  }
  const workspace = await bindMcpWorkspace(options.root);
  const root = workspace.root.canonicalPath;
  const selected = CLIENT_CONFIGS[client];
  const relativePath =
    scope === "global"
      ? globalConfig(client)
      : client === "claude-desktop"
        ? undefined
        : selected.relativePath;
  const installed = await detectClient(client);
  if (relativePath === undefined) {
    if (writes) throw new SetupError("SETUP_MANUAL", "This client and scope require manual setup.");
    return {
      client,
      scope,
      installed,
      status: "manual",
      config: selected.relativePath,
      fragment: configFragment(client, selected),
    };
  }
  const userBase =
    client === "claude-desktop" && process.platform === "win32"
      ? (process.env["APPDATA"] ?? path.join(homedir(), "AppData", "Roaming"))
      : homedir();
  const base = scope === "project" ? root : await realpath(userBase);
  const config: ClientConfig = { ...selected, relativePath };
  if (client === "opencode") {
    const jsonPath = relativePath.replace(/\.jsonc$/, ".json");
    if ((await readSetupFile(base, jsonPath)).content !== null) {
      if ((await readSetupFile(base, relativePath)).content !== null) {
        throw new SetupError(
          "SETUP_CONFIG_CONFLICT",
          "Both OpenCode config formats exist. Select one in the client first.",
        );
      }
      config.relativePath = jsonPath;
      config.format = "json";
    }
  }

  const stateBase = await realpath(
    options.stateBase ??
      process.env["ACKIT_SETUP_STATE_DIR"] ??
      (process.platform === "win32" ? (process.env["LOCALAPPDATA"] ?? homedir()) : homedir()),
  );
  const key = hash([base, config.relativePath]).slice(0, 32);
  const folder = process.platform === "win32" ? "ACKit/mcp-setup" : ".local/state/ackit/mcp-setup";
  const stateFile = path.posix.join(folder, `${key}.json`);
  const executable = await realpath(process.execPath);
  const entrypoint = await realpath(fileURLToPath(new URL("../../cli/index.js", import.meta.url)));
  if (!(await lstat(entrypoint)).isFile() || !(await lstat(executable)).isFile()) {
    throw new SetupError(
      "SETUP_INSTALLATION_INVALID",
      "Could not verify the running ACKit installation.",
    );
  }
  const entry = createServerEntry(client, executable, entrypoint, root);
  const expectedHash = hash(entry);
  const summary = { client, scope, installed, config: config.relativePath };

  async function runSetup() {
    const current = await readSetupFile(base, config.relativePath);
    const record = await readSetupFile(stateBase, stateFile);
    const state =
      record.content === null ? null : parseOwnership(record.content, config.relativePath);
    const previous = readConfigEntry(current.content, config);
    const previousHash = previous === undefined ? undefined : hash(previous);
    const conflict = previousHash !== undefined && !state?.ownedHashes.includes(previousHash);
    const status = conflict
      ? "conflict"
      : previousHash === undefined
        ? "absent"
        : previousHash === expectedHash
          ? "installed"
          : "update-available";
    if (mode === "preview" || mode === "status") {
      return {
        ...summary,
        status,
        ...(mode === "preview" ? { fragment: configFragment(client, config) } : {}),
      };
    }
    if (conflict)
      throw new SetupError(
        "SETUP_ENTRY_CONFLICT",
        "The ACKit entry belongs to another configuration or was edited.",
      );
    if (mode === "uninstall") {
      if (!state) return { ...summary, status: "absent" };
      if (previousHash !== undefined) {
        const restored =
          hash(current.content) === state.installedHash &&
          current.content ===
            editConfig(state.backup, config, previous as ReturnType<typeof createServerEntry>)
            ? state.backup
            : editConfig(current.content, config);
        if (readConfigEntry(restored, config) !== undefined) {
          throw new SetupError("SETUP_CONFIG_CONFLICT", "Could not remove the owned entry safely.");
        }
        await replaceSetupFile(
          base,
          config.relativePath,
          current,
          restored,
          workspace.assertCurrent,
        );
      }
      await replaceSetupFile(stateBase, stateFile, record, null, workspace.assertCurrent);
      return { ...summary, status: "uninstalled" };
    }
    if (status === "installed") return { ...summary, status };
    const next = editConfig(current.content, config, entry);
    const installedEntry = readConfigEntry(next, config);
    if (installedEntry === undefined || hash(installedEntry) !== expectedHash) {
      throw new SetupError(
        "SETUP_CONFIG_CONFLICT",
        "The client format cannot represent the requested entry.",
      );
    }
    const backup = state ? state.backup : current.content;
    const updatedState = {
      version: 1,
      config: config.relativePath,
      ownedHashes: previousHash ? [previousHash, expectedHash] : [expectedHash],
      backup,
      installedHash: hash(next),
    };
    await replaceSetupFile(
      stateBase,
      stateFile,
      record,
      `${JSON.stringify(updatedState)}\n`,
      workspace.assertCurrent,
    );
    await replaceSetupFile(base, config.relativePath, current, next, workspace.assertCurrent);
    return { ...summary, status: "installed" };
  }

  if (!writes) return runSetup();
  return withSetupLock(stateBase, path.posix.join(folder, `${key}.lock`), runSetup);
}

function parseOwnership(text: string, config: string) {
  try {
    const record = stateSchema.parse(JSON.parse(text));
    if (record.config === config) return record;
  } catch {
    // Treat unknown or damaged ownership metadata as a conflict.
  }
  throw new SetupError("SETUP_OWNERSHIP_INVALID", "The ACKit setup ownership record is invalid.");
}
