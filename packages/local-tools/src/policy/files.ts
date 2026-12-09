/**
 * ACKit local-tools file/search policy operations.
 *
 * Ported from reviewed `chatgpt-local-mcp` `mcp/src/policy/files.ts`
 * (MIT, Eduard Ruzga and Desktop Commander Contributors).
 *
 * Deliberate differences: provider-neutral approval wording (no tunnel/OpenAI
 * references), `ACKIT_LOCAL_*` env names with legacy fallback handled in
 * core, ACKit document staging uses `.ackit-stage-*` prefix.
 */
import fs from "node:fs/promises";
import path from "node:path";
import {
  type Args,
  denied,
  equal,
  hash,
  integer,
  invalid,
  isObject,
  keys,
  type LocalCore,
  localFlag,
  MAX_TEXT,
  PolicyFault,
  rel,
  sensitivePattern,
  statMaybe,
  string,
} from "./core.js";

const DOCUMENT_TYPES = new Set([".xlsx", ".docx", ".pdf"]);
const ext = (p: string): string => path.extname(p).toLowerCase();

export function handlesFilePolicy(request: Args): boolean {
  return (
    request["op"] === "authorize-read" ||
    request["op"] === "file-operation" ||
    request["op"] === "authorize-document" ||
    request["op"] === "recheck-document" ||
    request["op"] === "audit-document" ||
    (request["op"] === "legacy" &&
      ["list_directory", "read_text_file", "write_text_file"].includes(String(request["name"])))
  );
}

