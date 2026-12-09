import { readFileSync } from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { describe, expect, it } from "vitest";

const PANEL_DIR = path.resolve(__dirname, "../../../packages/desktop/assets/panel");
const SRC_DIR = path.resolve(__dirname, "../../../packages/desktop/src");

function readPanel(file: string): string {
  return readFileSync(path.join(PANEL_DIR, file), "utf8");
}

/** Minimal fake element supporting the panel.js toast/status paths. */
class FakeEl {
  children: FakeEl[] = [];
  dataset: Record<string, string> = {};
  listeners: Record<string, Array<(...a: unknown[]) => void>> = {};
  textContent = "";
  value = "";
  get options(): FakeEl[] {
    return this.children;
  }
  checked = false;
  hidden = false;
  disabled = false;
  className = "";
  type = "";
  parent: FakeEl | null = null;
  tag: string;
  removed = false;
  attributes: Record<string, string> = {};
  classList = {
    toggle: () => {},
    add: () => {},
    remove: () => {},
    contains: () => false,
  };

  constructor(tag = "div") {
    this.tag = tag;
  }

  addEventListener(type: string, fn: (...a: unknown[]) => void): void {
    let list = this.listeners[type];
    if (!list) {
      list = [];
      this.listeners[type] = list;
    }
    list.push(fn);
  }

  setAttribute(k: string, v: string): void {
    this.attributes[k] = v;
  }

  getAttribute(k: string): string | null {
    return this.attributes[k] ?? null;
  }

  append(...nodes: FakeEl[]): void {
    for (const n of nodes) {
      n.parent = this;
      this.children.push(n);
    }
  }

  remove(): void {
    this.removed = true;
    if (this.parent) {
      this.parent.children = this.parent.children.filter((c) => c !== this);
      this.parent = null;
    }
  }

  replaceChildren(...nodes: FakeEl[]): void {
    for (const c of this.children) c.parent = null;
    this.children = [];
    this.append(...nodes);
  }

  focus(): void {}
  click(): void {
    for (const fn of this.listeners["click"] ?? []) fn();
  }
}

type ToastHook = {
  TOAST_TIMEOUTS: Record<string, number>;
  TOAST_COALESCE_WINDOW_MS: number;
  TOAST_MAX_VISIBLE: number;
  toast: (m: string, k?: string, o?: Record<string, unknown>) => number;
  clearToasts: () => void;
  dismissToast: (id: number) => void;
  notice: (m: string, k?: string) => void;
  go: (next: string) => void;
  statusView: (c: Record<string, unknown>) => void;
  matchingWorkspace: (selected: string, roots: string[], platform: string) => string | null;
  activeCount: number;
  lastPoll: string;
};

