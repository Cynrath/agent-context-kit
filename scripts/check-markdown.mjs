import { execFileSync } from "node:child_process";
import { lstatSync, readFileSync, realpathSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { checkText } from "./check-text-hygiene.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const current =
  /^(?:[^/]+|\.github\/[^/]+|(?:\.agents|templates)\/skills\/.+|docs\/(?:MAINTENANCE_MODE|(?:architecture|guides|reference|concepts|security|benchmarks)\/.+)|(?:packages|extensions|examples)\/[^/]+\/README|benchmarks\/README)\.md$/i;

function linkExists(file, target, known) {
  if (/^(?:[a-z][\w+.-]*:|#|\/\/)/i.test(target)) return true;
  const raw = target.split(/[?#]/)[0];
  if (!raw) return true;
  try {
    const relative = decodeURIComponent(raw);
    const dir = relative.startsWith("/") ? "." : path.posix.dirname(file);
    const resolved = path.posix.normalize(path.posix.join(dir, relative)).replace(/\/$/, "");
    return known.has(resolved);
  } catch {
    return false;
  }
}

export function inspectMarkdown(file, text, known) {
  const issues = [];
  const report = (line, reason) => issues.push(`${file}:${line} ${reason}`);
  const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/);
  if (!text.endsWith("\n")) report(lines.length, "missing final newline");
  if (checkText(text, file).total) report(1, "control character");
  let previous = 0;
  let fence;
  let frontmatter = lines[0] === "---";
  for (const [index, line] of lines.entries()) {
    if (frontmatter) {
      if (index && /^(?:---|\.\.\.)\s*$/.test(line)) frontmatter = false;
      continue;
    }
    if (fence) {
      if (fence.end.test(line)) fence = undefined;
      continue;
    }
    const start = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    if (start) {
      fence = { line: index + 1, end: new RegExp(`^ {0,3}${start[0]}{${start.length},}\\s*$`) };
      continue;
    }
    if (/^(?:<{7} |={7}$|>{7} )/.test(line)) report(index + 1, "merge conflict marker");
    const level = /^(#{1,6})\s+/.exec(line)?.[1].length;
    if (level) {
      if (previous && level > previous + 1) report(index + 1, "skipped heading level");
      previous = level;
    }
    const prose = line.replace(/(`+).*?\1/g, "");
    for (const match of prose.matchAll(/\[[^\]]*\]\(([^\s()]+)(?:\s+"[^"]*")?\)/g)) {
      if (!linkExists(file, match[1], known)) report(index + 1, "unresolved local link");
    }
  }
  if (fence) report(fence.line, "unclosed fenced block");
  if (frontmatter) report(1, "unclosed frontmatter");
  return issues;
}

function readMarkdown(file) {
  const full = path.join(root, file);
  const local = path.relative(realpathSync(root), realpathSync(full));
  if (local.startsWith("..") || path.isAbsolute(local) || !lstatSync(full).isFile()) {
    throw new Error("unsafe Markdown path");
  }
  return readFileSync(full, "utf8");
}

function main() {
  const files = execFileSync(
    "git",
    ["ls-files", "-z", "--cached", "--others", "--exclude-standard"],
    {
      cwd: root,
      encoding: "utf8",
      maxBuffer: 16 * 1024 * 1024,
    },
  )
    .split("\0")
    .filter(Boolean);
  const known = new Set(["."]);
  for (const file of files) {
    const parts = file.split("/");
    while (parts.length) {
      known.add(parts.join("/"));
      parts.pop();
    }
  }
  const issues = [];
  const selected = files.filter((file) => current.test(file) && !file.endsWith("CHANGELOG.md"));
  for (const file of selected) {
    const text = readMarkdown(file);
    issues.push(...inspectMarkdown(file, text, known));
    if (/^(?:\.agents|templates)\/skills\//.test(file)) {
      const other = file.startsWith(".agents/")
        ? file.replace(/^\.agents\//, "templates/")
        : file.replace(/^templates\//, ".agents/");
      if (!known.has(other) || text !== readMarkdown(other)) {
        issues.push(`${file} skill mirror differs`);
      }
    }
  }
  for (const issue of issues) console.error(issue);
  console.log(`Markdown: ${selected.length} files, ${issues.length} issues`);
  if (issues.length) process.exitCode = 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
