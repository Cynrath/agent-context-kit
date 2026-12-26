import { readFileSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import vm from "node:vm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  CREDENTIAL_CHALLENGE_TTL_MS,
  CREDENTIAL_DELETE_ACTION,
  CREDENTIAL_VAULT_NAME,
  type CredentialDeleteChallenge,
  checkCredentialDeleteChallenge,
  credentialDeletePhrase,
  issueCredentialDeleteChallenge,
  normalizeCredentialPhrase,
  takeCredentialDeleteChallenge,
} from "../../../packages/desktop/src/lifecycle.js";
import { sealedIdentity } from "../../../packages/desktop/src/vault.js";

const PANEL_DIR = path.resolve(__dirname, "../../../packages/desktop/assets/panel");

function readPanel(file: string): string {
  return readFileSync(path.join(PANEL_DIR, file), "utf8");
}

/** Minimal fake element for the credential-modal open/close/disabled paths. */
class FakeEl {
  children: FakeEl[] = [];
  dataset: Record<string, string> = {};
  listeners: Record<string, Array<(...a: unknown[]) => void>> = {};
  textContent = "";
  value = "";
  hidden = false;
  disabled = false;
  attributes: Record<string, string> = {};
  parent: FakeEl | null = null;
  tag: string;
  classList = { toggle: () => {}, add: () => {}, remove: () => {}, contains: () => false };

  constructor(tag = "div") {
    this.tag = tag;
  }

  addEventListener(type: string, fn: (...a: unknown[]) => void): void {
    let list = this.listeners[type];
    if (!list) {
      list = [];
      this.listeners[type] = list;
    }
    list.push(fn);
  }

  setAttribute(k: string, v: string): void {
    this.attributes[k] = v;
  }

  append(...nodes: FakeEl[]): void {
    for (const n of nodes) {
      n.parent = this;
      this.children.push(n);
    }
  }

  replaceChildren(...nodes: FakeEl[]): void {
    for (const c of this.children) c.parent = null;
    this.children = [];
    this.append(...nodes);
  }

  focus(): void {}
  click(): void {
    for (const fn of this.listeners["click"] ?? []) fn();
  }
  fire(type: string, event: unknown): void {
    for (const fn of this.listeners[type] ?? []) fn(event);
  }
}

function loadModalSandbox(): {
  modal: {
    open: (c: unknown) => void;
    close: () => void;
    sync: () => void;
    norm: (v: unknown) => string;
    expected: () => string;
    isOpen: () => boolean;
    isConfirmEnabled: () => boolean;
  };
  byId: Map<string, FakeEl>;
} {
  const source = readPanel("panel.js");
  const byId = new Map<string, FakeEl>();
  const getOrCreate = (id: string): FakeEl => {
    let el = byId.get(id);
    if (!el) {
      el = new FakeEl("div");
      byId.set(id, el);
    }
    return el;
  };
  // Pre-create ids referenced during modal wiring + challenge flow.
  for (const id of [
    "toast-region",
    "page-settings",
    "page-workspaces",
    "page-permissions",
    "page-approvals",
    "page-audit",
    "page-preferences",
    "page-title",
    "loading",
    "content",
    "broker-state",
    "broker-detail",
    "transport-state",
    "connection-pill",
    "pending-count",
    "transport-message",
    "start",
    "stop",
    "restart",
    "quit",
    "update",
    "connect",
    "disconnect",
    "forget",
    "forget-modal-backdrop",
    "forget-modal",
    "forget-title",
    "forget-expected",
    "forget-confirm-input",
    "forget-confirm",
    "forget-cancel",
    "forget-error",
    "profile",
    "tunnel-root",
    "tunnel-cwd",
    "runtime-credential",
    "remember",
    "enable-write",
    "enable-search",
    "browse-tunnel",
    "browse-workspace",
    "credential-state",
    "workspace-list",
    "workspace-path",
    "add-workspace",
    "recent-paths",
    "unknown",
    "external",
    "categories",
    "rule-list",
    "new-pattern",
    "new-decision",
    "add-rule",
    "approval-list",
    "audit-log",
    "language",
    "theme",
    "approvalSound",
    "sound-url",
    "import-sound",
    "autostart",
    "auto-update",
    "pu-channel",
    "pu-branch",
    "pu-branch-row",
    "pu-interval",
    "pu-autorestart",
    "pu-apply",
    "pu-rollback",
    "pu-status",
    "system-info",
    "version",
    "refresh",
  ]) {
    getOrCreate(id);
  }
  const region = byId.get("toast-region");
  if (region) region.hidden = false;
  const sandbox: Record<string, unknown> = {
    document: {
      getElementById: (id: string) => getOrCreate(id),
      createElement: (tag: string) => new FakeEl(tag),
      querySelectorAll: () => [],
      addEventListener: () => {},
    },
    window: { confirm: () => true },
    sessionStorage: { getItem: () => null, setItem: () => {} },
    location: { hash: "" },
    history: { replaceState: () => {} },
    fetch: () => Promise.reject(new Error("no network in unit test")),
    setTimeout: ((_fn: () => void) => 0) as unknown as typeof setTimeout,
    clearTimeout: (() => {}) as unknown as typeof clearTimeout,
    setInterval: (() => 0) as unknown as typeof setInterval,
    clearInterval: (() => {}) as unknown as typeof clearInterval,
    crypto: { randomUUID: () => "test-uuid" },
  };
  sandbox["globalThis"] = sandbox;
  const ctx = vm.createContext(sandbox);
  vm.runInContext(source, ctx, { filename: "panel.js" });
  const modal = (sandbox as Record<string, unknown>)["__ackitCredentialModal"] as {
    open: (c: unknown) => void;
    close: () => void;
    sync: () => void;
    norm: (v: unknown) => string;
    expected: () => string;
    isOpen: () => boolean;
    isConfirmEnabled: () => boolean;
  };
  if (!modal) throw new Error("credential modal test hook missing");
  return { modal, byId };
}

