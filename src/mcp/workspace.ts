import { randomUUID } from "node:crypto";
import { lstat, realpath, stat } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { RootsListChangedNotificationSchema } from "@modelcontextprotocol/sdk/types.js";
import { isInsideRoot } from "../core/filesystem/paths.js";
import { type RepositoryRoot, resolveRepositoryRoot } from "../core/filesystem/root.js";

type LaunchSource = "argument" | "environment" | "working-directory";
type RootCode =
  | "WORKSPACE_REQUIRED"
  | "WORKSPACE_INVALID"
  | "WORKSPACE_OUTSIDE_SCOPE"
  | "WORKSPACE_REVOKED";
type ClientRootsState = "unsupported" | "unavailable" | "received";

interface BoundMcpWorkspace {
  root: RepositoryRoot;
  id: string;
  signal: AbortSignal;
  assertCurrent(): Promise<void>;
  connectRoots(server: McpServer): void;
  describe(): {
    id: string;
    source: LaunchSource;
    clientRoots: ClientRootsState;
    matchingRoots: number;
    revoked: boolean;
  };
}

export class McpWorkspaceError extends Error {
  constructor(
    readonly code: RootCode,
    message: string,
  ) {
    super(message);
    this.name = "McpWorkspaceError";
  }
}

function localPath(value: string, base: string): string {
  if (!value.trim() || value.includes("\0") || /^[A-Za-z]:(?![\\/])/.test(value)) {
    throw new McpWorkspaceError("WORKSPACE_INVALID", "Use a complete local directory path.");
  }
  let candidate = value;
  if (value.startsWith("file:")) {
    try {
      const uri = new URL(value);
      if (uri.protocol !== "file:" || uri.hostname || uri.search || uri.hash) {
        throw new Error("Invalid file URI");
      }
      candidate = fileURLToPath(uri);
    } catch {
      throw new McpWorkspaceError("WORKSPACE_INVALID", "The workspace file URI is invalid.");
    }
  }
  if (/^[\\/]{2}/.test(candidate) || (process.platform === "win32" && /^[\\/]/.test(candidate))) {
    throw new McpWorkspaceError(
      "WORKSPACE_INVALID",
      "Network shares and drive-relative roots are unsupported.",
    );
  }
  return path.resolve(base, candidate);
}

async function canonicalDirectory(requested: string): Promise<RepositoryRoot> {
  const resolved = await resolveRepositoryRoot(requested);
  if (!resolved.ok) {
    throw new McpWorkspaceError(
      "WORKSPACE_INVALID",
      "The workspace must be an existing local directory.",
    );
  }
  return resolved.root;
}

async function assertAllowedRoot(root: string): Promise<void> {
  const home = await realpath(homedir()).catch(() => homedir());
  const system =
    process.platform === "win32"
      ? [
          process.env["SystemRoot"],
          process.env["ProgramFiles"],
          process.env["ProgramFiles(x86)"],
          process.env["ProgramData"],
        ]
      : ["/etc", "/usr", "/dev", "/proc", "/sys", "/System", "/Library", "/private/etc"];
  const closed = [
    ...system.flatMap((entry) => (entry ? [entry] : [])),
    path.join(home, ".ssh"),
    path.join(home, ".gnupg"),
  ];
  const protectedRoots = await Promise.all(
    closed.map((entry) => realpath(entry).catch(() => entry)),
  );
  if (
    isInsideRoot(root, home) ||
    root === path.parse(root).root ||
    protectedRoots.some((entry) => isInsideRoot(entry, root) || isInsideRoot(root, entry))
  ) {
    throw new McpWorkspaceError(
      "WORKSPACE_INVALID",
      "Select a narrower project directory outside protected system paths.",
    );
  }
}

async function hasProjectMarker(directory: string): Promise<boolean> {
  for (const name of [".git", "ackit.yml", "AGENTS.md"]) {
    const info = await lstat(path.join(directory, name)).catch(() => null);
    if (info?.isFile() || (name === ".git" && info?.isDirectory())) return true;
  }
  return false;
}

async function findProjectFromHint(
  hint: string,
  boundary: RepositoryRoot,
): Promise<RepositoryRoot> {
  const requested = localPath(hint, boundary.canonicalPath);
  if (!isInsideRoot(boundary.canonicalPath, requested)) {
    throw new McpWorkspaceError(
      "WORKSPACE_OUTSIDE_SCOPE",
      "The workspace hint is outside the authorized directory.",
    );
  }
  let current = (await canonicalDirectory(requested)).canonicalPath;
  if (!isInsideRoot(boundary.canonicalPath, current)) {
    throw new McpWorkspaceError(
      "WORKSPACE_OUTSIDE_SCOPE",
      "The workspace hint is outside the authorized directory.",
    );
  }
  for (;;) {
    if (await hasProjectMarker(current)) return { canonicalPath: current };
    if (current === boundary.canonicalPath) break;
    current = path.dirname(current);
  }
  throw new McpWorkspaceError(
    "WORKSPACE_REQUIRED",
    "No project marker was found inside the authorized directory.",
  );
}

