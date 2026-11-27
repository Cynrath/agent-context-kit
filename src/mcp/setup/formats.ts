import {
  applyEdits,
  findNodeAtLocation,
  getNodeValue,
  modify,
  type Node,
  parseTree,
} from "jsonc-parser";
import { parse as parseToml } from "smol-toml";

export const SETUP_CLIENTS = [
  "codex",
  "claude-code",
  "claude-desktop",
  "cursor",
  "vscode",
  "vscode-editor",
  "opencode",
  "gemini",
] as const;
export type SetupClient = (typeof SETUP_CLIENTS)[number];

export class SetupError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "SetupError";
  }
}

export interface ClientConfig {
  relativePath: string;
  keys: readonly string[];
  format: "json" | "jsonc" | "toml";
  executable: string;
}

export const CLIENT_CONFIGS: Record<SetupClient, ClientConfig> = {
  codex: {
    relativePath: ".codex/config.toml",
    keys: ["mcp_servers", "ackit"],
    format: "toml",
    executable: "codex",
  },
  "claude-code": {
    relativePath: ".mcp.json",
    keys: ["mcpServers", "ackit"],
    format: "json",
    executable: "claude",
  },
  "claude-desktop": {
    relativePath: "claude_desktop_config.json",
    keys: ["mcpServers", "ackit"],
    format: "json",
    executable: "Claude",
  },
  cursor: {
    relativePath: ".cursor/mcp.json",
    keys: ["mcpServers", "ackit"],
    format: "json",
    executable: "cursor",
  },
  vscode: {
    relativePath: ".mcp.json",
    keys: ["mcpServers", "ackit"],
    format: "json",
    executable: "code",
  },
  "vscode-editor": {
    relativePath: ".vscode/mcp.json",
    keys: ["servers", "ackit"],
    format: "jsonc",
    executable: "code",
  },
  opencode: {
    relativePath: "opencode.jsonc",
    keys: ["mcp", "servers", "ackit"],
    format: "jsonc",
    executable: "opencode",
  },
  gemini: {
    relativePath: ".gemini/settings.json",
    keys: ["mcpServers", "ackit"],
    format: "json",
    executable: "gemini",
  },
};

type ServerEntry = Record<string, string | string[]>;

export function createServerEntry(
  client: SetupClient,
  executable: string,
  entrypoint: string,
  root: string,
): ServerEntry {
  const args = [entrypoint, "--root", root, "mcp", "serve"];
  if (client === "opencode") return { type: "local", command: [executable, ...args] };
  const stdioType = client === "vscode" || client === "vscode-editor" || client === "claude-code";
  return { ...(stdioType ? { type: "stdio" } : {}), command: executable, args };
}

export function configFragment(client: SetupClient, config: ClientConfig): string {
  const entry = createServerEntry(client, "<node>", "<ackit-entrypoint>", "<project-root>");
  return editConfig(null, config, entry);
}

const START = "# ackit:mcp-setup:start";
const END = "# ackit:mcp-setup:end";

export function readConfigEntry(content: string | null, config: ClientConfig): unknown {
  if (content === null) return undefined;
  if (config.format === "toml") {
    try {
      return lookup(parseToml(content.replace(/^\uFEFF/, "")), config.keys);
    } catch (error) {
      if (error instanceof SetupError) throw error;
      throw malformed();
    }
  }
  const tree = readJsonTree(content.replace(/^\uFEFF/, ""), config.format);
  let branch: Node | undefined = tree;
  for (const key of config.keys) {
    if (branch.type !== "object") throw malformed();
    branch = findNodeAtLocation(branch, [key]);
    if (!branch) return undefined;
  }
  return getNodeValue(branch);
}

function lookup(root: unknown, keys: readonly string[]): unknown {
  let next = root;
  for (const key of keys) {
    if (next === null || typeof next !== "object" || Array.isArray(next)) throw malformed();
    if (!Object.hasOwn(next, key)) return undefined;
    next = (next as Record<string, unknown>)[key];
  }
  return next;
}

function readJsonTree(content: string, format: "json" | "jsonc"): Node {
  const errors: Parameters<typeof parseTree>[1] = [];
  const tree = parseTree(content, errors, {
    allowTrailingComma: format === "jsonc",
    disallowComments: format === "json",
  });
  if (tree?.type !== "object" || errors.length > 0) throw malformed();
  validateKeys(tree);
  return tree;
}

function validateKeys(node: Node): void {
  const names = new Set<string>();
  for (const child of node.children ?? []) {
    if (child.type === "property") {
      const name = String(child.children?.[0]?.value);
      if (names.has(name)) throw malformed();
      names.add(name);
    }
    validateKeys(child);
  }
}

function malformed() {
  return new SetupError(
    "SETUP_CONFIG_INVALID",
    "The client configuration is malformed or has conflicting keys.",
  );
}

export function editConfig(
  content: string | null,
  config: ClientConfig,
  entry?: ServerEntry,
): string {
  const bom = content?.startsWith("\uFEFF") ? "\uFEFF" : "";
  const newline = content?.includes("\r\n") ? "\r\n" : "\n";
  if (config.format !== "toml") {
    const previous = content?.slice(bom.length) ?? "{}\n";
    return (
      bom +
      applyEdits(
        previous,
        modify(previous, [...config.keys], entry, {
          formattingOptions: { insertSpaces: true, tabSize: 2, eol: newline },
        }),
      )
    );
  }
  const previous = content?.slice(bom.length) ?? "";
  const bounds = /^# ackit:mcp-setup:start\r?\n[\s\S]*?^# ackit:mcp-setup:end(?:\r?\n|$)/gm;
  const matches = [...previous.matchAll(bounds)];
  if (
    matches.length > 1 ||
    (matches.length === 0 && (previous.includes(START) || previous.includes(END)))
  ) {
    throw new SetupError("SETUP_CONFIG_CONFLICT", "The owned TOML section is ambiguous.");
  }
  const block = matches[0];
  if (!block && readConfigEntry(content, config) !== undefined) {
    throw new SetupError(
      "SETUP_CONFIG_CONFLICT",
      "The existing TOML entry has no ACKit setup ownership marker.",
    );
  }
  const section = entry
    ? [
        START,
        "[mcp_servers.ackit]",
        ...Object.entries(entry).map(([key, value]) => `${key} = ${JSON.stringify(value)}`),
        END,
        "",
      ].join(newline)
    : "";
  const updated =
    block && block.index !== undefined
      ? previous.slice(0, block.index) + section + previous.slice(block.index + block[0].length)
      : previous + (previous.length && !previous.endsWith(newline) ? newline : "") + section;
  return bom + updated;
}
