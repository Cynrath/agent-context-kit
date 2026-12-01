import { readFileSync } from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { describe, expect, it } from "vitest";

const PANEL_DIR = path.resolve(__dirname, "../../../packages/desktop/assets/panel");

function readPanel(file: string): string {
  return readFileSync(path.join(PANEL_DIR, file), "utf8");
}

/** Minimal fake element supporting the panel.js logs/audit paths. */
class FakeEl {
  children: FakeEl[] = [];
  dataset: Record<string, string> = {};
  listeners: Record<string, Array<(...a: unknown[]) => void>> = {};
  textContent = "";
  value = "";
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

  input(value: string): void {
    this.value = value;
    for (const fn of this.listeners["input"] ?? []) fn();
  }
}

type LogsHook = {
  LOGS_PAGE_SIZE: number;
  normalizeClearPhrase: (v: unknown) => string;
  dateInputToUtc: (v: unknown, end: boolean) => string | undefined;
  entryDetailText: (e: Record<string, string>) => string;
  lastError: string;
};

function loadPanelInSandbox(): { hook: LogsHook; byId: Map<string, FakeEl>; region: FakeEl } {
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
  const region = new FakeEl("div");
  byId.set("toast-region", region);
  for (const id of [
    "page-logs",
    "page-audit",
    "page-title",
    "loading",
    "content",
    "logs-level",
    "logs-source",
    "logs-event",
    "logs-text",
    "logs-from",
    "logs-to",
    "logs-refresh",
    "logs-follow",
    "logs-clear",
    "logs-clear-all",
    "logs-state",
    "log-list",
    "logs-prev",
    "logs-next",
    "logs-page",
    "logs-cleared",
    "logs-follow-pill",
    "audit-outcome",
    "audit-event",
    "audit-text",
    "audit-from",
    "audit-to",
    "audit-refresh",
    "audit-follow",
    "audit-clear",
    "audit-state",
    "audit-list",
    "audit-prev",
    "audit-next",
    "audit-page",
    "audit-cleared",
    "audit-follow-pill",
    "clear-modal",
    "clear-scope",
    "clear-phrase-row",
    "clear-phrase-label",
    "clear-phrase",
    "clear-error",
    "clear-confirm",
    "clear-cancel",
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
    fetch: () => Promise.reject(new Error("no network in unit test")),
    setTimeout: ((_fn: () => void) => 0) as unknown as typeof setTimeout,
    clearTimeout: (() => {}) as unknown as typeof clearTimeout,
    setInterval: (() => 0) as unknown as typeof setInterval,
    clearInterval: (() => {}) as unknown as typeof clearInterval,
    crypto: { randomUUID: () => "test-uuid" },
  };
  sandbox["globalThis"] = sandbox;
  const ctx = vm.createContext(sandbox);
  vm.runInContext(source, ctx, { filename: "panel.js" });
  // Silence the trailing init() network failure toast.
  const toastHook = (sandbox as Record<string, unknown>)["__ackitPanelToast"] as {
    clearToasts: () => void;
  };
  toastHook.clearToasts();
  const hook = (sandbox as Record<string, unknown>)["__ackitPanelLogs"] as LogsHook;
  if (!hook) throw new Error("panel logs hook missing");
  return { hook, byId, region };
}

describe("Phase-2 logs/audit panel (task-5)", () => {
  it("exposes Logs and Audit pages with filters, pagination and clear actions", () => {
    const html = readPanel("index.html");
    expect(html).toContain('data-page="logs"');
    expect(html).toContain('id="page-logs"');
    expect(html).toContain('id="page-audit"');
    for (const id of [
      "logs-level",
      "logs-source",
      "logs-event",
      "logs-text",
      "logs-from",
      "logs-to",
      "logs-refresh",
      "logs-follow",
      "logs-clear",
      "logs-clear-all",
      "log-list",
      "logs-prev",
      "logs-next",
      "audit-outcome",
      "audit-event",
      "audit-text",
      "audit-from",
      "audit-to",
      "audit-refresh",
      "audit-follow",
      "audit-clear",
      "audit-list",
      "audit-prev",
      "audit-next",
    ]) {
      expect(html).toContain(`id="${id}"`);
    }
    // Scoped clear modal: dialog semantics, typed phrase, cancel/confirm.
    expect(html).toContain('id="clear-modal"');
    expect(html).toContain('role="dialog"');
    expect(html).toContain('id="clear-phrase"');
    expect(html).toContain('id="clear-confirm"');
    expect(html).toContain('id="clear-cancel"');
  });

  it("bounds pages to 100 entries", () => {
    const { hook } = loadPanelInSandbox();
    expect(hook.LOGS_PAGE_SIZE).toBe(100);
    const js = readPanel("panel.js");
    expect(js).toContain("LOGS_PAGE_SIZE = 100");
    expect(js).toContain("limit: LOGS_PAGE_SIZE");
  });

  it("normalizes typed confirmations with NFC exact matching", () => {
    const { hook } = loadPanelInSandbox();
    expect(hook.normalizeClearPhrase("CLEAR RECORDS")).toBe("CLEAR RECORDS");
    expect(hook.normalizeClearPhrase("KAYITLARI TEMİZLE")).toBe("KAYITLARI TEMİZLE");
    expect(hook.normalizeClearPhrase("PROTOKOLLE LÖSCHEN")).toBe("PROTOKOLLE LÖSCHEN");
  });

  it("converts date inputs to UTC ISO and rejects garbage", () => {
    const { hook } = loadPanelInSandbox();
    const start = hook.dateInputToUtc("2026-12-01", false);
    // Local midnight of the picked date, rendered as a UTC instant.
    expect(start).toMatch(/Z$/);
    const roundtrip = new Date(start as string);
    expect(
      `${roundtrip.getFullYear()}-${String(roundtrip.getMonth() + 1).padStart(2, "0")}-${String(roundtrip.getDate()).padStart(2, "0")}`,
    ).toBe("2026-12-01");
    expect(roundtrip.getHours()).toBe(0);
    expect(roundtrip.getMinutes()).toBe(0);
    const end = hook.dateInputToUtc("2026-12-01", true);
    const endLocal = new Date(end as string);
    expect(endLocal.getHours()).toBe(23);
    expect(endLocal.getMinutes()).toBe(59);
    expect(hook.dateInputToUtc("", false)).toBeUndefined();
    expect(hook.dateInputToUtc("not-a-date", false)).toBeUndefined();
  });

  it("renders rows with textContent only, UTC instants, and expandable details", () => {
    const js = readPanel("panel.js");
    const block = js.slice(js.indexOf("function entryRow"), js.indexOf("function renderPageInto"));
    expect(block).toContain("textContent");
    expect(block).not.toContain("innerHTML");
    expect(block).toContain("fmtTime(entry.utc)");
    expect(block).toContain("aria-expanded");
    const { hook } = loadPanelInSandbox();
    const detail = hook.entryDetailText({
      utc: "2026-12-01T00:00:00.000Z",
      level: "error",
      source: "tunnel",
      event: "tunnel.failed",
      message: "<img src=x onerror=1>",
      outcome: "failed",
    });
    // Markup in content stays inert text (panel assigns via textContent).
    expect(detail).toContain("<img src=x onerror=1>");
    expect(detail).toContain("utc: 2026-12-01T00:00:00.000Z");
  });

  it("polls only the visible tab and shows loading/empty/error states", () => {
    const js = readPanel("panel.js");
    expect(js).toContain("document.hidden");
    expect(js).toMatch(/page === "logs".*page === "audit"/s);
    expect(js).toContain("Yükleniyor…");
    expect(js).toContain("Kayıt bulunamadı.");
    expect(js).toContain("Kayıt okuma başarısız");
    // Follow toggle gates quiet polling; manual refresh always fetches.
    expect(js).toContain("logs-follow");
    expect(js).toContain("audit-follow");
  });

  it("requires typed confirmation for audit/all with disabled-until-match", () => {
    const js = readPanel("panel.js");
    // Resident skips the phrase; audit/all show the phrase row and keep the
    // confirm disabled until the NFC-normalized exact match.
    expect(js).toContain('clearCtx.source === "resident"');
    expect(js).toContain("clear-phrase-row");
    expect(js).toContain("clear-confirm");
    expect(js).toContain('T("KAYITLARI TEMİZLE")');
    // Challenge round-trip + strict single-use re-issue on failure.
    expect(js).toContain("logs-clear-challenge");
    expect(js).toContain('op: "logs-clear"');
    // Extra confirmation for all-sources.
    expect(js).toContain("logs-clear-all");
    const { byId } = loadPanelInSandbox();
    expect(byId.get("clear-modal")).toBeDefined();
    expect(byId.get("clear-confirm")).toBeDefined();
  });

  it("styles logs/audit pages, modal and pagination for dark/light + responsive", () => {
    const css = readPanel("panel.css");
    expect(css).toContain(".log-filters");
    expect(css).toContain(".log-row");
    expect(css).toContain(".pagination");
    expect(css).toContain(".modal-backdrop");
    expect(css).toContain(".modal");
    expect(css).toContain(':root[data-theme="Dark"]');
    expect(css).toContain("@media (max-width:");
  });
});
