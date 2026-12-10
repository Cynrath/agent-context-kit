/**
 * ACKit Desktop approval engine (broker notifier + view contract).
 *
 * Ported from the reviewed `chatgpt-local-mcp` `control/native-approval.mjs`
 * (MIT, Eduard Ruzga and Desktop Commander Contributors). The C# popup that
 * used to present requests was retired in TASK-0141 (WebView is the resident
 * default); this module keeps the engine: the exactly-once notifier, the
 * request/choice types, and the catalog-backed UI strings.
 *
 * A test-only decision writer is not a substitute for this module: approval
 * is granted only by a presented window reporting a visible window and
 * printing a choice from the request's choice list.
 */

import { systemUi } from "./locale.js";

export type ApprovalChoice =
  | "deny"
  | "once"
  | "session"
  | "15m"
  | "1h"
  | "24h"
  | "persistent"
  | "ask"
  | "always"
  | "block";

/**
 * Canonical approval-choice contract (single source of truth).
 * The broker (`./broker.js`) and the legacy consent bridge
 * (`./legacy-producer.js`) must accept exactly this set: any drift
 * silently drops valid tunnel-session decisions (e.g. `persistent`) and
 * surfaces as a 60s consent timeout. Add new choices here first, then let
 * both validators consume them.
 */
export const APPROVAL_CHOICES: readonly ApprovalChoice[] = [
  "deny",
  "once",
  "session",
  "15m",
  "1h",
  "24h",
  "persistent",
  "ask",
  "always",
  "block",
] as const;

export const APPROVAL_CHOICE_SET: ReadonlySet<ApprovalChoice> = new Set(APPROVAL_CHOICES);

export type ApprovalItem = {
  id: string;
  kind?: string;
  action: string;
  target: string;
  preview?: string;
  displayAction?: string;
  displayPreview?: string;
  choices: ApprovalChoice[];
  expires: number;
};

const UI_KEYS = [
  "Reddet",
  "Bir kez izin ver",
  "Oturum boyunca",
  "15 dakika",
  "1 saat",
  "24 saat",
  "Kalıcı oku",
  "Her seferinde sor",
  "Kalıcı izin",
  "Kalıcı engelle",
  "ackitApprovalNotice",
  "sn",
  "Bu komut için kalıcı izin kaydedilsin mi?",
  "Ctrl + Alt + Enter: Bir kez izin ver",
  "Kısayol kullanılamıyor; düğmeleri kullanın.",
  "Kısayol için tuşları bırakın.",
  "Diğer seçenekler",
] as const;

export type ApprovalUi = ReturnType<typeof systemUi>;

export function approvalUiStrings(ui: ApprovalUi = systemUi()): Record<string, string> {
  return Object.fromEntries(UI_KEYS.map((k) => [k, ui.strings[k] ?? k]));
}

/**
 * Presenter contract for one approval request. The resident WebView
 * presenter (see webview-show.ts) implements this; tests inject fakes.
 * The retired C# popup used to implement it — see git history.
 */
export type ApprovalShow = (
  item: ApprovalItem,
  options?: {
    onShown?: () => void;
    onHotkey?: (ready: boolean) => void;
    theme?: string;
    sound?: import("./ui-prefs.js").ApprovalSound;
    soundData?: string;
    ui?: ApprovalUi;
  },
) => {
  result: Promise<ApprovalChoice>;
  cancel: () => void;
};

/**
 * Fail-closed default presenter: used only when no presenter is injected.
 * It throws synchronously so the notifier takes its deny-on-error path and
 * the request stays pending until the broker expires it. Never auto-approves.
 */
export function retiredNativeShow(_item: ApprovalItem): never {
  throw new Error("Native approval retired; use the WebView presenter or inject a test double");
}

export function createApprovalNotifier(options: {
  pending: () => Promise<ApprovalItem[]>;
  decide: (id: string, choice: ApprovalChoice) => Promise<void>;
  show?: ApprovalShow;
  onError?: () => void;
  onShown?: () => void;
  /**
   * Hotkey readiness per active request. The presenter reports readiness
   * scoped to the currently visible request id; stale events after
   * cancel/stop/expiry are dropped, never replayed.
   */
  onHotkey?: (id: string, ready: boolean) => void;
  interval?: number;
}) {
  const {
    pending,
    decide,
    show = retiredNativeShow,
    onError = () => {},
    onShown = () => {},
    onHotkey = () => {},
    interval = 350,
  } = options;
  let active: { id: string; handle: ReturnType<ApprovalShow> } | null = null;
  let busy = false;
  let closed = false;
  const attempted = new Set<string>();
  async function tick() {
    if (closed || busy) return;
    busy = true;
    try {
      const items = await pending();
      if (closed) return;
      const ids = new Set(items.map((x) => x.id));
      for (const id of attempted) if (!ids.has(id)) attempted.delete(id);
      if (active && !ids.has(active.id)) {
        active.handle.cancel();
        active = null;
      }
      if (active) return;
      const item = items.find((x) => !attempted.has(x.id));
      if (!item) return;
      attempted.add(item.id);
      let handle: ReturnType<ApprovalShow>;
      try {
        // Single-popup guarantee: exactly one `show()` per broker request id.
        // `attempted` blocks re-presentation of the same id while it stays
        // pending; distinct ids are never deduped (stale ids are purged
        // above once they leave the pending set). The native window plays
        // exactly one chime per shown request (or none when muted/validating).
        handle = show(item, {
          onShown: () => {
            if (!closed) onShown();
          },
          onHotkey: (ready) => {
            // Scope hotkey state to the currently visible request: late
            // transitions from a cancelled/expired/superseded window must
            // not update observers for the next request.
            if (!closed && active?.id === item.id) onHotkey(item.id, ready);
          },
        });
      } catch {
        onError();
        return;
      }
      const current = { id: item.id, handle };
      active = current;
      Promise.resolve(handle.result)
        .then(
          async (choice) => {
            if (closed || active !== current) return;
            if (!(item.choices as string[]).includes(choice)) return;
            // Fail closed: a lost race (expiry, sweep, cancel, or a competing
            // decision resolving first) must surface via onError, never as an
            // unhandled rejection and never as an unvalidated approval.
            try {
              await decide(item.id, choice);
            } catch {
              if (!closed && active === current) onError();
            }
          },
          async () => {
            if (closed || active !== current) return;
            // Presentation failed (no visible session, helper error): fail
            // closed fast with an explicit deny instead of leaving the broker
            // request pending until the consent timeout. "deny" is always an
            // offered choice, so this never widens the grant.
            try {
              await decide(item.id, "deny");
            } catch {
              // Lost race (expiry/sweep/double-decide): already fail-closed.
            }
            if (!closed && active === current) onError();
          },
        )
        .finally(() => {
          if (active === current) active = null;
        });
    } catch {
      onError();
    } finally {
      busy = false;
    }
  }
  const timer = setInterval(() => void tick(), interval);
  timer.unref();
  return {
    async tick() {
      await tick();
    },
    stop() {
      closed = true;
      clearInterval(timer);
      if (active) active.handle.cancel();
      active = null;
    },
  };
}
