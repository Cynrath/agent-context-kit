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
  listeners: Record<string, Array<(...args: unknown[]) => void>> = {};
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

  addEventListener(type: string, fn: (...args: unknown[]) => void): void {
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
}

function loadPanel(): { ctx: vm.Context; byId: Map<string, FakeEl> } {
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
      confirm: () => true,
      addEventListener: () => {},
    },
    sessionStorage: {
      getItem: () => null,
      setItem: () => {},
    },
    location: { hash: "" },
    history: { replaceState: () => {} },
    fetch: () =>
      Promise.resolve({ ok: true, json: async () => ({ ok: true }) }) as unknown as Response,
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
  return { ctx, byId };
}

function devCandidate(): Record<string, unknown> {
  return {
    channel: "development",
    pendingActivation: null,
    actionInFlight: false,
    previousSlot: "slot-prev",
    candidate: {
      version: "0.6.0",
      tag: "",
      commit: "a".repeat(40),
      channel: "development",
      downgrade: false,
    },
    checkFailed: null,
  };
}

describe("updater Apply enablement (TASK-0133 AC-005)", () => {
  it("enables Apply for a verified development candidate (dispatch is the authority)", () => {
    const { ctx, byId } = loadPanel();
    const run = (pu: unknown): boolean => {
      (ctx as Record<string, unknown>)["__pu"] = pu;
      vm.runInContext("syncProductControls(__pu)", ctx, { filename: "driver.js" });
      const btn = byId.get("pu-apply");
      if (!btn) throw new Error("pu-apply missing");
      return btn.disabled;
    };
    // Development channel, verified candidate, no failure → enabled.
    // (Pre-fix this was force-disabled by a channel carve-out, making the
    // dispatch-level re-verification unreachable from the panel.)
    expect(run(devCandidate())).toBe(false);
    // Same but with a failed check and no candidate → stays disabled.
    const failed = devCandidate();
    failed["candidate"] = null;
    failed["checkFailed"] = "development-ci-not-green";
    expect(run(failed)).toBe(true);
    // Pending activation always enables, on any channel.
    const pending = devCandidate();
    pending["pendingActivation"] = "slot-9";
    expect(run(pending)).toBe(false);
  });

  it("keeps the stable-channel contract and the safety guards intact", () => {
    const { ctx, byId } = loadPanel();
    const run = (pu: unknown, setup = ""): boolean => {
      (ctx as Record<string, unknown>)["__pu"] = pu;
      if (setup) vm.runInContext(setup, ctx, { filename: "setup.js" });
      vm.runInContext("syncProductControls(__pu)", ctx, { filename: "driver.js" });
      const btn = byId.get("pu-apply");
      if (!btn) throw new Error("pu-apply missing");
      return btn.disabled;
    };
    const stable = {
      channel: "stable",
      pendingActivation: null,
      actionInFlight: false,
      previousSlot: "slot-prev",
      candidate: {
        version: "0.6.0",
        tag: "v0.6.0",
        commit: "b".repeat(40),
        channel: "stable",
        downgrade: false,
      },
      checkFailed: null,
    };
    expect(run(stable)).toBe(false);
    expect(run({ ...stable, candidate: null })).toBe(true);
    // Downgrade without explicit consent stays disabled.
    expect(run({ ...stable, checkFailed: "downgrade-needs-review" })).toBe(true);
    // Busy, draft, or in-flight action keep Apply disabled on any channel.
    expect(run(stable, "busy = true")).toBe(true);
    expect(run(stable, "busy = false")).toBe(false);
    // Rollback stays gated on a recorded previous slot.
    const rb = (pu: unknown): boolean => {
      (ctx as Record<string, unknown>)["__pu"] = pu;
      vm.runInContext("syncProductControls(__pu)", ctx, { filename: "driver.js" });
      const btn = byId.get("pu-rollback");
      if (!btn) throw new Error("pu-rollback missing");
      return btn.disabled;
    };
    expect(rb({ ...stable, previousSlot: "slot-prev" })).toBe(false);
    expect(rb({ ...stable, previousSlot: null })).toBe(true);
  });
});
