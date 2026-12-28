import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  type BrokerHandle,
  decide,
  openBroker,
  readRequest,
  requestApproval,
} from "../../../packages/desktop/src/broker.js";
import {
  buildDemoHtml,
  checkNodeGuiSupported,
  createApprovalProtocolHandler,
  describeWebviewEnvironment,
  ensureWebviewDataDir,
  escapeJsonForScriptTag,
  isAllowedNavigation,
  makeNavigationHandler,
  parseIpcDecision,
  removeDirBestEffort,
  renderApprovalDocument,
  renderApprovalHtml,
  renderIdleHtml,
  resolveDisplayedAction,
  resolveIpcDecision,
  setCurrentHtml,
  waitForRendererReady,
} from "../../../packages/desktop/src/webview-approval.js";

describe("webview approval view model (local HTML only, broker decides)", () => {
  it("escapes script breakouts losslessly", () => {
    const hostile = `</script><script>alert(1)</script><!--`;
    const out = escapeJsonForScriptTag(JSON.stringify({ t: hostile }));
    expect(out).not.toContain("</");
    expect(JSON.parse(out)).toEqual({ t: hostile });
  });

  it("renders choices as buttons with catalog labels and no remote refs", () => {
    const html = renderApprovalHtml({
      id: "a".repeat(48),
      action: "READ FILE",
      target: "C:\\evil\\<b>bold</b>",
      preview: "line1\nline2",
      choices: ["deny", "once", "1h"],
      expires: Date.now() + 60000,
    });
    expect(html).toContain("Content-Security-Policy");
    expect(html).toContain('name="viewport"');
    expect(html).toContain('data-choice="deny"');
    expect(html).toContain('data-choice="once"');
    expect(html).toContain('data-choice="1h"');
    expect(html).toContain('class="btn btn-deny" data-choice="deny"');
    expect(html).toContain('class="btn btn-primary" data-choice="once"');
    // Deny is offered first (fail-closed order preserved from the request).
    expect(html.indexOf('data-choice="deny"')).toBeLessThan(html.indexOf('data-choice="once"'));
    // Untrusted text travels inside the inert JSON block, never raw HTML.
    expect(html).not.toContain("<b>bold</b>");
    expect(html).toContain("window.ipc.postMessage");
    expect(html).not.toMatch(/https?:\/\//);
    expect(html).not.toContain("src=");
  });

  it("renders a compact action row: deny + once side by side, extras behind a ⋯ menu", () => {
    const html = renderApprovalHtml({
      id: "b".repeat(48),
      action: "WRITE FILE",
      target: "notes.txt",
      preview: "diff here",
      choices: ["deny", "once", "session", "15m", "1h", "24h"],
      expires: Date.now() + 60000,
    });
    // Side-by-side action row, deny first.
    expect(html).toContain('class="actions-row"');
    expect(html.indexOf('data-choice="deny"')).toBeLessThan(html.indexOf('data-choice="once"'));
    // The ⋯ menu button carries no data-choice, so it can never decide.
    expect(html).toContain('id="more"');
    expect(html).toContain('aria-haspopup="menu"');
    expect(html).toContain('aria-expanded="false"');
    expect(html).not.toMatch(/id="more"[^>]*data-choice/);
    // Extra durations live in the hidden menu, still typed and gated.
    expect(html).toContain('id="moremenu"');
    expect(html).toContain('role="menu"');
    expect(html).toContain('role="menuitem"');
    expect(html).toContain('data-choice="session"');
    expect(html).toContain('data-choice="24h"');
    // Menu starts hidden; Escape closes it without deciding.
    expect(html).toContain('id="moremenu" role="menu" hidden');
    expect(html).toContain("stopPropagation");
    const menuBlock = html.slice(
      html.indexOf('getElementById("more")'),
      html.indexOf('querySelectorAll("#choices button[data-choice]")'),
    );
    expect(menuBlock).not.toContain("postMessage");
    expect(menuBlock).toContain("closeMenu");
    // Deciding still posts exactly once and disables every button.
    expect(html).toContain("button[data-choice]");
    expect(html).toContain("b.disabled = true");
    // No remote surface, no new engine.
    expect(html).not.toMatch(/https?:\/\//);
    expect(html).not.toContain("src=");
  });

  it("omits the ⋯ menu when no extra choices exist", () => {
    const html = renderApprovalHtml({
      id: "c".repeat(48),
      action: "READ FILE",
      target: "a.txt",
      preview: "",
      choices: ["deny", "once"],
      expires: Date.now() + 60000,
    });
    expect(html).not.toContain('id="more"');
    expect(html).not.toContain('id="moremenu"');
    expect(html).toContain('data-choice="deny"');
    expect(html).toContain('data-choice="once"');
  });

  it("idle document carries no scripts and no navigation surface", () => {
    const html = renderIdleHtml();
    expect(html).not.toContain("<script");
    expect(html).not.toMatch(/https?:\/\//);
  });

  it("parses only well-formed decisions, never throws", () => {
    const id = "b".repeat(48);
    expect(parseIpcDecision(JSON.stringify({ id, choice: "once" }))).toEqual({
      id,
      choice: "once",
    });
    expect(parseIpcDecision("not json")).toBeNull();
    expect(parseIpcDecision(JSON.stringify({ id: "short", choice: "once" }))).toBeNull();
    expect(parseIpcDecision(JSON.stringify({ id, choice: "" }))).toBeNull();
    expect(parseIpcDecision(JSON.stringify({ id, choice: "x".repeat(33) }))).toBeNull();
    expect(parseIpcDecision(JSON.stringify({ id }))).toBeNull();
    expect(parseIpcDecision(JSON.stringify(["array"]))).toBeNull();
    expect(parseIpcDecision("x".repeat(3000))).toBeNull();
  });

  it("gates the window on Node 24+ without touching the running version", () => {
    expect(() => checkNodeGuiSupported("22.14.0")).toThrow(/Node\.js 24 or newer/);
    expect(() => checkNodeGuiSupported("24.0.0")).not.toThrow();
  });

  it("points WebView2 at an owned dir unless the operator configured one", async () => {
    const saved = process.env["WEBVIEW2_USER_DATA_FOLDER"];
    const root = await mkdtemp(path.join(tmpdir(), "ackit-webview-datadir-"));
    try {
      delete process.env["WEBVIEW2_USER_DATA_FOLDER"];
      const dir = path.join(root, "broker");
      await (await import("node:fs/promises")).mkdir(dir, { recursive: true });
      const dataDir = await ensureWebviewDataDir(dir);
      expect(dataDir).toBe(path.join(dir, "webview-data"));
      expect(process.env["WEBVIEW2_USER_DATA_FOLDER"]).toBe(dataDir);
      // Explicit operator configuration always wins and creates nothing.
      process.env["WEBVIEW2_USER_DATA_FOLDER"] = path.join(root, "custom");
      expect(await ensureWebviewDataDir(dir)).toBe(path.join(root, "custom"));
    } finally {
      if (saved === undefined) delete process.env["WEBVIEW2_USER_DATA_FOLDER"];
      else process.env["WEBVIEW2_USER_DATA_FOLDER"] = saved;
      await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  });

  it("describes the runtime environment for first-run diagnosis", async () => {
    const env = await describeWebviewEnvironment();
    expect(env.node).toMatch(/^\d+\./);
    expect(env.webview).toMatch(/^\d+\.\d+\.\d+/);
    expect(typeof env.dataDir).toBe("string");
  });

  it("reports the environment without GUI support (Node 22 reporter contract)", async () => {
    // The real window stays gated on Node 24+, but the reporter must work
    // wherever the CLI runs — otherwise Node 22 cannot diagnose itself.
    expect(() => checkNodeGuiSupported("22.14.0")).toThrow(/Node\.js 24 or newer/);
    const env = await describeWebviewEnvironment();
    expect(env.node).toBe(process.versions.node);
    expect(typeof env.dataDir).toBe("string");
  });

  it("builds a self-contained sample document for the no-window dump", () => {
    const html = buildDemoHtml(1700000000000);
    expect(html).toContain("Content-Security-Policy");
    for (const choice of ["deny", "once", "session", "15m", "1h", "24h"]) {
      expect(html).toContain(`data-choice="${choice}"`);
    }
    expect(html).not.toMatch(/https?:\/\//);
  });

  it("removes temp state quietly, reporting leftovers instead of throwing", async () => {
    const reported: string[] = [];
    const root = await mkdtemp(path.join(tmpdir(), "ackit-webview-rm-"));
    await removeDirBestEffort(root, (line) => reported.push(line));
    expect(reported).toEqual([]);
    const { existsSync } = await import("node:fs");
    expect(existsSync(root)).toBe(false);
  });

  it("probes renderer readiness: ready only on load-finish plus answering bridge", async () => {
    const loaded = {
      on(_event: string, listener: (payload: unknown) => void) {
        setTimeout(() => listener({}), 0);
      },
      evaluateScriptWithCallback(_script: string, callback: (result: string) => void) {
        callback("ackit-probe-ok");
      },
    };
    await expect(waitForRendererReady(loaded, 1000)).resolves.toBe(true);

    // Real native shape: (error, result). A null error with the probe token
    // must count as ready (regression: single-arg parsing read the error).
    const realBridge = {
      on(_event: string, listener: (payload: unknown) => void) {
        setTimeout(() => listener({}), 0);
      },
      evaluateScriptWithCallback(
        _script: string,
        callback: (error: unknown, result?: string) => void,
      ) {
        callback(null, "ackit-probe-ok");
      },
    };
    await expect(waitForRendererReady(realBridge, 1000)).resolves.toBe(true);

    const realError = {
      on(_event: string, listener: (payload: unknown) => void) {
        setTimeout(() => listener({}), 0);
      },
      evaluateScriptWithCallback(
        _script: string,
        callback: (error: unknown, result?: string) => void,
      ) {
        callback(new Error("eval failed"));
      },
    };
    await expect(waitForRendererReady(realError, 1000)).resolves.toBe(false);

    const lyingBridge = {
      on(_event: string, listener: (payload: unknown) => void) {
        setTimeout(() => listener({}), 0);
      },
      evaluateScriptWithCallback(_script: string, callback: (result: string) => void) {
        callback("something-else");
      },
    };
    await expect(waitForRendererReady(lyingBridge, 1000)).resolves.toBe(false);

    const silent: { on(): void; evaluateScriptWithCallback(): void } = {
      on() {},
      evaluateScriptWithCallback() {},
    };
    await expect(waitForRendererReady(silent, 50)).resolves.toBe(false);

    const throwing = {
      on(): void {
        throw new Error("no native loop");
      },
      evaluateScriptWithCallback(): void {},
    };
    await expect(waitForRendererReady(throwing, 1000)).resolves.toBe(false);
  });

  it("retries the readiness probe past the blank bootstrap instead of failing fast", async () => {
    // Regression for the production blank window (2026-12-04): the OS webview
    // commits `about:blank` first, whose load-finished fires before the real
    // approval document. A single failed/wrong bridge answer must keep
    // waiting; only the matching token resolves true.
    let fires = 0;
    let saved: ((payload: unknown) => void) | null = null;
    const flaky = {
      on(_event: string, listener: (payload: unknown) => void) {
        saved = listener;
        // First commit: blank bootstrap (eval fails). Second commit: real doc.
        setTimeout(() => saved?.({}), 0);
        setTimeout(() => saved?.({}), 20);
      },
      evaluateScriptWithCallback(
        _script: string,
        callback: (error: unknown, result?: string) => void,
      ) {
        fires += 1;
        if (fires === 1) callback(new Error("no document"));
        else callback(null, "ackit-probe-ok");
      },
    };
    await expect(waitForRendererReady(flaky, 2000)).resolves.toBe(true);
    expect(fires).toBe(2);
  });

  it("serves the current document over the packaged custom protocol", async () => {
    setCurrentHtml("<h1>protocol-doc</h1>");
    const handler = createApprovalProtocolHandler();
    const res = await handler(new Request("ackit://localhost/approval"));
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toContain("text/html");
    expect(res.headers.get("Content-Security-Policy")).toContain("default-src 'none'");
    expect(await res.text()).toBe("<h1>protocol-doc</h1>");
    // Re-renders replace the served document without touching navigation.
    setCurrentHtml("<h1>v2</h1>");
    expect(await (await handler(new Request("ackit://localhost/approval?2"))).text()).toBe(
      "<h1>v2</h1>",
    );
    // Non-approval paths (e.g. automatic /favicon.ico) get a 404, never the
    // approval document.
    const favicon = await handler(new Request("ackit://localhost/favicon.ico"));
    expect(favicon.status).toBe(404);
    expect(await favicon.text()).not.toContain("v2");
  });

  it("allows only the packaged document to navigate; everything else is denied", () => {
    expect(isAllowedNavigation("ackit://localhost/approval")).toBe(true);
    expect(isAllowedNavigation("ackit://localhost/approval/")).toBe(true);
    expect(isAllowedNavigation("ackit://localhost/approval?7")).toBe(true);
    expect(isAllowedNavigation("http://ackit.localhost/approval")).toBe(true);
    expect(isAllowedNavigation("http://ackit.localhost/approval/")).toBe(true);
    // Internal bootstrap empty document: allowed so the renderer can init;
    // it carries no approval content and grants nothing.
    expect(isAllowedNavigation("about:blank")).toBe(true);
    expect(isAllowedNavigation("https://example.com/")).toBe(false);
    expect(isAllowedNavigation("https://ackit.localhost/approval")).toBe(false);
    expect(isAllowedNavigation("http://127.0.0.1:9/")).toBe(false);
    expect(isAllowedNavigation("http://localhost/approval")).toBe(false);
    expect(isAllowedNavigation("file:///etc/passwd")).toBe(false);
    expect(isAllowedNavigation("javascript:alert(1)")).toBe(false);
    expect(isAllowedNavigation("app://localhost/approval")).toBe(false);
    expect(isAllowedNavigation("ackit://evil.example/approval")).toBe(false);
    expect(isAllowedNavigation("ackit://localhost/other")).toBe(false);
    expect(isAllowedNavigation("http://ackit.localhost/other")).toBe(false);
    expect(isAllowedNavigation("not a url at all")).toBe(false);
  });

  it("logs each navigation decision for field diagnosis", () => {
    const lines: string[] = [];
    const guard = makeNavigationHandler((line) => void lines.push(line));
    expect(guard("ackit://localhost/approval")).toBe(true);
    expect(guard("https://evil.example/")).toBe(false);
    expect(lines).toEqual([
      "nav allow: ackit://localhost/approval",
      "nav deny: https://evil.example/",
    ]);
  });

  it("decides commit-time re-render from the displayed vs pending ids", () => {
    const id = "d".repeat(48);
    // Matching document, or nothing pending: leave the view alone.
    expect(resolveDisplayedAction(id, id)).toBe("ok");
    expect(resolveDisplayedAction("stale", null)).toBe("ok");
    expect(resolveDisplayedAction(null, null)).toBe("ok");
    // Unreadable bridge or wrong document with a live request: re-render.
    expect(resolveDisplayedAction(null, id)).toBe("rerender");
    expect(resolveDisplayedAction("unreadable", id)).toBe("rerender");
    expect(resolveDisplayedAction("no-req", id)).toBe("rerender");
    expect(resolveDisplayedAction("e".repeat(48), id)).toBe("rerender");
  });

  it("builds one shared approval document with extras and markers", () => {
    const id = "f".repeat(48);
    const view = {
      id,
      action: "READ FILE",
      target: "demo-fixture.txt",
      preview: "pick one",
      choices: ["deny", "once"] as ("deny" | "once")[],
      expires: Date.now() + 60000,
    };
    const doc = renderApprovalDocument(view, { sound: "chime" });
    expect(doc).toContain('data-choice="deny"');
    expect(doc).toMatch(/<button[^>]*data-choice="once"/);
    expect(doc).toContain("__ackitExtrasReady");
    expect(doc).toContain('id="hotkey"');
    expect(doc).toContain("Ctrl + Alt + Enter");
    expect(doc).toContain(JSON.stringify(id).slice(1, 10));
    // No hotkey affordance when once is not offered (the extras script still
    // ships — its querySelector string is inert without a matching button —
    // but no once button or hint is rendered).
    const denyOnly = renderApprovalDocument(
      { ...view, choices: ["deny"] as ["deny"] },
      { sound: "off" },
    );
    expect(denyOnly).not.toContain('id="hotkey"');
    expect(denyOnly).not.toMatch(/<button[^>]*data-choice="once"/);
  });
});

describe("webview IPC resolution through the real broker", () => {
  let dir = "";
  let handles: BrokerHandle[] = [];

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "ackit-webview-ipc-"));
    handles = [];
  });

  afterEach(async () => {
    const { closeBroker } = await import("../../../packages/desktop/src/broker.js");
    for (const h of handles) await closeBroker(h).catch(() => {});
    await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });

  it("resolves an exact id+choice once; forged and replayed messages fail closed", async () => {
    const handle = await openBroker({ dir });
    handles.push(handle);
    const { id, result } = await requestApproval(handle, {
      action: "READ FILE",
      target: "fixture",
      choices: ["deny", "once"],
      expires: Date.now() + 60000,
    });
    const stored = await readRequest(handle, id);
    if (!stored) throw new Error("request missing");
    // Forged choice and forged id are dropped before decide.
    expect(await resolveIpcDecision(handle, JSON.stringify({ id, choice: "always" }))).toBeNull();
    expect(
      await resolveIpcDecision(handle, JSON.stringify({ id: "c".repeat(48), choice: "once" })),
    ).toBeNull();
    expect(await resolveIpcDecision(handle, "garbage")).toBeNull();
    // Exact decision resolves once through the broker.
    expect(await resolveIpcDecision(handle, JSON.stringify({ id, choice: "once" }))).toBe("once");
    await expect(result).resolves.toBe("once");
    // Replay after resolution fails closed.
    expect(await resolveIpcDecision(handle, JSON.stringify({ id, choice: "once" }))).toBeNull();
    await expect(decide(handle, id, stored.nonce, "once")).rejects.toThrow();
  });

  it("refuses to shadow a live resident instead of opening a second producer", async () => {
    const handle = await openBroker({ dir });
    handles.push(handle);
    const { runWebviewApprovalLoop } = await import(
      "../../../packages/desktop/src/webview-approval.js"
    );
    await expect(runWebviewApprovalLoop({ dir })).rejects.toThrow(/live resident/);
  });
});

describe("approval popup centering (TASK-0149, verified WebViewJS API only)", () => {
  it("centers with pure monitor math, including negative and scaled origins", async () => {
    const { computeCenteredPosition } = await import(
      "../../../packages/desktop/src/webview-approval.js"
    );
    expect(
      computeCenteredPosition(
        { x: 0, y: 0, width: 1920, height: 1080 },
        { width: 560, height: 480 },
      ),
    ).toEqual({
      x: 680,
      y: 300,
    });
    // Negative origin (secondary monitor left of primary) stays exact.
    expect(
      computeCenteredPosition(
        { x: -1920, y: 0, width: 1920, height: 1080 },
        { width: 560, height: 480 },
      ),
    ).toEqual({ x: -1240, y: 300 });
    // Different scale / taskbar-noted limits are documented, not invented:
    // math uses full monitor size; no work-area API exists in WebViewJS 0.6.0.
    expect(
      computeCenteredPosition(
        { x: 1920, y: -200, width: 2560, height: 1440 },
        { width: 560, height: 480 },
      ),
    ).toEqual({ x: 2920, y: 280 });
  });

  it("prefers current monitor, then cursor, primary, list, else center() fallback", async () => {
    const { centerApprovalWindow } = await import(
      "../../../packages/desktop/src/webview-approval.js"
    );
    const calls: string[] = [];
    const win = {
      getOuterSize: () => ({ width: 560, height: 480 }),
      getCurrentMonitor: () => ({ position: { x: 0, y: 0 }, size: { width: 1920, height: 1080 } }),
      setPosition: (x: number, y: number, logical?: boolean | null) => {
        calls.push(`${x},${y},${String(logical)}`);
      },
      center: () => {
        calls.push("center");
      },
    };
    expect(centerApprovalWindow(win)).toBe("positioned");
    expect(calls).toEqual(["680,300,true"]);
    // Monitor APIs missing entirely: honest center() fallback, never throws.
    const bare = {
      getOuterSize: () => ({ width: 560, height: 480 }),
      center: () => calls.push("c2"),
    };
    expect(centerApprovalWindow(bare)).toBe("centered");
    // Failing outer size also falls back without throwing.
    const broken = {
      getOuterSize: () => {
        throw new Error("no size");
      },
      getCurrentMonitor: () => null,
      center: () => calls.push("c3"),
    };
    expect(centerApprovalWindow(broken)).toBe("centered");
  });
});
