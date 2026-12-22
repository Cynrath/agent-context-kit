/**
 * Local Context7 selection model + section retrieval for the docs evaluation
 * (TASK-0160, area H). This is a LOCAL model of the official semantics
 * documented at https://context7.com/docs/library-owners (read 2026-12-22):
 *
 * 1. `excludeFolders` always wins over `folders`. A simple folder name
 *    (no slash, no glob chars) excludes a folder of that name at ANY depth;
 *    path patterns exclude that path (and, per upstream docs, also the same
 *    suffix at any depth — this local model matches at any depth too);
 *    glob patterns support `*` (one segment) and `**` (any depth).
 * 2. With `folders` non-empty, files outside every listed folder are
 *    excluded, EXCEPT README files in the repository root, which upstream
 *    always includes.
 * 3. `excludeFiles` entries are bare basenames (no path, no regex) and
 *    exclude matching files anywhere. Upstream's exact interaction between
 *    the root-README rule and `excludeFiles` is not documented; this model
 *    applies `excludeFiles` first and the repository config never lists a
 *    README basename, so the corner is unexercised here.
 *
 * The model is deliberately small and deterministic. Differences from the
 * official parser may exist in untested corners (see
 * tests/contract/context7-index.test.ts for the pinned examples); the local
 * score produced with it is NOT the official Context7 benchmark.
 */
import { execFileSync } from "node:child_process";
import { promises as fsp } from "node:fs";
import path from "node:path";

export interface Context7Config {
  $schema?: string;
  projectTitle?: string;
  description?: string;
  branch?: string;
  folders?: string[];
  excludeFolders?: string[];
  excludeFiles?: string[];
  includeExtensions?: string[];
  rules?: string[];
  [key: string]: unknown;
}

/** Built-in documentation extensions upstream parses (subset present here). */
export const DOC_EXTENSIONS = new Set([".md", ".mdx", ".markdown", ".rst", ".txt", ".adoc"]);

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Convert a folder glob (with `*`/`**`) to an anchored RegExp source. */
function globSource(pattern: string): string {
  let out = "";
  for (let i = 0; i < pattern.length; i++) {
    const ch = pattern[i] as string;
    if (ch === "*") {
      if (pattern[i + 1] === "*") {
        out += ".*";
        i++;
      } else {
        out += "[^/]*";
      }
    } else {
      out += escapeRegExp(ch);
    }
  }
  return out;
}

function isSimpleName(pattern: string): boolean {
  return !pattern.includes("/") && !pattern.includes("*");
}

/**
 * Does `pattern` EXCLUDE directory `dir` (repo-relative, forward slashes)?
 * Official exclusion semantics: simple names match any segment; path
 * patterns match the path itself or the same trailing path at any depth
 * ("app-sdk/v2.3" also excludes "packages/app-sdk/v2.3").
 */
export function folderPatternMatches(pattern: string, dir: string): boolean {
  if (dir === "" || dir === ".") return false;
  if (isSimpleName(pattern)) {
    return dir.split("/").includes(pattern);
  }
  const re = new RegExp(`^${globSource(pattern)}$`);
  if (re.test(dir)) return true;
  const segments = dir.split("/");
  for (let i = 1; i < segments.length; i++) {
    if (re.test(segments.slice(i).join("/"))) return true;
  }
  return false;
}

/**
 * Does `pattern` INCLUDE directory `dir`? Inclusion patterns are full paths
 * from the repository root ("Specific folder paths to include ... requires
 * full paths"), so matching is anchored: no suffix-at-any-depth behavior.
 * A literal folder includes itself and everything beneath it.
 */
export function folderIncludedByPattern(pattern: string, dir: string): boolean {
  if (dir === "" || dir === ".") return false;
  const clean = pattern.replace(/\/$/, "");
  if (clean.includes("*")) {
    const re = new RegExp(`^${globSource(clean)}($|/)`);
    return re.test(dir);
  }
  return dir === clean || dir.startsWith(`${clean}/`);
}

/** Ancestor directories of a repo-relative file path (excluding the file). */
function ancestorDirs(relPosix: string): string[] {
  const parts = relPosix.split("/").slice(0, -1);
  const dirs: string[] = [];
  for (let i = 0; i < parts.length; i++) {
    dirs.push(parts.slice(0, i + 1).join("/"));
  }
  return dirs;
}

export function isRootReadme(relPosix: string): boolean {
  return /^readme(\.[^/]+)?$/i.test(relPosix) && !relPosix.includes("/");
}

/** True when upstream would include this repo-relative file. */
export function isContext7Included(relPosix: string, config: Context7Config): boolean {
  const excludeFiles = config.excludeFiles ?? [];
  const base = path.posix.basename(relPosix);
  if (excludeFiles.includes(base)) return false;

  const dirs = ancestorDirs(relPosix);
  for (const pattern of config.excludeFolders ?? []) {
    if (dirs.some((d) => folderPatternMatches(pattern, d))) return false;
  }

  const folders = config.folders ?? [];
  if (folders.length > 0) {
    if (isRootReadme(relPosix)) return true;
    return dirs.some((d) => folders.some((folder) => folderIncludedByPattern(folder, d)));
  }
  return true;
}

