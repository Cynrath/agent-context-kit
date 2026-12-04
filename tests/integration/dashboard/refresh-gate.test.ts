import { mkdtemp, rm, writeFile } from "node:fs/promises";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { serveDashboard } from "../../../src/core/dashboard/server.js";

let rootPath: string;
let handle: Awaited<ReturnType<typeof serveDashboard>> | undefined;

beforeAll(async () => {
  rootPath = await mkdtemp(path.join(tmpdir(), "ackit-dash-"));
  await writeFile(path.join(rootPath, "a.ts"), "export const a = 1;\n");
  handle = await serveDashboard({ host: "127.0.0.1", root: rootPath });
}, 30_000);

afterAll(async () => {
  await handle?.close();
  await rm(rootPath, { recursive: true, force: true });
});

function postRefresh(
  headers: Record<string, string> = {},
): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: "127.0.0.1",
        port: handle?.port,
        path: "/api/refresh",
        method: "POST",
        headers,
      },
      (res) => {
        let data = "";
        res.on("data", (chunk) => {
          data += chunk;
        });
        res.on("end", () => resolve({ status: res.statusCode ?? 0, body: data }));
      },
    );
    req.on("error", reject);
    req.end();
  });
}

function getScan(headers: Record<string, string> = {}): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: "127.0.0.1",
        port: handle?.port,
        path: "/api/scan.json",
        method: "GET",
        headers,
      },
      (res) => {
        let data = "";
        res.on("data", (chunk) => {
          data += chunk;
        });
        res.on("end", () => resolve({ status: res.statusCode ?? 0, body: data }));
      },
    );
    req.on("error", reject);
    req.end();
  });
}

describe("dashboard POST refresh host gate (audit run-1 fix 4)", () => {
  it("accepts a same-host POST refresh", async () => {
    const res = await postRefresh();
    expect(res.status).toBe(200);
    expect(JSON.parse(res.body)).toEqual({ ok: true });
  });

  it("refuses a POST refresh with a forged Host (DNS-rebinding shape)", async () => {
    const res = await postRefresh({ Host: "attacker.example" });
    expect(res.status).toBe(403);
    expect(res.body).toContain("RPT-FOREIGN-HOST-REFUSED");
  });

  it("refuses a POST refresh with a foreign Origin (form-CSRF shape)", async () => {
    const res = await postRefresh({ Origin: "https://attacker.example" });
    expect(res.status).toBe(403);
    expect(res.body).toContain("RPT-FOREIGN-HOST-REFUSED");
  });

  it("accepts a POST refresh with a matching Origin", async () => {
    const res = await postRefresh({ Origin: `http://127.0.0.1:${handle?.port}` });
    expect(res.status).toBe(200);
  });

  it("refuses a GET with a forged Host (DNS-rebinding read shape)", async () => {
    const res = await getScan({ Host: "attacker.example" });
    expect(res.status).toBe(403);
    expect(res.body).toContain("RPT-FOREIGN-HOST-REFUSED");
  });

  it("refuses a GET with a foreign Origin (cross-origin exfiltration shape)", async () => {
    const res = await getScan({ Origin: "https://attacker.example" });
    expect(res.status).toBe(403);
    expect(res.body).toContain("RPT-FOREIGN-HOST-REFUSED");
  });
});
