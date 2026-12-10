/**
 * Cross-platform approval window (WebViewJS, OS system webview).
 *
 * This is the shared GUI producer that replaces the Windows-only C# helpers
 * (`native/Approval.cs`, `native/Settings.cs`) on Windows, Linux, and macOS.
 * Authority stays entirely with the broker (`./broker.js`): the renderer is
 * untrusted, sees only `pending()` data (no nonces), and every decision is
 * re-validated and recorded through `decide()` against the exact live
 * request. Close/timeout/crash/expiry always resolve to deny via the broker.
 *
 * Security posture (mirrors the C# contract, TASK-0135):
 * - Local packaged HTML only (`html:` source). No URL navigation:
 *   `navigationHandler` and `newWindowHandler` deny everything.
 * - No preload scripts, no custom protocols, no `expose()` bridge, no
 *   DevTools, `incognito: true` (no persistent browser state).
 * - Renderer → host is one strict JSON message `{id, choice}` over
 *   `window.ipc.postMessage`; malformed or forged messages are dropped.
 * - Untrusted text (action/target/preview) travels as JSON and is rendered
 *   with `textContent` only — never `innerHTML`, no interpolation.
 * - The Node.js addon is loaded lazily and only here: CLI, SDK, and MCP
 *   flows never load GUI code. Node.js 22 keeps working for everything
 *   except this window, which needs Node.js 24+ (WebViewJS engine floor);
 *   the version gate below says so explicitly instead of failing obscurely.
 */

import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  type BrokerHandle,
  closeBroker,
  decide,
  openBroker,
  pending,
  readRequest,
  requestApproval,
} from "./broker.js";
import { createHotkeyBinding } from "./global-hotkey.js";
import { systemUi } from "./locale.js";
import { type ApprovalChoice, type ApprovalUi, approvalUiStrings } from "./native-approval.js";

const ID_PATTERN = /^[a-f0-9]{48}$/;
const MAX_CHOICE_LEN = 32;

const CHOICE_TR: Record<ApprovalChoice, string> = {
  deny: "Reddet",
  once: "Bir kez izin ver",
  session: "Oturum boyunca",
  "15m": "15 dakika",
  "1h": "1 saat",
  "24h": "24 saat",
  persistent: "Kalıcı oku",
  ask: "Her seferinde sor",
  always: "Kalıcı izin",
  block: "Kalıcı engelle",
};

export type ApprovalView = {
  id: string;
  action: string;
  target: string;
  preview: string;
  choices: ApprovalChoice[];
  expires: number;
};

/** Fail fast with an actionable error when the GUI runtime is unavailable. */
export function checkNodeGuiSupported(version = process.versions.node): void {
  const major = Number.parseInt(version.split(".")[0] ?? "", 10);
  if (!Number.isSafeInteger(major) || major < 24) {
    throw new Error(
      `The ACKit cross-platform approval window needs Node.js 24 or newer (running ${version}). ` +
        `CLI, SDK, and MCP flows keep working on Node.js 22 without any GUI.`,
    );
  }
}

/** Lazy WebViewJS load with an actionable error (never a bare import crash). */
export async function loadWebview(): Promise<typeof import("@webviewjs/webview")> {
  try {
    return await import("@webviewjs/webview");
  } catch {
    throw new Error(
      "The optional '@webviewjs/webview' package is not installed. " +
        "Install it explicitly to use the cross-platform approval window " +
        "(it rides on the OS webview; no C#/Rust toolchain needed).",
    );
  }
}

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

/**
 * Encode JSON for an inert `<script type="application/json">` block: `<`
 * becomes `\u003c` so a hostile `</script>` inside approval text can never
 * break out of the block. `JSON.parse` reverses the escape losslessly.
 */
export function escapeJsonForScriptTag(json: string): string {
  return json.replace(/</g, "\\u003c");
}

/** Button label for a choice in the current UI language (catalog-driven). */
export function choiceLabel(choice: ApprovalChoice): string {
  const strings = approvalUiStrings();
  const tr = CHOICE_TR[choice];
  return strings[tr] ?? tr;
}

/** Sound kinds for the page chime (mirrors the retired native helper). */
export type ApprovalSound = "chime" | "soft" | "single" | "off" | "custom";

/**
 * Exact chime PCM, ported sample-for-sample from the retired
 * `native/Approval.cs` (`ApprovalChime.Create`): 22050 Hz mono 16-bit, 7938
 * samples (~0.36 s), two-note (C5 523.251 Hz / 0.24 s + E5 659.255 Hz /
 * 0.27 s, second offset 0.085 s), 18 ms sine attack, quadratic decay, 4.5%
 * second harmonic, 0.34 gain (0.19 for `soft`). `single` plays only the
 * first tone. No audio assets, no system sounds, no network.
 */
export function buildChimePcm(kind: "chime" | "soft" | "single"): Int16Array {
  const rate = 22050;
  const count = 7938;
  const out = new Int16Array(count);
  const firstHz = kind === "soft" ? 440 : 523.251;
  const secondHz = kind === "soft" ? 554.365 : 659.255;
  const gain = kind === "soft" ? 0.19 : 0.34;
  const tone = (t: number, hz: number, duration: number): number => {
    if (t < 0 || t >= duration) return 0;
    const attack = Math.sin(Math.min(1, t / 0.018) * (Math.PI / 2));
    const envelope = attack * (1 - t / duration) ** 2;
    return envelope * (Math.sin(2 * Math.PI * hz * t) + 0.045 * Math.sin(4 * Math.PI * hz * t));
  };
  for (let i = 0; i < count; i++) {
    const t = i / rate;
    const first = tone(t, firstHz, 0.24);
    const second = kind === "single" ? 0 : tone(t - 0.085, secondHz, 0.27);
    out[i] = Math.round(32767 * gain * (first + second));
  }
  return out;
}

/** Peak sample of a PCM buffer (mirrors the native `Validate` audible band). */
export function chimePeak(pcm: Int16Array): number {
  let peak = 0;
  for (const s of pcm) {
    const a = Math.abs(s);
    if (a > peak) peak = a;
  }
  return peak;
}

