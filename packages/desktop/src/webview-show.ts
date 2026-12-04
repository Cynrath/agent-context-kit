/**
 * Resident-grade WebView approval presenter.
 *
 * Implements the resident `ApprovalShow` contract (`./native-approval.js`)
 * so the resident broker notifier (`createApprovalNotifier`) can drive it
 * without any other change: exactly-once stays enforced by the broker (`decide` with the live nonce),
 * this module only returns the raw renderer choice (or rejects).
 *
 * Design rules (TASK-0141, TASK-0135 contract preserved):
 * - One shared window per resident, lazy-created on first `show()`.
 *   Protocol registration happens BEFORE webview creation; every other
 *   navigation is denied. `incognito: true`, `autoplay: true` (chime needs no
 *   gesture), local packaged HTML only, no preload/bridge/Node integration.
 * - No broker handle is claimed here: the resident already owns it. Decisions
 *   flow back through the notifier's `decide`, never through a second producer.
 * - `cancel()` rejects (mirrors a killed native child: the notifier then
 *   attempts an exact `deny`, which is a no-op when the request already
 *   resolved — always fail-closed).
 * - GUI-incapable hosts (Node <24, headless Linux) throw from `show()` so the
 *   notifier takes its existing fail-closed path (pending until broker
 *   expiry). No silent auto-approve, no fallback engine inside this module;
 *   the caller selects the fallback.
 * - The `@webviewjs/webview` package is loaded lazily (see `loadWebview`):
 *   importing this module never touches native code, so CLI/SDK/MCP flows
 *   stay GUI-free and headless-safe.
 */

import type { ApprovalChoice, ApprovalItem, ApprovalUi } from "./native-approval.js";
import type { ApprovalSound } from "./ui-prefs.js";
import {
  APPROVAL_PROTOCOL,
  APPROVAL_URL,
  createApprovalProtocolHandler,
  DOC_READBACK_SCRIPT,
  ensureWebviewDataDir,
  loadWebview,
  makeNavigationHandler,
  parseIpcDecision,
  renderApprovalDocument,
  renderIdleHtml,
  resolveDisplayedAction,
  setCurrentHtml,
} from "./webview-approval.js";

// Re-exported so existing importers keep working: the builders now live in
// webview-approval.js next to renderApprovalHtml (single construction site).
export {
  buildChimePcm,
  buildPageExtras,
  chimePeak,
  renderApprovalDocument,
} from "./webview-approval.js";

/** Sound kinds mirror the native helper (`Approval.cs` chime switch). */
export type ShowSound = ApprovalSound;

export type WebviewShowItem = ApprovalItem;

export type WebviewShowOptions = {
  onShown?: () => void;
  onHotkey?: (ready: boolean) => void;
  validateShown?: boolean;
  theme?: string;
  sound?: ShowSound;
  soundData?: string;
  ui?: ApprovalUi;
};

export type WebviewShowHandle = {
  result: Promise<ApprovalChoice>;
  cancel: () => void;
};

/**
 * GUI capability gate (pure, unit-tested). Node 24+ is the WebViewJS engine
 * floor; on Linux a visible session needs DISPLAY or WAYLAND_DISPLAY
 * (same precedent as `tray.ts`). Windows/macOS attempt creation and treat
 * failure as incapable at `show()` time (fail-closed, never silent).
 */
export function guiCapable(
  opts: { nodeVersion?: string; platform?: NodeJS.Platform | string; env?: NodeJS.ProcessEnv } = {},
): boolean {
  const version = opts.nodeVersion ?? process.versions.node;
  const major = Number.parseInt(version.split(".")[0] ?? "", 10);
  if (!Number.isSafeInteger(major) || (major as number) < 24) return false;
  const platform = opts.platform ?? process.platform;
  if (platform === "linux") {
    const env = opts.env ?? process.env;
    if (!env["DISPLAY"] && !env["WAYLAND_DISPLAY"]) return false;
  }
  return true;
}

/** Minimal host surface the presenter drives; the real factory adapts the native view. */
export type ShowHost = {
  onIpcMessage(cb: (body: string) => void): void;
  onLoadFinished(cb: () => void): void;
  reload(): void;
  bringToFront(): void;
  focusPage(): void;
  /** Best-effort page interrogation; resolves null when the bridge cannot answer. */
  evaluateScript(script: string): Promise<string | null>;
  setTheme(theme: "System" | "Light" | "Dark"): void;
  setVisible(visible: boolean): void;
  exit(): void;
};

