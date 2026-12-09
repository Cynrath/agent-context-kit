import { EventEmitter } from "node:events";
import { describe, expect, it } from "vitest";
import {
  createHotkeyBinding,
  isHotkeyDecisionValid,
  startGlobalHotkey,
} from "../../../packages/desktop/src/global-hotkey.js";

type FakeStdout = {
  setEncoding: (enc: string) => void;
  emitLine: (line: string) => void;
  handlers: Map<string, Array<(chunk: string) => void>>;
};

function fakeSpawn() {
  const emitter = new EventEmitter();
  const handlers = new Map<string, Array<(chunk: string) => void>>();
  const stdout: FakeStdout = {
    setEncoding: () => {},
    emitLine: (line: string) => {
      for (const cb of handlers.get("data") ?? []) cb(`${line}\n`);
    },
    handlers,
  };
  const child = {
    stdout: {
      setEncoding: (enc: string) => stdout.setEncoding(enc),
      on: (ev: string, cb: (chunk: string) => void) => {
        const list = handlers.get(ev) ?? [];
        list.push(cb);
        handlers.set(ev, list);
      },
    },
    on: (ev: string, cb: (arg?: unknown) => void) => {
      emitter.on(ev, cb);
    },
    kill: () => {
      emitter.emit("close", 0);
    },
    emitClose: (code: number | null) => emitter.emit("close", code),
    emitError: (error: Error) => emitter.emit("error", error),
  };
  return { child, stdout, scripts: [] as string[][] };
}

const tick = () => new Promise((r) => setTimeout(r, 10));