export interface IndexedFile {
  relPath: string;
  absPath: string;
}

/**
 * Select indexed files. Upstream indexes the branch content of the remote
 * repository, so the local corpus mirrors that with `git ls-files` (tracked
 * files only — untracked local junk such as a stray `temp/` tree must never
 * leak in). Falls back to a filesystem walk outside a Git checkout.
 */
export async function collectIndexedFiles(
  repoRoot: string,
  config: Context7Config,
): Promise<IndexedFile[]> {
  const extraExts = new Set((config.includeExtensions ?? []).map((e) => e.toLowerCase()));
  const isDoc = (rel: string): boolean => {
    const ext = path.extname(rel).toLowerCase();
    return DOC_EXTENSIONS.has(ext) || extraExts.has(ext);
  };
  try {
    const listed = execFileSync("git", ["-C", repoRoot, "ls-files"], { encoding: "utf8" });
    const out: IndexedFile[] = [];
    for (const raw of listed.split(/\r?\n/)) {
      const rel = raw.trim();
      if (rel === "" || !isDoc(rel)) continue;
      if (isContext7Included(rel.split(path.sep).join("/"), config)) {
        out.push({ relPath: rel.split(path.sep).join("/"), absPath: path.join(repoRoot, rel) });
      }
    }
    out.sort((a, b) => a.relPath.localeCompare(b.relPath));
    return out;
  } catch {
    // Not a Git checkout (e.g. an extracted archive): walk the tree.
  }
  const skip = new Set(["node_modules", ".git", "dist", ".ackit"]);
  const out: IndexedFile[] = [];
  async function walk(dir: string): Promise<void> {
    const entries = await fsp.readdir(dir, { withFileTypes: true });
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (skip.has(entry.name)) continue;
      const abs = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        await walk(abs);
      } else if (entry.isFile()) {
        const ext = path.extname(entry.name).toLowerCase();
        if (!DOC_EXTENSIONS.has(ext) && !extraExts.has(ext)) continue;
        const rel = path.relative(repoRoot, abs).split(path.sep).join("/");
        if (isContext7Included(rel, config)) out.push({ relPath: rel, absPath: abs });
      }
    }
  }
  await walk(repoRoot);
  out.sort((a, b) => a.relPath.localeCompare(b.relPath));
  return out;
}

export interface DocSection {
  file: string;
  /** Heading path joined with " > " ("" = preamble before the first heading). */
  headingPath: string;
  title: string;
  body: string;
}

