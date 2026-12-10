/**
 * Managed file/search tools (opt-in, permission-gated, offline).
 *
 * Thin MCP surface over the ported `filePolicy` core: directory listing,
 * multi-file read authorization, directory creation, same-extension moves and
 * bounded one-shot literal search. Process tools (`start_process` family)
 * need the terminal-manager port and land separately.
 *
 * Same gates as the document tools: managed opt-in + active broker + explicit
 * `ACKIT_LOCAL_ENABLE_WRITE` (mutations) / `ACKIT_LOCAL_ENABLE_SEARCH`
 * (search). Read-only directory listing still requires broker approval
 * (fail closed). No per-call roots: everything resolves inside the canonical
 * workspace root bound at server construction.
 */
import { z } from "zod";
import { isManagedProfileAvailable } from "./managed.js";
import type { createToolRegistry } from "./tool-registry.js";
import type { bindMcpWorkspace } from "./workspace.js";

type Registry = ReturnType<typeof createToolRegistry>;
type Workspace = Awaited<ReturnType<typeof bindMcpWorkspace>>;
type LocalTools = typeof import("@cynrath/ackit-local-tools");

async function loadLocalTools(): Promise<LocalTools | null> {
  try {
    return await import("@cynrath/ackit-local-tools");
  } catch {
    return null;
  }
}

function fail(
  code: string,
  message: string,
): {
  content: Array<{ type: "text"; text: string }>;
  isError: boolean;
} {
  return { content: [{ type: "text", text: JSON.stringify({ code, message }) }], isError: true };
}

function ok(data: unknown): { content: Array<{ type: "text"; text: string }> } {
  return { content: [{ type: "text", text: JSON.stringify(data) }] };
}

type Core = Awaited<ReturnType<LocalTools["LocalCore"]["open"]>>;

async function coreFor(tools: LocalTools, root: string, env: NodeJS.ProcessEnv): Promise<Core> {
  return tools.LocalCore.open({ ...env, ACKIT_LOCAL_ROOT: root });
}

