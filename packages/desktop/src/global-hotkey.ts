import { spawnOwnedPowerShell } from "./owned-powershell.js";

/**
 * OS-global approval hotkey (Windows only): Ctrl+Alt+Enter, no-repeat.
 *
 * Why this exists: WebViewJS exposes no global-shortcut API, so the in-page
 * hotkey only fires while the approval window is focused. The retired C#
 * helper registered a real OS-global hotkey (`RegisterHotKey`); this module
 * restores that exact UX without any C# source, build step, or binary: one
 * owned hidden PowerShell child runs a fixed script that registers the chord
 * through the in-box framework and prints one line per press. No keylogger:
 * the OS delivers ONLY the registered chord to our queue — no other keystroke
 * is observable, and nothing but the chord constant ever leaves this module.
 *
 * Authority stays with the broker: pressing the chord only *suggests* the
 * `once` choice for the currently displayed request. The caller re-validates
 * (live request, `once` offered, unexpired) and decides through the broker
 * with the live nonce — a stale/forged/expired press fails closed.
 *
 * Lifecycle: one owned child per starter; `stop()` kills it (best-effort,
 * like every other owned child). If the child never reports readiness the
 * starter throws fail-closed and the caller falls back to the window UI.
 */

export type GlobalHotkeyEvents = {
  onPress: () => void;
  /** Fired once when the OS confirms the chord registration. */
  onReady?: () => void;
  report?: (line: string) => void;
  /** Override for unit tests (fake child instead of a real PowerShell). */
  spawn?: (script: string[]) => GlobalHotkeyChild;
  /** Override for unit tests (Linux/macOS coverage without a Windows host). */
  platform?: NodeJS.Platform | string;
};

export type GlobalHotkeyChild = {
  stdout?: {
    setEncoding(enc: string): void;
    on(ev: string, cb: (chunk: string) => void): void;
  } | null;
  on(ev: "error" | "close", cb: (arg?: unknown) => void): void;
  kill(): void;
};

export type GlobalHotkeyHandle = { stop: () => void };

/** Fixed interop script (ASCII-only, no interpolation, no user content). */
const HOTKEY_SCRIPT_LINES = [
  "$ErrorActionPreference='Stop'",
  "$cs=@'",
  "using System;",
  "using System.Runtime.InteropServices;",
  "public static class AckitHotkey {",
  "private const int WM_HOTKEY=0x0312;",
  "private const uint MOD_CONTROL=0x0002;",
  "private const uint MOD_ALT=0x0001;",
  "private const uint MOD_NOREPEAT=0x4000;",
  "private const uint VK_RETURN=0x0D;",
  '[DllImport("user32.dll",SetLastError=true)]',
  "private static extern bool RegisterHotKey(IntPtr hWnd,int id,uint fsModifiers,uint vk);",
  '[DllImport("user32.dll",SetLastError=true)]',
  "private static extern bool UnregisterHotKey(IntPtr hWnd,int id);",
  '[DllImport("user32.dll",SetLastError=true)]',
  "private static extern int GetMessage(out MSG lpMsg,IntPtr hWnd,uint wMsgFilterMin,uint wMsgFilterMax);",
  "[StructLayout(LayoutKind.Sequential)]",
  "private struct MSG{public IntPtr hwnd;public uint message;public IntPtr wParam;public IntPtr lParam;public uint time;public int ptX;public int ptY;}",
  "public static int Run(){",
  "if(!RegisterHotKey(IntPtr.Zero,1,MOD_CONTROL|MOD_ALT|MOD_NOREPEAT,VK_RETURN)){return 2;}",
  'Console.WriteLine("HOTKEY-READY");Console.Out.Flush();',
  'try{MSG msg;int r;while((r=GetMessage(out msg,IntPtr.Zero,0,0))!=0){if(r==-1){return 3;}if(msg.message==WM_HOTKEY){Console.WriteLine("HOTKEY");Console.Out.Flush();}}',
  "}finally{UnregisterHotKey(IntPtr.Zero,1);}",
  "return 0;}",
  "}",
  "'@",
  "Add-Type -TypeDefinition $cs -Language CSharp",
  "[AckitHotkey]::Run()",
  "exit $LASTEXITCODE",
];

const READY_TIMEOUT_MS = 15000;
const PRESS_DEBOUNCE_MS = 500;