export async function filePolicy(core: LocalCore, request: Args): Promise<unknown> {
  if (!isObject(request["arguments"] as unknown)) invalid();
  const a = request["arguments"] as Args;
  const name = String(request["name"]);
  if (request["op"] === "authorize-read") {
    if (!["read_file", "read_multiple_files", "get_file_info"].includes(name)) denied();
    const values = name === "read_multiple_files" ? a["paths"] : [a["path"]];
    if (!Array.isArray(values) || values.length < 1 || values.length > 16) return invalid();
    const checked = (): Promise<string[]> =>
      Promise.all(values.map((v) => core.approvedPath(v, name === "get_file_info")));
    const paths = await checked();
    const preview = `Read-only operation: ${name}\n${paths.join("\n")}`;
    if (preview.length > 2800) invalid();
    // TASK-0149 canonical read: single authorize against the concrete
    // first path (READ FILE, or LIST DIRECTORY for a directory
    // get_file_info) so the shared session-grant store matches. The batch
    // preview lists every path; `once` covers this single batch request,
    // while a session/timed grant covers future calls via the store. All
    // paths stay digest/identity-bound below — no widening.
    const fullPreview = `${preview}\nReturned data stays in the local managed profile.`;
    const first = paths[0] as string;
    let firstIsDir = false;
    try {
      firstIsDir = (await fs.stat(first)).isDirectory();
    } catch {
      firstIsDir = false;
    }
    await core.authorize(firstIsDir ? "LIST DIRECTORY" : "READ FILE", first, fullPreview);
    const again = await checked();
    if (again.some((p, i) => !equal(p, paths[i] ?? ""))) denied();
    // When the batch mixed files and the representative was a file, a
    // directory entry would have taken the wrong branch: re-check every
    // path is a file unless this was a single directory get_file_info.
    if (name !== "get_file_info" || !firstIsDir) {
      for (const p of again) {
        try {
          if ((await fs.stat(p)).isDirectory()) denied();
        } catch (e) {
          if (e instanceof PolicyFault) throw e;
          // Missing file surfaces at read time; identity already bound.
        }
      }
    }
    return again;
  }
  if (request["op"] === "legacy") {
    if (name === "list_directory") {
      keys(a, ["path", "offset", "limit"]);
      const offset = integer(a["offset"] ?? 0, 0, Number.MAX_SAFE_INTEGER);
      const limit = integer(a["limit"] ?? 1000, 1, 5000);
      const target = await core.safePath(a["path"] ?? ".", { allowRoot: true });
      let isDir = false;
      try {
        isDir = (await fs.stat(target)).isDirectory();
      } catch {
        isDir = false;
      }
      if (!isDir) invalid();
      await core.authorize(
        "LIST DIRECTORY",
        target,
        `List visible directory entries. Offset: ${offset}; page size: ${limit}.\nNo file contents are read. Additional pages are available; no total entry cap.`,
      );
      const rechecked = await core.safePath(a["path"] ?? ".", { allowRoot: true });
      let reDir = false;
      try {
        reDir = (await fs.stat(rechecked)).isDirectory();
      } catch {
        reDir = false;
      }
      if (!equal(rechecked, target) || !reDir) denied();
      const entries: Array<{ name: string; type: string }> = [];
      let total = 0;
      let used = 0;
      let full = false;
      const items = (await fs.readdir(target)).sort((x, y) => {
        const al = x.toLowerCase();
        const bl = y.toLowerCase();
        if (al < bl) return -1;
        if (al > bl) return 1;
        if (x < y) return -1;
        return x > y ? 1 : 0;
      });
      for (const item of items) {
        try {
          const p = await core.safePath(rel(core.root, path.join(target, item)));
          const st = await fs.lstat(p);
          if (st.isSymbolicLink() || (!st.isFile() && !st.isDirectory())) continue;
          const row = { name: item, type: st.isDirectory() ? "directory" : "file" };
          const idx = total++;
          if (idx < offset || full) continue;
          const raw = JSON.stringify(row);
          // Conservative worst-case UTF-16 JSON escaping budget: each unit
          // at/above U+007F counts as a 6-char escape (no control literals).
          let cost = raw.length + 2;
          for (let u = 0; u < raw.length; u++) {
            if ((raw.charCodeAt(u) as number) >= 0x7f) cost += 5;
          }
          if (entries.length >= limit || used + cost > 512 * 1024) {
            full = true;
            continue;
          }
          entries.push(row);
          used += cost;
        } catch (e) {
          if (e instanceof PolicyFault || (e as NodeJS.ErrnoException).code) continue;
          throw e;
        }
      }
      const next_offset = offset + entries.length < total ? offset + entries.length : null;
      await core.audit(
        "LIST DIRECTORY",
        rel(core.root, target),
        "success",
        `entries=${entries.length} total=${total} offset=${offset}`,
      );
      return { entries, total, offset, next_offset, has_more: next_offset !== null };
    }
    if (name === "read_text_file") {
      keys(a, ["path"], ["path"]);
      const target = await core.safePath(a["path"]);
      // Size preview must not read file content before approval: use stat
      // only, so no bytes are observable pre-consent.
      let size = 0;
      try {
        size = (await fs.stat(target)).size;
      } catch {
        size = 0;
      }
      await core.authorize(
        "READ FILE",
        target,
        `Read up to 100 KB UTF-8 text. Current size: ${size} bytes.\nThe contents stay in the local managed profile.`,
      );
      const checked = await core.safePath(a["path"]);
      if (!equal(target, checked)) denied();
      const result = await core.readText(checked);
      await core.audit(
        "READ FILE",
        rel(core.root, target),
        "success",
        `characters=${result.length}`,
      );
      return result;
    }
    if (name === "write_text_file") {
      keys(a, ["path", "content", "expected_sha256"], ["path", "content", "expected_sha256"]);
      await core.safePath(a["path"], { textWrite: true });
      return core.writeText(a["path"], a["content"], a["expected_sha256"]);
    }
    return denied();
  }
  const target = (v: unknown, write = false, allowRoot = false): Promise<string> =>
    core.safePath(v, { absolute: true, write, allowRoot });
  if (request["op"] === "file-operation") {
    if (name === "write_file" || name === "edit_block") {
      const editing = name === "edit_block";
      keys(
        a,
        editing
          ? ["file_path", "old_string", "new_string", "expected_replacements"]
          : ["path", "content", "mode"],
      );
      const p = await target(editing ? a["file_path"] : a["path"], true);
      await core.safePath(rel(core.root, p), { textWrite: true });
      const oldHash = await core.digest(p, MAX_TEXT);
      const old = oldHash === null ? "" : await core.readText(p);
      let next: string;
      if (editing) {
        const before = string(a["old_string"], MAX_TEXT);
        if (typeof a["new_string"] !== "string" || oldHash === null) return invalid();
        const pieces = old.split(before);
        if (pieces.length - 1 !== integer(a["expected_replacements"] ?? 1, 1, MAX_TEXT)) invalid();
        next = pieces.join(a["new_string"] as string);
      } else {
        if (
          !["rewrite", "append"].includes(String(a["mode"])) ||
          typeof a["content"] !== "string"
        ) {
          return invalid();
        }
        next = (a["mode"] === "append" ? old : "") + (a["content"] as string);
      }
      return core.writeText(rel(core.root, p), next, oldHash);
    }
    if (name === "create_directory") {
      keys(a, ["path"], ["path"]);
      const p = await target(a["path"], true);
      const exists = await statMaybe(p);
      let parentDir = false;
      try {
        parentDir = (await fs.stat(path.dirname(p))).isDirectory();
      } catch {
        parentDir = false;
      }
      if (exists || !parentDir) invalid();
      await core.authorize("CREATE DIRECTORY", p, p);
      if (!equal(await target(a["path"], true), p)) denied();
      await fs.mkdir(p);
      await core.audit("CREATE DIRECTORY", rel(core.root, p), "success");
      return { path: rel(core.root, p) };
    }
    if (name === "move_file") {
      keys(a, ["source", "destination"], ["source", "destination"]);
      const src = await target(a["source"], true);
      const dst = await target(a["destination"], true);
      const before = await core.digest(src);
      const dstExists = await statMaybe(dst);
      let dstParentDir = false;
      try {
        dstParentDir = (await fs.stat(path.dirname(dst))).isDirectory();
      } catch {
        dstParentDir = false;
      }
      if (before === null || dstExists || !dstParentDir || ext(src) !== ext(dst)) invalid();
      await core.authorize("MOVE FILE", src, `${src}\n-> ${dst}`);
      if (
        !equal(await target(a["source"], true), src) ||
        !equal(await target(a["destination"], true), dst) ||
        (await core.digest(src)) !== before ||
        (await statMaybe(dst))
      ) {
        denied();
      }
      await fs.link(src, dst);
      try {
        await fs.unlink(src);
      } catch (e) {
        await fs.unlink(dst).catch(() => undefined);
        throw e;
      }
      await core.audit("MOVE FILE", rel(core.root, src), "success");
      return { path: rel(core.root, dst) };
    }
    if (name === "start_search") return search(core, a);
    if (name === "delete_path") return removePath(core, a, target);
    return denied();
  }
  if (request["op"] === "authorize-document") {
    if (!["write_file", "edit_block", "write_pdf"].includes(name)) invalid();
    const key = name === "edit_block" ? "file_path" : "path";
    const p = await target(a[key], true);
    const type = ext(p);
    let parentDir = false;
    try {
      parentDir = (await fs.stat(path.dirname(p))).isDirectory();
    } catch {
      parentDir = false;
    }
    if (
      !DOCUMENT_TYPES.has(type) ||
      !parentDir ||
      (name === "write_pdf" && type !== ".pdf") ||
      (name === "edit_block" && type === ".pdf")
    ) {
      invalid();
    }
    const sources: Record<string, { path: string; sha256: string }> = Object.create(null);
    if (name === "write_pdf") {
      keys(a, ["path", "content"], ["path", "content"]);
      if (Array.isArray(a["content"])) {
        const ops = a["content"] as unknown[];
        let isFile = false;
        try {
          isFile = (await fs.stat(p)).isFile();
        } catch {
          isFile = false;
        }
        if (!isFile || ops.length < 1 || ops.length > 50) invalid();
        for (const op of ops) {
          if (!isObject(op as unknown)) invalid();
          const o = op as unknown as Args;
          if (o["type"] === "delete") {
            keys(o, ["type", "pageIndexes"], ["type", "pageIndexes"]);
            if (
              !Array.isArray(o["pageIndexes"]) ||
              (o["pageIndexes"] as unknown[]).length < 1 ||
              (o["pageIndexes"] as unknown[]).length > 100 ||
              (o["pageIndexes"] as unknown[]).some((i: unknown) => !Number.isSafeInteger(i))
            ) {
              invalid();
            }
          } else if (o["type"] === "insert") {
            integer(o["pageIndex"], -Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER);
            if (Object.hasOwn(o, "markdown")) {
              keys(o, ["type", "pageIndex", "markdown"], ["type", "pageIndex", "markdown"]);
              if (typeof o["markdown"] !== "string") invalid();
            } else {
              keys(
                o,
                ["type", "pageIndex", "sourcePdfPath"],
                ["type", "pageIndex", "sourcePdfPath"],
              );
              const value = string(o["sourcePdfPath"]);
              const src = await target(value);
              const sha = await core.digest(src);
              if (ext(src) !== ".pdf" || sha === null) return invalid();
              sources[value] = { path: src, sha256: sha };
            }
          } else invalid();
        }
      } else if (typeof a["content"] !== "string") invalid();
    } else if (name === "write_file") {
      keys(a, ["path", "mode", "content"], ["path", "mode", "content"]);
      if (
        type === ".pdf" ||
        !["rewrite", "append"].includes(String(a["mode"])) ||
        typeof a["content"] !== "string"
      ) {
        invalid();
      }
    } else if (type === ".xlsx") {
      keys(a, ["file_path", "range", "content"], ["file_path", "range", "content"]);
      string(a["range"]);
      if (
        !Array.isArray(a["content"]) ||
        !(a["content"] as unknown[]).every(
          (row) =>
            Array.isArray(row) &&
            (row as unknown[]).every(
              (cell) => cell === null || ["string", "number", "boolean"].includes(typeof cell),
            ),
        )
      ) {
        invalid();
      }
    } else {
      keys(
        a,
        ["file_path", "old_string", "new_string", "expected_replacements"],
        ["file_path", "old_string", "new_string"],
      );
      integer(a["expected_replacements"] ?? 1, 1, 100);
      string(a["old_string"], 9000);
      if (typeof a["new_string"] !== "string") invalid();
    }
    const before = await core.digest(p);
    if (name === "edit_block" && before === null) invalid();
    const preview = JSON.stringify({ request: a, pdfSources: sources }, null, 2);
    if (preview.length > 9000 || sensitivePattern.test(preview)) invalid();
    await core.authorize("DOCUMENT WRITE", p, `${preview}\nExpected SHA256: ${before}`);
    if (!equal(await target(a[key], true), p) || (await core.digest(p)) !== before) denied();
    for (const source of Object.values(sources)) {
      if (
        !equal(await target(source.path), source.path) ||
        (await core.digest(source.path)) !== source.sha256
      ) {
        denied();
      }
    }
    return { path: p, sha256: before, sources };
  }
  if (request["op"] === "recheck-document" || request["op"] === "audit-document") {
    if (!["write_file", "edit_block", "write_pdf"].includes(name)) denied();
    const p = await target(a["path"], true);
    if (!DOCUMENT_TYPES.has(ext(p))) denied();
    if (request["op"] === "recheck-document") {
      if ((await core.digest(p)) !== a["sha256"]) denied();
      return p;
    }
    await core.audit("DOCUMENT WRITE", rel(core.root, p), "success");
    return true;
  }
  return denied();
}

