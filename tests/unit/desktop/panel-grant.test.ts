import { readFileSync } from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { describe, expect, it } from "vitest";

const PANEL_DIR = path.resolve(__dirname, "../../../packages/desktop/assets/panel");

function readPanel(file: string): string {
  return readFileSync(path.join(PANEL_DIR, file), "utf8");
}

/** Minimal fake element supporting the panel.js grant paths. */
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
  parent: FakeEl | null = null;
  tag: string;
  type = "";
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

  getAttribute(k: string): string | null {
    return this.attributes[k] ?? null;
  }

  append(...nodes: FakeEl[]): void {
    for (const n of nodes) {
      n.parent = this;
      this.children.push(n);
    }
  }

  get firstChild(): FakeEl | null {
    return this.children[0] ?? null;
  }

  removeChild(node: FakeEl): void {
    const idx = this.children.indexOf(node);
    if (idx >= 0) this.children.splice(idx, 1);
    if (node.parent === this) node.parent = null;
  }

  replaceChildren(...nodes: FakeEl[]): void {
    for (const c of this.children) c.parent = null;
    this.children = [];
    this.append(...nodes);
  }

  click(): void {
    for (const fn of this.listeners["click"] ?? []) fn();
  }
}

function baseState(): Record<string, unknown> {
  return {
    language: "en",
    languageSetting: "en",
    theme: "system",
    timeFormat: "system",
    ui: { strings: {}, languages: { en: "English" } },
    productVersion: "0.5.5",
    workspaces: ["/fixture/ws"],
    startDir: "/fixture/ws",
    startDirValid: true,
    rules: [],
    categories: { read: "ask", write: "ask", network: "ask", danger: "deny", other: "ask" },
    unknownDecision: "ask",
    externalApproval: true,
    tunnelProfile: null,
    tunnelProfileValid: false,
    chatgpt: null,
    running: true,
    ready: true,
    transport: "stopped",
    pending: 0,
    statusMessage: "",
    credentialStored: false,
    readGrantUntil: null,
    readGrantSession: false,
    fileGrantUntil: null,
    fileGrantSession: false,
    docGrantUntil: null,
    docGrantSession: false,
    searchGrantUntil: null,
    searchGrantSession: false,
    approvals: [],
    productUpdate: null,
  };
}

function basePolicy() {
  return {
    version: 1,
    global: {
      read: { decision: "ask" },
      "file-write": { decision: "ask" },
      "doc-write": { decision: "ask" },
      search: { decision: "ask" },
    },
    overrides: {},
  };
}

function loadPanel(opts: {
  confirm?: (message: string) => boolean;
  onRequest?: (body: Record<string, unknown>) => void;
  policy?: unknown;
  connected?: boolean;
}) {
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
  const confirms: string[] = [];
  const bodies: Record<string, unknown>[] = [];
  let serverPolicy = JSON.parse(JSON.stringify(opts.policy ?? basePolicy()));
  const sandbox: Record<string, unknown> = {
    document: {
      getElementById: (id: string) => getOrCreate(id),
      createElement: (tag: string) => new FakeEl(tag),
      querySelectorAll: () => [],
      addEventListener: () => {},
      hidden: false,
      documentElement: { lang: "", dataset: {} as Record<string, string> },
      body: { dataset: {} },
    },
    window: {
      confirm: (message: string) => {
        confirms.push(String(message));
        return opts.confirm?.(String(message)) ?? true;
      },
    },
    sessionStorage: {
      getItem: (k: string) => (k === "ackit-panel-session" ? "test-session" : null),
      setItem: () => {},
    },
    location: { hash: "" },
    history: { replaceState: () => {} },
    fetch: (url: unknown, init?: { body?: string; method?: string }) => {
      const u = String(url);
      if (u.includes("/api/action")) {
        const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
        bodies.push(body);
        if (body["op"] === "get-permission-policy") {
          return Promise.resolve({
            ok: true,
            json: async () => ({
              ok: true,
              policy: serverPolicy,
              connected: opts.connected ?? false,
              liveRoot: null,
            }),
          });
        }
        if (body["op"] === "set-permission-policy") {
          serverPolicy = JSON.parse(JSON.stringify((body as Record<string, unknown>)["policy"]));
          return Promise.resolve({
            ok: true,
            json: async () => ({ ok: true, activated: 0, failed: 0 }),
          });
        }
        opts.onRequest?.(body);
        return Promise.resolve({ ok: true, json: async () => ({ ok: true }) });
      }
      if (u.includes("/api/session")) {
        return Promise.resolve({ ok: true, json: async () => ({ session: "test-session" }) });
      }
      return Promise.resolve({ ok: true, json: async () => baseState() });
    },
    setTimeout: (() => 0) as unknown as typeof setTimeout,
    clearTimeout: (() => {}) as unknown as typeof clearTimeout,
    setInterval: (() => 0) as unknown as typeof setInterval,
    clearInterval: (() => {}) as unknown as typeof clearInterval,
    crypto: { randomUUID: () => "test-uuid" },
    navigator: { language: "en-US" },
  };
  sandbox["globalThis"] = sandbox;
  const ctx = vm.createContext(sandbox);
  vm.runInContext(source, ctx, { filename: "panel.js" });
  const hook = (sandbox as Record<string, unknown>)["__ackitPanelToast"] as {
    statusView: (current: Record<string, unknown>) => void;
  };
  if (!hook?.statusView) throw new Error("panel status hook missing");
  const policy = (sandbox as Record<string, unknown>)["__ackitPolicy"] as {
    fetchPolicy: () => Promise<unknown>;
  };
  if (!policy?.fetchPolicy) throw new Error("policy hook missing");
  const flush = () => new Promise((r) => setImmediate(r));
  return { hook, policy, byId, confirms, bodies, flush };
}

describe("connect without grant drafts (TASK-0152)", () => {
  it("connects with no grant payload and no re-confirmation", async () => {
    const confirms: string[] = [];
    const bodies: Record<string, unknown>[] = [];
    const { byId, flush } = loadPanel({
      confirm: (m) => {
        confirms.push(m);
        return true;
      },
      onRequest: (b) => {
        bodies.push(b);
      },
    });
    await flush();
    (byId.get("connect") as FakeEl).click();
    await flush();
    await flush();
    const connects = bodies.filter((b) => b["op"] === "connect");
    expect(connects).toHaveLength(1);
    expect(connects[0]).not.toHaveProperty("readGrant");
    // No grant confirm was shown for the connect itself.
    expect(confirms).toHaveLength(0);
  });

  it("overview shows the read-only summary instead of editable selects", () => {
    const html = readPanel("index.html");
    expect(html).toContain('id="ov-permissions"');
    expect(html).toContain('id="manage-permissions"');
    for (const id of ["read-grant", "file-grant", "doc-grant", "search-grant"]) {
      expect(html).not.toContain(`id="${id}"`);
    }
  });

  it("renders the effective summary with live and pending states", async () => {
    const { hook, policy, byId, flush } = loadPanel({});
    await flush();
    await policy.fetchPolicy();
    hook.statusView({
      ...baseState(),
      transport: "running",
      fileGrantSession: true,
    } as unknown as Record<string, unknown>);
    const summary = (byId.get("ov-permissions") as FakeEl).textContent;
    expect(summary).toContain("Write file");
    expect(summary).toContain("Session grant active");
  });
});
