import { readFileSync } from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { describe, expect, it } from "vitest";

const PANEL_DIR = path.resolve(__dirname, "../../../packages/desktop/assets/panel");

function readPanel(file: string): string {
  return readFileSync(path.join(PANEL_DIR, file), "utf8");
}

/** Minimal fake element supporting the panel.js ChatGPT paths. */
class FakeEl {
  children: FakeEl[] = [];
  dataset: Record<string, string> = {};
  listeners: Record<string, Array<(...a: unknown[]) => void>> = {};
  textContent = "";
  value = "";
  checked = false;
  hidden = false;
  disabled = true;
  attributes: Record<string, string> = {};
  tag: string;
  classList = { toggle: () => {}, add: () => {}, remove: () => {}, contains: () => false };

  constructor(tag = "div") {
    this.tag = tag;
  }

  addEventListener(type: string, fn: (...a: unknown[]) => void): void {
    const list = this.listeners[type];
    if (list) list.push(fn);
    else this.listeners[type] = [fn];
  }

  setAttribute(k: string, v: string): void {
    this.attributes[k] = v;
  }

  append(...nodes: FakeEl[]): void {
    this.children.push(...nodes);
  }

  click(): void {
    for (const fn of this.listeners["click"] ?? []) fn();
  }
}

function loadPanel(opts: { onRequest?: (body: Record<string, unknown>) => void } = {}) {
  const source = readPanel("panel.js");
  const byId = new Map<string, FakeEl>();
  const getOrCreate = (id: string): FakeEl => {
    let el = byId.get(id);
    if (!el) {
      el = new FakeEl("div");
      byId.set(id, el);
    }
    return el;
  };
  for (const id of [
    "toast-region",
    "connect",
    "disconnect",
    "open-chatgpt",
    "connection-readiness",
    "ov-profile",
    "ov-root",
    "ov-cwd",
    "connection-pill",
    "pending-count",
    "pending-card",
    "broker-card",
    "broker-state",
    "broker-detail",
    "transport-card",
    "transport-state",
    "transport-detail",
    "transport-message",
    "ov-permissions",
    "manage-permissions",
    "policy-rows",
    "policy-apply",
    "policy-discard",
    "start",
    "stop",
    "cg-client-pill",
    "cg-client-state",
    "cg-client-detail",
    "cg-client-message",
    "cg-profile",
    "cg-tunnel-id",
    "cg-root",
    "cg-cwd",
    "cg-save",
    "cg-profile-state",
    "cg-credential",
    "cg-remember",
    "cg-credential-state",
    "cg-connect",
    "cg-forget",
    "cg-check",
    "cg-redetect",
    "cg-install",
    "cg-select",
    "cg-client-path",
    "cg-import",
    "cg-upstream-state",
    "browse-workspace",
  ]) {
    getOrCreate(id);
  }
  const sandbox: Record<string, unknown> = {
    document: {
      getElementById: (id: string) => getOrCreate(id),
      createElement: (tag: string) => new FakeEl(tag),
      querySelectorAll: () => [],
      addEventListener: () => {},
      hidden: false,
    },
    window: { confirm: () => true },
    sessionStorage: { getItem: () => null, setItem: () => {} },
    location: { hash: "" },
    history: { replaceState: () => {} },
    fetch: (_url: unknown, init: { body?: string }) => {
      if (init.body) {
        try {
          opts.onRequest?.(JSON.parse(String(init.body)) as Record<string, unknown>);
        } catch {
          /* malformed test body */
        }
      }
      return Promise.resolve({ ok: true, json: async () => ({ ok: true }) });
    },
    setTimeout: (() => 0) as unknown as typeof setTimeout,
    clearTimeout: (() => {}) as unknown as typeof clearTimeout,
    setInterval: (() => 0) as unknown as typeof setInterval,
    clearInterval: (() => {}) as unknown as typeof clearInterval,
    crypto: { randomUUID: () => "test-uuid" },
  };
  sandbox["globalThis"] = sandbox;
  const ctx = vm.createContext(sandbox);
  vm.runInContext(source, ctx, { filename: "panel.js" });
  const hook = (sandbox as Record<string, unknown>)["__ackitPanelToast"] as {
    statusView: (current: Record<string, unknown>) => void;
    chatgptReadiness: (current: Record<string, unknown>) => { ok: boolean; key: string };
    publicStatusText: (value: unknown) => string;
  };
  if (!hook?.statusView) throw new Error("panel test hook missing");
  return { hook, byId };
}

const readyClient = {
  state: "ready",
  path: "/managed/tunnel-client",
  source: "ackit-managed",
  version: "0.0.22",
  detail: "ready",
};

const readySetup = {
  client: readyClient,
  profile: {
    profile: "local-readonly",
    root: "/repo",
    cwd: "/repo/src",
    tunnelId: `tunnel_${"b".repeat(32)}`,
  },
  profileValid: true,
};

