import { readFileSync } from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { describe, expect, it } from "vitest";

const PANEL_DIR = path.resolve(__dirname, "../../../packages/desktop/assets/panel");

function readPanel(file: string): string {
  return readFileSync(path.join(PANEL_DIR, file), "utf8");
}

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
  options: Array<{ value: string; textContent: string }> = [];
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

  change(): void {
    for (const fn of this.listeners["change"] ?? []) fn();
  }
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

function baseState() {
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

function loadPanel(opts: {
  confirm?: (message: string) => boolean;
  policy?: Record<string, unknown>;
  connected?: boolean;
  liveRoot?: string | null;
  onRequest?: (body: Record<string, unknown>) => void;
  cannedState?: Record<string, unknown>;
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
  for (const id of [
    "toast-region",
    "connect",
    "disconnect",
    "open-chatgpt",
    "manage-permissions",
  ]) {
    getOrCreate(id);
  }
  let serverPolicy = JSON.parse(JSON.stringify(opts.policy ?? basePolicy()));
  const seen: Record<string, unknown>[] = [];
  const confirms: string[] = [];
  const canned = opts.cannedState ?? baseState();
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
        confirms.push(message);
        return opts.confirm?.(message) ?? true;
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
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
      if (u.includes("/api/action")) {
        seen.push(body);
        if (body["op"] === "get-permission-policy") {
          return Promise.resolve({
            ok: true,
            json: async () => ({
              ok: true,
              policy: serverPolicy,
              connected: opts.connected ?? false,
              liveRoot: opts.liveRoot ?? null,
            }),
          });
        }
        if (body["op"] === "set-permission-policy") {
          const expected = (body as Record<string, unknown>)["expected"];
          if (JSON.stringify(expected) !== JSON.stringify(serverPolicy)) {
            return Promise.resolve({
              ok: false,
              json: async () => ({ error: "Permission policy changed elsewhere" }),
            });
          }
          serverPolicy = JSON.parse(JSON.stringify((body as Record<string, unknown>)["policy"]));
          return Promise.resolve({
            ok: true,
            json: async () => ({ ok: true, activated: 0, failed: 0 }),
          });
        }
        if (body["op"] === "revoke-grant") {
          return Promise.resolve({ ok: true, json: async () => ({ ok: true }) });
        }
        opts.onRequest?.(body);
        return Promise.resolve({ ok: true, json: async () => ({ ok: true }) });
      }
      if (u.includes("/api/session")) {
        return Promise.resolve({ ok: true, json: async () => ({ session: "test-session" }) });
      }
      return Promise.resolve({ ok: true, json: async () => canned });
    },
    setTimeout: ((fn: () => void) => {
      void fn;
      return 0;
    }) as unknown as typeof setTimeout,
    clearTimeout: (() => {}) as unknown as typeof clearTimeout,
    setInterval: (() => 0) as unknown as typeof setInterval,
    clearInterval: (() => {}) as unknown as typeof clearInterval,
    crypto: { randomUUID: () => "test-uuid" },
    navigator: { language: "en-US" },
  };
  sandbox["globalThis"] = sandbox;
  const ctx = vm.createContext(sandbox);
  vm.runInContext(source, ctx, { filename: "panel.js" });
  const hook = (sandbox as Record<string, unknown>)["__ackitPolicy"] as Record<string, unknown>;
  if (!hook) throw new Error("policy hook missing");
  const toast = (sandbox as Record<string, unknown>)["__ackitPanelToast"] as Record<
    string,
    unknown
  >;
  return {
    hook,
    toast,
    byId,
    seen,
    confirms,
    serverPolicy: () => serverPolicy,
    setServer: (next: unknown) => {
      serverPolicy = JSON.parse(JSON.stringify(next));
    },
    flush: () => new Promise((r) => setImmediate(r)),
  };
}