export type ShowHostFactory = (opts: { report: (line: string) => void }) => Promise<ShowHost>;

async function createRealHost(opts: { report: (line: string) => void }): Promise<ShowHost> {
  const report = opts.report;
  // Theme comes from the lazily loaded module: this file must never
  // statically import the native package (headless CLI safety).
  const { Application, Theme } = await loadWebview();
  const app = new Application();
  const win = app.createBrowserWindow({
    title: "ACKit Approval",
    width: 560,
    height: 480,
    // Approvals must not sink behind other windows: the native helper stayed
    // topmost while visible. Re-asserted on every show (compositors may drop
    // it on Wayland — guarded, never fatal).
    alwaysOnTop: true,
  });
  try {
    win.setAlwaysOnTop(true);
  } catch {
    // Wayland and locked-down sessions may ignore topmost; the focus call
    // below still brings the window forward where the platform allows it.
  }
  win.registerProtocol(APPROVAL_PROTOCOL, createApprovalProtocolHandler());
  const view = win.createWebview({
    url: APPROVAL_URL,
    incognito: true,
    autoplay: true,
    navigationHandler: makeNavigationHandler(report),
    newWindowHandler: () => false,
  });
  const retained = { app, win, view };
  view.onIpcMessage((message) => {
    ipcHandler?.(message.body.toString("utf8"));
  });
  let ipcHandler: ((body: string) => void) | null = null;
  let loadHandler: (() => void) | null = null;
  try {
    view.on("page-load-finished", () => {
      loadHandler?.();
    });
  } catch {
    // Listener registration is best-effort; the presenter falls back to
    // reloading on every render when no commit is ever observed.
    loadHandler = null;
  }
  app.run();
  return {
    onIpcMessage: (cb) => {
      ipcHandler = cb;
    },
    onLoadFinished: (cb) => {
      const prev = loadHandler;
      loadHandler = prev
        ? () => {
            prev();
            cb();
          }
        : cb;
    },
    reload: () => {
      try {
        void retained.view.reload();
      } catch (error) {
        report(`Approval window render failed: ${error instanceof Error ? error.message : error}`);
      }
    },
    bringToFront: () => {
      try {
        retained.win.show();
      } catch {
        // Window-level show is best-effort; focus below is the real goal.
      }
      try {
        retained.win.focus();
      } catch (error) {
        report(`Approval window focus failed: ${error instanceof Error ? error.message : error}`);
      }
      try {
        retained.win.setAlwaysOnTop(true);
      } catch {
        // Compositors (notably Wayland) may drop topmost; never fatal.
      }
    },
    focusPage: () => {
      try {
        // Page-level keyboard focus: win.focus() lands on the window, but
        // key events need the webview content focused for the in-page
        // Ctrl+Alt+Enter handler to fire.
        view.focus();
      } catch (error) {
        report(`Approval page focus failed: ${error instanceof Error ? error.message : error}`);
      }
    },
    evaluateScript: (script: string) =>
      new Promise<string | null>((resolve) => {
        try {
          view.evaluateScriptWithCallback(script, (error: unknown, result?: string) => {
            const raw = result === undefined ? (typeof error === "string" ? error : null) : result;
            if (typeof raw !== "string") {
              resolve(null);
              return;
            }
            try {
              const parsed: unknown = JSON.parse(raw);
              resolve(typeof parsed === "string" ? parsed : raw);
            } catch {
              resolve(raw);
            }
          });
        } catch {
          resolve(null);
        }
      }),
    setTheme: (theme) => {
      try {
        const mapped =
          theme === "Dark" ? Theme.Dark : theme === "Light" ? Theme.Light : Theme.System;
        view.setTheme(mapped);
      } catch {
        // Non-Windows runtimes ignore the Windows-only appearance API.
      }
    },
    setVisible: (visible) => {
      try {
        view.setWebviewVisibility(visible);
      } catch {
        // Older runtimes may lack visibility control; the idle document
        // stays as the visible fail-closed state instead.
      }
    },
    exit: () => {
      try {
        retained.app.exit();
      } catch {
        // Native teardown is best-effort.
      }
    },
  };
}