const MAX_CUSTOM_SOUND_BYTES = 1048576;

/**
 * Page extras script: exact-math chime playback + focused-window hotkey.
 * - `chime`/`soft`/`single`: PCM computed in-page with the same constants
 *   and played once through WebAudio (offline math, no assets).
 * - `custom`: base64 wave (≤1 MB) played through an Audio element;
 *   oversize/invalid stays silent (fail-closed).
 * - `off`: no audio. Everything is wrapped so a blocked autoplay policy or
 *   a missing WebAudio implementation can never break the decision path.
 * - Hotkey `Ctrl+Alt+Enter` posts the `once` choice when offered (focused
 *   window only — there is no OS-global registration from a WebView;
 *   Enter alone never acts).
 * - Sets `window.__ackitExtrasReady` (and `window.__ackitHotkeyArmed` when
 *   the hotkey listener is registered) so field diagnosis can verify the
 *   script actually ran.
 */
export function buildPageExtras(sound: ApprovalSound, soundDataB64?: string): string {
  const safeKind = sound === "custom" ? "custom" : sound;
  const encoded =
    typeof soundDataB64 === "string" && soundDataB64.length <= (MAX_CUSTOM_SOUND_BYTES * 4) / 3
      ? JSON.stringify(soundDataB64)
      : "null";
  return `(function(){try{
var req=JSON.parse(document.getElementById("req").textContent);
try{window.__ackitExtrasReady=true;}catch(e){}
var kind=${JSON.stringify(safeKind)};
if(kind==="chime"||kind==="soft"||kind==="single"){
  try{
    var rate=22050,count=7938;
    var AC=window.AudioContext||window.webkitAudioContext;
    if(AC){
      var ctx=new AC({sampleRate:rate});
      var buf=ctx.createBuffer(1,count,rate);
      var d=buf.getChannelData(0);
      var fHz=kind==="soft"?440:523.251, sHz=kind==="soft"?554.365:659.255;
      var gain=kind==="soft"?0.19:0.34;
      var tone=function(t,hz,dur){
        if(t<0||t>=dur)return 0;
        var attack=Math.sin(Math.min(1,t/0.018)*(Math.PI/2));
        return attack*Math.pow(1-t/dur,2)*(Math.sin(2*Math.PI*hz*t)+0.045*Math.sin(4*Math.PI*hz*t));
      };
      for(var i=0;i<count;i++){
        var t=i/rate;
        var s=tone(t,fHz,0.24)+(kind==="single"?0:tone(t-0.085,sHz,0.27));
        d[i]=gain*s;
      }
      var src=ctx.createBufferSource();src.buffer=buf;src.connect(ctx.destination);
      if(ctx.state==="suspended"&&ctx.resume)ctx.resume();
      src.start();
    }
  }catch(e){}
}else if(kind==="custom"){
  try{
    var b64=${encoded};
    if(b64){var a=new Audio("data:audio/wav;base64,"+b64);var p=a.play();if(p&&p.catch)p.catch(function(){});}
  }catch(e){}
}
if(req&&req.choices&&req.choices.indexOf("once")!==-1){
  document.addEventListener("keydown",function(ev){
    if(ev.ctrlKey&&ev.altKey&&(ev.key==="Enter"||ev.keyCode===13)){
      try{
        var btn=document.querySelector('#choices button[data-choice="once"]');
        if(btn&&!btn.disabled)btn.click();
      }catch(e){}
    }
  });
  try{window.__ackitHotkeyArmed=true;}catch(e){}
}
}catch(e){}})();`;
}

/**
 * Full approval document: `renderApprovalHtml` plus the in-page extras
 * (chime/hotkey, both inert without user interaction) and the hotkey hint
 * line when `once` is offered. The single construction site for every
 * presenter (resident loop, demo loop) so behavior can never drift between
 * entry points.
 */
export function renderApprovalDocument(
  view: ApprovalView,
  opts: { hotkey?: boolean; sound?: ApprovalSound; soundData?: string; ui?: ApprovalUi } = {},
): string {
  const doc = renderApprovalHtml(view);
  const hint =
    opts.hotkey === false
      ? ""
      : (view.choices as string[]).includes("once")
        ? (() => {
            const strings = approvalUiStrings(opts.ui);
            const text = strings["Ctrl + Alt + Enter: Bir kez izin ver"] ?? "Ctrl + Alt + Enter";
            const safe = text.replace(/&/g, "&amp;").replace(/</g, "&lt;");
            return `<div><p id="hotkey">${safe}</p></div>`;
          })()
        : "";
  const extras = buildPageExtras(opts.sound ?? "chime", opts.soundData);
  return doc.replace("</body>", `${hint}<script>${extras}</script></body>`);
}

