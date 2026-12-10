import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const PANEL_DIR = path.resolve(__dirname, "../../../packages/desktop/assets/panel");

function css(): string {
  return readFileSync(path.join(PANEL_DIR, "panel.css"), "utf8");
}

describe("desktop panel density contract (TASK-0132)", () => {
  it("keeps visible keyboard focus on all interactive elements", () => {
    const text = css();
    expect(text).toContain("button:focus-visible");
    expect(text).toContain("input:focus-visible");
    expect(text).toContain("select:focus-visible");
    expect(text).toContain("outline: 3px solid var(--accent)");
    expect(text).toContain(".toast:focus-within");
  });

  it("caps content width for readability instead of ultra-wide sprawl", () => {
    const text = css();
    const match = /main\s*\{[^}]*max-width:\s*(\d+)px/.exec(text);
    expect(match).not.toBeNull();
    const width = Number(match?.[1]);
    expect(width).toBeGreaterThan(0);
    expect(width).toBeLessThanOrEqual(1200);
  });

  it("drives component colors from theme vars, not hardcoded hex", () => {
    const text = css();
    // Theme-token discipline: the light accent and status green must come
    // from var(--accent) / var(--success) so dark/system themes stay
    // consistent. Hex literals are only allowed inside :root declarations.
    const stripped = text.replace(/:root(?:\[data-theme="Dark"\])?\s*\{[^}]*\}/g, "");
    expect(stripped).not.toContain("#17685e");
    expect(stripped).not.toContain("#27925e");
    expect(text).toContain("background: var(--accent)");
    expect(text).toContain("background: var(--success)");
  });

  it("keeps the stylesheet syntactically balanced", () => {
    const text = css().replace(/\/\*[\s\S]*?\*\//g, "");
    const open = (text.match(/\{/g) ?? []).length;
    const close = (text.match(/\}/g) ?? []).length;
    expect(open).toBeGreaterThan(50);
    expect(open).toBe(close);
  });
});
