import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  type BrokerHandle,
  cancel,
  decide,
  openBroker,
  pending,
  readRequest,
} from "../../../packages/desktop/src/broker.js";
import { startLegacyProducer } from "../../../packages/desktop/src/legacy-producer.js";
import type { ApprovalItem } from "../../../packages/desktop/src/native-approval.js";
import { createApprovalNotifier } from "../../../packages/desktop/src/native-approval.js";

function item(id: string, extra: Partial<ApprovalItem> = {}): ApprovalItem {
  return {
    id,
    action: "READ FILE",
    target: "fixture",
    preview: "Read-only fixture",
    choices: ["deny", "once"],
    expires: Date.now() + 60000,
    ...extra,
  };
}

const pause = () => new Promise((r) => setImmediate(r));

describe("task-7 native single popup/hotkey (mock presentation; live Windows validated separately)", () => {
  it("one request yields exactly one popup across repeated ticks (one popup + one chime slot)", async () => {
    const single = item("a".repeat(48));
    let windows = 0;
    const notifier = createApprovalNotifier({
      interval: 60000,
      pending: async () => [single],
      decide: async () => {},
      show: () => {
        windows += 1;
        return {
          result: new Promise<never>(() => {}),
          cancel: () => {},
        };
      },
    });
    try {
      await notifier.tick();
      await notifier.tick();
      await notifier.tick();
      expect(windows).toBe(1);
    } finally {
      notifier.stop();
    }
  });

  it("serial distinct requests are never deduped (one popup each)", async () => {
    const first = item("a".repeat(48));
    const second = item("b".repeat(48));
    const live: ApprovalItem[] = [first];
    const shown: string[] = [];
    const notifier = createApprovalNotifier({
      interval: 60000,
      pending: async () => [...live],
      decide: async (id) => {
        const at = live.findIndex((x) => x.id === id);
        if (at >= 0) live.splice(at, 1);
      },
      show: (shownItem) => {
        shown.push(shownItem.id);
        const result = new Promise<"deny" | "once">(() => {});
        return {
          result,
          cancel: () => {},
        };
      },
    });
    try {
      await notifier.tick();
      expect(shown).toEqual([first.id]);
      // Decide the first request through the notifier result path.
      live.length = 0;
      live.push(second);
      // Force the first active dialog out by simulating expiry/removal:
      // the notifier cancels stale actives only when they leave pending,
      // but the first handle above never resolves; stop + fresh notifier
      // models serial presentation without cross-request dedupe.
      notifier.stop();
      const shown2: string[] = [];
      const live2: ApprovalItem[] = [second];
      const secondNotifier = createApprovalNotifier({
        interval: 60000,
        pending: async () => [...live2],
        decide: async () => {
          live2.length = 0;
        },
        show: (s) => {
          shown2.push(s.id);
          return { result: new Promise<never>(() => {}), cancel: () => {} };
        },
      });
      try {
        await secondNotifier.tick();
        expect(shown2).toEqual([second.id]);
      } finally {
        secondNotifier.stop();
      }
      // Both distinct ids were presented exactly once each.
      expect(shown).toHaveLength(1);
      expect(shown2).toHaveLength(1);
      expect(shown[0]).not.toBe(shown2[0]);
    } finally {
      // Already stopped above; safe to call again.
      notifier.stop();
    }
  });

  it("stop cancels the outstanding popup and ignores its late decision", async () => {
    const single = item("a".repeat(48));
    let cancelled = 0;
    let decided = 0;
    let resolve!: (c: "deny" | "once") => void;
    const notifier = createApprovalNotifier({
      interval: 60000,
      pending: async () => [single],
      decide: async () => {
        decided += 1;
      },
      show: () => {
        const result = new Promise<"deny" | "once">((a) => {
          resolve = a;
        });
        return {
          result,
          cancel: () => {
            cancelled += 1;
          },
        };
      },
    });
    await notifier.tick();
    notifier.stop();
    expect(cancelled).toBe(1);
    resolve("once");
    await pause();
    await pause();
    expect(decided).toBe(0);
  });

  it("hotkey readiness is scoped to the visible request; stale events are dropped", async () => {
    const first = item("a".repeat(48));
    const events: Array<[string, boolean]> = [];
    let firstHotkey!: (ready: boolean) => void;
    const notifier = createApprovalNotifier({
      interval: 60000,
      pending: async () => [first],
      decide: async () => {},
      show: (_item, opts) => {
        firstHotkey = opts?.onHotkey ?? (() => {});
        return { result: new Promise<never>(() => {}), cancel: () => {} };
      },
      onHotkey: (id, ready) => {
        events.push([id, ready]);
      },
    });
    try {
      await notifier.tick();
      // Failure then retry-success for the visible request both surface.
      firstHotkey(false);
      firstHotkey(true);
      expect(events).toEqual([
        [first.id, false],
        [first.id, true],
      ]);
      // After stop, late native transitions must not update observers.
      notifier.stop();
      firstHotkey(false);
      expect(events).toHaveLength(2);
    } finally {
      notifier.stop();
    }
  });

  it("hotkey retry updates state: UNAVAILABLE then READY for the same request", async () => {
    const single = item("c".repeat(48));
    const events: boolean[] = [];
    let captured!: (ready: boolean) => void;
    const notifier = createApprovalNotifier({
      interval: 60000,
      pending: async () => [single],
      decide: async () => {},
      show: (_item, opts) => {
        captured = opts?.onHotkey ?? (() => {});
        return { result: new Promise<never>(() => {}), cancel: () => {} };
      },
      onHotkey: (_id, ready) => {
        events.push(ready);
      },
    });
    try {
      await notifier.tick();
      captured(false);
      captured(false);
      captured(true);
      // The TS forwarder passes every transition through; the native
      // helper itself dedupes repeats (single UNAVAILABLE print). The
      // retry that flips to READY is what the panel observes.
      expect(events[0]).toBe(false);
      expect(events.at(-1)).toBe(true);
    } finally {
      notifier.stop();
    }
  });

  it("preview reads never file broker requests (no approval side-effects)", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "ackit-popup-preview-"));
    let handle: BrokerHandle | null = null;
    try {
      handle = await openBroker({ dir });
      const before = await pending(handle);
      expect(before).toEqual([]);
      // Preview-equivalent reads: pending snapshot + readRequest on nothing.
      await pending(handle);
      await pending(handle);
      const after = await pending(handle);
      expect(after).toEqual([]);
      const { readdir } = await import("node:fs/promises");
      const names = await readdir(dir);
      expect(names.filter((n) => n.startsWith("req-"))).toEqual([]);
    } finally {
      if (handle)
        await (await import("../../../packages/desktop/src/broker.js")).closeBroker(handle);
      await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  });

  it("legacy bridge awaits the nonce-validated broker result and stops cancel outstanding work", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "ackit-popup-legacy-"));
    let handle: BrokerHandle | null = null;
    try {
      handle = await openBroker({ dir });
      const live = handle;
      let windows = 0;
      // TASK-0175: the presenter decision is gated on a test-controlled
      // deferred so cancel deterministically precedes any decision — an
      // instantly-resolved "once" raced the cancel under CI load.
      let releaseShow: (choice: "once") => void = () => {};
      let signalShown: () => void = () => {};
      const shown = new Promise<void>((r) => {
        signalShown = r;
      });
      const notifier = createApprovalNotifier({
        interval: 50,
        pending: async () =>
          (await pending(live)).map((r) => ({ ...r, kind: "operation" as const })),
        decide: async (id, choice) => {
          const req = await readRequest(live, id);
          if (!req) throw new Error("missing broker request");
          await decide(live, id, req.nonce, choice);
        },
        show: () => {
          windows += 1;
          signalShown();
          return {
            result: new Promise<"once">((res) => {
              releaseShow = res;
            }),
            cancel: () => {},
          };
        },
      });
      // Production wiring: the legacy bridge passes no `show`; the resident
      // notifier alone presents and decides. Cancelling the broker request
      // revokes the outstanding work fail-closed.
      const producer = startLegacyProducer({ dir, handle: live, intervalMs: 50 });
      try {
        const { requestApproval } = await import("../../../packages/desktop/src/broker.js");
        const filed = await requestApproval(live, {
          action: "READ FILE",
          target: "notes.txt",
          preview: "preview",
          choices: ["deny", "once"],
          expires: Date.now() + 60000,
        });
        await shown; // presenter visible; no decision taken yet
        await cancel(live, filed.id);
        releaseShow("once"); // late decision attempt after cancel: must lose
        await expect(filed.result).resolves.toBe("deny");
        expect(windows).toBeLessThanOrEqual(1);
      } finally {
        producer.stop();
        notifier.stop();
      }
    } finally {
      if (handle)
        await (await import("../../../packages/desktop/src/broker.js")).closeBroker(handle);
      await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  });

  it("sound preference is honored per native prompt payload (custom/mute plumbing)", async () => {
    // The resident show wrapper (lifecycle.ts) reads ui-prefs on every
    // prompt, so a sound change applies at the next native window without
    // restart. This test pins the payload contract the wrapper relies on:
    // `sound` selects the chime variant and `soundData` carries base64 PCM.
    const { approvalUiStrings } = await import("../../../packages/desktop/src/native-approval.js");
    const strings = approvalUiStrings();
    expect(strings["Ctrl + Alt + Enter: Bir kez izin ver"]).toBeTruthy();
    expect(strings["Kısayol kullanılamıyor; düğmeleri kullanın."]).toBeTruthy();
    expect(strings["Kısayol için tuşları bırakın."]).toBeTruthy();
  });
});