/**
 * Typed deletion (TASK-0153): single file or empty directory by default;
 * non-empty directories only with explicit `recursive: true`. Every case
 * needs a dangerous-operation approval under a dedicated action name
 * (`DELETE FILE` / `DELETE DIRECTORY`) that has no grant category, so
 * timed/session file-write grants never authorize deletion. Links are never
 * followed or removed; root, protected, outside, special-file, oversize and
 * raced targets fail closed. Recursive partial failures are reported
 * honestly with no rollback claim; deletion is irreversible.
 */
async function removePath(
  core: LocalCore,
  a: Args,
  target: (v: unknown, write?: boolean, allowRoot?: boolean) => Promise<string>,
): Promise<unknown> {
  keys(a, ["path", "recursive"]);
  const recursive = a["recursive"] === undefined ? false : a["recursive"];
  if (typeof recursive !== "boolean") return invalid();
  const p = await target(a["path"], true);
  // Helpers that fail closed: mid-walk lstat/readdir misses deny instead
  // of returning null (avoids used-before-assigned holes and TOCTOU gaps).
  // A missing top-level target is a bad precondition (invalid), matching
  // move_file's missing-source contract.
  const lstatOrDeny = async (abs: string): Promise<import("node:fs").Stats> => {
    const result = await fs.lstat(abs).catch(() => null);
    if (result === null) throw new PolicyFault("POLICY_DENIED");
    return result;
  };
  const readdirOrDeny = async (dir: string): Promise<import("node:fs").Dirent[]> => {
    const result = await fs.readdir(dir, { withFileTypes: true }).catch(() => null);
    if (result === null) throw new PolicyFault("POLICY_DENIED");
    return result;
  };
  const st = await fs.lstat(p).catch(() => null);
  if (st === null) return invalid();
  // Never follow or remove links: the target itself must be a real file or
  // directory. Link components and realpath mismatches (junctions/reparse
  // points) were already rejected by safePath; re-check the leaf.
  if (st.isSymbolicLink()) denied();
  if (!equal(await fs.realpath(p).catch(() => ""), p)) invalid();
  const isDir = st.isDirectory();
  if (!st.isFile() && !isDir) return invalid();
  if (!isDir && recursive) return invalid();
  // Bounded pre-scan: identity snapshot + impact summary. Any link, escape,
  // special file, or bound breach fails the whole operation before approval
  // or deletion (nothing is removed partially at this stage).
  const MAX_DELETE_ENTRIES = 500;
  const collect = async (): Promise<Array<{ abs: string; isDir: boolean }>> => {
    const found: Array<{ abs: string; isDir: boolean }> = [];
    const stack: string[] = [p];
    const seen = new Set([p]);
    while (stack.length > 0) {
      const dir = stack.pop() as string;
      const entries = await readdirOrDeny(dir);
      for (const entry of entries) {
        const abs = path.join(dir, entry.name);
        const lst = await lstatOrDeny(abs);
        if (lst.isSymbolicLink()) denied();
        const resolved = await core.safePath(abs, { absolute: true });
        if (!equal(resolved, abs)) denied();
        if (lst.isDirectory()) {
          if (seen.has(abs)) denied();
          seen.add(abs);
          stack.push(abs);
          found.push({ abs, isDir: true });
        } else if (lst.isFile()) {
          found.push({ abs, isDir: false });
        } else {
          denied();
        }
        if (found.length > MAX_DELETE_ENTRIES) return invalid();
      }
    }
    return found;
  };
  const digestOrFault = async (abs: string): Promise<string> => {
    // Identity reads must never leak absolute paths: map OS errors to
    // their bare code (EBUSY/EPERM/...) and fail closed.
    let digest: string | null;
    try {
      digest = await core.digest(abs);
    } catch (error) {
      throw new PolicyFault((error as NodeJS.ErrnoException)?.code ?? "DELETE_FAILED");
    }
    if (digest === null) return invalid();
    return digest;
  };
  const snapshot = async (): Promise<string> => {
    if (!isDir) return digestOrFault(p);
    const collected = await collect();
    const rels = collected.map((e) => rel(core.root, e.abs)).sort();
    return hash(Buffer.from(rels.join("\n"), "utf8"));
  };
  // Single pre-approval collection drives the count gate, the identity
  // snapshot, and the impact summary (one walk, no inter-walk drift).
  // snapshot() below re-verifies identity after approval.
  let preCount = 0;
  let before: string;
  if (!isDir) {
    before = await digestOrFault(p);
  } else {
    const found = await collect();
    preCount = found.length;
    if (!recursive && preCount > 0) return invalid();
    before = hash(
      Buffer.from(
        found
          .map((e) => rel(core.root, e.abs))
          .sort()
          .join("\n"),
        "utf8",
      ),
    );
  }
  const action = isDir ? "DELETE DIRECTORY" : "DELETE FILE";
  const preview = isDir
    ? `DELETE DIRECTORY\n${rel(core.root, p)}\nEntries: ${preCount} (recursive: ${recursive ? "yes" : "no-empty-only"}).\nThis cannot be undone.`
    : `DELETE FILE\n${rel(core.root, p)}\nSize: ${st.size} bytes.\nThis cannot be undone.`;
  await core.authorize(action, p, preview);
  // Re-verify identity after approval (TOCTOU): same canonical path, same
  // kind, same content snapshot. Any drift denies before touching disk.
  const again = await target(a["path"], true);
  if (!equal(again, p)) denied();
  const st2 = await lstatOrDeny(p);
  if (st2.isSymbolicLink() || st2.isDirectory() !== isDir) denied();
  if ((await snapshot()) !== before) denied();
  // Perform with honest partial accounting: every entry reports success or
  // its OS error code; no rollback is claimed. Absolute paths never leave
  // this function (rel only, like the other file tools).
  const deleted: string[] = [];
  const failed: Array<{ path: string; code: string }> = [];
  const removeOne = async (abs: string, dir: boolean): Promise<void> => {
    try {
      if (dir) await fs.rmdir(abs);
      else await fs.unlink(abs);
      deleted.push(rel(core.root, abs));
    } catch (error) {
      failed.push({
        path: rel(core.root, abs),
        code: (error as NodeJS.ErrnoException)?.code ?? "UNKNOWN",
      });
    }
  };
  if (!isDir) {
    await removeOne(p, false);
  } else {
    const entries = await collect();
    for (const e of entries.filter((e) => !e.isDir)) await removeOne(e.abs, false);
    for (const e of entries.filter((e) => e.isDir).sort((x, y) => y.abs.length - x.abs.length)) {
      await removeOne(e.abs, true);
    }
    await removeOne(p, true);
  }
  await core.audit(
    action,
    rel(core.root, p),
    failed.length === 0 ? "success" : "partial",
    `deleted=${deleted.length} failed=${failed.length}`,
  );
  return {
    path: rel(core.root, p),
    kind: isDir ? (recursive ? "directory-recursive" : "directory") : "file",
    deleted,
    failed,
    irreversible: true,
  };
}

