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

  click(): void {
    for (const fn of this.listeners["click"] ?? []) fn();
  }
}

type PanelHook = {
  statusView: (current: Record<string, unknown>) => void;
};

function loadPanelInSandbox(opts: {
  confirm?: (message: string) => boolean;
  onRequest?: (body: Record<string, unknown>) => void;
}): { hook: PanelHook; byId: Map<string, FakeEl>; confirms: string[] } {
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
  for (const id of [
    "toast-region",
    "connect",
    "disconnect",
    "read-grant",
    "read-grant-status",
    "runtime-credential",
    "remember",
    "profile",
    "tunnel-root",
    "tunnel-cwd",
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
      confirm: (message: string) => {
        confirms.push(message);
        return opts.confirm?.(message) ?? true;
      },
    },
    sessionStorage: { getItem: () => null, setItem: () => {} },
    location: { hash: "" },
    history: { replaceState: () => {} },
    fetch: (_url: unknown, init: { body?: string }) => {
      const body = JSON.parse(String(init.body ?? "{}")) as Record<string, unknown>;
      bodies.push(body);
      opts.onRequest?.(body);
      return Promise.resolve({ ok: true, json: async () => ({ ok: true }) });
    },
    setTimeout: ((_fn: () => void) => 0) as unknown as typeof setTimeout,
    clearTimeout: (() => {}) as unknown as typeof clearTimeout,
    setInterval: (() => 0) as unknown as typeof setInterval,
    clearInterval: (() => {}) as unknown as typeof clearInterval,
    crypto: { randomUUID: () => "test-uuid" },
  };
  sandbox["globalThis"] = sandbox;
  const ctx = vm.createContext(sandbox);
  vm.runInContext(source, ctx, { filename: "panel.js" });
  const toastHook = (sandbox as Record<string, unknown>)["__ackitPanelToast"] as {
    statusView: PanelHook["statusView"];
  };
  if (!toastHook?.statusView) throw new Error("panel status hook missing");
  return {
    hook: { statusView: toastHook.statusView },
    byId,
    confirms,
  };
}

describe("connect read-grant duration (TASK-0135 Phase 2a)", () => {
  it("offers off/30m/session/15m/1h/24h in the connect form", () => {
    const html = readPanel("index.html");
    expect(html).toContain('id="read-grant"');
    for (const value of ["off", "30m", "session", "15m", "1h", "24h"]) {
      expect(html).toContain(`value="${value}"`);
    }
    expect(html).not.toContain("auto-approve-read");
    const js = readPanel("panel.js");
    expect(js).toContain("readGrant,");
    expect(js).not.toContain("autoApproveRead,");
  });

  it("shows the session grant distinctly from the timed grant", () => {
    const { hook, byId } = loadPanelInSandbox({});
    const base = {
      transport: "running",
      running: true,
      ready: true,
      pending: 0,
      statusMessage: "",
    };
    // Session grant: no timestamp, visible with its own label.
    hook.statusView({ ...base, readGrantUntil: null, readGrantSession: true });
    const sessionEl = byId.get("read-grant-status") as FakeEl;
    expect(sessionEl.hidden).toBe(false);
    expect(sessionEl.textContent).toContain("Session grant active");
    expect(sessionEl.textContent).toContain("Disconnect to revoke");
    // Timed grant: countdown label.
    hook.statusView({
      ...base,
      readGrantUntil: Date.now() + 60_000,
      readGrantSession: false,
    });
    const timedEl = byId.get("read-grant-status") as FakeEl;
    expect(timedEl.hidden).toBe(false);
    expect(timedEl.textContent).toContain("Read grant active until");
    // No grant: hidden and empty.
    hook.statusView({ ...base, readGrantUntil: null, readGrantSession: false });
    expect(timedEl.hidden).toBe(true);
    expect(timedEl.textContent).toBe("");
    // Expired timestamp counts as no grant.
    hook.statusView({
      ...base,
      readGrantUntil: Date.now() - 1000,
      readGrantSession: false,
    });
    expect(timedEl.hidden).toBe(true);
  });

  it("sends the selected duration with an explicit confirm and resets", async () => {
    const seen: Record<string, unknown>[] = [];
    const { byId, confirms } = loadPanelInSandbox({
      onRequest: (body) => {
        seen.push(body);
      },
    });
    (byId.get("read-grant") as FakeEl).value = "1h";
    (byId.get("connect") as FakeEl).click();
    await new Promise((r) => setImmediate(r));
    const connect = seen.find((b) => b["op"] === "connect") as Record<string, unknown> | undefined;
    expect(connect?.["readGrant"]).toBe("1h");
    expect(confirms.length).toBeGreaterThan(0);
    expect((byId.get("read-grant") as FakeEl).value).toBe("off");
    // "off" sends no confirm.
    confirms.length = 0;
    (byId.get("read-grant") as FakeEl).value = "off";
    (byId.get("connect") as FakeEl).click();
    await new Promise((r) => setImmediate(r));
    const offs = seen.filter((b) => b["op"] === "connect");
    expect(offs.at(-1)?.["readGrant"]).toBe("off");
    expect(confirms).toHaveLength(0);
  });

  it("cancels the connect when the confirm is declined", async () => {
    const fresh: Record<string, unknown>[] = [];
    const { byId } = loadPanelInSandbox({
      confirm: () => false,
      onRequest: (body) => {
        fresh.push(body);
      },
    });
    (byId.get("read-grant") as FakeEl).value = "session";
    (byId.get("connect") as FakeEl).click();
    await new Promise((r) => setImmediate(r));
    expect(fresh.filter((b) => b["op"] === "connect")).toHaveLength(0);
    // The declined choice is kept so the user can adjust it.
    expect((byId.get("read-grant") as FakeEl).value).toBe("session");
  });
});
