import { readFileSync } from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { describe, expect, it } from "vitest";

const PANEL_DIR = path.resolve(__dirname, "../../../packages/desktop/assets/panel");

/** Minimal fake element supporting the panel.js sound paths. */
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
  files: Array<{ name: string; size: number }> | undefined;
  parent: FakeEl | null = null;
  tag: string;
  removed = false;
  attributes: Record<string, string> = {};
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

  removeAttribute(k: string): void {
    delete this.attributes[k];
  }

  focus(): void {}
  click(): void {
    for (const fn of this.listeners["click"] ?? []) fn();
  }
  pause(): void {}
}

type FetchCall = { url: string; body: Record<string, unknown> };
type SoundHook = {
  play: () => Promise<void>;
  stop: () => void;
  sync: () => void;
  isPlaying: () => boolean;
};

const TINY_WAVE_B64 = Buffer.from("RIFFxxxxWAVE").toString("base64");

function el(byId: Map<string, FakeEl>, id: string): FakeEl {
  const found = byId.get(id);
  if (!found) throw new Error(`missing panel element ${id}`);
  return found;
}

function loadSoundPanel(hooks: {
  onFetch: (call: FetchCall) => Promise<unknown>;
  audioImpl?: new (src: string) => FakeAudio;
  readerImpl?: new () => FakeReader;
}): { hook: SoundHook; byId: Map<string, FakeEl>; calls: FetchCall[] } {
  const source = readFileSync(path.join(PANEL_DIR, "panel.js"), "utf8");
  // The panel must stay a plain script (no ESM imports) for the static host.
  expect(source).not.toMatch(/^\s*import\s/m);
  const byId = new Map<string, FakeEl>();
  const calls: FetchCall[] = [];
  const getOrCreate = (id: string): FakeEl => {
    const existing = byId.get(id);
    if (existing) return existing;
    const created = new FakeEl("div");
    byId.set(id, created);
    return created;
  };
  for (const id of [
    "toast-region",
    "approvalSound",
    "sound-url",
    "sound-file",
    "sound-name",
    "upload-sound",
    "preview-sound",
    "import-sound",
    "content",
  ]) {
    getOrCreate(id);
  }
  const sandbox: Record<string, unknown> = {
    document: {
      getElementById: (id: string) => getOrCreate(id),
      createElement: (tag: string) => new FakeEl(tag),
      querySelectorAll: () => [],
      addEventListener: () => {},
    },
    window: { confirm: () => true },
    sessionStorage: { getItem: () => null, setItem: () => {} },
    location: { hash: "" },
    history: { replaceState: () => {} },
    fetch: (url: string, opts: { body?: string }) => {
      const body = JSON.parse(opts.body ?? "{}") as Record<string, unknown>;
      calls.push({ url, body });
      return Promise.resolve({
        ok: true,
        json: () => hooks.onFetch({ url, body }),
      });
    },
    setTimeout: ((_fn: () => void) => 0) as unknown as typeof setTimeout,
    clearTimeout: (() => {}) as unknown as typeof clearTimeout,
    setInterval: (() => 0) as unknown as typeof setInterval,
    clearInterval: (() => {}) as unknown as typeof clearInterval,
    crypto: { randomUUID: () => "test-uuid" },
    Audio: hooks.audioImpl ?? FakeAudio,
    FileReader: hooks.readerImpl ?? FakeReader,
  };
  sandbox["globalThis"] = sandbox;
  const ctx = vm.createContext(sandbox);
  vm.runInContext(source, ctx, { filename: "panel.js" });
  const hook = (sandbox as Record<string, unknown>)["__ackitSoundPreview"] as SoundHook;
  if (!hook) throw new Error("sound preview test hook missing");
  return { hook, byId, calls };
}

class FakeAudio {
  static instances: FakeAudio[] = [];
  src: string;
  paused = false;
  handlers: Record<string, Array<() => void>> = {};
  autoPlay = true;

  constructor(src: string) {
    this.src = src;
    FakeAudio.instances.push(this);
  }

  addEventListener(type: string, fn: () => void): void {
    const list = this.handlers[type];
    if (list) list.push(fn);
    else this.handlers[type] = [fn];
  }

  pause(): void {
    this.paused = true;
  }

  async play(): Promise<void> {
    if (this.autoPlay) return;
    throw new Error("play rejected for test");
  }

  emit(type: string): void {
    for (const fn of this.handlers[type] ?? []) fn();
  }
}

class FakeReader {
  static nextResult = "";
  static nextError = false;
  result: string | null = null;
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  lastFile: unknown = null;

  readAsDataURL(file: unknown): void {
    this.lastFile = file;
    if (FakeReader.nextError) {
      this.onerror?.();
      return;
    }
    this.result = FakeReader.nextResult;
    this.onload?.();
  }
}

