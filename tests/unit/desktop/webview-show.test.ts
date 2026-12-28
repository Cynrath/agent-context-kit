import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  buildChimePcm,
  buildPageExtras,
  chimePeak,
  createWebviewShow,
  guiCapable,
  type ShowHost,
  type WebviewShowItem,
} from "../../../packages/desktop/src/webview-show.js";

const item = (id: string): WebviewShowItem => ({
  id,
  kind: "operation",
  action: "READ FILE",
  target: "fixture.txt",
  preview: "preview",
  choices: ["deny", "once"],
  expires: Date.now() + 60000,
});

function fakeHostFactory() {
  const state = {
    reloads: 0,
    fronts: 0,
    hides: 0,
    pageFocus: 0,
    readback: null as string | null,
    themes: [] as string[],
    visible: [] as boolean[],
    exits: 0,
    ipc: null as ((body: string) => void) | null,
    loaded: null as (() => void) | null,
  };
  const host: ShowHost = {
    onIpcMessage: (cb) => {
      state.ipc = cb;
    },
    onLoadFinished: (cb) => {
      state.loaded = cb;
    },
    evaluateScript: async () => state.readback,
    reload: () => {
      state.reloads += 1;
    },
    bringToFront: () => {
      state.fronts += 1;
    },
    hideWindow: () => {
      state.hides += 1;
    },
    focusPage: () => {
      state.pageFocus += 1;
    },
    setTheme: (theme) => {
      state.themes.push(theme);
    },
    setVisible: (visible) => {
      state.visible.push(visible);
    },
    exit: () => {
      state.exits += 1;
    },
  };
  return {
    state,
    factory: async () => host,
  };
}

const tick = () => new Promise((r) => setTimeout(r, 10));

describe("resident WebView capability gate", () => {
  it("requires Node 24+ and a visible Linux session", () => {
    expect(guiCapable({ nodeVersion: "22.14.0", platform: "win32", env: {} })).toBe(false);
    expect(guiCapable({ nodeVersion: "24.0.0", platform: "win32", env: {} })).toBe(true);
    expect(guiCapable({ nodeVersion: "26.14.0", platform: "darwin", env: {} })).toBe(true);
    expect(guiCapable({ nodeVersion: "26.14.0", platform: "linux", env: {} })).toBe(false);
    expect(guiCapable({ nodeVersion: "26.14.0", platform: "linux", env: { DISPLAY: ":0" } })).toBe(
      true,
    );
    expect(
      guiCapable({
        nodeVersion: "26.14.0",
        platform: "linux",
        env: { WAYLAND_DISPLAY: "wayland-0" },
      }),
    ).toBe(true);
  });

  it("throws from show() when incapable, so the notifier fails closed", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "ackit-wvshow-"));
    try {
      const show = createWebviewShow({ stateDir: dir, capable: false });
      expect(() => show.show(item("a".repeat(48)))).toThrow(/visible desktop session/);
    } finally {
      await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  });
});

describe("chime PCM parity with the native helper", () => {
  it("matches the native format and audible band", () => {
    // The native `Validate` pins the default chime band; soft/single share
    // the exact formula with quieter parameters (soft is softer by design).
    const chime = buildChimePcm("chime");
    expect(chime.length).toBe(7938);
    const peak = chimePeak(chime);
    expect(peak).toBeGreaterThanOrEqual(9000);
    expect(peak).toBeLessThanOrEqual(18000);
    // silent tail: the buffer ends after both tones decayed.
    expect(chime[7937]).toBe(0);
    for (const kind of ["soft", "single"] as const) {
      const pcm = buildChimePcm(kind);
      expect(pcm.length).toBe(7938);
      const kindPeak = chimePeak(pcm);
      expect(kindPeak).toBeGreaterThan(0);
      expect(kindPeak).toBeLessThanOrEqual(peak);
    }
  });

  it("is deterministic", () => {
    expect(buildChimePcm("chime")).toEqual(buildChimePcm("chime"));
  });
});

describe("page extras script", () => {
  it("stays silent for off and oversized custom uploads", () => {
    // The template always contains the player code paths; silence means the
    // kind gate selects no player and no payload is embedded.
    const off = buildPageExtras("off");
    expect(off).toContain('var kind="off"');
    expect(off).not.toContain("data:audio/wav;base64,QUJD");
    const huge = "A".repeat(2 * 1024 * 1024);
    const customHuge = buildPageExtras("custom", huge);
    expect(customHuge).not.toContain(huge.slice(0, 64));
    expect(customHuge).not.toContain(`data:audio/wav;base64,${huge.slice(0, 16)}`);
  });

  it("embeds bounded custom audio and the focused-window hotkey", () => {
    const script = buildPageExtras("custom", "QUJD");
    expect(script).toContain("data:audio/wav;base64,");
    expect(script).toContain("QUJD");
    expect(buildPageExtras("chime")).toContain("keydown");
    expect(buildPageExtras("chime")).toContain("keyCode===13");
  });
});

