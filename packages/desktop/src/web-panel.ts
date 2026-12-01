/** Explicitly opened loopback management UI (ADR-0036). No outbound client.
 *
 * Phase-1 panel contract (TASK-0132): transient bottom-right toast lives
 * entirely in `assets/panel/` (no framework/CDN); this server keeps the
 * exact Host/Origin check, single-use ticket + Bearer session, `no-store`
 * + deny CSP, and the typed action allowlist in `lifecycle.ts`
 * (`panelAction`). Broker-stop vs tunnel-disconnect semantics are preserved
 * by the dispatcher (stop tears down the tunnel then pauses the broker;
 * disconnect only drops the tunnel). Overview is single Connect/Disconnect
 * primary; restart/quit are secondary maintenance actions. A child PID
 * running is never reported as live-connected; the panel shows process
 * state with an explicit unverified-connection disclaimer.
 */
import { spawn } from "node:child_process";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import path from "node:path";
import type { SettingsTab } from "./settings-ui.js";

const HOST = "127.0.0.1";
// 4 MiB covers the Phase-3 sound file upload (task-6): ≤2 MiB compressed
// audio sent as base64 JSON (≈2.8 MiB) over the authed loopback panel.
// Still a hard bound; op handlers re-validate size and content.
const MAX_BODY = 4 * 1024 * 1024;
const MAX_SESSIONS = 8;
export class PanelFault extends Error {}

export type WebPanel = {
  origin: string;
  issueUrl: (tab: SettingsTab) => string;
  open: (tab: SettingsTab) => void;
  close: () => Promise<void>;
};

type Options = {
  snapshot: () => Promise<unknown>;
  action: (body: Record<string, unknown>) => Promise<unknown>;
  report: (message: string) => void;
  env?: NodeJS.ProcessEnv;
};

function random(): string {
  return randomBytes(32).toString("hex");
}

function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function same(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

function headers(res: ServerResponse): void {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
  res.setHeader("Cross-Origin-Opener-Policy", "same-origin");
  res.setHeader(
    "Content-Security-Policy",
    "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; " +
      "img-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'; object-src 'none'",
  );
}

function json(res: ServerResponse, status: number, value: unknown): void {
  if (res.destroyed || res.writableEnded) return;
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(value));
}

async function body(req: IncomingMessage): Promise<Record<string, unknown>> {
  if (!/^application\/json(?:\s*;.*)?$/i.test(req.headers["content-type"] ?? "")) {
    throw new PanelFault("JSON request required");
  }
  const declared = Number(req.headers["content-length"] ?? 0);
  if (!Number.isSafeInteger(declared) || declared < 0 || declared > MAX_BODY) {
    throw new PanelFault("Request too large");
  }
  let count = 0;
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    count += bytes.length;
    if (count > MAX_BODY) throw new PanelFault("Request too large");
    chunks.push(bytes);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new PanelFault("Invalid JSON");
  }
  if (!object(parsed)) throw new PanelFault("Invalid request");
  return parsed;
}

function openBrowser(url: string, env: NodeJS.ProcessEnv, report: Options["report"]): void {
  const exe =
    process.platform === "win32"
      ? path.join(env["SYSTEMROOT"] ?? env["WINDIR"] ?? "C:\\Windows", "explorer.exe")
      : process.platform === "darwin"
        ? "open"
        : "xdg-open";
  const browserEnv = Object.fromEntries(
    Object.entries(env).filter(([key]) =>
      /^(SYSTEMROOT|WINDIR|PATH|PATHEXT|TEMP|TMP|USERPROFILE|LOCALAPPDATA|APPDATA|SYSTEMDRIVE|HOMEDRIVE|HOMEPATH|COMSPEC|HOME|DISPLAY|WAYLAND_DISPLAY|XDG_RUNTIME_DIR|XDG_CURRENT_DESKTOP|DBUS_SESSION_BUS_ADDRESS|LANG|LC_ALL)$/i.test(
        key,
      ),
    ),
  );
  try {
    // The fragment contains a short-lived, single-use bootstrap ticket, not
    // a provider credential. No URL or process arguments are logged.
    const child = spawn(exe, [url], {
      env: browserEnv,
      shell: false,
      detached: true,
      windowsHide: true,
      stdio: "ignore",
    });
    child.on("error", () => report("Unable to open the local management browser"));
    child.unref();
  } catch {
    report("Unable to open the local management browser");
  }
}