function freshChallenge(overrides: Partial<CredentialDeleteChallenge> = {}): {
  store: Map<string, CredentialDeleteChallenge>;
  challenge: CredentialDeleteChallenge;
} {
  const store = new Map<string, CredentialDeleteChallenge>();
  const challenge = issueCredentialDeleteChallenge(
    store,
    {
      language: "en",
      expected: credentialDeletePhrase("en"),
      vaultIdentity: "100:1:1",
      sessionPid: 1234,
      sessionStartedAt: "2026-12-01T00:00:00.000Z",
    },
    1000000,
  );
  Object.assign(challenge, overrides);
  store.set(challenge.id, challenge);
  return { store, challenge };
}

describe("Phase-2 guarded credential delete (disposable vault only)", () => {
  let dir = "";

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "ackit-cred-"));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });

  it("uses typed locale phrases from the same catalog (NFC exact match)", () => {
    expect(credentialDeletePhrase("tr")).toBe("ANAHTARI SİL");
    expect(credentialDeletePhrase("en")).toBe("DELETE KEY");
    expect(credentialDeletePhrase("de")).toBe("SCHLÜSSEL LÖSCHEN");
    // Unicode-normalized: composed vs decomposed compare equal after NFC.
    expect(normalizeCredentialPhrase("SCHLÜSSEL LÖSCHEN")).toBe(
      normalizeCredentialPhrase("SCHLU\u0308SSEL LO\u0308SCHEN"),
    );
    // Exact match: case/whitespace differences reject.
    expect(normalizeCredentialPhrase("delete key")).not.toBe(
      normalizeCredentialPhrase("DELETE KEY"),
    );
    expect(normalizeCredentialPhrase("DELETE KEY ")).not.toBe(
      normalizeCredentialPhrase("DELETE KEY"),
    );
    expect(normalizeCredentialPhrase(undefined)).toBe("");
  });

  it("issues short-lived single-use challenges (replay + expiry rejected)", () => {
    expect(CREDENTIAL_DELETE_ACTION).toBe("forget-credential");
    expect(CREDENTIAL_VAULT_NAME).toBe("tunnel-credential");
    expect(CREDENTIAL_CHALLENGE_TTL_MS).toBeLessThanOrEqual(300000);
    const store = new Map<string, CredentialDeleteChallenge>();
    const challenge = issueCredentialDeleteChallenge(
      store,
      {
        language: "en",
        expected: credentialDeletePhrase("en"),
        vaultIdentity: "1:2:3",
        sessionPid: 1,
        sessionStartedAt: "s",
      },
      1000000,
    );
    expect(challenge.expiresAt).toBe(1000000 + CREDENTIAL_CHALLENGE_TTL_MS);
    expect(challenge.action).toBe("forget-credential");
    expect(challenge.vault).toBe("tunnel-credential");
    // First take succeeds (single-use consume).
    const taken = takeCredentialDeleteChallenge(store, challenge.id, 1000001);
    expect(taken.id).toBe(challenge.id);
    // Replay of the same id rejects.
    expect(() => takeCredentialDeleteChallenge(store, challenge.id, 1000002)).toThrow(
      /Invalid or expired/,
    );
    // Malformed ids reject without touching the store contents.
    expect(() => takeCredentialDeleteChallenge(store, "not-a-challenge", 1000002)).toThrow(
      /Invalid or expired/,
    );
    // Expired challenges reject and are consumed (no replay window).
    const store2 = new Map<string, CredentialDeleteChallenge>();
    const expiring = issueCredentialDeleteChallenge(
      store2,
      {
        language: "tr",
        expected: credentialDeletePhrase("tr"),
        vaultIdentity: "v",
        sessionPid: null,
        sessionStartedAt: null,
      },
      2000000,
    );
    expect(() =>
      takeCredentialDeleteChallenge(store2, expiring.id, 2000000 + CREDENTIAL_CHALLENGE_TTL_MS),
    ).toThrow(/expired/i);
    expect(() =>
      takeCredentialDeleteChallenge(store2, expiring.id, 2000000 + CREDENTIAL_CHALLENGE_TTL_MS + 1),
    ).toThrow(/Invalid or expired/);
  });

  it("rejects wrong-action challenges (no cross-action reuse)", () => {
    const { challenge } = freshChallenge({ action: "clear-logs" });
    expect(() =>
      checkCredentialDeleteChallenge(challenge, {
        confirmation: credentialDeletePhrase("en"),
        sessionPid: 1234,
        sessionStartedAt: "2026-12-01T00:00:00.000Z",
        processPid: challenge.processPid,
        vaultIdentity: "100:1:1",
        tunnelActive: false,
      }),
    ).toThrow(/not valid for this action/);
  });

  it("rejects wrong-lang confirmations (exact expected phrase only)", () => {
    const { challenge } = freshChallenge({
      language: "en",
      expected: credentialDeletePhrase("en"),
    });
    // TR phrase against an EN challenge must not match.
    expect(() =>
      checkCredentialDeleteChallenge(challenge, {
        confirmation: credentialDeletePhrase("tr"),
        sessionPid: 1234,
        sessionStartedAt: "2026-12-01T00:00:00.000Z",
        processPid: challenge.processPid,
        vaultIdentity: "100:1:1",
        tunnelActive: false,
      }),
    ).toThrow(/does not match/);
    // Empty confirmation rejects.
    expect(() =>
      checkCredentialDeleteChallenge(challenge, {
        confirmation: "",
        sessionPid: 1234,
        sessionStartedAt: "2026-12-01T00:00:00.000Z",
        processPid: challenge.processPid,
        vaultIdentity: "100:1:1",
        tunnelActive: false,
      }),
    ).toThrow(/does not match/);
    // Exact NFC match (incl. decomposed input) accepts.
    expect(() =>
      checkCredentialDeleteChallenge(
        { ...challenge, language: "de", expected: credentialDeletePhrase("de") },
        {
          confirmation: "SCHLU\u0308SSEL LO\u0308SCHEN",
          sessionPid: 1234,
          sessionStartedAt: "2026-12-01T00:00:00.000Z",
          processPid: challenge.processPid,
          vaultIdentity: "100:1:1",
          tunnelActive: false,
        },
      ),
    ).not.toThrow();
  });

  it("rejects stale vault identity (externally changed credential)", () => {
    const { challenge } = freshChallenge();
    expect(() =>
      checkCredentialDeleteChallenge(challenge, {
        confirmation: credentialDeletePhrase("en"),
        sessionPid: 1234,
        sessionStartedAt: "2026-12-01T00:00:00.000Z",
        processPid: challenge.processPid,
        vaultIdentity: "999:9:9",
        tunnelActive: false,
      }),
    ).toThrow(/changed/);
    expect(() =>
      checkCredentialDeleteChallenge(challenge, {
        confirmation: credentialDeletePhrase("en"),
        sessionPid: 1234,
        sessionStartedAt: "2026-12-01T00:00:00.000Z",
        processPid: challenge.processPid,
        vaultIdentity: null,
        tunnelActive: false,
      }),
    ).toThrow(/changed/);
  });

  it("rejects stale session/process and active tunnels", () => {
    const { challenge } = freshChallenge();
    expect(() =>
      checkCredentialDeleteChallenge(challenge, {
        confirmation: credentialDeletePhrase("en"),
        sessionPid: 9999,
        sessionStartedAt: "2026-12-01T00:00:00.000Z",
        processPid: challenge.processPid,
        vaultIdentity: "100:1:1",
        tunnelActive: false,
      }),
    ).toThrow(/Session changed/);
    expect(() =>
      checkCredentialDeleteChallenge(challenge, {
        confirmation: credentialDeletePhrase("en"),
        sessionPid: 1234,
        sessionStartedAt: "2026-12-01T00:00:00.000Z",
        processPid: (challenge.processPid + 1) as number,
        vaultIdentity: "100:1:1",
        tunnelActive: false,
      }),
    ).toThrow(/expired|new one/);
    expect(() =>
      checkCredentialDeleteChallenge(challenge, {
        confirmation: credentialDeletePhrase("en"),
        sessionPid: 1234,
        sessionStartedAt: "2026-12-01T00:00:00.000Z",
        processPid: challenge.processPid,
        vaultIdentity: "100:1:1",
        tunnelActive: true,
      }),
    ).toThrow(/Disconnect the tunnel/);
  });

  it("never echoes token material in rejection messages", () => {
    const { challenge } = freshChallenge();
    const secret = "SUPER-SECRET-CHALLENGE-MATERIAL";
    const tampered = { ...challenge, id: secret, expected: secret };
    const messages: string[] = [];
    for (const fn of [
      () => takeCredentialDeleteChallenge(new Map(), secret, Date.now()),
      () =>
        checkCredentialDeleteChallenge(tampered, {
          confirmation: "wrong",
          sessionPid: 1234,
          sessionStartedAt: "2026-12-01T00:00:00.000Z",
          processPid: tampered.processPid,
          vaultIdentity: "100:1:1",
          tunnelActive: false,
        }),
    ]) {
      try {
        fn();
      } catch (error) {
        messages.push(error instanceof Error ? error.message : String(error));
      }
    }
    expect(messages.length).toBe(2);
    for (const message of messages) {
      expect(message).not.toContain(secret);
    }
  });

  it("binds disposable vault files by identity without decrypting (no live credential)", async () => {
    // Missing file → null identity; invalid names reject; never touches the
    // real user credential (isolated tmp dir only).
    expect(await sealedIdentity("tunnel-credential", process.env, dir)).toBeNull();
    await expect(sealedIdentity("../escape", process.env, dir)).rejects.toThrow();
    // A disposable stand-in file yields a stable identity string.
    await writeFile(path.join(dir, "tunnel-credential.dpapi"), Buffer.from("fixture-bytes"));
    const first = await sealedIdentity("tunnel-credential", process.env, dir);
    expect(typeof first).toBe("string");
    expect(await sealedIdentity("tunnel-credential", process.env, dir)).toBe(first);
  });

  it("panel modal opens/closes and keeps delete disabled until exact match (live UI only)", () => {
    const html = readPanel("index.html");
    expect(html).toContain('id="forget-modal-backdrop"');
    expect(html).toContain('role="dialog"');
    expect(html).toContain('id="forget-confirm-input"');
    expect(html).toContain('id="forget-confirm"');
    expect(html).toContain("Yalnızca bu cihazdaki Windows kasasındaki kayıt silinir.");
    expect(html).toContain("Uzak tarafta hiçbir şey iptal edilmez.");
    const css = readPanel("panel.css");
    expect(css).toContain(".modal-backdrop");
    expect(css).toContain("#forget-modal");
    const js = readPanel("panel.js");
    expect(js).toContain("forget-credential-challenge");
    expect(js).not.toContain('window.confirm(T("Kayıtlı bağlantı anahtarı silinsin mi?")');

    const { modal, byId } = loadModalSandbox();
    const input = byId.get("forget-confirm-input");
    const confirm = byId.get("forget-confirm");
    const backdrop = byId.get("forget-modal-backdrop");
    if (!input || !confirm || !backdrop) throw new Error("modal fixture incomplete");
    backdrop.hidden = true;
    modal.open({ challengeId: "a".repeat(64), phrase: "DELETE KEY", language: "en" });
    expect(modal.isOpen()).toBe(true);
    expect(byId.get("forget-expected")?.textContent).toBe("DELETE KEY");
    // Disabled until exact NFC match.
    input.value = "delete key";
    modal.sync();
    expect(modal.isConfirmEnabled()).toBe(false);
    input.value = "DELETE KEY ";
    modal.sync();
    expect(modal.isConfirmEnabled()).toBe(false);
    input.value = "DELETE KEY";
    modal.sync();
    expect(modal.isConfirmEnabled()).toBe(true);
    // Backdrop/Enter/Esc cancel paths close without side effects.
    backdrop.hidden = false;
    modal.close();
    expect(modal.isOpen()).toBe(false);
    expect(input.value).toBe("");
  });

  it("panel delete flow verifies success before toast and never logs tokens", () => {
    const js = readPanel("panel.js");
    // Success verified via follow-up state before the success toast.
    expect(js).toContain("next?.credentialStored");
    // Tokens never logged: no console/token logging in the delete flow.
    expect(js).not.toMatch(/console\.(log|info|debug|warn|error).*challenge/i);
    expect(js).not.toMatch(/console\.(log|info|debug|warn|error).*confirmation/i);
    // Server never includes token material in errors/snapshots.
    const lifecycle = readFileSync(
      path.resolve(__dirname, "../../../packages/desktop/src/lifecycle.ts"),
      "utf8",
    );
    const deleteBlock = lifecycle.slice(
      lifecycle.indexOf("Phase-2 guarded credential delete"),
      lifecycle.indexOf("Standalone pending-request count"),
    );
    expect(deleteBlock).toContain("Never logs the challenge id");
    expect(deleteBlock).not.toMatch(/report\(.*challenge/i);
    expect(deleteBlock).not.toMatch(/tell\(.*challenge/i);
  });
});
