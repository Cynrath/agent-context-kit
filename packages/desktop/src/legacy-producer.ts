/**
 * ACKit Desktop legacy approval producer.
 *
 * Bridges the local-tools `LocalCore.consent()` file protocol
 * (`<id>.request.json` → `<id>.decision.json` in the approval directory) to
 * the real Desktop broker (`./broker.js`). The resident notifier presents
 * each request in the WebView approval window (`./webview-show.js`).
 *
 * Why this bridge exists: the managed MCP profile authorizes through
 * local-tools policy, which files approval requests and waits for a decision
 * file. A test-only decision writer is not a usable producer. This module is
 * the real producer: every request is re-validated, filed as a nonce-bound
 * broker approval, presented in the approval window, and the user's decision
 * is published back exactly once. Anything invalid, expired, revoked or
 * unavailable resolves to deny — the consumer fails closed by construction.
 *
 * Publication uses direct `wx` writes (no overwrite, no transient
 * multi-link window); the reader-side single-link validation in local-tools
 * stays as defense-in-depth. No network, no live-state access.
 */

import { lstat, readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { type BrokerHandle, cancel, decide, readRequest, requestApproval } from "./broker.js";
import { APPROVAL_CHOICE_SET, type ApprovalChoice, type ApprovalShow } from "./native-approval.js";

const REQUEST = /^([a-f0-9]{48})\.request\.json$/;
// Canonical contract: the legacy bridge must accept exactly the choices the
// broker and the WebView presenter support (incl. tunnel-session
// `persistent`). A local copy here drifted once and silently skipped valid
// persistent approvals into a 60s consent timeout.
const BROKER_CHOICES: ReadonlySet<ApprovalChoice> = APPROVAL_CHOICE_SET;
const MAX_APPROVAL_MS = 600000;
const MAX_PAYLOAD_BYTES = 100000;

export type LegacyDecision = ApprovalChoice;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

type ValidLegacyRequest = {
  id: string;
  action: string;
  target: string;
  preview: string;
  choices: ApprovalChoice[];
  expires: number;
};

function validLegacyRequest(
  fileId: string,
  value: unknown,
  now: number,
): { request: ValidLegacyRequest } | { invalid: string } {
  if (!isRecord(value)) return { invalid: "shape" };
  const { id, kind, action, target, preview, choices, expires } = value;
  if (id !== fileId) return { invalid: "id-mismatch" };
  if (typeof kind !== "string" || kind.length < 1 || kind.length > 40) return { invalid: "kind" };
  if (typeof action !== "string" || action.length < 1 || action.length > 120)
    return { invalid: "action" };
  if (typeof target !== "string" || target.length > 600) return { invalid: "target" };
  if (typeof preview !== "string" || preview.length > MAX_PAYLOAD_BYTES)
    return { invalid: "preview" };
  if (
    !Array.isArray(choices) ||
    choices.length < 1 ||
    choices.length > 9 ||
    !choices.includes("deny") ||
    new Set(choices).size !== choices.length ||
    !choices.every((c) => typeof c === "string" && (BROKER_CHOICES as ReadonlySet<string>).has(c))
  ) {
    return { invalid: "choices" };
  }
  if (
    typeof expires !== "number" ||
    !Number.isSafeInteger(expires) ||
    expires <= now ||
    expires - now > MAX_APPROVAL_MS
  ) {
    return { invalid: "expiry" };
  }
  return {
    request: {
      id: fileId,
      action,
      target,
      preview,
      choices: [...(choices as ApprovalChoice[])],
      expires: expires as number,
    },
  };
}

async function decisionExists(dir: string, id: string): Promise<boolean> {
  try {
    const st = await lstat(path.join(dir, `${id}.decision.json`));
    return st.isFile() && !st.isSymbolicLink();
  } catch {
    return false;
  }
}

async function publishDecision(dir: string, id: string, choice: LegacyDecision): Promise<boolean> {
  try {
    await writeFile(path.join(dir, `${id}.decision.json`), JSON.stringify({ id, choice }), {
      flag: "wx",
      mode: 0o600,
    });
    return true;
  } catch {
    return false;
  }
}

export type LegacyProducerOptions = {
  dir: string;
  handle: BrokerHandle;
  /** Optional isolated-test presenter. Production uses the resident notifier only. */
  show?: ApprovalShow;
  report?: (message: string) => void;
  intervalMs?: number;
};

export function startLegacyProducer(options: LegacyProducerOptions): {
  stop: () => void;
  tick: () => Promise<void>;
} {
  const { dir, handle, show, report = () => {}, intervalMs = 350 } = options;
  const claimed = new Set<string>();
  const pendingIds = new Set<string>();
  const reportedInvalid = new Set<string>();
  let closed = false;
  let busy = false;

  async function service(id: string, req: ValidLegacyRequest): Promise<void> {
    let realId: string | null = null;
    try {
      const now = Date.now();
      const expires = Math.min(req.expires, now + MAX_APPROVAL_MS);
      if (expires <= now) {
        await publishDecision(dir, id, "deny");
        return;
      }
      const filed = await requestApproval(handle, {
        action: req.action,
        target: req.target,
        preview: req.preview,
        choices: req.choices,
        expires,
      });
      realId = filed.id;
      pendingIds.add(realId);
      if (closed) {
        await cancel(handle, realId).catch(() => {});
        await filed.result.catch(() => "deny");
        return;
      }
      if (show === undefined) {
        // The resident notifier alone displays and decides the broker request.
        // Its nonce-validated result is the only source of positive consent.
        // Any validated choice (once/session/timed/ask/always/block) is carried
        // verbatim; only deny, expiry, revocation or an unavailable/closed
        // broker denies.
        const decision = await filed.result;
        const choice: LegacyDecision = (req.choices as string[]).includes(decision)
          ? decision
          : "deny";
        await publishDecision(dir, id, !closed ? choice : "deny");
        return;
      }
      // Unused: the producer drives the decision below and never waits on the
      // broker result loop; silence it so an unobserved rejection cannot fire.
      filed.result.then(
        () => {},
        () => {},
      );
      const stored = await readRequest(handle, realId);
      if (!stored) throw new Error("Broker request vanished");
      if (closed) return;
      const native = await show(
        {
          id: realId,
          kind: "operation",
          action: req.action,
          target: req.target,
          preview: req.preview,
          choices: req.choices,
          expires,
        },
        {},
      ).result;
      // Carry the validated native choice verbatim: persistent answers
      // (ask/always/block) and read-grant answers (session/15m/1h/24h) must
      // reach the consent reader so policy can store the exact rule/grant.
      // Anything not offered, or a rejected decide() (unknown
      // request, nonce mismatch, expiry, revoked choice, closed broker),
      // fails closed to deny.
      const choice: LegacyDecision = (req.choices as string[]).includes(native) ? native : "deny";
      // Fail closed: only a broker-validated decision may publish `choice`.
      // A rejected `decide()` (unknown request, nonce mismatch, expiry,
      // revoked choice, closed broker) must deny, never publish the
      // unvalidated choice the native window returned.
      let authorized = false;
      try {
        if (closed) throw new Error("Approval session closed");
        await decide(handle, realId, stored.nonce, choice);
        authorized = true;
      } catch {
        authorized = false;
      }
      await publishDecision(dir, id, authorized && !closed ? choice : "deny");
    } catch {
      await publishDecision(dir, id, "deny");
    } finally {
      if (realId) {
        pendingIds.delete(realId);
        await cancel(handle, realId).catch(() => {});
      }
    }
  }

  async function tick(): Promise<void> {
    if (closed || busy) return;
    busy = true;
    try {
      let names: string[];
      try {
        names = await readdir(dir);
      } catch {
        return;
      }
      const live = new Set<string>();
      for (const name of names) {
        const m = REQUEST.exec(name);
        if (!m?.[1]) continue;
        live.add(m[1]);
      }
      for (const id of claimed) {
        if (!live.has(id) || (await decisionExists(dir, id))) claimed.delete(id);
      }
      for (const id of [...reportedInvalid]) {
        if (!live.has(id)) reportedInvalid.delete(id);
      }
      for (const name of names) {
        const m = REQUEST.exec(name);
        if (!m?.[1] || claimed.has(m[1])) continue;
        const id = m[1];
        let raw: unknown;
        try {
          const file = path.join(dir, name);
          const st = await lstat(file);
          if (!st.isFile() || st.isSymbolicLink() || st.size > MAX_PAYLOAD_BYTES + 1024) continue;
          raw = JSON.parse(await readFile(file, "utf8"));
        } catch {
          continue;
        }
        const parsed = validLegacyRequest(id, raw, Date.now());
        if ("invalid" in parsed) {
          // Fail-closed skip with a safe redacted diagnostic: id + reason
          // code only, never target/preview/content. Reported once per file
          // so a stuck invalid request cannot spam the panel log.
          if (!reportedInvalid.has(id)) {
            reportedInvalid.add(id);
            report(`Ignoring invalid approval request ${id}: ${parsed.invalid}`);
          }
          continue;
        }
        if (await decisionExists(dir, id)) continue;
        claimed.add(id);
        reportedInvalid.delete(id);
        void service(id, parsed.request).finally(() => {
          if (closed) claimed.delete(id);
        });
      }
    } catch (error) {
      report(error instanceof Error ? error.message : "Legacy producer failed");
    } finally {
      busy = false;
    }
  }

  const timer = setInterval(() => void tick(), intervalMs);
  timer.unref();
  return {
    stop() {
      closed = true;
      clearInterval(timer);
      for (const id of pendingIds) void cancel(handle, id).catch(() => {});
      claimed.clear();
      reportedInvalid.clear();
    },
    tick,
  };
}