export function startGlobalHotkey(events: GlobalHotkeyEvents): GlobalHotkeyHandle {
  const { onPress, onReady, report = () => {} } = events;
  const platform = events.platform ?? process.platform;
  if (platform !== "win32") {
    throw new Error("Global approval hotkey is only available on Windows.");
  }
  let closed = false;
  let ready = false;
  let child: GlobalHotkeyChild;
  let buffer = "";
  const readyTimer = setTimeout(() => {
    if (!ready && !closed) {
      report("Global hotkey did not become ready; use the approval window instead.");
      try {
        child.kill();
      } catch {
        // Best-effort teardown; the window path stays available.
      }
    }
  }, READY_TIMEOUT_MS);
  const finishTimer = () => clearTimeout(readyTimer);
  if (events.spawn) {
    child = events.spawn(HOTKEY_SCRIPT_LINES);
  } else {
    const owned = spawnOwnedPowerShell(HOTKEY_SCRIPT_LINES, { report });
    child = owned.child;
    void owned.closed.then(() => {
      if (!closed && !ready) {
        report("Global hotkey host exited before ready; use the approval window instead.");
      }
      finishTimer();
    });
  }
  try {
    child.stdout?.setEncoding("utf8");
    child.stdout?.on("data", (chunk: string) => {
      buffer = (buffer + chunk).slice(-4096);
      for (;;) {
        const idx = buffer.indexOf("\n");
        if (idx < 0) break;
        const line = buffer.slice(0, idx).trim();
        buffer = buffer.slice(idx + 1);
        if (line === "HOTKEY-READY") {
          ready = true;
          finishTimer();
          try {
            onReady?.();
          } catch {
            // Observer errors never break the native loop.
          }
        } else if (line === "HOTKEY") {
          // Ignore pre-ready noise. No time-based debounce here: duplicate
          // suppression belongs to the binding, the only layer that knows
          // the request identity (see createHotkeyBinding). OS-level
          // auto-repeat is already off (MOD_NOREPEAT); the broker's
          // single-use decision is the final backstop.
          if (closed || !ready) continue;
          try {
            onPress();
          } catch {
            // Observer errors never break the native loop.
          }
        }
      }
    });
    child.on("error", () => {
      if (!closed && !ready) {
        report("Global hotkey host failed to start; use the approval window instead.");
      }
      finishTimer();
    });
    child.on("close", () => {
      finishTimer();
    });
  } catch {
    finishTimer();
    throw new Error("Global hotkey transport unavailable; use the approval window instead.");
  }
  return {
    stop: () => {
      closed = true;
      finishTimer();
      try {
        child.kill();
      } catch {
        // Owned child cleanup is best-effort.
      }
    },
  };
}

/** Guard: the chord approves exactly one live request that offers `once`. */
export function isHotkeyDecisionValid(
  active: { choices: string[]; expires: number } | null,
  now = Date.now(),
): boolean {
  if (!active) return false;
  if (!active.choices.includes("once")) return false;
  if (now >= active.expires) return false;
  return true;
}

export type HotkeyBinding = {
  /** Point at the currently displayed request (or null when none can be approved). */
  track: (active: { id: string; choices: string[]; expires: number } | null) => void;
  stop: () => void;
};

/**
 * Binds the OS-global chord to one broker decision. The helper process is
 * started lazily on the first tracked request and lives until `stop()`.
 * Every press re-validates against the *current* tracked request, and the
 * actual grant always goes through the caller's broker-bound `decide`
 * (nonce + expiry + choice re-checked there), so a stale, forged, or
 * replayed press fails closed exactly like any other invalid decision.
 */
export function createHotkeyBinding(options: {
  report?: (line: string) => void;
  decide: (id: string, choice: "once") => Promise<unknown>;
  spawn?: GlobalHotkeyEvents["spawn"];
  platform?: NodeJS.Platform | string;
}): HotkeyBinding {
  const { report = () => {}, decide } = options;
  let active: { id: string; choices: string[]; expires: number } | null = null;
  let holder: GlobalHotkeyHandle | null = null;
  // Duplicate-delivery guard keyed by request identity (not by time alone):
  // a repeated chord for the SAME request within the window is one press;
  // a chord for a DIFFERENT request always goes through.
  let lastFired: { id: string; at: number } | null = null;
  let reportedUnavailable = false;
  const stop = () => {
    active = null;
    if (holder) {
      try {
        holder.stop();
      } catch {
        // Owned child cleanup is best-effort.
      }
      holder = null;
    }
  };
  return {
    track(next) {
      active = next;
      if (!next || holder) return;
      try {
        holder = startGlobalHotkey({
          report,
          spawn: options.spawn,
          platform: options.platform,
          onPress: () => {
            const cur = active;
            if (cur === null || !isHotkeyDecisionValid(cur)) return;
            // Duplicate-delivery guard keyed by request identity: a repeated
            // chord for the SAME request within the window is one press; a
            // chord for a DIFFERENT request always goes through. The
            // broker's single-use decision is the final backstop either way.
            const now = Date.now();
            if (
              lastFired !== null &&
              lastFired.id === cur.id &&
              now - lastFired.at < PRESS_DEBOUNCE_MS
            ) {
              return;
            }
            lastFired = { id: cur.id, at: now };
            void decide(cur.id, "once").catch(() => {
              // Lost race (expiry/sweep/double-decide): already fail-closed.
            });
          },
        });
      } catch (error) {
        holder = null;
        if (!reportedUnavailable) {
          reportedUnavailable = true;
          report(
            `Global hotkey unavailable (${error instanceof Error ? error.message : error}); use the approval window instead.`,
          );
        }
      }
    },
    stop,
  };
}
