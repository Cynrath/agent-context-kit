import { createHash } from "node:crypto";
import http from "node:http";
import path from "node:path";
import { resolveRepositoryRoot } from "../filesystem/root.js";
import { buildInstructionGraph } from "../instructions/graph.js";
import { assessRepositoryReadiness } from "../readiness/orchestrate.js";
import { assertBindableHost } from "../reporting/serve.js";
import { executeConfiguredScan } from "../scanner/orchestrate.js";
import { TaskStore } from "../tasks/store.js";

function _escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function redactForHtml(input: string): string {
  // Redact secrets and absolute paths for HTML
  let out = input;
  out = out.replace(/AKIA[0-9A-Z]{16}/g, "[REDACTED]");
  out = out.replace(/ghp_[0-9a-zA-Z]{36}/g, "[REDACTED]");
  out = out.replace(/-----BEGIN PRIVATE KEY-----[\s\S]*?-----END PRIVATE KEY-----/g, "[REDACTED]");
  out = out.replace(/[A-Z]:\\[^\s"'`)\]]*/g, "<local-path>");
  out = out.replace(/\/home\/[^\s"'`)\]]*/g, "<local-path>");
  return out;
}

export interface DashboardHandle {
  port: number;
  url: string;
  close(): Promise<void>;
}

const LOOPBACK_NAMES: ReadonlySet<string> = new Set(["localhost", "127.0.0.1", "::1"]);

function stripPort(authority: string): string {
  if (authority.startsWith("[")) {
    const end = authority.indexOf("]");
    if (end === -1) return authority;
    return authority.slice(1, end);
  }
  const first = authority.indexOf(":");
  const last = authority.lastIndexOf(":");
  // host:port has exactly one colon; anything else is bare or invalid.
  if (first !== -1 && first === last) return authority.slice(0, first);
  if (first === -1) return authority;
  return authority;
}

/**
 * The loopback bind is not peer authentication — any local TCP peer (or
 * DNS-rebinding/form-POST attacker page) reaches the same handler.
 * State-changing POSTs AND report-reading GETs therefore require the
 * request to target this server: the Host authority must match the bound
 * host (loopback aliases are interchangeable on a loopback bind), and a
 * present Origin must match too. The dashboard's own page issues
 * same-origin fetches (no Origin header, matching Host), so it keeps
 * working; cross-origin browser reads (DNS-rebinding exfiltration shape)
 * and forged-Host probes are refused. Same-machine local users remain
 * inside the trust boundary by design (owner-only transport would be the
 * further step, not this gate).
 */
export function isDashboardRequestAllowed(
  boundHost: string,
  req: Pick<import("node:http").IncomingMessage, "headers">,
): boolean {
  const rawHost = req.headers.host;
  if (typeof rawHost !== "string" || rawHost.length === 0 || rawHost.length > 253) return false;
  const hostOnly = stripPort(rawHost).toLowerCase();
  const bound = boundHost.toLowerCase().replace(/^\[|\]$/g, "");
  const allowed = new Set<string>([bound]);
  if (LOOPBACK_NAMES.has(bound)) {
    for (const name of LOOPBACK_NAMES) allowed.add(name);
  }
  if (!allowed.has(hostOnly)) return false;
  const origin = req.headers.origin;
  if (origin !== undefined) {
    const first = Array.isArray(origin) ? (origin[0] ?? "") : origin;
    let parsed: URL;
    try {
      parsed = new URL(first);
    } catch {
      return false;
    }
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false;
    if (!allowed.has(parsed.hostname.toLowerCase())) return false;
  }
  return true;
}

/** Legacy alias (audit run-1 name); prefer `isDashboardRequestAllowed`. */
export const isRefreshRequestAllowed = isDashboardRequestAllowed;

export async function serveDashboard(options: {
  host?: string;
  port?: number;
  allowNonLocal?: boolean;
  root?: string;
}): Promise<DashboardHandle> {
  const host = options.host ?? "127.0.0.1";
  const allowNonLocal = options.allowNonLocal ?? false;
  assertBindableHost(host, allowNonLocal);

  let cachedScan: Awaited<ReturnType<typeof executeConfiguredScan>> | null = null;
  let cachedGraph: Awaited<ReturnType<typeof buildInstructionGraph>> | null = null;
  let cachedReadiness: Awaited<ReturnType<typeof assessRepositoryReadiness>> | null = null;

  async function refreshCache() {
    try {
      const rootReq = path.resolve(options.root ?? process.cwd());
      const executed = await executeConfiguredScan(rootReq, {});
      cachedScan = executed;
      try {
        const graph = await buildInstructionGraph(executed.root);
        cachedGraph = graph;
        try {
          cachedReadiness = await assessRepositoryReadiness(executed, { graph });
        } catch {
          cachedReadiness = null;
        }
      } catch {
        cachedGraph = null;
      }
    } catch {
      // ignore
    }
  }

  await refreshCache();

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", `http://${host}`);
    // Security headers
    res.setHeader("Content-Security-Policy", "default-src 'self'");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Cache-Control", "no-store");

    // Report reads carry findings/graph/readiness/task data: the same
    // Host/Origin bar as state-changing POSTs (DNS-rebinding reads and
    // forged-Host probes are refused; the dashboard's own same-origin
    // fetches carry a matching Host and no Origin, so they keep working).
    if (!isDashboardRequestAllowed(host, req)) {
      res.statusCode = 403;
      res.setHeader("Content-Type", "application/json; charset=utf-8");
      res.end(JSON.stringify({ ok: false, code: "RPT-FOREIGN-HOST-REFUSED" }));
      return;
    }

    if (url.pathname === "/api/scan.json") {
      res.setHeader("Content-Type", "application/json; charset=utf-8");
      const findings = cachedScan?.result.findings ?? [];
      // Paginate: ?page=1&limit=100
      const page = Number.parseInt(url.searchParams.get("page") ?? "1", 10) || 1;
      const limit = Math.min(
        100,
        Number.parseInt(url.searchParams.get("limit") ?? "100", 10) || 100,
      );
      const start = (page - 1) * limit;
      const slice = findings.slice(start, start + limit);
      res.end(JSON.stringify({ findings: slice, total: findings.length, page, limit }));
      return;
    }
    if (url.pathname === "/api/graph.json") {
      res.setHeader("Content-Type", "application/json; charset=utf-8");
      res.end(JSON.stringify(cachedGraph ?? { nodes: [], diagnostics: [], schemaVersion: 2 }));
      return;
    }
    if (url.pathname === "/api/readiness.json") {
      res.setHeader("Content-Type", "application/json; charset=utf-8");
      res.end(JSON.stringify(cachedReadiness ?? { overall: 0, categories: [], deductions: [] }));
      return;
    }
    if (url.pathname === "/api/tasks.json") {
      res.setHeader("Content-Type", "application/json; charset=utf-8");
      try {
        const rootReq = path.resolve(options.root ?? process.cwd());
        const rootRes = await resolveRepositoryRoot(rootReq);
        if (rootRes.ok) {
          const store = new TaskStore(rootRes.root.canonicalPath);
          const docs = await store.list(false);
          res.end(
            JSON.stringify(
              docs.map((d) => ({ id: d.meta.id, status: d.meta.status, title: d.meta.title })),
            ),
          );
          return;
        }
      } catch {}
      res.end(JSON.stringify([]));
      return;
    }
    if (url.pathname === "/api/refresh" && req.method === "POST") {
      if (!isDashboardRequestAllowed(host, req)) {
        res.statusCode = 403;
        res.setHeader("Content-Type", "application/json; charset=utf-8");
        res.end(JSON.stringify({ ok: false, code: "RPT-FOREIGN-HOST-REFUSED" }));
        return;
      }
      await refreshCache();
      res.setHeader("Content-Type", "application/json; charset=utf-8");
      res.end(JSON.stringify({ ok: true }));
      return;
    }

    // Default: serve dashboard HTML
    const findingsCount = cachedScan?.result.findings.length ?? 0;
    const readinessOverall = cachedReadiness?.overall ?? 0;
    const graphCount = cachedGraph?.nodes.length ?? 0;
    const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>ACKit Dashboard</title>
<style>
body{font-family:system-ui,sans-serif;margin:1rem;max-width:900px}
table{border-collapse:collapse;width:100%}
th,td{border:1px solid #ccc;padding:0.25rem 0.5rem;text-align:left}
th{background:#f5f5f5}
</style>
</head>
<body>
<h1>ACKit Dashboard</h1>
<p>Readiness <strong>${readinessOverall}/100</strong></p>
<p>Findings: <span id="findings-count">${findingsCount}</span></p>
<p>Instructions: ${graphCount} nodes</p>
<table id="findings-table"><thead><tr><th>Rule</th><th>Message</th><th>Path</th></tr></thead><tbody></tbody></table>
<script>
(function(){
  const esc = (s)=> String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
  async function load(){
    try{
      const r = await fetch('/api/scan.json');
      const j = await r.json();
      document.getElementById('findings-count').textContent = j.total;
      const tbody = document.querySelector('#findings-table tbody');
      tbody.innerHTML = '';
      for(const f of j.findings.slice(0,100)){
        const tr = document.createElement('tr');
        const td1 = document.createElement('td'); td1.textContent = f.ruleId || f.id || '';
        const td2 = document.createElement('td'); td2.textContent = f.message || '';
        const td3 = document.createElement('td'); td3.textContent = f.relativePath || '';
        tr.appendChild(td1); tr.appendChild(td2); tr.appendChild(td3);
        tbody.appendChild(tr);
      }
    }catch(e){}
  }
  load();
  setInterval(load, 2000);
})();
</script>
</body>
</html>`;
    const sanitized = redactForHtml(html);
    // Also ensure XSS escaped: we use textContent, but also escape
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    // Create hash for deterministic
    const hash = createHash("sha256").update(sanitized).digest("hex").slice(0, 8);
    res.setHeader("X-Content-Hash", hash);
    res.end(sanitized);
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(options.port ?? 0, host, () => resolve());
  });
  const addr = server.address();
  const port =
    typeof addr === "object" && addr !== null
      ? (addr as { port: number }).port
      : (options.port ?? 0);
  return {
    port,
    url: `http://${host}:${port}`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}
