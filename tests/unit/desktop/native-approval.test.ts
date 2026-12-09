import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  type ApprovalItem,
  approvalUiStrings,
  createApprovalNotifier,
  retiredNativeShow,
} from "../../../packages/desktop/src/native-approval.js";

function item(id: string): ApprovalItem {
  return {
    id,
    action: "READ FILE",
    target: "fixture",
    preview: "Read-only fixture",
    choices: ["deny", "once"],
    expires: Date.now() + 60000,
  };
}

describe("ackit desktop native approval channel", () => {
  it("notifier queues once, passes the approved choice, cancels stale dialogs", async () => {
    const items = [item("a".repeat(48)), item("b".repeat(48))];
    const shown: {
      id: string;
      resolve: (c: "deny" | "once") => void;
      reject: (e: Error) => void;
    }[] = [];
    const decisions: [string, string][] = [];
    const cancelled: string[] = [];
    let errors = 0;
    const notifier = createApprovalNotifier({
      interval: 60000,
      pending: async () => [...items],
      decide: async (id, choice) => {
        decisions.push([id, choice]);
        const at = items.findIndex((x) => x.id === id);
        if (at >= 0) items.splice(at, 1);
      },
      show: (shownItem) => {
        let resolve!: (c: "deny" | "once") => void;
        let reject!: (e: Error) => void;
        const result = new Promise<"deny" | "once">((a, b) => {
          resolve = a;
          reject = b;
        });
        shown.push({ id: shownItem.id, resolve, reject });
        return { result, cancel: () => void cancelled.push(shownItem.id) };
      },
      onError: () => {
        errors++;
      },
    });
    try {
      const pause = () => new Promise((r) => setImmediate(r));
      await notifier.tick();
      await notifier.tick();
      expect(shown).toHaveLength(1);
      shown[0]?.resolve("once");
      await pause();
      expect(decisions).toEqual([[`${"a".repeat(48)}`, "once"]]);
      await notifier.tick();
      expect(shown[1]?.id).toBe("b".repeat(48));
      items.length = 0;
      await notifier.tick();
      expect(cancelled).toEqual(["b".repeat(48)]);
      shown[1]?.resolve("once");
      await pause();
      expect(decisions).toHaveLength(1);
      items.push(item("c".repeat(48)));
      await notifier.tick();
      shown[2]?.reject(new Error("no desktop"));
      await pause();
      await pause();
      await notifier.tick();
      expect(shown).toHaveLength(3);
      expect(errors).toBe(1);
      // A failed presentation fails closed fast with an explicit deny (never
      // left pending until the consent timeout): the broker records deny.
      expect(decisions).toEqual([
        [`${"a".repeat(48)}`, "once"],
        [`${"c".repeat(48)}`, "deny"],
      ]);
    } finally {
      notifier.stop();
    }
  });

  it("surfaces a lost decide race via onError instead of an unhandled rejection", async () => {
    const items = [item("a".repeat(48)), item("b".repeat(48))];
    const shown: { id: string; resolve: (c: "deny" | "once") => void }[] = [];
    const decisions: [string, string][] = [];
    let errors = 0;
    const rejections: unknown[] = [];
    const onUnhandled = (reason: unknown): void => void rejections.push(reason);
    process.on("unhandledRejection", onUnhandled);
    const notifier = createApprovalNotifier({
      interval: 60000,
      pending: async () => [...items],
      decide: async (id, choice) => {
        // Simulate the broker losing the race: expiry, sweep, cancel, or a
        // competing decision resolving first (BROKER_ALREADY_DECIDED).
        if (id === items[0]?.id) throw new Error("Approval already resolved");
        decisions.push([id, choice]);
        const at = items.findIndex((x) => x.id === id);
        if (at >= 0) items.splice(at, 1);
      },
      show: (shownItem) => {
        let resolve!: (c: "deny" | "once") => void;
        const result = new Promise<"deny" | "once">((a) => {
          resolve = a;
        });
        shown.push({ id: shownItem.id, resolve });
        return { result, cancel: () => {} };
      },
      onError: () => {
        errors++;
      },
    });
    try {
      const pause = () => new Promise((r) => setImmediate(r));
      await notifier.tick();
      expect(shown).toHaveLength(1);
      shown[0]?.resolve("once");
      await pause();
      await pause();
      expect(errors).toBe(1);
      expect(decisions).toEqual([]);
      expect(rejections).toEqual([]);
      items.shift();
      await notifier.tick();
      expect(shown).toHaveLength(2);
    } finally {
      process.off("unhandledRejection", onUnhandled);
      notifier.stop();
    }
  });

  it("retired native entry throws fail-closed (never auto-approves)", async () => {
    expect(() => retiredNativeShow(item("d".repeat(48)))).toThrow(/retired/);
    // The notifier default show is the retired stub: a pending request stays
    // pending (broker expiry decides deny), onError fires, nothing resolves.
    const items = [item("e".repeat(48))];
    const decisions: [string, string][] = [];
    let errors = 0;
    const notifier = createApprovalNotifier({
      interval: 60000,
      pending: async () => [...items],
      decide: async (id, choice) => {
        decisions.push([id, choice]);
      },
      onError: () => {
        errors++;
      },
    });
    try {
      const pause = () => new Promise((r) => setImmediate(r));
      await notifier.tick();
      await pause();
      expect(decisions).toEqual([]);
      expect(errors).toBe(1);
      expect(items).toHaveLength(1);
    } finally {
      notifier.stop();
    }
  });

  it("labels the persistent read choice in every catalog language", () => {
    const catalog = JSON.parse(
      readFileSync(
        path.resolve(__dirname, "../../../packages/desktop/assets/locales/catalog.json"),
        "utf8",
      ),
    ) as { strings: Record<string, Record<string, string>> };
    expect(catalog.strings["tr"]?.["Kalıcı oku"]).toBe("Kalıcı oku");
    expect(catalog.strings["en"]?.["Kalıcı oku"]).toBe("Always read");
    expect(catalog.strings["de"]?.["Kalıcı oku"]).toBe("Immer lesen");
    // The key is wired into the approval UI string table.
    expect(approvalUiStrings()["Kalıcı oku"]).toBeDefined();
  });
});