export async function bindMcpWorkspace(
  requestedRoot?: string,
  hint?: string,
): Promise<BoundMcpWorkspace> {
  const configured = requestedRoot ?? process.env["ACKIT_ROOT"];
  const source: LaunchSource =
    requestedRoot !== undefined
      ? "argument"
      : configured !== undefined
        ? "environment"
        : "working-directory";
  const cwd = process.cwd();
  const boundary = await canonicalDirectory(localPath(configured ?? cwd, cwd));
  await assertAllowedRoot(boundary.canonicalPath);
  if (configured === undefined) {
    const installRoot = await realpath(fileURLToPath(new URL("../../", import.meta.url)));
    if (
      isInsideRoot(installRoot, boundary.canonicalPath) ||
      !(await hasProjectMarker(boundary.canonicalPath))
    ) {
      throw new McpWorkspaceError(
        "WORKSPACE_REQUIRED",
        "Pass --root or set ACKIT_ROOT to an authorized project.",
      );
    }
  }
  const root = hint === undefined ? boundary : await findProjectFromHint(hint, boundary);
  await assertAllowedRoot(root.canonicalPath);
  const identity = await stat(root.canonicalPath, { bigint: true });
  const id = randomUUID();
  const lifecycle = new AbortController();
  let clientRoots: ClientRootsState = "unsupported";
  let matchingRoots = 0;
  let query = 0;

  function revoke() {
    lifecycle.abort(
      new McpWorkspaceError(
        "WORKSPACE_REVOKED",
        "The workspace changed or the session ended. Start a new session.",
      ),
    );
  }

  async function assertCurrent() {
    lifecycle.signal.throwIfAborted();
    // Explicit connected profile: even direct read-only tools stop after
    // root revocation or loss of the connection-owned approval heartbeat.
    if (process.env["ACKIT_LOCAL_TUNNEL_SESSION"] === "1") {
      try {
        const folder = process.env["ACKIT_LOCAL_APPROVAL_DIR"];
        if (!folder || !path.isAbsolute(folder)) throw new Error();
        const dir = await lstat(folder);
        const marker = await lstat(path.join(folder, "active"));
        const age = Date.now() - marker.mtimeMs;
        const { loadAccess } = await import("@cynrath/ackit-local-tools");
        const access = await loadAccess(process.env);
        if (
          !dir.isDirectory() ||
          dir.isSymbolicLink() ||
          !marker.isFile() ||
          marker.isSymbolicLink() ||
          age < -2000 ||
          age > 12000 ||
          !access.workspaces.some((allowed) => isInsideRoot(allowed, root.canonicalPath))
        )
          revoke();
      } catch {
        revoke();
      }
      lifecycle.signal.throwIfAborted();
    }
    const current = await lstat(root.canonicalPath, { bigint: true }).catch(() => null);
    if (
      !current?.isDirectory() ||
      current.dev !== identity.dev ||
      current.ino !== identity.ino ||
      (await realpath(root.canonicalPath).catch(() => "")) !== root.canonicalPath
    ) {
      revoke();
    }
    lifecycle.signal.throwIfAborted();
  }

  function connectRoots(server: McpServer) {
    async function refresh() {
      if (!server.server.getClientCapabilities()?.roots || lifecycle.signal.aborted) return;
      const revision = ++query;
      try {
        const response = await server.server.listRoots(undefined, {
          timeout: 1500,
          signal: lifecycle.signal,
        });
        const matches = new Set<string>();
        for (const { uri } of response.roots.slice(0, 64)) {
          if (!uri.startsWith("file:")) continue;
          try {
            const requested = localPath(uri, root.canonicalPath);
            if (!isInsideRoot(root.canonicalPath, requested)) continue;
            const candidate = await canonicalDirectory(requested);
            if (isInsideRoot(root.canonicalPath, candidate.canonicalPath))
              matches.add(candidate.canonicalPath);
          } catch {
            // Hints carry no authority and malformed paths have no effect.
          }
        }
        if (query === revision && !lifecycle.signal.aborted) {
          matchingRoots = matches.size;
          clientRoots = "received";
        }
      } catch {
        if (query === revision && !lifecycle.signal.aborted) {
          matchingRoots = 0;
          clientRoots = "unavailable";
        }
      }
    }
    server.server.oninitialized = () => {
      void refresh();
    };
    server.server.setNotificationHandler(RootsListChangedNotificationSchema, () => {
      if (server.server.getClientCapabilities()?.roots?.listChanged) void refresh();
    });
    const onclose = server.server.onclose;
    server.server.onclose = () => {
      revoke();
      onclose?.();
    };
  }

  function describe() {
    return { id, source, clientRoots, matchingRoots, revoked: lifecycle.signal.aborted };
  }

  if (process.env["ACKIT_LOCAL_TUNNEL_SESSION"] === "1") await assertCurrent();
  return { root, id, assertCurrent, connectRoots, describe, signal: lifecycle.signal };
}