describe("Settings → ChatGPT readiness (TASK-0148)", () => {
  it("gates Connect on client + profile and shows a setup hint", () => {
    const { hook, byId } = loadPanel();
    const base = {
      running: true,
      ready: true,
      transport: "stopped",
      pending: 0,
      statusMessage: "",
      credentialStored: false,
      platform: "win32",
      workspaces: ["/repo"],
      startDir: "/repo",
      startDirValid: true,
      chatgpt: readySetup,
    };
    hook.statusView(base);
    expect(byId.get("connect")?.disabled).toBe(false);
    // Sandbox locale defaults to en (no state); provider strings resolve
    // via the panel-local map, TR keys via the catalog fallback.
    expect(byId.get("connection-readiness")?.textContent).toBe("Ready to connect");
    expect(byId.get("ov-profile")?.textContent).toBe("local-readonly");
    expect(byId.get("ov-root")?.textContent).toBe("/repo");
    // Missing client blocks with a ChatGPT settings hint.
    hook.statusView({
      ...base,
      chatgpt: {
        client: { state: "missing", path: null, source: null, version: null, detail: "missing" },
        profile: null,
        profileValid: true,
      },
    });
    expect(byId.get("connect")?.disabled).toBe(true);
    expect(byId.get("connection-readiness")?.textContent).toContain("ChatGPT");
    // Incompatible client blocks; invalid profile blocks.
    expect(
      hook.chatgptReadiness({
        chatgpt: {
          client: { ...readyClient, state: "incompatible" },
          profile: readySetup.profile,
          profileValid: true,
        },
      }).ok,
    ).toBe(false);
    expect(
      hook.chatgptReadiness({ chatgpt: { client: readyClient, profile: null, profileValid: true } })
        .ok,
    ).toBe(false);
    expect(
      hook.chatgptReadiness({
        chatgpt: { client: readyClient, profile: readySetup.profile, profileValid: false },
      }).ok,
    ).toBe(false);
    expect(
      hook.chatgptReadiness({
        chatgpt: {
          client: { ...readyClient, state: "unverified" },
          profile: readySetup.profile,
          profileValid: true,
        },
      }).ok,
    ).toBe(true);
  });

  it("renders the ChatGPT client card without leaking the stored key", () => {
    const { hook, byId } = loadPanel();
    hook.statusView({
      running: true,
      ready: true,
      transport: "stopped",
      pending: 0,
      statusMessage: "",
      credentialStored: true,
      platform: "win32",
      workspaces: ["/repo"],
      startDir: "/repo",
      startDirValid: true,
      chatgpt: readySetup,
    });
    expect(byId.get("cg-client-state")?.textContent).toBe("Ready to connect");
    expect(byId.get("cg-client-detail")?.textContent).toContain("v0.0.22");
    expect(byId.get("cg-profile-state")?.textContent).toBe("");
    // Sandbox locale defaults to en (no state), so T() returns English.
    expect(byId.get("cg-credential-state")?.textContent).toBe("Credential stored");
    // Missing tunnel ID prompts for local entry (never the key).
    hook.statusView({
      running: true,
      ready: true,
      transport: "stopped",
      pending: 0,
      statusMessage: "",
      credentialStored: false,
      platform: "win32",
      workspaces: ["/repo"],
      startDir: "/repo",
      startDirValid: true,
      chatgpt: {
        client: readyClient,
        profile: { profile: "local-readonly", root: "/repo", cwd: "/repo", tunnelId: null },
        profileValid: true,
      },
    });
    expect(byId.get("cg-profile-state")?.textContent).toBe("Enter the tunnel ID");
  });

  it("sends the typed ChatGPT form along with Connect (no silent ignore)", async () => {
    const seen: Record<string, unknown>[] = [];
    const { byId } = loadPanel({ onRequest: (body) => seen.push(body) });
    (byId.get("cg-profile") as FakeEl).value = "team-profile";
    (byId.get("cg-tunnel-id") as FakeEl).value = `tunnel_${"d".repeat(32)}`;
    (byId.get("cg-root") as FakeEl).value = "/repo";
    (byId.get("cg-cwd") as FakeEl).value = "/repo/src";
    (byId.get("cg-credential") as FakeEl).value = "sk-test";
    (byId.get("cg-connect") as FakeEl).click();
    await new Promise((r) => setImmediate(r));
    const connect = seen.find((b) => b["op"] === "connect") as Record<string, unknown>;
    expect(connect["credential"]).toBe("sk-test");
    expect(connect["profile"]).toMatchObject({
      profile: "team-profile",
      root: "/repo",
      cwd: "/repo/src",
      tunnelId: `tunnel_${"d".repeat(32)}`,
    });
    // Overview Connect carries no profile or key (stored profile + vault).
    seen.length = 0;
    (byId.get("connect") as FakeEl).click();
    await new Promise((r) => setImmediate(r));
    const overview = seen.find((b) => b["op"] === "connect") as Record<string, unknown>;
    expect(overview["credential"]).toBeUndefined();
    expect(overview["profile"]).toBeUndefined();
  });

  it("strips internal nav diagnostics from the connection message", () => {
    const { hook, byId } = loadPanel();
    expect(hook.publicStatusText("nav allow: http://ackit.localhost/approval")).toBe("");
    expect(
      hook.publicStatusText("Tunnel started · nav allow: http://ackit.localhost/approval"),
    ).toBe("Tunnel started");
    expect(hook.publicStatusText("Tunnel started")).toBe("Tunnel started");
    hook.statusView({
      running: true,
      ready: true,
      transport: "stopped",
      pending: 0,
      statusMessage: "nav allow: http://ackit.localhost/approval",
      credentialStored: false,
      platform: "win32",
      chatgpt: readySetup,
    });
    expect(byId.get("transport-message")?.textContent).toBe("");
  });

  it("offers a one-way import when an upstream profile is detected", async () => {
    const seen: Record<string, unknown>[] = [];
    const { hook, byId } = loadPanel({ onRequest: (body) => seen.push(body) });
    const upstreamId = `tunnel_${"e".repeat(32)}`;
    const base = {
      running: true,
      ready: true,
      transport: "stopped",
      pending: 0,
      statusMessage: "",
      credentialStored: false,
      platform: "win32",
      workspaces: ["/repo"],
      startDir: "/repo",
      startDirValid: true,
    };
    // Detected upstream ID, nothing stored locally: hint shows, import armed.
    hook.statusView({
      ...base,
      chatgpt: {
        client: readyClient,
        profile: { profile: "local-readonly", root: "/repo", cwd: "/repo", tunnelId: null },
        profileValid: true,
        upstream: { detected: true, tunnelId: upstreamId },
      },
    });
    expect(byId.get("cg-upstream-state")?.textContent).toBe("Existing profile found");
    expect(byId.get("cg-import")?.disabled).toBe(false);
    (byId.get("cg-import") as FakeEl).click();
    await new Promise((r) => setImmediate(r));
    const imported = seen.find((b) => b["op"] === "profile-import");
    expect(imported).toBeDefined();
    expect(imported?.["credential"]).toBeUndefined();
    // Stored ID already matches: no hint, no import action.
    hook.statusView({
      ...base,
      chatgpt: {
        client: readyClient,
        profile: { profile: "local-readonly", root: "/repo", cwd: "/repo", tunnelId: upstreamId },
        profileValid: true,
        upstream: { detected: true, tunnelId: upstreamId },
      },
    });
    expect(byId.get("cg-upstream-state")?.textContent).toBe("");
    expect(byId.get("cg-import")?.disabled).toBe(true);
    // No rooted ACKit profile yet: hint shows, import stays disarmed until
    // the user saves a root (backend would reject it anyway).
    hook.statusView({
      ...base,
      chatgpt: {
        client: readyClient,
        profile: null,
        profileValid: true,
        upstream: { detected: true, tunnelId: upstreamId },
      },
    });
    expect(byId.get("cg-upstream-state")?.textContent).toBe("Existing profile found");
    expect(byId.get("cg-import")?.disabled).toBe(true);
    // Stored ID differs: conflict hint, import stays disarmed (clear first).
    hook.statusView({
      ...base,
      chatgpt: {
        client: readyClient,
        profile: {
          profile: "local-readonly",
          root: "/repo",
          cwd: "/repo",
          tunnelId: `tunnel_${"f".repeat(32)}`,
        },
        profileValid: true,
        upstream: { detected: true, tunnelId: upstreamId },
      },
    });
    expect(byId.get("cg-upstream-state")?.textContent).toBe("A different tunnel ID is stored");
    expect(byId.get("cg-import")?.disabled).toBe(true);
  });

  it("exposes the ChatGPT page and setup strings in the static panel", () => {
    const html = readPanel("index.html");
    expect(html).toContain('id="page-chatgpt"');
    expect(html).toContain('data-page="chatgpt"');
    expect(html).toContain('id="cg-tunnel-id"');
    expect(html).toContain('id="connection-readiness"');
    expect(html).toContain('id="ov-profile"');
    // Overview keeps no persistent credential field; ChatGPT owns it.
    const overview = html.slice(
      html.indexOf('id="page-settings"'),
      html.indexOf('id="page-chatgpt"'),
    );
    expect(overview).not.toContain("runtime-credential");
    expect(overview).not.toContain("cg-credential");
    // Doc links open user-initiated in a new tab only.
    expect(html).toContain("platform.openai.com/settings/organization/tunnels");
    expect(html).toContain("platform.openai.com/settings/organization/api-keys");
    expect(html).toContain("chatgpt.com/#settings/Connectors");
  });
});