export async function createWebPanel(options: Options): Promise<WebPanel> {
  const assets = new Map<string, { type: string; data: Buffer }>();
  for (const [route, file, type] of [
    ["/", "index.html", "text/html; charset=utf-8"],
    ["/panel.css", "panel.css", "text/css; charset=utf-8"],
    ["/panel.js", "panel.js", "text/javascript; charset=utf-8"],
  ] as const) {
    const data = await readFile(new URL(`../assets/panel/${file}`, import.meta.url));
    assets.set(route, { type, data });
  }
  const tickets = new Map<string, number>();
  const sessions = new Map<string, number>();
  let origin = "";
  let host = "";
  let closed = false;
  let changing = false;

  function prune(map: Map<string, number>): void {
    for (const [id, expiry] of map) {
      if (expiry <= Date.now()) map.delete(id);
    }
    while (map.size >= MAX_SESSIONS) {
      const first = map.keys().next().value;
      if (first === undefined) break;
      map.delete(first);
    }
  }

  function authenticated(req: IncomingMessage): boolean {
    const auth = req.headers.authorization;
    if (typeof auth !== "string" || !/^Bearer [a-f0-9]{64}$/.test(auth)) return false;
    const candidate = auth.slice(7);
    for (const [id, expiry] of sessions) {
      if (expiry > Date.now() && same(id, candidate)) return true;
    }
    return false;
  }

  async function route(req: IncomingMessage, res: ServerResponse): Promise<void> {
    headers(res);
    if (
      closed ||
      req.socket.remoteAddress !== HOST ||
      req.headers.host !== host ||
      (req.headers.origin !== undefined && req.headers.origin !== origin) ||
      req.headers["sec-fetch-site"] === "cross-site"
    ) {
      json(res, 403, { error: "Local origin required" });
      return;
    }
    const url = req.url ?? "";
    if (req.method === "GET" && assets.has(url)) {
      const asset = assets.get(url);
      if (!asset) throw new PanelFault("Asset unavailable");
      res.writeHead(200, { "Content-Type": asset.type });
      res.end(asset.data);
      return;
    }
    if (req.method === "POST" && req.headers.origin !== origin) {
      json(res, 403, { error: "Local origin required" });
      return;
    }
    if (req.method === "POST" && url === "/api/session") {
      const input = await body(req);
      const candidate = input["ticket"];
      if (typeof candidate !== "string" || !/^[a-f0-9]{64}$/.test(candidate)) {
        json(res, 401, { error: "Open the panel from the ACKit tray" });
        return;
      }
      const expiry = tickets.get(candidate);
      if (expiry === undefined || expiry <= Date.now()) {
        json(res, 401, { error: "Open the panel from the ACKit tray" });
        return;
      }
      tickets.delete(candidate);
      prune(sessions);
      const session = random();
      sessions.set(session, Date.now() + 12 * 60 * 60 * 1000);
      json(res, 200, { session });
      return;
    }
    if (!authenticated(req)) {
      json(res, 401, { error: "Open the panel from the ACKit tray" });
      return;
    }
    if (req.method === "GET" && url === "/api/state") {
      json(res, 200, await options.snapshot());
      return;
    }
    if (req.method === "POST" && url === "/api/action") {
      if (changing) {
        json(res, 409, { error: "Another local operation is in progress" });
        return;
      }
      changing = true;
      try {
        const input = await body(req);
        json(res, 200, await options.action(input));
      } finally {
        changing = false;
      }
      return;
    }
    json(res, 404, { error: "Unknown local endpoint" });
  }

  const server = createServer((req, res) => {
    void route(req, res).catch((error: unknown) => {
      json(res, 400, {
        error: error instanceof PanelFault ? error.message.slice(0, 500) : "Local operation failed",
      });
    });
  });
  server.requestTimeout = 15000;
  server.headersTimeout = 5000;
  server.maxHeadersCount = 40;
  server.maxConnections = 32;
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, HOST, () => {
      server.removeListener("error", reject);
      resolve();
    });
  });
  server.on("error", () => options.report("Local management panel failed"));
  const address = server.address();
  if (address === null || typeof address === "string" || address.address !== HOST) {
    server.close();
    throw new Error("Loopback panel bind failed");
  }
  host = `${HOST}:${address.port}`;
  origin = `http://${host}`;
  const issueUrl = (tab: SettingsTab): string => {
    if (closed) throw new Error("Local management panel closed");
    prune(tickets);
    const ticket = random();
    tickets.set(ticket, Date.now() + 60000);
    return origin + "/#" + ticket + ":" + tab;
  };
  return {
    origin,
    issueUrl,
    open: (tab) => openBrowser(issueUrl(tab), options.env ?? process.env, options.report),
    close: async () => {
      if (closed) return;
      closed = true;
      tickets.clear();
      sessions.clear();
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      });
    },
  };
}