export type WebviewShow = {
  /** Notifier-compatible `show`. Throws when the host cannot present. */
  show: (item: WebviewShowItem, opts?: WebviewShowOptions) => WebviewShowHandle;
  setVisible: (visible: boolean) => void;
  stop: () => void;
};

export function resolveResidentShow(deps: {
  webview: Pick<WebviewShow, "show">;
  native: (item: WebviewShowItem, opts?: WebviewShowOptions) => WebviewShowHandle;
}): (item: WebviewShowItem, opts?: WebviewShowOptions) => WebviewShowHandle {
  // WebView first; the fallback only fires when the WebView presenter throws
  // synchronously (incapable host, init failure). The fallback is the retired
  // native stub (fail-closed throw) now that the C# helper is removed. A
  // rejected async decision never falls back: rejections already resolved
  // fail-closed through the broker, so falling back on them would
  // double-present.
  return (item, opts) => {
    try {
      return deps.webview.show(item, opts);
    } catch {
      return deps.native(item, opts);
    }
  };
}

export function createWebviewShow(options: {
  stateDir: string;
  report?: (line: string) => void;
  hostFactory?: ShowHostFactory;
  /**
   * Injectable capability override (unit tests force both outcomes without a
   * window). Production omits it so the real gate always applies.
   */
  capable?: boolean;
}): WebviewShow {
  const report = options.report ?? (() => {});
  const capable = options.capable ?? guiCapable();
  let host: ShowHost | null = null;
  let hostFailed = false;
  let closed = false;
  let committed = false;
  let activeId = "";
  let activeChoices: string[] = [];
  let settleActive: ((choice: ApprovalChoice | null, error?: Error) => void) | null = null;
  // Latest served document by display intent. The commit-time verify below
  // re-serves it when the committed document turns out to be stale (request
  // filed while the initial navigation was still in flight).
  let lastHtml = renderIdleHtml();
  let verifyStrikes = 0;
  const factory = options.hostFactory ?? createRealHost;

  // Commit-time self-heal (same race as runWebviewApprovalLoop): a commit
  // may serve a document that was already stale when the request arrived.
  // Read back what is actually displayed and re-serve the latest document
  // on a proven mismatch. Bounded so a permanently broken renderer cannot
  // spin; the broker TTL still fails everything closed.
  const verifyDisplayed = () => {
    if (closed || activeId === "") return;
    const current = host;
    if (!current) return;
    void current
      .evaluateScript(DOC_READBACK_SCRIPT)
      .then((shown) => {
        if (closed || activeId === "") return;
        if (resolveDisplayedAction(shown, activeId) !== "rerender") {
          verifyStrikes = 0;
          return;
        }
        verifyStrikes += 1;
        if (verifyStrikes > 5) {
          if (verifyStrikes === 6) {
            report(
              "Approval view keeps showing stale content; leaving it (request stays pending, fail-closed on expiry).",
            );
          }
          return;
        }
        try {
          setCurrentHtml(lastHtml);
          current.reload();
        } catch {
          // Best-effort; the next commit retries.
        }
      })
      .catch(() => {});
  };

  async function ensureHost(): Promise<ShowHost> {
    if (host) return host;
    if (hostFailed || closed) throw new Error("WebView approval host unavailable");
    try {
      await ensureWebviewDataDir(options.stateDir);
    } catch (error) {
      hostFailed = true;
      throw new Error(
        `WebView approval unavailable (profile dir): ${error instanceof Error ? error.message : error}`,
      );
    }
    try {
      const created = await factory({ report });
      created.onIpcMessage((body) => {
        const parsed = parseIpcDecision(body);
        if (!parsed || parsed.id !== activeId || !settleActive) return;
        // Offered-choice check mirrors the notifier: anything else is
        // dropped here; the broker re-validates the exact request anyway.
        if (!activeChoices.includes(parsed.choice)) return;
        const settle = settleActive;
        settleActive = null;
        settle(parsed.choice as ApprovalChoice);
      });
      created.onLoadFinished(() => {
        committed = true;
        verifyDisplayed();
      });
      host = created;
      return created;
    } catch (error) {
      hostFailed = true;
      host = null;
      throw new Error(
        `WebView approval unavailable: ${error instanceof Error ? error.message : error}`,
      );
    }
  }

  // Fire-and-forget warmup is intentionally absent: the first real request
  // pays cold init (pending navigation serves the latest document), which
  // keeps headless/CLI flows from ever constructing a window.

  function renderIdle(): void {
    try {
      lastHtml = renderIdleHtml();
      setCurrentHtml(lastHtml);
      if (host && committed) host.reload();
    } catch {
      // Idle render is best-effort; the next show re-renders anyway.
    }
  }

  return {
    show(item, opts = {}) {
      if (closed) throw new Error("WebView approval host closed");
      if (!capable) {
        throw new Error(
          "The cross-platform approval window needs Node.js 24+ and a visible desktop session; " +
            "this request stays pending and fails closed on expiry.",
        );
      }
      // Defensive single-active: the notifier already serializes shows, but a
      // superseded pending show must never resolve late (fail-closed). Clear
      // the routing first so the shared settle skips the idle render — the
      // incoming show renders its own document immediately below.
      if (settleActive) {
        const prev = settleActive;
        settleActive = null;
        activeId = "";
        activeChoices = [];
        prev(null, new Error("Superseded by a newer approval request"));
      }
      let settled = false;
      let resolveChoice: (choice: ApprovalChoice) => void = () => {};
      let rejectShow: (error: Error) => void = () => {};
      const result = new Promise<ApprovalChoice>((resolve, reject) => {
        resolveChoice = resolve;
        rejectShow = reject;
      });
      // Settle exactly once; late IPC after cancel/stop is dropped.
      settleActive = (choice, error) => {
        if (settled) return;
        settled = true;
        const wasActive = activeId === item.id;
        if (wasActive) {
          activeId = "";
          activeChoices = [];
        }
        if (error || choice === null) {
          rejectShow(error ?? new Error("Approval presentation ended"));
        } else {
          resolveChoice(choice);
        }
        if (wasActive) renderIdle();
      };
      activeId = item.id;
      activeChoices = [...(item.choices as string[])];
      verifyStrikes = 0;
      void (async () => {
        try {
          const h = await ensureHost();
          if (settled || closed) return;
          lastHtml = renderApprovalDocument(
            {
              id: item.id,
              action: item.action,
              target: item.target,
              preview: item.preview ?? "",
              choices: item.choices,
              expires: item.expires,
            },
            { sound: opts.sound ?? "chime", soundData: opts.soundData, ui: opts.ui },
          );
          setCurrentHtml(lastHtml);
          if (committed) h.reload();
          // Pending navigation serves the latest document when nothing has
          // committed yet (same pre-commit rule as runWebviewApprovalLoop).
          // Every new request surfaces the window: topmost + window focus +
          // page focus, so the focused-window hotkey is one click away.
          h.bringToFront();
          h.focusPage();
          const theme = opts.theme;
          if (theme === "Light" || theme === "Dark" || theme === "System") {
            h.setTheme(theme);
          }
          try {
            opts.onHotkey?.((item.choices as string[]).includes("once"));
          } catch {
            // Hotkey reporting is informational only.
          }
          try {
            opts.onShown?.();
          } catch {
            // Observer callbacks never break presentation.
          }
        } catch (error) {
          settleActive = null;
          if (!settled) {
            settled = true;
            activeId = "";
            activeChoices = [];
            rejectShow(error instanceof Error ? error : new Error("Approval presentation failed"));
          }
        }
      })().catch(() => {});
      return {
        result,
        cancel: () => {
          settleActive = null;
          if (!settled) {
            settled = true;
            if (activeId === item.id) {
              activeId = "";
              activeChoices = [];
            }
            rejectShow(new Error("Approval presentation cancelled"));
            renderIdle();
          }
        },
      };
    },
    setVisible(visible: boolean) {
      try {
        host?.setVisible(visible);
      } catch {
        // Visibility control is best-effort.
      }
    },
    stop() {
      if (closed) return;
      closed = true;
      if (settleActive) {
        const settle = settleActive;
        settleActive = null;
        settle(null, new Error("WebView approval host stopped"));
      }
      activeId = "";
      activeChoices = [];
      try {
        host?.exit();
      } catch {
        // Native teardown is best-effort.
      }
      host = null;
    },
  };
}