/** Full local HTML document for one approval request (no external refs). */
export function renderApprovalHtml(view: ApprovalView): string {
  const { language } = systemUi();
  const payload = escapeJsonForScriptTag(
    JSON.stringify({
      id: view.id,
      action: view.action,
      target: view.target,
      preview: view.preview.slice(0, 4000),
      choices: view.choices,
      expires: view.expires,
    }),
  );
  const primary = view.choices.includes("once") ? "once" : view.choices.find((c) => c !== "deny");
  // Compact action row: Deny + primary side by side, remaining durations
  // behind a `⋯` menu (same broker contract, no new choices). The menu
  // button never carries `data-choice`, so the generic decision handler
  // below cannot mistake it for a decision; menu items reuse that handler.
  const strings = approvalUiStrings();
  const moreLabel = (strings["Diğer seçenekler"] ?? "⋯")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;");
  const buttonFor = (c: string, cls: string, role = ""): string =>
    `<button type="button" class="${cls}" data-choice="${c}"${role === "" ? "" : ` role="${role}"`}>${choiceLabel(
      c as ApprovalChoice,
    )
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")}</button>`;
  const denyBtn = view.choices.includes("deny") ? buttonFor("deny", "btn btn-deny") : "";
  const primaryBtn =
    primary !== undefined ? buttonFor(primary, primary === "once" ? "btn btn-primary" : "btn") : "";
  const extraChoices = view.choices.filter((c) => c !== "deny" && c !== primary);
  const moreBtn =
    extraChoices.length > 0
      ? `<button type="button" id="more" class="btn" aria-haspopup="menu" aria-expanded="false" aria-label="${moreLabel}">⋯</button>`
      : "";
  const menu =
    extraChoices.length > 0
      ? `<div id="moremenu" role="menu" hidden>${extraChoices.map((c) => buttonFor(c, "btn menu-item", "menuitem")).join("")}</div>`
      : "";
  const buttons = `${denyBtn}${primaryBtn}${moreBtn}${menu}`;
  // Labels come from the trusted locale catalog and carry no markup; the
  // request-supplied id/action/target/preview below travel only inside the
  // inert JSON block and are rendered with textContent.
  return `<!doctype html>
<html lang="${language.replace(/[^a-z-]/gi, "") || "en"}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline';">
<title>ACKit Approval</title>
<style>
:root { color-scheme: light dark; }
* { box-sizing: border-box; }
body { font-family: system-ui, "Segoe UI", Roboto, sans-serif; font-size: 14px; line-height: 1.45; margin: 0; background: Canvas; color: CanvasText; }
.card { max-width: 32rem; margin: 1rem auto; padding: 0 1rem 1.25rem; }
header.brand { display: flex; align-items: center; gap: .6rem; padding: .7rem 0 .3rem; }
.badge { font-size: .72rem; font-weight: 700; letter-spacing: .06em; padding: .15rem .5rem; border: 1px solid GrayText; border-radius: 999px; }
h1 { font-size: 1rem; margin: 0; font-weight: 600; }
dl.facts { margin: .4rem 0 0; font-size: .85rem; }
.facts > div { display: grid; grid-template-columns: 6rem 1fr; gap: .4rem; padding: .28rem 0; border-top: 1px solid color-mix(in srgb, currentColor 15%, transparent); }
.facts dt { color: GrayText; }
.facts dd { margin: 0; overflow-wrap: anywhere; }
pre#preview { white-space: pre-wrap; word-break: break-word; max-height: 10rem; overflow: auto; background: Field; color: FieldText; border: 1px solid GrayText; border-radius: .5rem; padding: .5rem .6rem; font-family: ui-monospace, Consolas, monospace; font-size: .8rem; }
#choices { margin-top: .6rem; display: grid; gap: .35rem; }
.actions-row { display: flex; gap: .4rem; }
.actions-row .btn { flex: 1 1 auto; width: auto; margin: 0; }
#more { flex: 0 0 auto; min-width: 2.75rem; font-weight: 700; }
#moremenu { display: grid; gap: .35rem; }
#moremenu[hidden] { display: none; }
.btn { display: block; width: 100%; padding: .5rem .75rem; font-size: .88rem; font-weight: 500; border-radius: .4rem; border: 1px solid ButtonBorder; background: ButtonFace; color: ButtonText; cursor: pointer; }
.btn:hover { filter: brightness(.97); }
.btn:active { filter: brightness(.94); }
.btn:focus-visible { outline: 2px solid Highlight; outline-offset: 2px; }
.btn-primary { background: Highlight; border-color: transparent; color: HighlightText; font-weight: 600; }
.btn-deny { color: #a50e0e; }
@media (prefers-color-scheme: dark) { .btn-deny { color: #ff9d94; } }
@media (max-width: 30rem) { .card { margin: .5rem; padding: 0 .9rem 1rem; } .facts > div { grid-template-columns: 1fr; gap: 0; } .actions-row { flex-wrap: wrap; } }
</style>
</head>
<body>
<main class="card">
  <header class="brand"><span class="badge">ACKit</span><h1>Approval requested</h1></header>
  <dl class="facts">
    <div><dt>Action</dt><dd id="action"></dd></div>
    <div><dt>Target</dt><dd id="target"></dd></div>
    <div><dt>Expires</dt><dd id="expires"></dd></div>
  </dl>
  <pre id="preview"></pre>
  <div id="choices"><div class="actions-row">
      ${denyBtn}${primaryBtn}${moreBtn}
  </div>${menu}
  </div>
</main>
<script type="application/json" id="req">${payload}</script>
<script>
(function () {
  var req = JSON.parse(document.getElementById("req").textContent);
  document.getElementById("action").textContent = req.action;
  document.getElementById("target").textContent = req.target;
  document.getElementById("expires").textContent = new Date(req.expires).toLocaleString();
  document.getElementById("preview").textContent = req.preview;
  var more = document.getElementById("more");
  var menu = document.getElementById("moremenu");
  function closeMenu() {
    if (menu && !menu.hidden) {
      menu.hidden = true;
      if (more) more.setAttribute("aria-expanded", "false");
    }
  }
  if (more && menu) {
    more.addEventListener("click", function () {
      var open = menu.hidden;
      menu.hidden = !open;
      more.setAttribute("aria-expanded", open ? "true" : "false");
    });
    document.addEventListener("keydown", function (ev) {
      if ((ev.key === "Escape" || ev.keyCode === 27) && !menu.hidden) {
        ev.preventDefault();
        ev.stopPropagation();
        closeMenu();
      }
    });
  }
  document.querySelectorAll("#choices button[data-choice]").forEach(function (btn) {
    btn.addEventListener("click", function () {
      window.ipc.postMessage(JSON.stringify({ id: req.id, choice: btn.getAttribute("data-choice") }));
      document.querySelectorAll("#choices button").forEach(function (b) { b.disabled = true; });
      closeMenu();
    });
  });
})();
</script>
</body>
</html>`;
}