function loadPanelInSandbox(): {
  hook: ToastHook;
  byId: Map<string, FakeEl>;
  keyHandlers: Array<(e: { key: string }) => void>;
  timers: Array<{ fn: () => void; ms: number } | null>;
  region: FakeEl;
  renderProduct: (pu: Record<string, unknown>) => void;
  renderProfile: (snapshot: Record<string, unknown>) => void;
  profileValue: (snapshot: Record<string, unknown>) => Record<string, unknown>;
  setBranches: (branches: string[], current: string) => void;
} {
  const source = readPanel("panel.js");
  const byId = new Map<string, FakeEl>();
  const keyHandlers: Array<(e: { key: string }) => void> = [];
  const timers: Array<{ fn: () => void; ms: number } | null> = [];
  const getOrCreate = (id: string): FakeEl => {
    let el = byId.get(id);
    if (!el) {
      el = new FakeEl("div");
      byId.set(id, el);
    }
    return el;
  };
  const region = new FakeEl("div");
  byId.set("toast-region", region);
  // Pre-create every id referenced at bind time so bottom-of-file wiring never throws.
  for (const id of [
    "page-settings",
    "page-workspaces",
    "page-permissions",
    "page-approvals",
    "page-audit",
    "page-preferences",
    "page-title",
    "loading",
    "content",
    "broker-state",
    "broker-detail",
    "transport-state",
    "connection-pill",
    "pending-count",
    "transport-message",
    "start",
    "stop",
    "restart",
    "quit",
    "update",
    "connect",
    "disconnect",
    "forget",
    "profile",
    "tunnel-root",
    "tunnel-cwd",
    "runtime-credential",
    "remember",
    "browse-tunnel",
    "browse-workspace",
    "browse-default",
    "credential-state",
    "workspace-list",
    "workspace-path",
    "add-workspace",
    "cancel-edit",
    "recent-paths",
    "recent-list",
    "default-cwd",
    "unknown",
    "external",
    "categories",
    "rule-list",
    "new-pattern",
    "new-decision",
    "add-rule",
    "approval-list",
    "audit-log",
    "language",
    "theme",
    "approvalSound",
    "sound-url",
    "import-sound",
    "autostart",
    "auto-update",
    "pu-channel",
    "pu-branch",
    "pu-branch-row",
    "pu-interval",
    "pu-autorestart",
    "pu-apply",
    "pu-rollback",
    "pu-status",
    "system-info",
    "version",
    "refresh",
  ]) {
    getOrCreate(id);
  }
  const sandbox: Record<string, unknown> = {
    document: {
      getElementById: (id: string) => getOrCreate(id),
      createElement: (tag: string) => new FakeEl(tag),
      querySelectorAll: () => [],
      addEventListener: (type: string, fn: (e: { key: string }) => void) => {
        if (type === "keydown") keyHandlers.push(fn);
      },
    },
    window: { confirm: () => true },
    sessionStorage: { getItem: () => null, setItem: () => {} },
    location: { hash: "" },
    history: { replaceState: () => {} },
    fetch: () => Promise.reject(new Error("no network in unit test")),
    sessionStorageCopy: 0,
    setTimeout: ((fn: () => void, ms: number) => {
      timers.push({ fn, ms });
      return timers.length;
    }) as unknown as typeof setTimeout,
    clearTimeout: ((id: number) => {
      if (timers[id - 1]) timers[id - 1] = null;
    }) as unknown as typeof clearTimeout,
    setInterval: (() => 0) as unknown as typeof setInterval,
    clearInterval: (() => {}) as unknown as typeof clearInterval,
    crypto: { randomUUID: () => "test-uuid" },
  };
  sandbox["globalThis"] = sandbox;
  const ctx = vm.createContext(sandbox);
  // Silence the trailing init() network failure toast; tests drive toasts explicitly.
  vm.runInContext(source, ctx, { filename: "panel.js" });
  const hook = (sandbox as Record<string, unknown>)["__ackitPanelToast"] as ToastHook;
  if (!hook) throw new Error("panel test hook missing");
  hook.clearToasts();
  timers.length = 0;
  const renderProduct = vm.runInContext("renderProduct", ctx) as (
    pu: Record<string, unknown>,
  ) => void;
  const setBranches = vm.runInContext(
    "(branches, current) => { productBranchList = branches; currentProductBranch = current; branchListLoaded = true; branchListLoading = false; }",
    ctx,
  ) as (branches: string[], current: string) => void;
  const renderProfile = vm.runInContext(
    "(snapshot) => { state = snapshot; renderProfile(); }",
    ctx,
  ) as (snapshot: Record<string, unknown>) => void;
  const profileValue = vm.runInContext(
    "(snapshot) => { state = snapshot; return chatgptProfileValue(); }",
    ctx,
  ) as (snapshot: Record<string, unknown>) => Record<string, unknown>;
  return {
    hook,
    byId,
    keyHandlers,
    timers,
    region,
    renderProduct,
    setBranches,
    renderProfile,
    profileValue,
  };
}