function matchGlob(text: string, pattern: string): boolean {
  let previous = new Array<boolean>(text.length + 1).fill(false);
  previous[0] = true;
  for (let i = 0; i < pattern.length; i++) {
    const char = pattern[i] ?? "";
    const next = new Array<boolean>(text.length + 1).fill(false);
    if (char === "*") {
      next[0] = previous[0] ?? false;
      for (let j = 1; j <= text.length; j++)
        next[j] = (previous[j] ?? false) || (next[j - 1] ?? false);
    } else if (char === "?") {
      for (let j = 1; j <= text.length; j++) next[j] = previous[j - 1] ?? false;
    } else if (char === "[" && pattern.indexOf("]", i + 1) > i + 1) {
      const end = pattern.indexOf("]", i + 1);
      let cls = pattern.slice(i + 1, end);
      let negated = false;
      if (cls.startsWith("!")) {
        negated = true;
        cls = cls.slice(1);
      }
      for (let j = 1; j <= text.length; j++) {
        const value = text[j - 1] ?? "";
        let matches = false;
        for (let k = 0; k < cls.length; k++) {
          if (k + 2 < cls.length && cls[k + 1] === "-") {
            if (value >= (cls[k] ?? "") && value <= (cls[k + 2] ?? "")) matches = true;
            k += 2;
          } else if (value === cls[k]) matches = true;
        }
        next[j] = (previous[j - 1] ?? false) && (negated ? !matches : matches);
      }
      i = end;
    } else {
      for (let j = 1; j <= text.length; j++)
        next[j] = (previous[j - 1] ?? false) && text[j - 1] === char;
    }
    previous = next;
  }
  return previous[text.length] ?? false;
}

