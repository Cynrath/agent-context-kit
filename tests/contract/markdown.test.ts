import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { inspectMarkdown } from "../../scripts/check-markdown.mjs";

it("checks current Markdown and the complete built-in Markdown mirror", () => {
  execFileSync(process.execPath, ["scripts/check-markdown.mjs"]);
});

it("checks block boundaries, heading structure and local references outside examples", () => {
  const known = new Set(["docs/guide.md"]);
  const inspect = (text: string) => inspectMarkdown("README.md", text, known);
  expect(inspect("# A\n\n[guide](docs/guide.md)\n\n~~~md\n[x](missing)\n~~~\n")).toEqual([]);
  for (const text of ["---\na: b\n", "# A\n\n### C\n", "~~~\n", "[x](missing)\n", "no newline"]) {
    expect(inspect(text)).toHaveLength(1);
  }
});

it("loads one authoritative policy through minimal provider pointers", () => {
  for (const [file, provider] of [
    ["CLAUDE.md", "claude"],
    ["GEMINI.md", "gemini"],
    [".github/copilot-instructions.md", "copilot"],
  ] as const) {
    const pointer =
      provider === "claude"
        ? "@AGENTS.md"
        : "Read and follow AGENTS.md in the repository root before acting.";
    const expected = [
      `<!-- ackit:managed:start (${provider}) -->`,
      pointer,
      `<!-- ackit:managed:end (${provider}) -->`,
      "",
    ];
    expect(readFileSync(file, "utf8").replaceAll("\r\n", "\n")).toBe(expected.join("\n"));
  }
});