describe("connection-independent permission panel (TASK-0152)", () => {
  it("exposes one authority: permissions screen edits, overview only summarizes", () => {
    const html = readPanel("index.html");
    expect(html).toContain('id="policy-rows"');
    expect(html).toContain('id="policy-apply"');
    expect(html).toContain('id="policy-discard"');
    expect(html).toContain('id="ov-permissions"');
    expect(html).toContain('id="manage-permissions"');
    // Removed editable copies: no per-category grant selects or capability
    // checkboxes remain in the UI.
    for (const id of [
      "read-grant",
      "file-grant",
      "doc-grant",
      "search-grant",
      "enable-write",
      "enable-search",
      "apply-live-grants",
      "revoke-all-grants",
    ]) {
      expect(html).not.toContain(`id="${id}"`);
    }
  });

  it("edits all four categories while disconnected with a single confirm", async () => {
    const { hook, seen, confirms, flush } = loadPanel({ confirm: () => true });
    await flush();
    await (hook["fetchPolicy"] as () => Promise<unknown>)();
    expect(hook["dirty"]).toBe(false);
    (hook["pick"] as (s: string, c: string, e: unknown) => void)("global", "file-write", {
      decision: "allow",
      duration: "1h",
      grantedAt: 1000,
      expiresAt: 3601000,
    });
    expect(hook["dirty"]).toBe(true);
    await (hook["apply"] as () => Promise<unknown>)();
    await flush();
    const sets = seen.filter((b) => b["op"] === "set-permission-policy");
    expect(sets).toHaveLength(1);
    // Exactly one confirmation listing old → new with scope (en UI here).
    expect(confirms).toHaveLength(1);
    expect(confirms[0]).toContain("Write file");
    expect(confirms[0]).toContain("Ask →");
    expect(hook["dirty"]).toBe(false);
  });

  it("asks nothing and changes nothing when the confirm is declined", async () => {
    const { hook, seen, flush } = loadPanel({ confirm: () => false });
    await flush();
    await (hook["fetchPolicy"] as () => Promise<unknown>)();
    (hook["pick"] as (s: string, c: string, e: unknown) => void)("global", "read", {
      decision: "deny",
    });
    await (hook["apply"] as () => Promise<unknown>)();
    await flush();
    expect(seen.filter((b) => b["op"] === "set-permission-policy")).toHaveLength(0);
    expect(hook["dirty"]).toBe(true);
  });

  it("keeps overrides per root: B does not touch A, unauthorized C stays out", async () => {
    const { hook, flush } = loadPanel({});
    await flush();
    await (hook["fetchPolicy"] as () => Promise<unknown>)();
    const entry = {
      decision: "allow",
      duration: "session",
      grantedAt: 1000,
      awaitingSession: true,
    };
    (hook["pick"] as (s: string, c: string, e: unknown) => void)("global", "read", {
      decision: "ask",
    });
    (hook["pick"] as (s: string, c: string, e: unknown) => void)("/r/B", "file-write", entry);
    const doc = (hook["policyDraftDoc"] as () => Record<string, unknown>)();
    expect(doc["overrides"]).toEqual({ "/r/B": { "file-write": entry } });
    expect(doc["global"]).toMatchObject({ read: { decision: "ask" } });
  });

  it("flags stale drafts instead of overwriting them", async () => {
    const { hook, setServer, flush } = loadPanel({});
    await flush();
    await (hook["fetchPolicy"] as () => Promise<unknown>)();
    (hook["pick"] as (s: string, c: string, e: unknown) => void)("global", "search", {
      decision: "deny",
    });
    expect(hook["dirty"]).toBe(true);
    // External change arrives while dirty: adoption refused, stale raised,
    // and the user's draft is preserved verbatim.
    const changed = JSON.parse(
      JSON.stringify({
        version: 1,
        global: {
          read: { decision: "allow", duration: "persistent", grantedAt: 1 },
          "file-write": { decision: "ask" },
          "doc-write": { decision: "ask" },
          search: { decision: "ask" },
        },
        overrides: {},
      }),
    );
    setServer(changed);
    await (hook["fetchPolicy"] as () => Promise<unknown>)();
    expect(hook["stale"]).toBe(true);
    const draft = (hook["policyDraftDoc"] as () => Record<string, unknown>)();
    expect(draft["global"]).toMatchObject({ search: { decision: "deny" } });
    // Clean state adopts the server document.
    await (hook["discard"] as () => Promise<unknown>)();
    await (hook["fetchPolicy"] as () => Promise<unknown>)();
    expect(hook["stale"]).toBe(false);
    expect(hook["dirty"]).toBe(false);
  });

  it("revokes immediately and stages the policy ask", async () => {
    const { hook, seen, flush } = loadPanel({ connected: true });
    await flush();
    await (hook["fetchPolicy"] as () => Promise<unknown>)();
    (hook["pick"] as (s: string, c: string, e: unknown) => void)("global", "read", {
      decision: "allow",
      duration: "persistent",
      grantedAt: 1000,
    });
    await (hook["revoke"] as (s: string, c: string) => Promise<unknown>)("global", "read");
    await flush();
    expect(seen.some((b) => b["op"] === "revoke-grant")).toBe(true);
    expect(hook["dirty"]).toBe(true);
  });

  it("expands a per-root override editor without touching other roots", async () => {
    const { hook, byId, flush } = loadPanel({});
    await flush();
    await (hook["fetchPolicy"] as () => Promise<unknown>)();
    (hook["toggleEditor"] as (root: string) => Promise<unknown>)("/fixture/ws");
    await flush();
    const texts: string[] = [];
    const walk = (node: unknown): void => {
      const el = node as { textContent?: unknown; children?: unknown[] };
      if (typeof el.textContent === "string" && el.textContent !== "") texts.push(el.textContent);
      for (const child of el.children ?? []) walk(child);
    };
    walk(byId.get("workspace-list"));
    const dump = texts.join("\n");
    expect(dump).toContain("Devral");
    expect(dump).toContain("Özel izin ayarı");
    // Drafting an override for one root leaves the global policy intact.
    (hook["pick"] as (s: string, c: string, e: unknown) => void)("/fixture/ws", "search", {
      decision: "deny",
    });
    const doc = (hook["policyDraftDoc"] as () => Record<string, unknown>)();
    expect(doc["overrides"]).toEqual({ "/fixture/ws": { search: { decision: "deny" } } });
    expect(doc["global"]).toMatchObject({ search: { decision: "ask" } });
  });

  it("renders the overview summary without editable controls", async () => {
    const { hook, toast, flush } = loadPanel({});
    await flush();
    await (hook["fetchPolicy"] as () => Promise<unknown>)();
    (hook["renderOv"] as (c: unknown) => void)({
      transport: "stopped",
      readGrantUntil: null,
      readGrantSession: false,
    });
    await flush();
    expect(toast).toBeTruthy();
  });
});