describe("presenter routing through a fake host", () => {
  it("resolves the exact id+choice, ignores stale/foreign messages", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "ackit-wvshow-"));
    try {
      const { state, factory } = fakeHostFactory();
      const show = createWebviewShow({ stateDir: dir, capable: true, hostFactory: factory });
      const id = "b".repeat(48);
      const { result } = show.show(item(id));
      await tick();
      await tick();
      // Foreign id and malformed bodies are dropped, never resolve.
      state.ipc?.(JSON.stringify({ id: "c".repeat(48), choice: "once" }));
      state.ipc?.("garbage");
      // Forged choice outside the offered set still parses (broker decides).
      state.ipc?.(JSON.stringify({ id, choice: "once" }));
      await expect(result).resolves.toBe("once");
    } finally {
      await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  });

  it("reloads only after the first commit and cancels fail-closed", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "ackit-wvshow-"));
    try {
      const { state, factory } = fakeHostFactory();
      const show = createWebviewShow({ stateDir: dir, capable: true, hostFactory: factory });
      const first = show.show(item("d".repeat(48)));
      // Attach early: supersede rejects before the later assertion.
      const firstOutcome = first.result.then(
        () => "resolved",
        (e) => (e instanceof Error ? e.message : String(e)),
      );
      await tick();
      await tick();
      expect(state.reloads).toBe(0);
      // Commit serves the right document: bridge readback matches, no reload.
      state.readback = "d".repeat(48);
      state.loaded?.();
      await tick();
      await tick();
      expect(state.reloads).toBe(0);
      const second = show.show(item("e".repeat(48)));
      await tick();
      await tick();
      expect(state.reloads).toBe(1);
      // Every new request surfaces the window and focuses the page, so the
      // in-page hotkey works without a prior click.
      expect(state.fronts).toBe(2);
      expect(state.pageFocus).toBe(2);
      second.cancel();
      await expect(second.result).rejects.toThrow(/cancelled/);
      // Cancelling renders idle (second reload); the superseded first show
      // rejects and never resolves late.
      expect(state.reloads).toBe(2);
      await expect(firstOutcome).resolves.toMatch(/Superseded/);
      show.stop();
    } finally {
      await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  });

  it("re-renders only on a proven stale commit, then stays quiet", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "ackit-wvshow-"));
    try {
      const { state, factory } = fakeHostFactory();
      const show = createWebviewShow({ stateDir: dir, capable: true, hostFactory: factory });
      const pending = show.show(item("f".repeat(48)));
      const done = pending.result.then(
        () => "resolved",
        (e) => (e instanceof Error ? e.message : String(e)),
      );
      await tick();
      await tick();
      // Commit served a stale document (request arrived mid-navigation):
      // the readback mismatch forces exactly one corrective re-render.
      state.readback = "stale-doc";
      state.loaded?.();
      await tick();
      await tick();
      await tick();
      expect(state.reloads).toBe(1);
      // Next commit shows the right document: quiet, no reload storm.
      state.readback = "f".repeat(48);
      state.loaded?.();
      await tick();
      await tick();
      expect(state.reloads).toBe(1);
      // Commit with nothing active (cancelled/expired elsewhere): no-op.
      pending.cancel();
      await expect(done).resolves.toMatch(/cancelled/);
      state.loaded?.();
      await tick();
      await tick();
      expect(state.reloads).toBe(2);
      show.stop();
    } finally {
      await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  });

  it("stop() ends presentation and tears the host down", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "ackit-wvshow-"));
    try {
      const { state, factory } = fakeHostFactory();
      const show = createWebviewShow({ stateDir: dir, capable: true, hostFactory: factory });
      const pending = show.show(item("f".repeat(48)));
      await tick();
      show.stop();
      await expect(pending.result).rejects.toThrow();
      expect(state.exits).toBe(1);
      expect(() => show.show(item("0".repeat(48)))).toThrow(/closed/);
    } finally {
      await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  });
});

describe("idle window lifecycle (TASK-0147)", () => {
  it("hides the window when the last request settles and re-shows on the next request", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "ackit-wvshow-"));
    try {
      const { state, factory } = fakeHostFactory();
      const show = createWebviewShow({ stateDir: dir, capable: true, hostFactory: factory });
      const firstId = "1".repeat(48);
      const first = show.show(item(firstId));
      await tick();
      await tick();
      expect(state.fronts).toBe(1);
      expect(state.hides).toBe(0);
      // Decide through the renderer path: exactly one popup so far.
      state.ipc?.(JSON.stringify({ id: firstId, choice: "once" }));
      await expect(first.result).resolves.toBe("once");
      await tick();
      // Settling the last request renders idle AND hides the OS window.
      expect(state.hides).toBe(1);
      // The next request re-surfaces the same shared window exactly once.
      const secondId = "2".repeat(48);
      const second = show.show(item(secondId));
      await tick();
      await tick();
      expect(state.fronts).toBe(2);
      second.cancel();
      await expect(second.result).rejects.toThrow(/cancelled/);
      await tick();
      expect(state.hides).toBe(2);
      show.stop();
    } finally {
      await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  });

  it("cancel hides the window without resolving the broker (fail-closed presentation only)", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "ackit-wvshow-"));
    try {
      const { state, factory } = fakeHostFactory();
      const show = createWebviewShow({ stateDir: dir, capable: true, hostFactory: factory });
      const handle = show.show(item("3".repeat(48)));
      await tick();
      await tick();
      expect(state.fronts).toBe(1);
      handle.cancel();
      await expect(handle.result).rejects.toThrow(/cancelled/);
      expect(state.hides).toBe(1);
      show.stop();
    } finally {
      await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  });
});