/** Idle document shown while no approval is pending. */
export function renderIdleHtml(): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none';">
<title>ACKit Approval</title>
<style>:root{color-scheme:light dark}body{font-family:system-ui,sans-serif;margin:0;background:Canvas;color:CanvasText;display:grid;place-items:center;min-height:100vh}p{color:GrayText}</style>
</head>
<body><p>No pending approvals. This window approves local operations only.</p></body>
</html>`;
}

export type IpcDecision = { id: string; choice: string };

/**
 * Strict renderer-message parse: returns `{id, choice}` or null. Never
 * throws, never trusts: the broker re-validates id/nonce/choice on decide.
 */
export function parseIpcDecision(body: string): IpcDecision | null {
  if (typeof body !== "string" || body.length > 2048) return null;
  let value: unknown;
  try {
    value = JSON.parse(body);
  } catch {
    return null;
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const { id, choice } = value as Record<string, unknown>;
  if (typeof id !== "string" || !ID_PATTERN.test(id)) return null;
  if (typeof choice !== "string" || choice.length < 1 || choice.length > MAX_CHOICE_LEN)
    return null;
  return { id, choice };
}

/**
 * Resolve one renderer message through the broker: exact live request +
 * offered choice → single `decide()`. Returns the recorded choice, or null
 * when the message is forged, stale, or already resolved (fail-closed).
 */
export async function resolveIpcDecision(
  handle: BrokerHandle,
  body: string,
): Promise<ApprovalChoice | null> {
  const parsed = parseIpcDecision(body);
  if (!parsed) return null;
  const req = await readRequest(handle, parsed.id);
  if (!req) return null;
  if (!(req.choices as string[]).includes(parsed.choice)) return null;
  try {
    return await decide(handle, req.id, req.nonce, parsed.choice as ApprovalChoice);
  } catch {
    return null;
  }
}

export type WebviewLoop = {
  handle: BrokerHandle;
  stop: () => Promise<void>;
};

/**
 * Displayed-document decision table (unit-tested): given the request id the
 * page actually shows (`null` when the bridge cannot tell) and the oldest
 * pending broker request (`null` when the queue is empty), decide whether the
 * view is correct (`ok`) or must be re-rendered (`rerender`).
 *
 * No pending request means any content is fine — including the idle
 * document and a just-decided request the notifier left on screen.
 */
export function resolveDisplayedAction(
  shownId: string | null,
  pendingId: string | null,
): "ok" | "rerender" {
  if (pendingId === null) return "ok";
  return shownId === pendingId ? "ok" : "rerender";
}

/**
 * Readback probe: returns the id of the request document the page actually
 * displays, `"no-req"` for documents without one (idle/bootstrap), or
 * `"unreadable"` when the DOM cannot be parsed. The result travels back
 * JSON-stringified through the script bridge; callers unwrap one layer.
 */
export const DOC_READBACK_SCRIPT =
  '(function(){var el=document.getElementById("req");try{return el?JSON.parse(el.textContent).id:"no-req";}catch(e){return "unreadable";}})()';

/**
 * WebView2 profile directory: the OS webview persists cookies, cache, and
 * storage into a user-data folder. Defaulting to the OS Edge profile location
 * both pollutes the user's browser profile and fails where that location is
 * not writable (observed: E_ACCESSDENIED on WebView2 init). Point it at an
 * owned directory under the broker dir instead (the broker dir already lives
 * under the 0700 ACKit-private state tree); an explicitly configured
 * `WEBVIEW2_USER_DATA_FOLDER` always wins and is never overridden.
 */
export async function ensureWebviewDataDir(dir: string): Promise<string> {
  const configured = process.env["WEBVIEW2_USER_DATA_FOLDER"];
  if (typeof configured === "string" && configured !== "") return configured;
  const dataDir = path.join(dir, "webview-data");
  await mkdir(dataDir, { recursive: true });
  process.env["WEBVIEW2_USER_DATA_FOLDER"] = dataDir;
  return dataDir;
}

/**
 * Minimal probe surface (kept narrow so tests can fake it; the real
 * `Webview` satisfies it at runtime and is validated below).
 *
 * The native `evaluateScriptWithCallback` calls back with
 * `(error, result)` — see `WebviewScriptThreadsafeFunction` in the
 * WebViewJS bindings and the IPC guide
 * (`evaluateScriptWithCallback('document.title', (error, title) => ...)`).
 * The probe accepts both the real 2-arg shape and legacy 1-arg fakes.
 */
export type ProbeView = {
  on(event: string, listener: (payload: unknown) => void): unknown;
  evaluateScriptWithCallback(
    script: string,
    callback: (error: unknown, result?: string) => void,
  ): unknown;
};

function asProbeView(view: unknown): ProbeView | null {
  if (typeof view !== "object" || view === null) return null;
  const candidate = view as Record<string, unknown>;
  if (typeof candidate["on"] !== "function") return null;
  if (typeof candidate["evaluateScriptWithCallback"] !== "function") return null;
  return candidate as unknown as ProbeView;
}

/**
 * Renderer readiness probe: resolves true only when a page actually finished
 * loading AND the host→page script bridge answers. A silent black window
 * (renderer never commits, bridge dead) resolves false after the timeout —
 * the caller reports it and pending approvals keep failing closed instead
 * of pretending the UI works.
 *
 * Default 30 s is measured, not masking: a cold WebView2 first load on this
 * machine served the protocol document at ~19 s (PROTOCOL-HIT) and answered
 * the bridge at ~19.2 s, so a 15 s budget would false-negative on every cold
 * boot. Warm reloads answer in well under a second. Under heavy contention
 * (many live WebView2 hosts: SearchHost/OneDrive/WhatsApp/DriveFS), a fresh
 * temp-dir cold init took ~152 s AND starved JS timers meanwhile (the native
 * event pump blocks until first commit) — so the 30 s report is an interim
 * "not ready yet" signal, never a final verdict; the loop keeps a late-ready
 * monitor (see runWebviewApprovalLoop) and pending requests stay fail-closed
 * on their own broker expiries regardless of renderer timing.
 *
 * Retry-until-timeout (not fail-fast): the OS webview commits an internal
 * `about:blank` bootstrap document before/without any navigation, and its
 * load-finished fires first. A single failed/wrong bridge answer (blank
 * bootstrap, transient eval failure) must NOT resolve false immediately —
 * only a matching probe token resolves true; anything else keeps waiting
 * for the real approval document until the timeout.
 */
export function waitForRendererReady(view: unknown, timeoutMs = 30000): Promise<boolean> {
  return new Promise((resolve) => {
    let done = false;
    const finish = (ok: boolean) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve(ok);
    };
    const timer = setTimeout(() => finish(false), timeoutMs);
    const probe = asProbeView(view);
    if (!probe) {
      finish(false);
      return;
    }
    try {
      probe.on("page-load-finished", () => {
        if (done) return;
        try {
          probe.evaluateScriptWithCallback(
            "'ackit-probe-ok'",
            (error: unknown, result?: string) => {
              if (done) return;
              // Real bridge: (null, "ackit-probe-ok"). Legacy 1-arg fakes call
              // back with just the result, so a missing second arg means the
              // first arg IS the result with no error.
              const value = result === undefined && typeof error === "string" ? error : result;
              const failed = result === undefined ? false : error != null;
              if (!failed && value === "ackit-probe-ok") finish(true);
              // Otherwise keep waiting: blank bootstrap or transient failure.
              // The timeout reports persistent failure.
            },
          );
        } catch {
          // Keep waiting; the timeout covers a persistently dead bridge.
        }
      });
    } catch {
      finish(false);
    }
  });
}

export const APPROVAL_PROTOCOL = "ackit";
export const APPROVAL_URL = "ackit://localhost/approval";

/** Latest served document; the protocol handler always serves this. */
let currentHtml = renderIdleHtml();

export function setCurrentHtml(html: string): void {
  currentHtml = html;
}

/**
 * Navigation allowlist: only our own packaged document may load or reload.
 * Everything else (remote URLs, popups, `javascript:`/`file:` schemes,
 * custom-scheme escapes) is denied. Two spellings of the same document are
 * accepted: the canonical `ackit://localhost/approval` form, and the
 * normalized `http://ackit.localhost/approval` form that Windows WebView2
 * actually consults the guard with. Plain `about:blank` is the internal
 * bootstrap empty document the OS webview creates before/without any
 * navigation — denying it breaks the renderer init, so it is allowed as a
 * Bootstrap-only exception (it carries no approval content and grants
 * nothing). Plain `http(s)://` to any other host stays denied.
 */