describe("Phase-1 panel simplification: transient toast + single-connect", () => {
  it("uses the first validated workspace when the saved profile has no root", () => {
    const { byId, renderProfile, profileValue, hook } = loadPanelInSandbox();
    const root = "/workspace/first";
    const other = "/workspace/second";
    const setup = (profile: unknown, valid: boolean) => ({
      workspaces: [root, other],
      startDir: root,
      startDirValid: true,
      tunnelProfileValid: valid,
      tunnelProfile: profile,
      chatgpt: {
        client: {
          state: "ready",
          path: "/c",
          source: "ackit-managed",
          version: "0.0.22",
          detail: "ready",
        },
        profile,
        profileValid: valid,
      },
    });
    const snapshot = setup(
      { profile: "local-readonly", root: null, cwd: null, enableWrite: true },
      true,
    );
    renderProfile(snapshot);
    hook.statusView({ ...snapshot, running: true, ready: true, transport: "stopped", pending: 0 });
    expect(byId.get("cg-root")?.value).toBe(root);
    expect(byId.get("cg-cwd")?.value).toBe(root);
    // TASK-0152: no editable capability checkboxes remain; the stored flags
    // ride through untouched so saving the form cannot widen or narrow them.
    expect(byId.get("enable-write")).toBeUndefined();
    expect(profileValue(snapshot)).toMatchObject({ enableWrite: true });
    expect(
      profileValue({
        ...snapshot,
        tunnelProfile: { profile: "x" },
        chatgpt: { profile: { profile: "x" }, profileValid: true },
      }),
    ).not.toHaveProperty("enableWrite");
    expect(byId.get("connect")?.disabled).toBe(false);
    renderProfile(setup({ profile: "local-readonly", root: other, cwd: `${other}/src` }, true));
    hook.statusView({
      ...setup({ profile: "local-readonly", root: other, cwd: `${other}/src` }, true),
      running: true,
      ready: true,
      transport: "stopped",
      pending: 0,
    });
    expect(byId.get("cg-cwd")?.value).toBe(`${other}/src`);
    renderProfile({
      ...snapshot,
      startDirValid: false,
      tunnelProfileValid: false,
      chatgpt: {
        client: {
          state: "ready",
          path: "/c",
          source: "ackit-managed",
          version: "0.0.22",
          detail: "ready",
        },
        profile: (snapshot as { tunnelProfile: unknown }).tunnelProfile,
        profileValid: false,
      },
    });
    hook.statusView({
      ...snapshot,
      startDirValid: false,
      tunnelProfileValid: false,
      chatgpt: {
        client: {
          state: "ready",
          path: "/c",
          source: "ackit-managed",
          version: "0.0.22",
          detail: "ready",
        },
        profile: (snapshot as { tunnelProfile: unknown }).tunnelProfile,
        profileValid: false,
      },
      running: true,
      ready: true,
      transport: "stopped",
      pending: 0,
    });
    expect(byId.get("cg-root")?.value).toBe("");
  });

  it("matches picked directories only inside an authorized root", () => {
    const { hook } = loadPanelInSandbox();
    const roots = ["C:\\fixture\\first", "C:\\fixture\\second"];
    expect(hook.matchingWorkspace("c:\\fixture\\SECOND\\src", roots, "win32")).toBe(roots[1]);
    expect(hook.matchingWorkspace("C:\\fixture\\second-other", roots, "win32")).toBeNull();
    expect(hook.matchingWorkspace("/fixture/one/sub", ["/fixture/one"], "linux")).toBe(
      "/fixture/one",
    );
    expect(hook.matchingWorkspace("/fixture/ONE", ["/fixture/one"], "linux")).toBeNull();
  });

  it("keeps an unsaved development branch visible across status polling", () => {
    const { byId, renderProduct, setBranches } = loadPanelInSandbox();
    const stable = {
      version: "0.5.5",
      channel: "stable",
      developmentBranch: "",
      installationKind: "source-checkout",
      autoUpdate: false,
      autoIntervalHours: 24,
      autoRestart: false,
    };
    renderProduct(stable);
    const channel = byId.get("pu-channel");
    const branch = byId.get("pu-branch");
    if (!channel || !branch) throw new Error("missing update controls");
    channel.value = "development";
    for (const listener of channel.listeners["change"] ?? []) listener();
    expect(byId.get("pu-branch-row")?.hidden).toBe(false);
    setBranches(["feat/fixture", "master"], "feat/fixture");
    renderProduct(stable);
    expect(branch.value).toBe("feat/fixture");
    branch.value = "master";
    for (const listener of branch.listeners["change"] ?? []) listener();
    renderProduct(stable);
    expect(channel.value).toBe("development");
    expect(branch.value).toBe("master");
    expect(byId.get("pu-branch-row")?.hidden).toBe(false);
    expect(byId.get("pu-save-channel")?.disabled).toBe(false);
    expect(byId.get("update")?.disabled).toBe(true);
  });

  it("replaces the persistent banner with a bottom-right toast region", () => {
    const html = readPanel("index.html");
    expect(html).toContain('id="toast-region"');
    expect(html).toContain("toast-region");
    expect(html).toContain('aria-live="polite"');
    expect(html).not.toContain('id="notice"');
    expect(html).not.toContain('class="notice"');
    const js = readPanel("panel.js");
    expect(js).toContain("toast-region");
    expect(js).not.toMatch(/\$\("notice"\)/);
  });

  it("uses transient timeouts: success/info ~3s, warning ~5s, error persistent", () => {
    const { hook, timers } = loadPanelInSandbox();
    expect(hook.TOAST_TIMEOUTS["success"]).toBe(3000);
    expect(hook.TOAST_TIMEOUTS["info"]).toBe(3000);
    expect(hook.TOAST_TIMEOUTS["warning"]).toBe(5000);
    expect(hook.TOAST_TIMEOUTS["error"]).toBe(0);
    hook.toast("ok", "success");
    expect(timers.filter(Boolean)).toHaveLength(1);
    expect(timers[0]?.ms).toBe(3000);
    hook.clearToasts();
    timers.length = 0;
    hook.toast("careful", "warning");
    expect(timers[0]?.ms).toBe(5000);
    hook.clearToasts();
    timers.length = 0;
    hook.toast("boom", "error");
    // Error is persistent: no auto-dismiss timer for the toast itself.
    const autoTimers = timers.filter((t) => t && (t.ms === 3000 || t.ms === 5000));
    expect(autoTimers).toHaveLength(0);
    expect(hook.activeCount).toBe(1);
  });

  it("error toasts carry close + Logs link with status/alert roles and clear on tab switch", () => {
    const { hook, region } = loadPanelInSandbox();
    hook.toast("boom", "error");
    expect(hook.activeCount).toBe(1);
    const el = region.children[0];
    expect(el?.dataset["kind"]).toBe("error");
    expect(el?.getAttribute("role")).toBe("alert");
    const labels = el?.children.map((c) => c.textContent) ?? [];
    expect(labels.some((t) => /×/.test(t))).toBe(true);
    expect(labels.some((t) => /View logs|Kayıt/.test(t))).toBe(true);
    // Success/info use role=status.
    hook.clearToasts();
    hook.toast("ok", "success");
    expect(region.children[0]?.getAttribute("role")).toBe("status");
    // Cleared on tab switch.
    hook.go("audit");
    expect(hook.activeCount).toBe(0);
    expect(region.children).toHaveLength(0);
  });

  it("coalesces rapid autosaves instead of stacking", () => {
    const { hook, region } = loadPanelInSandbox();
    const first = hook.toast("saved", "success", { coalesceKey: "autosave" });
    const second = hook.toast("saved", "success", { coalesceKey: "autosave" });
    expect(second).toBe(first);
    expect(hook.activeCount).toBe(1);
    expect(region.children).toHaveLength(1);
    hook.clearToasts();
  });

  it("dismisses via keyboard (Escape) and close button", () => {
    const { hook, keyHandlers, region } = loadPanelInSandbox();
    hook.toast("one", "info");
    hook.toast("two", "error");
    expect(hook.activeCount).toBe(2);
    expect(keyHandlers.length).toBeGreaterThan(0);
    for (const handler of keyHandlers) handler({ key: "Escape" });
    expect(hook.activeCount).toBe(1);
    const remaining = region.children[0];
    const close = remaining?.children.find((c) => c.textContent === "×");
    expect(close).toBeDefined();
    close?.click();
    expect(hook.activeCount).toBe(0);
  });

  it("never re-shows the same poll failure and never shows success on failure", () => {
    const js = readPanel("panel.js");
    // Poll guard: same message toasts once.
    expect(js).toContain("lastPollError");
    // run(): success toast only after action + state fetch; catch only errors.
    const runBlock = js.slice(js.indexOf("async function run("), js.indexOf("function patch("));
    expect(runBlock).toContain('toast(error.message, "error")');
    expect(runBlock.match(/toast\(T\("Ayarlar kaydedildi\."\)/)).toBeTruthy();
    // No success toast inside the catch path.
    const catchBlock = runBlock.slice(runBlock.indexOf("catch"));
    expect(catchBlock).not.toContain('"success"');
    expect(catchBlock).not.toContain("Ayarlar kaydedildi");
  });

  it("overview has single Connect/Disconnect primary; restart/quit live in Settings maintenance", () => {
    const html = readPanel("index.html");
    const overview = html.slice(
      html.indexOf('id="page-settings"'),
      html.indexOf('id="page-workspaces"'),
    );
    const settings = html.slice(html.indexOf('id="page-preferences"'));
    // Overview: single connect + disconnect, broker start/stop secondary.
    expect(overview).toContain('id="connect"');
    expect(overview).toContain('id="disconnect"');
    expect(overview).toContain('id="start"');
    expect(overview).toContain('id="stop"');
    expect(overview).not.toContain('id="restart"');
    expect(overview).not.toContain('id="quit"');
    expect(overview).toContain('id="connect" class="primary"');
    // Settings maintenance owns restart/quit as secondary actions.
    expect(settings).toContain('id="restart"');
    expect(settings).toContain('id="quit"');
    expect(settings).toMatch(/Maintenance|Bakım/);
    // Only one primary connect button in the whole panel.
    const primaries = html.match(/class="primary"/g) ?? [];
    expect(primaries.length).toBeGreaterThanOrEqual(1);
    const connectPrimaries = html.match(/id="connect" class="primary"/g) ?? [];
    expect(connectPrimaries).toHaveLength(1);
  });

  it("statusView disables single-connect honestly and keeps broker/tunnel semantics", () => {
    const { hook, byId } = loadPanelInSandbox();
    const setup = {
      client: {
        state: "ready",
        path: "/managed/tunnel-client",
        source: "ackit-managed",
        version: "0.0.22",
        detail: "ready",
      },
      profile: { profile: "local-readonly", root: "/repo", cwd: "/repo", tunnelId: null },
      profileValid: true,
    };
    // Disconnected + complete ChatGPT setup: connect enabled, disconnect disabled.
    hook.statusView({
      running: true,
      ready: true,
      transport: "stopped",
      pending: 0,
      statusMessage: "",
      credentialStored: false,
      platform: "win32",
      folderPicker: true,
      chatgpt: setup,
    });
    expect(byId.get("connect")?.disabled).toBe(false);
    expect(byId.get("disconnect")?.disabled).toBe(true);
    expect(byId.get("broker-card")?.dataset["status"]).toBe("ok");
    expect(byId.get("transport-card")?.dataset["status"]).toBe("neutral");
    expect(byId.get("ov-profile")?.textContent).toBe("local-readonly");
    expect(byId.get("ov-root")?.textContent).toBe("/repo");
    // Missing client blocks Connect with a setup hint (no silent start).
    hook.statusView({
      running: true,
      ready: true,
      transport: "stopped",
      pending: 0,
      statusMessage: "",
      credentialStored: false,
      platform: "win32",
      folderPicker: true,
      chatgpt: {
        client: { state: "missing", path: null, source: null, version: null, detail: "missing" },
        profile: null,
        profileValid: true,
      },
    });
    expect(byId.get("connect")?.disabled).toBe(true);
    expect(byId.get("connection-readiness")?.textContent).toContain("ChatGPT");
    // Active tunnel: connect disabled, disconnect enabled (no double-start).
    hook.statusView({
      running: true,
      ready: true,
      transport: "running",
      pending: 0,
      statusMessage: "",
      credentialStored: false,
      platform: "win32",
      folderPicker: true,
      chatgpt: setup,
    });
    expect(byId.get("connect")?.disabled).toBe(true);
    expect(byId.get("disconnect")?.disabled).toBe(false);
    // Honest pill: process state, never a live-connected claim.
    // Sandbox locale defaults to en (no state), so T() returns English.
    expect(byId.get("connection-pill")?.textContent).toBe("Process running");
    expect(byId.get("transport-card")?.dataset["status"]).toBe("ok");
    expect(byId.get("broker-state")?.textContent).toBe("Process running");
    hook.clearToasts();
  });

  it("never claims live-connected from a child PID", () => {
    const html = readPanel("index.html");
    const js = readPanel("panel.js");
    expect(html).toContain("does not mean live-connected");
    expect(js).toContain("canlı bağlantı doğrulanmadı");
    // The only live-connected mentions must be explicit disclaimers.
    expect(js).toContain("does not mean live-connected");
    expect(js).not.toMatch(/live connection verified/i);
    expect(js).not.toMatch(/is live-connected/i);
    expect(js).not.toMatch(/Connected.*tunnel/i);
  });

  it("keeps auth (exact Host/Origin, Bearer), CSP, and typed allowlist; no framework/CDN", () => {
    const server = readFileSync(path.join(SRC_DIR, "web-panel.ts"), "utf8");
    expect(server).toContain("req.headers.host !== host");
    expect(server).toContain("req.headers.origin !== origin");
    expect(server).toContain("Bearer");
    expect(server).toContain("frame-ancestors 'none'");
    expect(server).toContain("script-src 'self'");
    const html = readPanel("index.html");
    expect(html).not.toMatch(/https?:\/\/(cdn|unpkg|ajax\.googleapis)/i);
    expect(html).not.toMatch(/<script[^>]+src="http/i);
    const js = readPanel("panel.js");
    expect(js).not.toMatch(/^\s*import\s/m);
    expect(js).not.toMatch(/react|vue|angular/i);
  });

  it("toast styles cover dark/light, responsive, focus-visible, reduced-motion", () => {
    const css = readPanel("panel.css");
    expect(css).toContain(".toast-region");
    expect(css).toContain("position: fixed");
    expect(css).toContain("right:");
    expect(css).toContain("bottom:");
    expect(css).toContain('.toast[data-kind="error"]');
    expect(css).toContain(':root[data-theme="Dark"]');
    expect(css).toContain("@media (max-width:");
    expect(css).toContain(":focus-visible");
    expect(css).toContain("prefers-reduced-motion");
  });
});