async function search(core: LocalCore, a: Args): Promise<{ results: Args[]; truncated: boolean }> {
  if (localFlag(core.env, "ACKIT_LOCAL_ENABLE_SEARCH") !== "1") denied();
  keys(a, [
    "path",
    "pattern",
    "searchType",
    "filePattern",
    "ignoreCase",
    "maxResults",
    "includeHidden",
    "contextLines",
    "timeout_ms",
    "earlyTermination",
    "literalSearch",
    "origin",
  ]);
  const root = await core.safePath(a["path"], { absolute: true, allowRoot: true });
  const pattern = string(a["pattern"], 200);
  const mode = a["searchType"] ?? "files";
  const glob = a["filePattern"] ?? "*";
  let rootIsDir = false;
  try {
    rootIsDir = (await fs.stat(root)).isDirectory();
  } catch {
    rootIsDir = false;
  }
  if (
    !rootIsDir ||
    typeof glob !== "string" ||
    (glob as string).length > 200 ||
    !["files", "content"].includes(String(mode)) ||
    a["includeHidden"] === true ||
    a["origin"] === "ui" ||
    sensitivePattern.test(pattern)
  ) {
    return invalid();
  }
  const limit = integer(a["maxResults"] ?? 500, 1, 500);
  const timeout = integer(a["timeout_ms"] ?? 15000, 1, 15000);
  await core.authorize(
    "SEARCH",
    root,
    `Search ${String(mode)} (literal text or filename glob)\n${pattern}\nFilter: ${String(glob)}\nUp to ${limit} results.`,
  );
  const rechecked = await core.safePath(a["path"], { absolute: true, allowRoot: true });
  if (!equal(rechecked, root)) denied();
  const fold = (s: string): string => (a["ignoreCase"] === false ? s : s.toLowerCase());
  const needle = fold(pattern);
  const mask = fold(String(glob));
  const deadline = Date.now() + timeout;
  const results: Args[] = [];
  const dirs = [root];
  let visited = 0;
  let truncated = false;
  while (dirs.length > 0 && !truncated) {
    const folder = dirs.pop() as string;
    let entries: import("node:fs").Dirent[];
    try {
      entries = await fs.readdir(folder, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (++visited > 25000 || Date.now() >= deadline || results.length >= limit) {
        truncated = true;
        break;
      }
      try {
        const p = await core.safePath(path.join(folder, entry.name), { absolute: true });
        const st = await fs.lstat(p);
        if (st.isSymbolicLink()) continue;
        if (st.isDirectory()) {
          dirs.push(p);
          continue;
        }
        if (!st.isFile() || st.nlink !== 1 || !matchGlob(fold(entry.name), mask)) continue;
        const file = rel(core.root, p);
        if (mode === "files") {
          if (fold(entry.name).includes(needle) || matchGlob(fold(entry.name), needle)) {
            results.push({ file, type: "file" });
          }
        } else {
          const content = await core.readText(p);
          const lines = content.split(/\r\n|\n|\r/);
          for (let i = 0; i < lines.length; i++) {
            if (fold(lines[i] ?? "").includes(needle)) {
              results.push({
                file,
                type: "content",
                line: i + 1,
                text: (lines[i] ?? "").slice(0, 300),
              });
              if (results.length >= limit) {
                truncated = true;
                break;
              }
            }
          }
        }
      } catch (e) {
        if (!(e instanceof PolicyFault) && !(e as NodeJS.ErrnoException).code) throw e;
      }
      if (truncated) break;
    }
  }
  await core.audit("SEARCH", rel(core.root, root), "success", `hits=${results.length}`);
  return { results, truncated };
}
