import { describe, expect, it } from "vitest";
import { isInternalStatusDiagnostic } from "../../../packages/desktop/src/lifecycle.js";

describe("internal status diagnostics filter (TASK-0148)", () => {
  it("flags WebView navigation diagnostics as log-only", () => {
    expect(isInternalStatusDiagnostic("nav allow: http://ackit.localhost/approval")).toBe(true);
    expect(isInternalStatusDiagnostic("nav deny: https://example.com/")).toBe(true);
    expect(isInternalStatusDiagnostic("  NAV ALLOW: ackit://localhost/approval")).toBe(true);
    expect(
      isInternalStatusDiagnostic("webview url: http://ackit.localhost/approval (pending: 0)"),
    ).toBe(true);
    expect(
      isInternalStatusDiagnostic("Approval renderer not ready yet (cold init can be slow)"),
    ).toBe(true);
    expect(isInternalStatusDiagnostic("Approval window render failed: boom")).toBe(true);
  });

  it("keeps genuine user-facing status messages", () => {
    expect(isInternalStatusDiagnostic("Tunnel started")).toBe(false);
    expect(isInternalStatusDiagnostic("Tunnel stopped (1)")).toBe(false);
    expect(isInternalStatusDiagnostic("Tunnel failed")).toBe(false);
    expect(isInternalStatusDiagnostic("Product update staged: slot-1")).toBe(false);
    expect(isInternalStatusDiagnostic("")).toBe(false);
  });
});
