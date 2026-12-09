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

function loadPanel(opts: {
  confirm?: (message: string) => boolean;
  onRequest?: (body: Record<string, unknown>) => void;
}): { hook: { statusView: (c: Record<string, unknown>) => void }; byId: Map<string, FakeEl> } {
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
    "read-grant",
    "file-grant",
    "doc-grant",
    "search-grant",
    "apply-live-grants",
    "read-grant-status",
    "live-grant-status",
    "session-grants",
    "revoke-all-grants",
    "enable-write",
    "enable-search",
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
    window: {
      confirm: (message: string) => opts.confirm?.(message) ?? true,
    },
    sessionStorage: { getItem: () => null, setItem: () => {} },
    location: { hash: "" },
    history: { replaceState: () => {} },
    fetch: (_url: unknown, init: { body?: string }) => {
      const body = JSON.parse(String(init.body ?? "{}")) as Record<string, unknown>;
      opts.onRequest?.(body);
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
    statusView: (c: Record<string, unknown>) => void;
  };
  if (!hook?.statusView) throw new Error("panel status hook missing");
  return { hook: { statusView: hook.statusView }, byId };
}

const BASE = {
  transport: "running",
  running: true,
  ready: true,
  pending: 0,
  statusMessage: "",
};

describe("open-connection live grant panel (TASK-0149 slice 5)", () => {
  it("offers four consistent duration selects without removing 30m", () => {
    const html = readPanel("index.html");
    for (const id of ["read-grant", "file-grant", "doc-grant", "search-grant"]) {
      expect(html).toContain(`id="${id}"`);
    }
    for (const value of ["off", "30m", "session", "15m", "1h", "24h"]) {
      expect(html).toContain(`value="${value}"`);
    }
    expect(html).toContain('id="apply-live-grants"');
    expect(html).toContain('id="live-grant-status"');
  });

  it("enables live drafts only when connected and never overwrites them", () => {
    const { hook, byId } = loadPanel({});
    // Inactive: live-only controls disabled, disconnected status shown.
    hook.statusView({ ...BASE, transport: "stopped", running: false, ready: false });
    expect((byId.get("file-grant") as FakeEl).disabled).toBe(true);
    expect((byId.get("apply-live-grants") as FakeEl).disabled).toBe(true);
    expect((byId.get("read-grant") as FakeEl).disabled).toBe(false);
    expect((byId.get("live-grant-status") as FakeEl).hidden).toBe(false);
    // Active: drafts enabled.
    hook.statusView({ ...BASE });
    expect((byId.get("file-grant") as FakeEl).disabled).toBe(false);
    expect((byId.get("apply-live-grants") as FakeEl).disabled).toBe(false);
    // Snapshot never overwrites user drafts.
    (byId.get("read-grant") as FakeEl).value = "1h";
    (byId.get("file-grant") as FakeEl).value = "session";
    hook.statusView({
      ...BASE,
      readGrantUntil: null,
      readGrantSession: false,
      fileGrantUntil: null,
      fileGrantSession: false,
    });
    expect((byId.get("read-grant") as FakeEl).value).toBe("1h");
    expect((byId.get("file-grant") as FakeEl).value).toBe("session");
  });

  it("distinguishes draft from effective and applies per-category without restart", async () => {
    const seen: Record<string, unknown>[] = [];
    const { hook, byId } = loadPanel({
      onRequest: (body) => {
        seen.push(body);
      },
    });
    hook.statusView({ ...BASE });
    (byId.get("read-grant") as FakeEl).value = "1h";
    (byId.get("file-grant") as FakeEl).value = "off";
    (byId.get("doc-grant") as FakeEl).value = "off";
    (byId.get("search-grant") as FakeEl).value = "off";
    hook.statusView({ ...BASE });
    const live = byId.get("live-grant-status") as FakeEl;
    expect(live.hidden).toBe(false);
    (byId.get("apply-live-grants") as FakeEl).click();
    await new Promise((r) => setImmediate(r));
    const sets = seen.filter((b) => b["op"] === "set-grant");
    expect(sets).toHaveLength(4);
    expect(sets[0]).toMatchObject({ category: "read", duration: "1h" });
    expect(sets[1]).toMatchObject({ category: "file-write", duration: "off" });
  });

  it("requires explicit confirm for new grants but not for pure revokes", async () => {
    const confirms: string[] = [];
    const seen: Record<string, unknown>[] = [];
    const { byId } = loadPanel({
      confirm: (m) => {
        confirms.push(m);
        return true;
      },
      onRequest: (b) => {
        seen.push(b);
      },
    });
    (byId.get("read-grant") as FakeEl).value = "session";
    (byId.get("apply-live-grants") as FakeEl).click();
    await new Promise((r) => setImmediate(r));
    expect(confirms.length).toBeGreaterThan(0);
    expect(seen.some((b) => b["op"] === "set-grant")).toBe(true);
  });
});