export function isAllowedNavigation(url: string): boolean {
  if (url === "about:blank") return true;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  const pathOk = parsed.pathname === "/approval" || parsed.pathname === "/approval/";
  if (!pathOk) return false;
  if (parsed.protocol === "ackit:" && parsed.hostname === "localhost") return true;
  if (parsed.protocol === "http:" && parsed.hostname === "ackit.localhost") return true;
  return false;
}

/**
 * Custom-protocol handler (Fetch API shape): serves the current approval
 * document with a locked-down content type + CSP header. Registered on the
 * window BEFORE the webview is created; protocol registrations are fixed at
 * webview creation time. Unknown paths (e.g. `/favicon.ico`, which WebView2
 * requests automatically) get a 404 instead of the approval document.
 */
export function createApprovalProtocolHandler(): (request: Request) => Promise<Response> {
  const headers = {
    "Content-Type": "text/html; charset=utf-8",
    "Content-Security-Policy":
      "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  };
  return async (request: Request) => {
    let pathOk = false;
    try {
      const parsed = new URL(request.url);
      pathOk = parsed.pathname === "/approval" || parsed.pathname === "/approval/";
    } catch {
      pathOk = false;
    }
    if (!pathOk) {
      return new Response("Not found", {
        status: 404,
        headers: { ...headers, "Content-Type": "text/plain; charset=utf-8" },
      });
    }
    return new Response(currentHtml, { headers });
  };
}

/**
 * First-run environment report (versions + data dir) for user-side diagnosis.
 * Pure reporter: opens no window, so it is intentionally NOT gated on the
 * Node 24+ GUI floor (`checkNodeGuiSupported` stays on the real window
 * paths only). Node 22 must be able to describe its own environment.
 */
export async function describeWebviewEnvironment(): Promise<{
  node: string;
  webview: string;
  dataDir: string;
}> {
  const { createRequire } = await import("node:module");
  const require = createRequire(import.meta.url);
  let webview = "unknown";
  try {
    const pkg = require("@webviewjs/webview/package.json") as { version?: unknown };
    if (typeof pkg.version === "string" && pkg.version !== "") webview = pkg.version;
  } catch {
    webview = "missing";
  }
  return {
    node: process.versions.node,
    webview,
    dataDir:
      process.env["WEBVIEW2_USER_DATA_FOLDER"] ?? "<owned broker-dir>/webview-data (default)",
  };
}

/**
 * Centered popup placement (TASK-0149, verified WebViewJS `0.6.0` API only).
 *
 * Uses only shipped bindings (`js-bindings.d.ts` on this tree):
 * `getCurrentMonitor`, `getMonitorFromPoint`, `getPrimaryMonitor`,
 * `getAvailableMonitors`, `getOuterSize(logical)`,
 * `setPosition(x, y, logical)`, `center()`, `getCursorPosition(logical?)`.
 * No work-area (taskbar-excluded) API exists in `Monitor`
 * (`{name?, scaleFactor, size, position, videoModes}`), so centering uses
 * the full monitor rectangle as an honest approximation and documents the
 * taskbar/scale limitation instead of inventing an API. All calls are
 * guarded: headless/unsupported (notably Wayland forced placement, where
 * the compositor may ignore `setPosition`) falls back to `center()` and
 * never throws into presentation. Call once per new show only — never
 * while the user is deciding — so the window does not jump.
 */
export type CenterableWindow = {
  getOuterSize: (logical?: boolean | null) => { width: number; height: number };
  getCurrentMonitor?: () => unknown;
  getPrimaryMonitor?: () => unknown;
  getMonitorFromPoint?: (x: number, y: number) => unknown;
  getAvailableMonitors?: () => unknown;
  getCursorPosition?: (logical?: boolean | null) => { x: number; y: number };
  setPosition?: (x: number, y: number, logical?: boolean | null) => void;
  center?: () => void;
};

type MonitorRect = { x: number; y: number; width: number; height: number };

function asMonitorRect(value: unknown): MonitorRect | null {
  if (typeof value !== "object" || value === null) return null;
  const m = value as Record<string, unknown>;
  const size = m["size"] as Record<string, unknown> | undefined;
  const position = m["position"] as Record<string, unknown> | undefined;
  const width = typeof size?.["width"] === "number" ? (size["width"] as number) : NaN;
  const height = typeof size?.["height"] === "number" ? (size["height"] as number) : NaN;
  const x = typeof position?.["x"] === "number" ? (position["x"] as number) : NaN;
  const y = typeof position?.["y"] === "number" ? (position["y"] as number) : NaN;
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return null;
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  return { x, y, width, height };
}

/** Pure math: center `outer` inside `monitor` (logical px, rounded). */
export function computeCenteredPosition(
  monitor: MonitorRect,
  outer: { width: number; height: number },
): { x: number; y: number } {
  const x = Math.round(monitor.x + (monitor.width - outer.width) / 2);
  const y = Math.round(monitor.y + (monitor.height - outer.height) / 2);
  return { x, y };
}

/** Pick the monitor for a new popup: current → cursor → primary → first. */
export function pickApprovalMonitor(win: CenterableWindow): MonitorRect | null {
  try {
    const current = (win.getCurrentMonitor?.() ?? null) as unknown;
    const rect = asMonitorRect(current);
    if (rect) return rect;
  } catch {
    // Fall through to the next source.
  }
  try {
    const cursor = win.getCursorPosition?.(true);
    if (
      cursor &&
      Number.isFinite(cursor.x) &&
      Number.isFinite(cursor.y) &&
      !(cursor.x === 0 && cursor.y === 0)
    ) {
      const viaCursor = (win.getMonitorFromPoint?.(cursor.x, cursor.y) ?? null) as unknown;
      const rect = asMonitorRect(viaCursor);
      if (rect) return rect;
    }
  } catch {
    // Cursor unsupported (notably Wayland returns 0,0) — keep falling through.
  }
  try {
    const primary = (win.getPrimaryMonitor?.() ?? null) as unknown;
    const rect = asMonitorRect(primary);
    if (rect) return rect;
  } catch {
    // Fall through.
  }
  try {
    const list = win.getAvailableMonitors?.() as unknown;
    if (Array.isArray(list)) {
      for (const entry of list) {
        const rect = asMonitorRect(entry);
        if (rect) return rect;
      }
    }
  } catch {
    // Fall through to center() fallback.
  }
  return null;
}

/**
 * Center `win` on the chosen monitor. Returns `"positioned"` when the
 * verified monitor math ran, `"centered"` when it fell back to `center()`,
 * `"unavailable"` when neither exists (headless/test doubles). Never
 * throws: Wayland/compositor refusal is best-effort by design.
 */
export function centerApprovalWindow(
  win: CenterableWindow,
  report: (line: string) => void = () => {},
): "positioned" | "centered" | "unavailable" {
  try {
    const monitor = pickApprovalMonitor(win);
    if (monitor) {
      try {
        const outer = win.getOuterSize(true);
        if (
          outer &&
          Number.isFinite(outer.width) &&
          Number.isFinite(outer.height) &&
          outer.width > 0 &&
          outer.height > 0
        ) {
          const pos = computeCenteredPosition(monitor, outer);
          try {
            win.setPosition?.(pos.x, pos.y, true);
            return "positioned";
          } catch (error) {
            report(
              `Approval window centering fell back (setPosition refused): ${error instanceof Error ? error.message : error}`,
            );
          }
        }
      } catch {
        // Outer size unreadable — fall through to center().
      }
    }
    try {
      win.center?.();
      return "centered";
    } catch {
      return "unavailable";
    }
  } catch {
    return "unavailable";
  }
}

/** Sample approval document for the no-window HTML dump (`--dump-html`). */
export function buildDemoHtml(now = Date.now()): string {
  return renderApprovalHtml({
    id: "d".repeat(48),
    action: "READ FILE",
    target: "demo-fixture.txt",
    preview: "Demo approval.\nChoose a button in the ACKit Approval window.",
    choices: ["deny", "once", "session", "15m", "1h", "24h"],
    expires: now + 120000,
  });
}

/**
 * Navigation guard factory: allows only our packaged document, denies
 * everything else, and reports each decision. The report is the field
 * diagnostic: it shows the EXACT url the native side consults, so a
 * black window can be told apart from a vetoed navigation.
 */
export function makeNavigationHandler(report: (line: string) => void): (url: string) => boolean {
  return (url: string) => {
    const ok = isAllowedNavigation(url);
    report(`nav ${ok ? "allow" : "deny"}: ${url.slice(0, 160)}`);
    return ok;
  };
}

/**
 * Open one approval window against `dir` and serve its pending queue until
 * stopped. Exactly-once per request is enforced by the broker (`decide`
 * writes `wx`); concurrent requests are served oldest-first in place.
 * Closing the window does not grant anything: undecided requests expire or
 * are swept by the broker, and `stop()` sweeps them immediately.
 */
export async function runWebviewApprovalLoop(options: {
  dir: string;
  pollMs?: number;
  report?: (line: string) => void;
}): Promise<WebviewLoop> {
  // Claim the broker BEFORE any environment gate: a live resident owns it,
  // and failing here (instead of after Node/WebView checks or window
  // creation) keeps the single-producer discipline deterministic on every
  // platform. Later environment failures close the claimed handle before
  // rethrowing, so no lock leaks.
  let handle: BrokerHandle;
  try {
    handle = await openBroker({ dir: options.dir });
  } catch (error) {
    if (error instanceof Error && /live broker|owned by a live/i.test(error.message)) {
      throw new Error(
        "The approval broker is owned by a live resident. Stop it first " +
          "(`ackit-desktop stop`) or use `approve-ui --demo` for an isolated window.",
      );
    }
    throw error;
  }
  let Application: Awaited<ReturnType<typeof loadWebview>>["Application"];
  try {
    checkNodeGuiSupported();
    ({ Application } = await loadWebview());
    await ensureWebviewDataDir(options.dir);
  } catch (error) {
    await closeBroker(handle).catch(() => {});
    throw error;
  }
  const report = options.report ?? (() => {});
  try {
    const env = await describeWebviewEnvironment();
    report(
      `Approval window starting (node ${env.node}, @webviewjs/webview ${env.webview}, data ${env.dataDir}).`,
    );
  } catch (error) {
    report(
      `Approval window starting (environment unreadable: ${error instanceof Error ? error.message : error}).`,
    );
  }
  const app = new Application();
  const win = app.createBrowserWindow({
    title: "ACKit Approval",
    width: 560,
    height: 480,
    // Approvals must not sink behind other windows while the user decides.
    alwaysOnTop: true,
  });
  try {
    win.setAlwaysOnTop(true);
  } catch {
    // Compositors (notably Wayland) may ignore topmost; focus below still applies.
  }
  // Custom protocol first: registrations are fixed at webview creation time.
  // The bundled document loads over `ackit://` (preferred on Windows over
  // NavigateToString-style inline HTML); every other navigation is denied.
  win.registerProtocol(APPROVAL_PROTOCOL, createApprovalProtocolHandler());
  const view = win.createWebview({
    url: APPROVAL_URL,
    incognito: true,
    autoplay: true,
    navigationHandler: makeNavigationHandler(report),
    newWindowHandler: () => false,
  });
  view.onIpcMessage((message) => {
    void (async () => {
      const decided = await resolveIpcDecision(handle, message.body.toString("utf8"));
      if (decided) {
        lastShown = "";
        report(`Approval decided: ${decided}`);
      }
    })().catch(() => {});
  });
  // Strong refs: the root Application owns native resources, but the JS
  // wrappers need live references for methods/listeners. `win` is otherwise
  // unreferenced after setup, so retain all three handles in one reachable
  // object for the whole loop lifetime (per the WebViewJS retention guide).
  const retained = { app, win, view };
  app.run();
  // Start hidden: the first `tick()` surfaces the window only when a real
  // request is pending. Otherwise a fresh resident would open an empty
  // `No pending approval` window on every start.
  try {
    win.hide();
  } catch {
    // Best-effort; the idle render path below hides again on drain.
  }
  // OS-global hotkey for the served queue (same contract as the resident):
  // started lazily on the first real request, decided through the exact
  // broker-bound IPC path below. No window interaction is required.
  const hotkeyBinding = createHotkeyBinding({
    report,
    decide: (id) =>
      (async () => {
        await resolveIpcDecision(handle, JSON.stringify({ id, choice: "once" }));
      })(),
  });
  let lastShown = "";
  let stopped = false;
  let ticksSinceRender = 0;
  // First-commit tracking: the OS webview serves the pending custom-protocol
  // navigation from `currentHtml` at request time. Calling `reload()` before
  // that first commit aborts the pending navigation (observed: the view
  // falls back to `about:blank`, no PROTOCOL-HIT, renderer never ready).
  // So the first content update only swaps `currentHtml` and lets the pending
  // navigation serve it; later updates reload the committed document.
  let hasCommittedLoad = false;
  try {
    view.on("page-load-finished", () => {
      hasCommittedLoad = true;
      // A commit may have served a document that was already stale when the
      // matching request arrived (see verifyDisplayed): re-check what is
      // actually on screen instead of trusting the render we asked for.
      verifyDisplayed();
    });
  } catch {
    // Listener registration failed: fall back to reloading on every render
    // (pre-fix behavior) rather than never reloading (stale idle forever).
    hasCommittedLoad = true;
  }
  void waitForRendererReady(view).then((ready) => {
    if (ready) {
      report("Approval renderer ready.");
      return;
    }
    // Interim signal, not a final verdict: under contention cold init can
    // take minutes (measured ~152 s with timers starved meanwhile). Requests
    // stay pending and fail closed on their own broker expiries; if the
    // renderer arrives late, report that instead of leaving a stale failure.
    report(
      "Approval renderer not ready yet (cold init can be slow); requests stay pending and fail closed on expiry.",
    );
    void waitForRendererReady(view, 300000).then((late) => {
      if (late) report("Approval renderer ready (slow initialization).");
    });
  });
  const hideWindow = () => {
    try {
      retained.win.hide();
    } catch {
      // Hiding is presentation-only and best-effort (notably Wayland); the
      // idle document stays as the fail-closed content when refused.
    }
  };
  const render = (html: string, surface: boolean) => {
    try {
      setCurrentHtml(html);
      // Skip reload until the first document commits; the pending
      // custom-protocol navigation already serves the latest `currentHtml`.
      if (!hasCommittedLoad) {
        // Even before the first commit, an idle document must not leave a
        // visible empty window behind: hide until the first real request.
        if (!surface) hideWindow();
        return;
      }
      view.reload();
    } catch (error) {
      report(`Approval window render failed: ${error instanceof Error ? error.message : error}`);
    }
    // Surface the window only for real requests, never for the idle
    // document: centered + topmost + window focus + page focus, so the
    // focused-window hotkey (Ctrl+Alt+Enter) works without a prior click.
    // Centering runs once per new show only (never while deciding). When
    // the queue drains, hide the OS window instead of leaving
    // `No pending approval` visibly open; the next request re-surfaces it.
    // Hiding never resolves broker state (fail-closed preserved).
    if (!surface) {
      hideWindow();
      return;
    }
    // TASK-0149: center on the active monitor before showing (verified API
    // only; Wayland refusal falls back inside, never fatal).
    try {
      centerApprovalWindow(retained.win as unknown as CenterableWindow, report);
    } catch {
      // Centering is best-effort; show/focus below still apply.
    }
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
      retained.view.focus();
    } catch (error) {
      report(`Approval page focus failed: ${error instanceof Error ? error.message : error}`);
    }
    try {
      retained.win.setAlwaysOnTop(true);
    } catch {
      // Compositors (notably Wayland) may drop topmost; never fatal.
    }
  };
  const tick = async () => {
    if (stopped) return;
    let list: Awaited<ReturnType<typeof pending>>;
    try {
      list = await pending(handle);
    } catch {
      return;
    }
    const current = list[0];
    const key = current ? current.id : "";
    if (key === lastShown) {
      ticksSinceRender += 1;
      // Periodic liveness line: proves the loop is alive and shows what the
      // webview believes is loaded, even when the screen stays black.
      if (ticksSinceRender % 10 === 0) {
        try {
          report(`webview url: ${String(view.url())} (pending: ${list.length})`);
        } catch (error) {
          report(
            `webview url unreadable: ${error instanceof Error ? error.message : error} (pending: ${list.length})`,
          );
        }
      }
      return;
    }
    showHead(list);
  };
  const showHead = (list: Awaited<ReturnType<typeof pending>>) => {
    const current = list[0];
    const key = current ? current.id : "";
    lastShown = key;
    ticksSinceRender = 0;
    // Keep the OS-global hotkey bound to the visible request (or unbound
    // when the queue drains); the chord decides through the same broker
    // path as a click, so a background window never grants stale consent.
    hotkeyBinding.track(
      current ? { id: current.id, choices: [...current.choices], expires: current.expires } : null,
    );
    if (!current) {
      render(renderIdleHtml(), false);
      return;
    }
    render(
      renderApprovalDocument(
        {
          id: current.id,
          action: current.action,
          target: current.target,
          preview: current.preview,
          choices: current.choices,
          expires: current.expires,
        },
        { sound: "chime" },
      ),
      true,
    );
  };
  // Commit-time self-heal: the first navigation may commit a document that
  // was already stale when the request arrived (request filed while the
  // initial navigation was in flight). The tick's key check cannot see that
  // — it only tracks what was *asked for*. So after every commit, read back
  // what is actually displayed and re-render the live queue head on a
  // proven mismatch. Bounded (strikes) so a permanently broken renderer
  // cannot spin the loop; the broker TTL still fails everything closed.
  let verifyStrikes = 0;
  const verifyDisplayed = () => {
    try {
      view.evaluateScriptWithCallback(DOC_READBACK_SCRIPT, (error: unknown, result?: string) => {
        if (stopped) return;
        void (async () => {
          let list: Awaited<ReturnType<typeof pending>>;
          try {
            list = await pending(handle);
          } catch {
            return;
          }
          const first = list.length > 0 ? list[0] : undefined;
          const pendingId = first ? first.id : null;
          const raw = result === undefined ? (typeof error === "string" ? error : null) : result;
          let shown: string | null = null;
          if (typeof raw === "string") {
            try {
              const parsed: unknown = JSON.parse(raw);
              shown = typeof parsed === "string" ? parsed : raw;
            } catch {
              shown = raw;
            }
          }
          if (resolveDisplayedAction(shown, pendingId) !== "rerender") {
            verifyStrikes = 0;
            return;
          }
          verifyStrikes += 1;
          if (verifyStrikes === 6) {
            report(
              "Approval view keeps showing stale content; leaving it (requests stay pending and fail closed on expiry).",
            );
          }
          if (verifyStrikes > 5) return;
          showHead(list);
        })().catch(() => {});
      });
    } catch {
      // Bridge unavailable right now; the next commit retries.
    }
  };
  const timer = setInterval(() => {
    // Touch the retained window handle so it stays reachable (and valid)
    // for the whole loop; disposal surfaces here instead of silently later.
    void retained.win;
    void tick().catch(() => {});
  }, options.pollMs ?? 500);
  const stop = async () => {
    if (stopped) return;
    stopped = true;
    clearInterval(timer);
    try {
      hotkeyBinding.stop();
    } catch {
      // Owned hotkey child cleanup is best-effort.
    }
    try {
      retained.app.exit();
    } catch {
      // Native teardown is best-effort; broker sweep below is authoritative.
    }
    await closeBroker(handle);
  };
  await tick();
  return { handle, stop };
}