const HEADING_RE = /^(#{1,3})\s+(.*?)\s*#*\s*$/;

/** Split markdown into heading-delimited sections (fence-aware). */
export function splitSections(relPath: string, content: string): DocSection[] {
  const lines = content.split(/\r?\n/);
  const sections: DocSection[] = [];
  const stack: { level: number; text: string }[] = [];
  let title = "";
  let bodyLines: string[] = [];
  let inFence = false;
  let seenHeading = false;

  const flush = (): void => {
    const headingPath = stack.map((s) => s.text).join(" > ");
    sections.push({ file: relPath, headingPath, title, body: bodyLines.join("\n") });
    bodyLines = [];
  };

  for (const line of lines) {
    if (/^\s*(```|~~~)/.test(line)) inFence = !inFence;
    const m = inFence ? null : HEADING_RE.exec(line);
    if (m) {
      seenHeading = true;
      flush();
      const level = (m[1] as string).length;
      const text = (m[2] as string).trim();
      while (stack.length > 0 && (stack[stack.length - 1] as { level: number }).level >= level) {
        stack.pop();
      }
      stack.push({ level, text });
      title = text;
      bodyLines = [];
    } else {
      if (!seenHeading && bodyLines.length === 0 && line.trim() === "") continue;
      bodyLines.push(line);
    }
  }
  flush();
  return sections.filter((s) => s.body.trim() !== "" || s.headingPath !== "");
}

const STOPWORDS = new Set([
  "the",
  "a",
  "an",
  "and",
  "or",
  "to",
  "of",
  "in",
  "is",
  "are",
  "for",
  "with",
  "on",
  "how",
  "do",
  "does",
  "can",
  "what",
  "which",
  "when",
  "my",
  "your",
  "it",
  "its",
  "this",
  "that",
  "from",
  "into",
  "without",
  "using",
  "use",
  "used",
  "i",
]);

export function tokenize(text: string): string[] {
  const lower = text.toLowerCase();
  const tokens: string[] = [];
  for (const raw of lower.match(/[a-z0-9][a-z0-9_-]*/g) ?? []) {
    const parts = raw.split(/[-_]+/).filter(Boolean);
    for (const part of parts) {
      if (part.length >= 3 && !STOPWORDS.has(part)) tokens.push(part);
    }
    if (parts.length > 1) {
      const joined = parts.join("");
      if (joined.length >= 3 && !STOPWORDS.has(joined)) tokens.push(joined);
    }
  }
  return tokens;
}

/** Normalize text for fact matching: case, dashes, whitespace, backticks. */
export function normalizeForFact(text: string): string {
  return text.toLowerCase().replace(/[–—−]/g, "-").replace(/`/g, "").replace(/\s+/g, " ").trim();
}

export interface ScoredSection extends DocSection {
  score: number;
}

/** IDF-weighted term retrieval with heading boost (top N). */
export function retrieve(sections: DocSection[], query: string, topN: number): ScoredSection[] {
  const queryTerms = [...new Set(tokenize(query))];
  const docFreq = new Map<string, number>();
  const prepared = sections.map((s) => {
    const bodyTf = new Map<string, number>();
    for (const t of tokenize(s.body)) bodyTf.set(t, (bodyTf.get(t) ?? 0) + 1);
    const headTf = new Map<string, number>();
    for (const t of tokenize(`${s.headingPath} ${s.title}`)) {
      headTf.set(t, (headTf.get(t) ?? 0) + 1);
    }
    for (const t of new Set([...bodyTf.keys(), ...headTf.keys()])) {
      docFreq.set(t, (docFreq.get(t) ?? 0) + 1);
    }
    return { section: s, bodyTf, headTf };
  });
  const total = Math.max(1, sections.length);
  // BM25 (k1=1.2, b=0.75): saturated term frequency + document-length
  // normalization so one giant section cannot win every query by raw count.
  // Heading occurrences count triple before saturation.
  const lengths = prepared.map(({ bodyTf, headTf }) => {
    let len = 0;
    for (const [, c] of bodyTf) len += c;
    for (const [, c] of headTf) len += 3 * c;
    return len;
  });
  const avgLen = Math.max(1, lengths.reduce((a, b) => a + b, 0) / lengths.length);
  const k1 = 1.2;
  const b = 0.75;
  const scored: ScoredSection[] = prepared.map(({ section, bodyTf, headTf }, idx) => {
    let score = 0;
    const dl = lengths[idx] as number;
    for (const term of queryTerms) {
      const df = docFreq.get(term) ?? 0;
      if (df === 0) continue;
      const idf = Math.log(1 + (total - df + 0.5) / (df + 0.5));
      const tf = (bodyTf.get(term) ?? 0) + 3 * (headTf.get(term) ?? 0);
      if (tf === 0) continue;
      score += (idf * (tf * (k1 + 1))) / (tf + k1 * (1 - b + (b * dl) / avgLen));
    }
    return { ...section, score };
  });
  scored.sort(
    (a, b) =>
      b.score - a.score ||
      a.file.localeCompare(b.file) ||
      a.headingPath.localeCompare(b.headingPath),
  );
  return scored.slice(0, topN);
}

export interface EvalQuestion {
  id: string;
  category: string;
  question: string;
  critical?: boolean;
  command?: string;
  expect: { file: string; headingContains: string };
  facts: string[];
  forbidden?: string[];
}

export interface QuestionResult {
  id: string;
  category: string;
  critical: boolean;
  pass: boolean;
  inTop3: boolean;
  factsOk: boolean;
  forbiddenOk: boolean;
  missingFacts: string[];
  matchedHeading: string;
  evaluated: boolean;
  /** false only when the expected section cannot exist in the corpus at all. */
  sectionInCorpus: boolean;
}

export function evaluateQuestion(question: EvalQuestion, sections: DocSection[]): QuestionResult {
  const expectedNorm = normalizeForFact(question.expect.headingContains);
  const matches = (s: DocSection): boolean =>
    s.file === question.expect.file && normalizeForFact(s.headingPath).includes(expectedNorm);
  const sectionInCorpus = sections.some(matches);
  const top3 = retrieve(sections, question.question, 3);
  const hit = top3.find(matches);
  const inTop3 = hit !== undefined;
  let factsOk = false;
  let forbiddenOk = true;
  const missingFacts: string[] = [];
  if (hit) {
    const haystack = normalizeForFact(`${hit.headingPath}\n${hit.body}`);
    for (const fact of question.facts) {
      if (!haystack.includes(normalizeForFact(fact))) missingFacts.push(fact);
    }
    factsOk = missingFacts.length === 0;
    for (const bad of question.forbidden ?? []) {
      if (haystack.includes(normalizeForFact(bad))) forbiddenOk = false;
    }
  }
  return {
    id: question.id,
    category: question.category,
    critical: question.critical === true,
    pass: inTop3 && factsOk && forbiddenOk && sectionInCorpus,
    inTop3,
    factsOk,
    forbiddenOk,
    missingFacts,
    matchedHeading: hit ? `${hit.file} :: ${hit.headingPath}` : "",
    evaluated: true,
    sectionInCorpus,
  };
}
