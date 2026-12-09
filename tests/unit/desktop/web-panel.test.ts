import { request } from "node:http";
import { describe, expect, it } from "vitest";
import { createWebPanel, PanelFault } from "../../../packages/desktop/src/web-panel.js";

describe("ACKit Desktop loopback management boundary", () => {
  it("requires the exact local host, origin and a single-use bootstrap ticket", async () => {
    const mutations: unknown[] = [];
    const panel = await createWebPanel({
      snapshot: async () => ({ running: true }),
      action: async (input) => {
        if (input["op"] !== "settings") throw new PanelFault("Unknown local action");
        mutations.push(input);
        return { ok: true };
      },
      report: () => {},
    });
    try {
      const launch = new URL(panel.issueUrl("settings"));
      expect(launch.hostname).toBe("127.0.0.1");
      const ticket = launch.hash.slice(1).split(":")[0];
      const unauthenticated = await fetch(`${panel.origin}/api/state`);
      expect(unauthenticated.status).toBe(401);
      const forgedHost = await new Promise<number>((resolve, reject) => {
        const req = request(
          `${panel.origin}/api/state`,
          {
            headers: { Host: "foreign.invalid" },
          },
          (res) => {
            res.resume();
            resolve(res.statusCode ?? 0);
          },
        );
        req.on("error", reject);
        req.end();
      });
      expect(forgedHost).toBe(403);
      const bootstrap = (origin: string) =>
        fetch(`${panel.origin}/api/session`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Origin: origin },
          body: JSON.stringify({ ticket }),
        });
      expect((await bootstrap("https://foreign.invalid")).status).toBe(403);
      const authenticated = await bootstrap(panel.origin);
      expect(authenticated.status).toBe(200);
      const session = ((await authenticated.json()) as { session: string }).session;
      expect((await bootstrap(panel.origin)).status).toBe(401);
      const auth = { Authorization: `Bearer ${session}` };
      const state = await fetch(`${panel.origin}/api/state`, { headers: auth });
      expect(state.status).toBe(200);
      expect(await state.json()).toEqual({ running: true });
      const submit = (origin: string, op: string) =>
        fetch(`${panel.origin}/api/action`, {
          method: "POST",
          headers: { ...auth, Origin: origin, "Content-Type": "application/json" },
          body: JSON.stringify({ op }),
        });
      expect((await submit("https://foreign.invalid", "settings")).status).toBe(403);
      expect((await submit(panel.origin, "command")).status).toBe(400);
      expect(mutations).toEqual([]);
      expect((await submit(panel.origin, "settings")).status).toBe(200);
      expect(mutations).toEqual([{ op: "settings" }]);
      const home = await fetch(panel.origin);
      expect(home.status).toBe(200);
      expect(home.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
      expect(home.headers.get("cache-control")).toBe("no-store");
      expect(home.headers.get("access-control-allow-origin")).toBeNull();
    } finally {
      await panel.close();
    }
  });
});
