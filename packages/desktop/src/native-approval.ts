/**
 * ACKit Desktop native approval invocation.
 *
 * Ported from the reviewed `chatgpt-local-mcp` `control/native-approval.mjs`
 * (MIT, Eduard Ruzga and Desktop Commander Contributors). Deliberate
 * differences (ADR-0036):
 * - the helper identity is the ACKit digest-pinned executable
 *   (`./native-build.js`); the standalone installation is never consulted;
 * - the UI subset carries the offline-local `ackitApprovalNotice` catalog key
 *   instead of the hosted tunnel sharing line;
 * - `displayAction`/`preview` localization uses the ACKit catalog
 *   (`./locale.js`); paths, commands, diffs, hashes and file text are never
 *   transformed.
 *
 * A test-only decision writer is not a substitute for this module: approval
 * is granted only by the verified GUI executable reporting a visible window
 * (`NATIVE_SHOWN`) and printing a choice from the request's choice list.
 */

import { spawn } from "node:child_process";
import { type ApprovalPreview, localizeAction, localizePreview, systemUi } from "./locale.js";
import { approvalExecutable, isGuiExecutable, safeNativeEnv } from "./native-build.js";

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
] as const;

export type ApprovalUi = ReturnType<typeof systemUi>;

export function approvalUiStrings(ui: ApprovalUi = systemUi()): Record<string, string> {
  return Object.fromEntries(UI_KEYS.map((k) => [k, ui.strings[k] ?? k]));
}

export function showNativeApproval(
  item: ApprovalItem,
  options: {
    onShown?: () => void;
    onHotkey?: (ready: boolean) => void;
    validateShown?: boolean;
    theme?: string;
    sound?: import("./ui-prefs.js").ApprovalSound;
    soundData?: string;
    ui?: ApprovalUi;
  } = {},
) {
  const {
    onShown = () => {},
    onHotkey = () => {},
    validateShown = false,
    theme = "System",
    sound = "chime",
    soundData,
    ui = systemUi(),
  } = options;
  const exe = approvalExecutable();
  if (!isGuiExecutable(exe))
    throw new Error("Verified Windows GUI executable unavailable; run preparation");
  const env = safeNativeEnv();
  if (!["System", "Light", "Dark"].includes(theme)) throw new Error("Invalid theme");
  const args = ["--theme", theme];
  if (validateShown) args.push("--validate-shown");
  // GUI-subsystem executable cannot allocate a PowerShell/console window. Do not
  // apply SW_HIDE to its first form: the user must see the approval itself.
  const child = spawn(exe, args, { env, windowsHide: false, stdio: ["pipe", "pipe", "pipe"] });
  let output = "";
  let diagnostic = "";
  let shown = false;
  let hotkeyReported: boolean | undefined;
  child.stderr.setEncoding("utf8");
  child.stderr.on("data", (chunk: string) => {
    // Only the fixed protocol marker is exposed. Never log raw PowerShell errors or previews.
    diagnostic = (diagnostic + chunk).slice(-4096);
    if (!shown && /(^|\r?\n)NATIVE_SHOWN\r?\n/.test(diagnostic)) {
      shown = true;
      onShown();
    }
    const hotkeys = [
      ...diagnostic.matchAll(/(?:^|\r?\n)NATIVE_HOTKEY_(READY|UNAVAILABLE)(?=\r?\n)/g),
    ];
    const hotkey = hotkeys.at(-1);
    if (hotkey && hotkeyReported !== (hotkey[1] === "READY")) {
      hotkeyReported = hotkey[1] === "READY";
      onHotkey(hotkeyReported);
    }
  });
  const result = new Promise<ApprovalChoice>((resolve, reject) => {
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (v: string) => {
      output += v;
      if (output.length > 100) {
        child.kill();
        reject(new Error("Invalid native output"));
      }
    });
    child.on("error", reject);
    child.stdin.on("error", reject);
    child.on("close", (code) => {
      const value = output.trim();
      if (code === 0 && shown && (item.choices as string[]).includes(value)) {
        resolve(value as ApprovalChoice);
      } else {
        reject(
          new Error(
            shown
              ? "Native dialog failed after opening"
              : "Native dialog did not report a visible window",
          ),
        );
      }
    });
    // ASCII JSON keeps the redirected GUI process protocol independent of console encoding.
    const previewItem: ApprovalPreview = {
      action: item.action,
      preview: item.preview ?? "",
    };
    const strings = approvalUiStrings(ui);
    if (item.preview?.startsWith("Connected MCP:")) {
      strings["ackitApprovalNotice"] =
        ui.strings["ackitConnectedApprovalNotice"] ??
        "Approved results may reach the connected MCP client.";
    }
    const encode = (value: unknown): string =>
      JSON.stringify(value).replace(
        /[\u007f-\uffff]/g,
        (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`,
      );
    const payload = {
      ...item,
      sound,
      preview: localizePreview(previewItem, ui),
      ui: { brand: ui.brand, language: ui.language, strings },
      displayAction: item.displayAction ?? localizeAction(item.action, ui),
    };
    const custom = sound === "custom" && soundData ? encode({ ...payload, soundData }) : null;
    child.stdin.end(custom && custom.length <= 1048576 ? custom : encode(payload), "ascii");
  });
  const timeout = setTimeout(
    () => {
      try {
        child.kill();
      } catch {
        // Owned child cleanup is best-effort after expiry.
      }
    },
    Math.max(1000, Math.min(65000, item.expires - Date.now() + 1000)),
  );
  result.then(
    () => clearTimeout(timeout),
    () => clearTimeout(timeout),
  );
  return {
    result,
    cancel: () => {
      clearTimeout(timeout);
      try {
        child.kill();
      } catch {
        // Owned child cleanup is best-effort on cancel.
      }
    },
  };
}

export function createApprovalNotifier(options: {
  pending: () => Promise<ApprovalItem[]>;
  decide: (id: string, choice: ApprovalChoice) => Promise<void>;
  show?: typeof showNativeApproval;
  onError?: () => void;
  onShown?: () => void;
  /**
   * Hotkey readiness per active request. The native window reports
   * `NATIVE_HOTKEY_READY` / `NATIVE_HOTKEY_UNAVAILABLE` over stderr and
   * retries registration while the window stays visible; this callback
   * forwards those transitions scoped to the currently visible request id.
   * Stale events after cancel/stop/expiry are dropped, never replayed.
   */
  onHotkey?: (id: string, ready: boolean) => void;
  interval?: number;
}) {
  const {
    pending,
    decide,
    show = showNativeApproval,
    onError = () => {},
    onShown = () => {},
    onHotkey = () => {},
    interval = 350,
  } = options;
  let active: { id: string; handle: ReturnType<typeof showNativeApproval> } | null = null;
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
      let handle: ReturnType<typeof showNativeApproval>;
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