describe("Phase-3 panel sound preview (single-play, mute, no side-effects)", () => {
  it("plays once, stops on second click, replays with a fresh element", async () => {
    FakeAudio.instances = [];
    const { hook, calls } = loadSoundPanel({
      onFetch: () => Promise.resolve({ ok: true, wave: TINY_WAVE_B64 }),
    });
    expect(hook.isPlaying()).toBe(false);
    await hook.play();
    expect(calls.map((c) => c.body["op"])).toEqual(["preview-sound"]);
    expect(hook.isPlaying()).toBe(true);
    expect(FakeAudio.instances).toHaveLength(1);
    expect(FakeAudio.instances[0]?.paused).toBe(false);
    // Second click stops instead of overlapping: same element paused, none added.
    await hook.play();
    expect(hook.isPlaying()).toBe(false);
    expect(FakeAudio.instances).toHaveLength(1);
    expect(FakeAudio.instances[0]?.paused).toBe(true);
    // Replay after stop creates a fresh element (no reuse of a dead one).
    await hook.play();
    expect(hook.isPlaying()).toBe(true);
    expect(FakeAudio.instances).toHaveLength(2);
    // Natural end also resets the singleton.
    FakeAudio.instances[1]?.emit("ended");
    expect(hook.isPlaying()).toBe(false);
  });

  it("never overlaps: a new preview stops the previous element first", async () => {
    FakeAudio.instances = [];
    const { hook } = loadSoundPanel({
      onFetch: () => Promise.resolve({ ok: true, wave: TINY_WAVE_B64 }),
    });
    await hook.play();
    const first = FakeAudio.instances[0];
    hook.stop();
    await hook.play();
    expect(first?.paused).toBe(true);
    expect(FakeAudio.instances).toHaveLength(2);
    expect(hook.isPlaying()).toBe(true);
  });

  it("mute always mutes: off never fetches or constructs audio", async () => {
    FakeAudio.instances = [];
    const { hook, byId, calls } = loadSoundPanel({
      onFetch: () => Promise.resolve({ ok: true, wave: TINY_WAVE_B64 }),
    });
    el(byId, "approvalSound").value = "off";
    await hook.play();
    expect(calls).toHaveLength(0);
    expect(FakeAudio.instances).toHaveLength(0);
    expect(hook.isPlaying()).toBe(false);
  });

  it("unavailable custom cache and errors toast instead of playing", async () => {
    FakeAudio.instances = [];
    const { hook } = loadSoundPanel({
      onFetch: () => Promise.resolve({ ok: true, wave: null, unavailable: true }),
    });
    await hook.play();
    expect(FakeAudio.instances).toHaveLength(0);
    expect(hook.isPlaying()).toBe(false);
  });

  it("issues no broker/approval operations during preview", async () => {
    FakeAudio.instances = [];
    const { hook, calls } = loadSoundPanel({
      onFetch: () => Promise.resolve({ ok: true, wave: TINY_WAVE_B64 }),
    });
    await hook.play();
    await hook.play();
    const ops = calls.map((c) => String(c.body["op"]));
    expect(ops).toEqual(["preview-sound"]);
    expect(ops).not.toContain("deny-approval");
  });
});

describe("Phase-3 panel sound upload wiring (explicit action only)", () => {
  it("posts basename + base64 on explicit upload click", async () => {
    FakeReader.nextResult = `data:audio/wav;base64,${TINY_WAVE_B64}`;
    FakeReader.nextError = false;
    const { byId, calls } = loadSoundPanel({
      // Upload flow: action ok, then the follow-up state refresh fails
      // offline — the upload action itself is what this test captures.
      onFetch: ({ body }) =>
        body["op"] === "upload-sound"
          ? Promise.resolve({ ok: true, fileName: "tone.mp3" })
          : Promise.reject(new Error("offline state refresh")),
    });
    el(byId, "sound-file").files = [{ name: "tone.mp3", size: 1024 }];
    el(byId, "upload-sound").click();
    await new Promise((r) => setTimeout(r, 0));
    const upload = calls.find((c) => c.body["op"] === "upload-sound");
    expect(upload?.body["name"]).toBe("tone.mp3");
    expect(typeof upload?.body["data"]).toBe("string");
  });

  it("does nothing without a chosen file and rejects oversize locally", async () => {
    const { byId, calls } = loadSoundPanel({
      onFetch: () => Promise.resolve({ ok: true }),
    });
    el(byId, "sound-file").files = undefined;
    el(byId, "upload-sound").click();
    await new Promise((r) => setTimeout(r, 0));
    expect(calls).toHaveLength(0);
    el(byId, "sound-file").files = [{ name: "huge.mp3", size: 3 * 1024 * 1024 }];
    el(byId, "upload-sound").click();
    await new Promise((r) => setTimeout(r, 0));
    expect(calls).toHaveLength(0);
  });

  it("posts an explicit URL import only on click", async () => {
    const { byId, calls } = loadSoundPanel({
      onFetch: ({ body }) =>
        body["op"] === "import-sound"
          ? Promise.resolve({ ok: true })
          : Promise.reject(new Error("offline state refresh")),
    });
    el(byId, "sound-url").value = "https://example.com/a.wav";
    el(byId, "import-sound").click();
    await new Promise((r) => setTimeout(r, 0));
    const found = calls.find((c) => c.body["op"] === "import-sound");
    expect(found?.body["url"]).toBe("https://example.com/a.wav");
  });
});