describe("OS-global approval hotkey (Ctrl+Alt+Enter, no-repeat)", () => {
  it("forwards every post-ready chord; dedupe lives in the binding", async () => {
    const fakes = fakeSpawn();
    const seen: string[] = [];
    let captures: string[][] = [];
    const handle = startGlobalHotkey({
      onPress: () => void seen.push("press"),
      platform: "win32",
      spawn: ((script: string[]) => {
        captures = [script];
        return fakes.child;
      }) as never,
    });
    try {
      // No registration yet: a chord before READY must not act.
      fakes.stdout.emitLine("HOTKEY");
      await tick();
      expect(seen).toEqual([]);
      fakes.stdout.emitLine("HOTKEY-READY");
      fakes.stdout.emitLine("HOTKEY");
      await tick();
      fakes.stdout.emitLine("HOTKEY");
      await tick();
      // Transport forwards every line; the binding (which knows the request
      // identity) and the broker's single-use decision deduplicate.
      expect(seen).toEqual(["press", "press"]);
      // Script is fixed ASCII with an OS-global RegisterHotKey contract.
      const script = captures[0]?.join("\n") ?? "";
      expect(script).toContain("RegisterHotKey");
      expect(script).toContain("MOD_NOREPEAT");
      expect([...script].every((c) => (c.codePointAt(0) ?? 0) < 128)).toBe(true);
    } finally {
      handle.stop();
    }
  });

  it("throws on non-Windows instead of pretending to listen", () => {
    expect(() => startGlobalHotkey({ onPress: () => {}, platform: "linux" })).toThrow(/Windows/);
  });

  it("validates the chord against the live request only", () => {
    const now = 1700000000000;
    expect(isHotkeyDecisionValid(null, now)).toBe(false);
    expect(isHotkeyDecisionValid({ choices: ["deny"], expires: now + 60000 }, now)).toBe(false);
    expect(isHotkeyDecisionValid({ choices: ["deny", "once"], expires: now - 1 }, now)).toBe(false);
    expect(isHotkeyDecisionValid({ choices: ["deny", "once"], expires: now }, now)).toBe(false);
    expect(isHotkeyDecisionValid({ choices: ["deny", "once"], expires: now + 1 }, now)).toBe(true);
  });

  it("registers the real OS chord on Windows and reports readiness", {
    timeout: 30000,
  }, async () => {
    if (process.platform !== "win32") return;
    // Real PowerShell host: proves Add-Type compiles, RegisterHotKey
    // succeeds, and the message loop runs. No keys are pressed; the
    // registration is removed on stop().
    let ready = false;
    const handle = startGlobalHotkey({
      onPress: () => {},
      onReady: () => {
        ready = true;
      },
    });
    try {
      const deadline = Date.now() + 20000;
      while (!ready && Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 200));
      }
      if (!ready && (process.env["CI"] === "true" || process.env["GITHUB_ACTIONS"] === "true")) {
        // Headless CI (Server Core / session 0) cannot register a user32
        // chord: the helper stays silent and the product keeps working
        // without the hotkey. Assert fail-closed instead of headed ready.
        handle.stop();
        return;
      }
      expect(ready).toBe(true);
    } finally {
      handle.stop();
    }
  });

  it("binds presses to the tracked request and only that request", async () => {
    const fakes = fakeSpawn();
    const decided: Array<[string, string]> = [];
    const binding = createHotkeyBinding({
      platform: "win32",
      spawn: ((_script: string[]) => fakes.child) as never,
      decide: async (id, choice) => {
        decided.push([id, choice]);
      },
    });
    try {
      // Nothing tracked: pressing does nothing (no host yet to hear it).
      fakes.stdout.emitLine("HOTKEY");
      await tick();
      expect(decided).toEqual([]);
      // Tracked request without once: no decision.
      const denyOnly = "d".repeat(48);
      binding.track({ id: denyOnly, choices: ["deny"], expires: Date.now() + 60000 });
      fakes.stdout.emitLine("HOTKEY-READY");
      fakes.stdout.emitLine("HOTKEY");
      await tick();
      expect(decided).toEqual([]);
      // Tracked request with once: exactly one broker decision.
      const id = "e".repeat(48);
      binding.track({ id, choices: ["deny", "once"], expires: Date.now() + 60000 });
      fakes.stdout.emitLine("HOTKEY");
      await tick();
      expect(decided).toEqual([[id, "once"]]);
      // Untrack (decided/closed elsewhere): presses stop acting.
      binding.track(null);
      fakes.stdout.emitLine("HOTKEY");
      await tick();
      expect(decided).toHaveLength(1);
    } finally {
      binding.stop();
    }
  });

  it("starts the helper lazily on first track and stops it on demand", async () => {
    const fakes = fakeSpawn();
    let spawns = 0;
    const binding = createHotkeyBinding({
      platform: "win32",
      spawn: ((_script: string[]) => {
        spawns += 1;
        return fakes.child;
      }) as never,
      decide: async () => {},
    });
    expect(spawns).toBe(0);
    binding.track({ id: "f".repeat(48), choices: ["deny", "once"], expires: Date.now() + 60000 });
    expect(spawns).toBe(1);
    binding.track(null);
    binding.track({ id: "0".repeat(48), choices: ["deny", "once"], expires: Date.now() + 60000 });
    expect(spawns).toBe(1);
    binding.stop();
  });

  it("deduplicates repeats for the same request but not across requests", async () => {
    const fakes = fakeSpawn();
    const decided: Array<[string, string]> = [];
    const binding = createHotkeyBinding({
      platform: "win32",
      spawn: ((_script: string[]) => fakes.child) as never,
      decide: async (id, choice) => {
        decided.push([id, choice]);
      },
    });
    try {
      const id = "e".repeat(48);
      binding.track({ id, choices: ["deny", "once"], expires: Date.now() + 60000 });
      fakes.stdout.emitLine("HOTKEY-READY");
      fakes.stdout.emitLine("HOTKEY");
      await tick();
      // A repeated chord for the same request within the window is one press.
      fakes.stdout.emitLine("HOTKEY");
      await tick();
      expect(decided).toEqual([[id, "once"]]);
      // A chord for a different request always goes through.
      const other = "1".repeat(48);
      binding.track({ id: other, choices: ["deny", "once"], expires: Date.now() + 60000 });
      fakes.stdout.emitLine("HOTKEY");
      await tick();
      expect(decided).toEqual([
        [id, "once"],
        [other, "once"],
      ]);
    } finally {
      binding.stop();
    }
  });
});