export async function registerManagedFileTools(
  registry: Registry,
  workspace: Workspace,
  env: NodeJS.ProcessEnv = process.env,
): Promise<{ registered: string[]; reason: string }> {
  const gate = await isManagedProfileAvailable(env);
  if (!gate.available) return { registered: [], reason: gate.reason };
  const tools = await loadLocalTools();
  if (!tools) return { registered: [], reason: "local-tools package not installed" };
  const root = workspace.root.canonicalPath;

  if (env["ACKIT_LOCAL_TUNNEL_SESSION"] === "1") {
    // Connected aliases delegate to the same guarded file and document handlers.
    // No alternate file writer or root selection.
    registry.tool(
      "write_text_file",
      "Create or replace UTF-8 text with a digest and local approval",
      {
        path: z.string().max(1024),
        content: z.string().max(100_000),
        expected_sha256: z
          .string()
          .regex(/^[a-f0-9]{64}$/)
          .nullable(),
      },
      async (args) => {
        try {
          const core = await coreFor(tools, root, env);
          return ok(await core.writeText(args.path, args.content, args.expected_sha256));
        } catch (error) {
          return fail(
            (error as { code?: string }).code ?? "WRITE_FAILED",
            (error as Error).message,
          );
        }
      },
    );
    registry.tool(
      "create_directory",
      "Create one authorized directory after local approval",
      { path: z.string().max(1024) },
      async (args) => {
        try {
          return ok(
            await tools.filePolicy(await coreFor(tools, root, env), {
              op: "file-operation",
              name: "create_directory",
              arguments: args,
            }),
          );
        } catch (error) {
          return fail(
            (error as { code?: string }).code ?? "MKDIR_FAILED",
            (error as Error).message,
          );
        }
      },
    );
    registry.tool(
      "move_file",
      "Move an authorized file, without replacement or extension change",
      { source: z.string().max(1024), destination: z.string().max(1024) },
      async (args) => {
        try {
          return ok(
            await tools.filePolicy(await coreFor(tools, root, env), {
              op: "file-operation",
              name: "move_file",
              arguments: args,
            }),
          );
        } catch (error) {
          return fail((error as { code?: string }).code ?? "MOVE_FAILED", (error as Error).message);
        }
      },
    );
    registry.tool(
      "delete_path",
      "Delete an authorized file or empty directory after local approval; recursive only with explicit intent, never silent",
      { path: z.string().max(1024), recursive: z.boolean().optional() },
      async (args) => {
        try {
          return ok(
            await tools.filePolicy(await coreFor(tools, root, env), {
              op: "file-operation",
              name: "delete_path",
              arguments: args,
            }),
          );
        } catch (error) {
          return fail(
            (error as { code?: string }).code ?? "DELETE_FAILED",
            (error as Error).message,
          );
        }
      },
    );
    registry.tool(
      "write_file",
      "Write UTF-8 text or create/replace DOCX, XLSX and PPTX with native approval",
      {
        path: z.string().max(1024),
        content: z.string().max(100_000),
        mode: z.enum(["rewrite", "append"]).default("rewrite"),
        origin: z.literal("llm").optional(),
      },
      async ({ origin: _origin, ...args }) => {
        try {
          const core = await coreFor(tools, root, env);
          const lower = args.path.toLowerCase();
          if (lower.endsWith(".docx") || lower.endsWith(".xlsx") || lower.endsWith(".pptx")) {
            if (args.mode !== "rewrite") {
              return fail("UNSUPPORTED_DOCUMENT_MODE", "Use rewrite for DOCX, XLSX and PPTX.");
            }
            if (tools.sensitivePattern.test(args.content))
              return fail("INVALID_ARGUMENT", "Sensitive content refused");
            const target = await core.safePath(args.path, { absolute: true, write: true });
            const digest = await core.digest(target);
            if (lower.endsWith(".docx")) {
              const lines = args.content.split(/\r?\n/);
              const title =
                (lines.shift() ?? "Document").replace(/^#{1,6}\s+/, "").slice(0, 200) || "Document";
              if (lines.length > 200 || lines.some((line) => line.length > 2000)) {
                return fail("INVALID_ARGUMENT", "Document exceeds paragraph limits");
              }
              const bytes = await tools.createDocx({
                title,
                heading: "Content",
                paragraphs: lines,
              });
              return ok(await tools.writeDocxGated(core, args.path, bytes, digest));
            }
            if (lower.endsWith(".pptx")) {
              const lines = args.content.split(/\r?\n/);
              const title =
                (lines.shift() ?? "Presentation").replace(/^#{1,6}\s+/, "").slice(0, 200) ||
                "Presentation";
              if (lines.length > 200 || lines.some((line) => line.length > 2000)) {
                return fail("INVALID_ARGUMENT", "Presentation exceeds slide limits");
              }
              const bytes = await tools.createPptx({ title, slides: [lines] });
              return ok(await tools.writePptxGated(core, args.path, bytes, digest));
            }
            const raw: unknown = JSON.parse(args.content);
            const sheetSchema = z
              .array(z.array(z.union([z.string(), z.number(), z.boolean(), z.null()])).max(100))
              .max(1000);
            const bookSchema = z.union([
              sheetSchema,
              z.record(z.string().min(1).max(31), sheetSchema),
            ]);
            const parsed = bookSchema.parse(raw);
            const sheets = Array.isArray(parsed)
              ? [{ name: "Sheet1", rows: parsed }]
              : Object.entries(parsed).map(([name, rows]) => ({ name, rows }));
            if (sheets.length < 1 || sheets.length > 8)
              return fail("INVALID_ARGUMENT", "Use one to eight sheets");
            return ok(await tools.createWorkbookGated(core, args.path, sheets, digest));
          }
          return ok(
            await tools.filePolicy(core, {
              op: "file-operation",
              name: "write_file",
              arguments: args,
            }),
          );
        } catch (error) {
          return fail(
            (error as { code?: string }).code ?? "WRITE_FAILED",
            (error as Error).message,
          );
        }
      },
    );
    registry.tool(
      "edit_block",
      "Replace an exact number of UTF-8 text matches with local approval",
      {
        file_path: z.string().max(1024),
        old_string: z.string().min(1).max(100_000),
        new_string: z.string().max(100_000),
        expected_replacements: z.number().int().min(1).max(1000).optional(),
        origin: z.literal("llm").optional(),
      },
      async ({ origin: _origin, ...args }) => {
        try {
          const core = await coreFor(tools, root, env);
          if (args.file_path.toLowerCase().endsWith(".docx")) {
            if (
              /[<>&]/.test(args.old_string + args.new_string) ||
              tools.sensitivePattern.test(args.new_string)
            ) {
              return fail("INVALID_ARGUMENT", "Use plain text for connected DOCX edits");
            }
            return ok(
              await tools.editDocxGated(core, args.file_path, {
                oldString: args.old_string,
                newString: args.new_string,
                ...(args.expected_replacements === undefined
                  ? {}
                  : { expectedReplacements: args.expected_replacements }),
              }),
            );
          }
          if (args.file_path.toLowerCase().endsWith(".pptx")) {
            if (
              /[<>&]/.test(args.old_string + args.new_string) ||
              tools.sensitivePattern.test(args.new_string)
            ) {
              return fail("INVALID_ARGUMENT", "Use plain text for connected PPTX edits");
            }
            return ok(
              await tools.editPptxGated(core, args.file_path, {
                oldString: args.old_string,
                newString: args.new_string,
                ...(args.expected_replacements === undefined
                  ? {}
                  : { expectedReplacements: args.expected_replacements }),
              }),
            );
          }
          return ok(
            await tools.filePolicy(core, {
              op: "file-operation",
              name: "edit_block",
              arguments: args,
            }),
          );
        } catch (error) {
          return fail((error as { code?: string }).code ?? "EDIT_FAILED", (error as Error).message);
        }
      },
    );
    registry.tool(
      "write_pdf",
      "Create or replace a local PDF from bounded plain text with native approval",
      { path: z.string().max(1024), content: z.string().max(60000) },
      async (args) => {
        try {
          if (tools.sensitivePattern.test(args.content))
            return fail("INVALID_ARGUMENT", "Sensitive content refused");
          const lines = args.content.split(/\r?\n/);
          if (lines.length > 500 || lines.some((line) => line.length > 120)) {
            return fail("INVALID_ARGUMENT", "Use at most 500 lines of 120 characters");
          }
          const core = await coreFor(tools, root, env);
          const target = await core.safePath(args.path, { absolute: true, write: true });
          return ok(await tools.createPdfGated(core, args.path, lines, await core.digest(target)));
        } catch (error) {
          return fail(
            (error as { code?: string }).code ?? "PDF_WRITE_FAILED",
            (error as Error).message,
          );
        }
      },
    );
    registry.tool(
      "read_file",
      "Read authorized UTF-8, DOCX, XLSX, PPTX or PDF content; no URL or raw XML reads",
      {
        path: z.string().max(1024),
        isUrl: z.literal(false).optional(),
        offset: z.number().int().optional(),
        length: z.number().int().min(1).max(1000).optional(),
        sheet: z.string().max(31).optional(),
        range: z.string().max(64).optional(),
        origin: z.enum(["ui", "llm"]).optional(),
      },
      async (args) => {
        try {
          if (args.range !== undefined)
            return fail("UNSUPPORTED_RANGE", "Use the typed workbook reader for the full workbook");
          const core = await coreFor(tools, root, env);
          const lower = args.path.toLowerCase();
          const target = await core.approvedPath(args.path);
          const digest = await core.digest(target);
          const authorized = (await tools.filePolicy(core, {
            op: "authorize-read",
            name: "read_file",
            arguments: { path: args.path },
          })) as string[];
          if (
            !authorized[0] ||
            !tools.equal(authorized[0], target) ||
            (await core.digest(target)) !== digest
          ) {
            return fail("POLICY_DENIED", "File changed after authorization");
          }
          if (lower.endsWith(".docx")) {
            if (args.offset !== undefined && args.offset !== 0)
              return fail("UNSUPPORTED_RANGE", "Only the document outline is available");
            return ok({
              kind: "docx",
              path: args.path,
              ...tools.outlineDocx(await tools.boundedBytes(target, tools.MAX_DOC)),
            });
          }
          if (lower.endsWith(".xlsx")) {
            const book = await tools.readWorkbook(target);
            const sheets =
              args.sheet === undefined
                ? book.sheets
                : book.sheets.filter(
                    (sheet, index) => sheet.name === args.sheet || String(index) === args.sheet,
                  );
            return ok({ kind: "xlsx", path: args.path, sheets, sheetCount: sheets.length });
          }
          if (lower.endsWith(".pdf")) {
            const meta = await tools.readPdfMeta(target);
            const extracted = await tools.extractPdfText(target);
            return ok({ kind: "pdf", path: args.path, ...meta, text: extracted.text });
          }
          if (lower.endsWith(".pptx")) {
            if (args.offset !== undefined && args.offset !== 0)
              return fail("UNSUPPORTED_RANGE", "Only the document outline is available");
            return ok({
              kind: "pptx",
              path: args.path,
              ...tools.outlinePptx(await tools.boundedBytes(target, tools.MAX_DOC)),
            });
          }
          const text = await core.readText(target);
          const lines = text.split(/\r?\n/);
          const offset = args.offset ?? 0;
          return ok({
            path: args.path,
            text: (offset < 0
              ? lines.slice(offset)
              : lines.slice(offset, offset + (args.length ?? 1000))
            ).join("\n"),
          });
        } catch (error) {
          return fail((error as { code?: string }).code ?? "READ_FAILED", (error as Error).message);
        }
      },
    );
    registry.tool(
      "start_search",
      "Run a bounded completed literal search; returns results directly",
      {
        path: z.string().max(1024),
        pattern: z.string().min(1).max(200),
        searchType: z.enum(["files", "content"]).optional(),
        filePattern: z.string().max(200).optional(),
        ignoreCase: z.boolean().optional(),
        maxResults: z.number().int().min(1).max(500).optional(),
        includeHidden: z.literal(false).optional(),
        timeout_ms: z.number().int().min(1).max(15000).optional(),
        literalSearch: z.literal(true).optional(),
        origin: z.literal("llm").optional(),
      },
      async (args) => {
        try {
          return ok(
            await tools.filePolicy(await coreFor(tools, root, env), {
              op: "file-operation",
              name: "start_search",
              arguments: args,
            }),
          );
        } catch (error) {
          return fail(
            (error as { code?: string }).code ?? "SEARCH_FAILED",
            (error as Error).message,
          );
        }
      },
    );
    registry.tool(
      "list_directory",
      "List visible directory entries after local authorization",
      {
        path: z.string().max(1024),
        offset: z.number().int().min(0).optional(),
        limit: z.number().int().min(1).max(5000).optional(),
      },
      async (args) => {
        try {
          return ok(
            await tools.filePolicy(await coreFor(tools, root, env), {
              op: "legacy",
              name: "list_directory",
              arguments: args,
            }),
          );
        } catch (error) {
          return fail((error as { code?: string }).code ?? "LIST_FAILED", (error as Error).message);
        }
      },
    );
    registry.tool(
      "read_text_file",
      "Read a bounded UTF-8 file after native approval; results may reach the connected client",
      { path: z.string().max(1024) },
      async (args) => {
        try {
          return ok(
            await tools.filePolicy(await coreFor(tools, root, env), {
              op: "legacy",
              name: "read_text_file",
              arguments: args,
            }),
          );
        } catch (error) {
          return fail((error as { code?: string }).code ?? "READ_FAILED", (error as Error).message);
        }
      },
    );
  }

  registry.tool(
    "ackit_fs_list",
    "List visible directory entries in the authorized workspace (paginated, approval-bound)",
    {
      path: z.string().max(1024).optional(),
      offset: z.number().int().min(0).optional(),
      limit: z.number().int().min(1).max(100).optional(),
    },
    async (args) => {
      try {
        const core = await coreFor(tools, root, env);
        return ok(
          await tools.filePolicy(core, {
            op: "legacy",
            name: "list_directory",
            arguments: {
              ...(args.path !== undefined ? { path: args.path } : {}),
              ...(args.offset !== undefined ? { offset: args.offset } : {}),
              ...(args.limit !== undefined ? { limit: args.limit } : {}),
            },
          }),
        );
      } catch (error) {
        return fail((error as { code?: string }).code ?? "LIST_FAILED", (error as Error).message);
      }
    },
  );

  registry.tool(
    "ackit_fs_read_many",
    "Authorize and read up to 16 text files in the authorized workspace",
    { paths: z.array(z.string().max(1024)).min(1).max(16) },
    async (args) => {
      try {
        const core = await coreFor(tools, root, env);
        // Digest-bind every target before approval, then re-verify the exact
        // authorized set is unchanged after authorize (TOCTOU), mirroring
        // the single-file read_file contract per file.
        const targets = await Promise.all(args.paths.map((p) => core.approvedPath(p)));
        const digests = await Promise.all(targets.map((t) => core.digest(t)));
        const authorized = (await tools.filePolicy(core, {
          op: "authorize-read",
          name: "read_multiple_files",
          arguments: { paths: args.paths },
        })) as string[];
        if (authorized.length !== targets.length) {
          return fail("POLICY_DENIED", "File set changed after authorization");
        }
        for (let i = 0; i < targets.length; i++) {
          if (!tools.equal(authorized[i] ?? "", targets[i] ?? "")) {
            return fail("POLICY_DENIED", "File changed after authorization");
          }
          if ((await core.digest(targets[i] as string)) !== digests[i]) {
            return fail("POLICY_DENIED", "File changed after authorization");
          }
        }
        const { readFile } = await import("node:fs/promises");
        const files: Array<{ path: string; bytes: number }> = [];
        for (const p of authorized) {
          files.push({ path: p, bytes: (await readFile(p)).length });
        }
        return ok({ files, contents: await Promise.all(authorized.map((p) => core.readText(p))) });
      } catch (error) {
        return fail((error as { code?: string }).code ?? "READ_FAILED", (error as Error).message);
      }
    },
  );

  registry.tool(
    "ackit_fs_mkdir",
    "Create one directory in the authorized workspace (approval-bound)",
    { path: z.string().max(1024) },
    async (args) => {
      try {
        const core = await coreFor(tools, root, env);
        return ok(
          await tools.filePolicy(core, {
            op: "file-operation",
            name: "create_directory",
            arguments: { path: args.path },
          }),
        );
      } catch (error) {
        return fail((error as { code?: string }).code ?? "MKDIR_FAILED", (error as Error).message);
      }
    },
  );

  registry.tool(
    "ackit_fs_move",
    "Atomically move a file within the workspace (same extension, approval-bound)",
    { source: z.string().max(1024), destination: z.string().max(1024) },
    async (args) => {
      try {
        const core = await coreFor(tools, root, env);
        return ok(
          await tools.filePolicy(core, {
            op: "file-operation",
            name: "move_file",
            arguments: { source: args.source, destination: args.destination },
          }),
        );
      } catch (error) {
        return fail((error as { code?: string }).code ?? "MOVE_FAILED", (error as Error).message);
      }
    },
  );

  registry.tool(
    "ackit_fs_delete",
    "Delete an authorized file or empty directory in the workspace (approval-bound; recursive only with explicit intent)",
    { path: z.string().max(1024), recursive: z.boolean().optional() },
    async (args) => {
      try {
        const core = await coreFor(tools, root, env);
        return ok(
          await tools.filePolicy(core, {
            op: "file-operation",
            name: "delete_path",
            arguments: {
              path: args.path,
              ...(args.recursive !== undefined ? { recursive: args.recursive } : {}),
            },
          }),
        );
      } catch (error) {
        return fail((error as { code?: string }).code ?? "DELETE_FAILED", (error as Error).message);
      }
    },
  );

  registry.tool(
    "ackit_search",
    "Bounded literal search in the authorized workspace (opt-in, approval-bound)",
    {
      path: z.string().max(1024).optional(),
      pattern: z.string().min(1).max(200),
      searchType: z.enum(["files", "content"]).optional(),
      maxResults: z.number().int().min(1).max(500).optional(),
    },
    async (args) => {
      try {
        const core = await coreFor(tools, root, env);
        return ok(
          await tools.filePolicy(core, {
            op: "file-operation",
            name: "start_search",
            arguments: {
              ...(args.path !== undefined ? { path: args.path } : {}),
              pattern: args.pattern,
              ...(args.searchType !== undefined ? { searchType: args.searchType } : {}),
              ...(args.maxResults !== undefined ? { maxResults: args.maxResults } : {}),
            },
          }),
        );
      } catch (error) {
        return fail((error as { code?: string }).code ?? "SEARCH_FAILED", (error as Error).message);
      }
    },
  );

  return {
    registered: [
      "ackit_fs_list",
      "ackit_fs_read_many",
      "ackit_fs_mkdir",
      "ackit_fs_move",
      "ackit_fs_delete",
      "ackit_search",
    ],
    reason: "managed",
  };
}