/**
 * Best-effort directory removal: the OS webview may keep browser
 * subprocesses (and their lockfile) alive briefly after `app.exit()`, so a
 * single `rm` can hit EBUSY. Retry briefly, then report the leftover path
 * instead of throwing (temp state is harmless; the OS reclaims it).
 */
export async function removeDirBestEffort(
  dir: string,
  report: (line: string) => void,
): Promise<void> {
  for (let attempt = 0; attempt < 6; attempt++) {
    try {
      await rm(dir, { recursive: true, force: true });
      return;
    } catch {
      await new Promise((r) => setTimeout(r, 500));
    }
  }
  report(`Demo state left at ${dir}; remove it manually (a browser process may still hold it).`);
}

/**
 * Self-contained interactive demo: temp broker dir, one sample READ FILE
 * request, real window, user's click decides. Returns the recorded choice.
 * Nothing touches live state; the temp dir is removed afterwards.
 */
export async function runWebviewDemo(options: {
  report?: (line: string) => void;
}): Promise<ApprovalChoice> {
  checkNodeGuiSupported();
  const outerReport = options.report ?? (() => {});
  const logPath = path.join(tmpdir(), `ackit-webview-demo-${Date.now().toString(36)}.log`);
  const report = (line: string) => {
    outerReport(line);
    void import("node:fs/promises").then(({ appendFile }) =>
      appendFile(logPath, `${new Date().toISOString()} ${line}\n`, "utf8").catch(() => {}),
    );
  };
  report(`Demo log (persisted for diagnosis): ${logPath}`);
  const dir = await mkdtemp(path.join(tmpdir(), "ackit-webview-demo-"));
  report(`Demo approval window opening (state: disposable, nothing live touches it).`);
  const loop = await runWebviewApprovalLoop({ dir, report });
  try {
    // Demo-only user-interaction budget (NOT a gate): cold WebView2 init on a
    // busy machine measured ~152 s with JS timers starved meanwhile, so a
    // 120 s budget can expire before the user ever sees the window. 600 s
    // gives a human time to find the window and click; closing the window or
    // expiry still resolves deny via the broker (fail-closed unchanged).
    const { result } = await requestApproval(loop.handle, {
      action: "READ FILE",
      target: "demo-fixture.txt",
      preview:
        "Demo approval.\nChoose a button in the ACKit Approval window.\nClosing the window lets this request expire to deny.",
      choices: ["deny", "once", "session", "15m", "1h", "24h"],
      expires: Date.now() + 600000,
    });
    const choice = await result;
    report(`Demo decision recorded: ${choice}`);
    return choice;
  } finally {
    await loop.stop();
    await removeDirBestEffort(dir, report);
  }
}
