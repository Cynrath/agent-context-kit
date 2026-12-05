/**
 * Managed document tools (opt-in, permission-gated, offline).
 *
 * Exposes the `@cynrath/ackit-local-tools` document handlers through the
 * managed MCP profile. The package is an optional dev/workspace dependency:
 * when it cannot be resolved, or when the managed gate (explicit opt-in +
 * active approval broker + write opt-in) is not satisfied, these tools are
 * not advertised and the direct profile stays read-only.
 *
 * Every mutation binds the canonical workspace root, an expected SHA-256
 * digest, broker approval, same-directory atomic staging and integrity
 * re-open; the original is preserved on any failed validation. No
 * credentials, no user paths, fictional fixtures only in tests.
 */
import { z } from "zod";
import { isManagedProfileAvailable } from "./managed.js";
import type { createToolRegistry } from "./tool-registry.js";
import type { bindMcpWorkspace } from "./workspace.js";

type Registry = ReturnType<typeof createToolRegistry>;
type Workspace = Awaited<ReturnType<typeof bindMcpWorkspace>>;

const SHA256 = z
  .string()
  .regex(/^[a-f0-9]{64}$/)
  .nullable();
const CELL = z.union([z.string(), z.number(), z.boolean(), z.null()]);
const TEXT2000 = z.string().max(2000);
const HEX6 = z.string().regex(/^[0-9a-fA-F]{6}$/);
const FONT_FACE = z.enum([
  "Calibri",
  "Arial",
  "Helvetica",
  "Times New Roman",
  "Georgia",
  "Verdana",
  "Trebuchet MS",
  "Noto Sans",
]);
const PPTX_DESIGN = z
  .object({
    background: HEX6.optional(),
    titleColor: HEX6.optional(),
    bodyColor: HEX6.optional(),
    accent: HEX6.optional(),
    muted: HEX6.optional(),
    fontFace: FONT_FACE.optional(),
    titleSize: z.number().int().min(14).max(48).optional(),
    bodySize: z.number().int().min(10).max(32).optional(),
  })
  .strict()
  .optional();
// Bounded rich slide layouts (engine revalidates every bound before use).
const PPTX_RICH_SLIDE = z.discriminatedUnion("kind", [
  z
    .object({
      kind: z.literal("bullets"),
      title: TEXT2000.optional(),
      bullets: z.array(TEXT2000).max(200),
    })
    .strict(),
  z
    .object({
      kind: z.literal("columns"),
      title: TEXT2000.optional(),
      left: z.array(TEXT2000).max(200),
      right: z.array(TEXT2000).max(200),
    })
    .strict(),
  z
    .object({
      kind: z.literal("cards"),
      title: TEXT2000.optional(),
      cards: z
        .array(z.object({ heading: TEXT2000, body: TEXT2000 }).strict())
        .min(1)
        .max(6),
    })
    .strict(),
  z
    .object({
      kind: z.literal("table"),
      title: TEXT2000.optional(),
      table: z
        .object({
          headers: z.array(TEXT2000).min(1).max(12),
          rows: z.array(z.array(TEXT2000).max(12)).max(50),
        })
        .strict(),
    })
    .strict(),
  z.object({ kind: z.literal("section"), title: TEXT2000, body: TEXT2000.optional() }).strict(),
  z
    .object({
      kind: z.literal("flow"),
      title: TEXT2000.optional(),
      steps: z.array(TEXT2000).min(2).max(8),
    })
    .strict(),
]);
const DOCX_TABLE = z
  .object({
    headers: z.array(TEXT2000).min(1).max(12),
    rows: z.array(z.array(TEXT2000).max(12)).max(100),
  })
  .strict();
const XLSX_NUMBER_FORMAT = z.enum([
  "General",
  "0",
  "0.00",
  "#,##0",
  "#,##0.00",
  "0%",
  "0.00%",
  "#,##0%;-#,##0%",
  "mm-dd-yy",
  "yyyy-mm-dd",
  "dd/mm/yyyy",
  "hh:mm",
  '"$"#,##0.00',
  '"€"#,##0.00',
  '"₺"#,##0.00',
]);
const XLSX_STYLE = z
  .object({
    header: z.boolean().optional(),
    freezeHeader: z.boolean().optional(),
    filter: z.boolean().optional(),
    bandedRows: z.boolean().optional(),
    columnWidths: z.array(z.number().min(8).max(60)).optional(),
    numberFormats: z.array(XLSX_NUMBER_FORMAT).optional(),
  })
  .strict();
const PDF_DESIGN = z
  .object({
    title: z.string().max(200).optional(),
    author: z.string().max(200).optional(),
    accent: HEX6.optional(),
    muted: HEX6.optional(),
    ink: HEX6.optional(),
  })
  .strict()
  .optional();

type LocalTools = typeof import("@cynrath/ackit-local-tools");

async function loadLocalTools(): Promise<LocalTools | null> {
  try {
    return await import("@cynrath/ackit-local-tools");
  } catch {
    return null;
  }
}

function scopedEnv(root: string, env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return { ...env, ACKIT_LOCAL_ROOT: root };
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

export async function registerManagedDocumentTools(
  registry: Registry,
  workspace: Workspace,
  env: NodeJS.ProcessEnv = process.env,
): Promise<{ registered: string[]; reason: string }> {
  const gate = await isManagedProfileAvailable(env);
  if (!gate.available) return { registered: [], reason: gate.reason };
  const tools = await loadLocalTools();
  if (!tools) return { registered: [], reason: "local-tools package not installed" };
  const root = workspace.root.canonicalPath;

  registry.tool(
    "ackit_text_read",
    "Read UTF-8 text within the authorized workspace",
    { path: z.string().max(1024) },
    async (args) => {
      try {
        const core = await tools.LocalCore.open(scopedEnv(root, env));
        // Single managed read contract (parity with ackit_doc_read /
        // connected read_file): canonical root, approved path, digest,
        // authorize-read, TOCTOU recheck, then bounded read. No direct
        // safePath-only reads — content never returns without approval.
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
        return ok({ path: args.path, text: await core.readText(target) });
      } catch (error) {
        return fail((error as { code?: string }).code ?? "READ_FAILED", (error as Error).message);
      }
    },
  );

  registry.tool(
    "ackit_text_write",
    "Write UTF-8 text with expected digest and approval (original preserved on failure)",
    { path: z.string().max(1024), content: z.string().max(100_000), expectedSha256: SHA256 },
    async (args) => {
      try {
        const core = await tools.LocalCore.open(scopedEnv(root, env));
        return ok(await core.writeText(args.path, args.content, args.expectedSha256));
      } catch (error) {
        return fail((error as { code?: string }).code ?? "WRITE_FAILED", (error as Error).message);
      }
    },
  );

  registry.tool(
    "ackit_doc_read",
    "Read a document outline (txt/xlsx/docx/pdf/pptx) in the authorized workspace",
    { path: z.string().max(1024) },
    async (args) => {
      try {
        const lower = args.path.toLowerCase();
        const core = await tools.LocalCore.open(scopedEnv(root, env));
        // Single managed read contract (parity with connected read_file):
        // canonical root, approved path, digest, authorize-read, TOCTOU
        // recheck, then bounded reads. No direct safePath-only reads.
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
        if (lower.endsWith(".txt") || lower.endsWith(".md")) {
          return ok({ kind: "text", path: args.path, text: await core.readText(target) });
        }
        if (lower.endsWith(".xlsx")) {
          const book = await tools.readWorkbook(target);
          return ok({ kind: "xlsx", path: args.path, ...book });
        }
        if (lower.endsWith(".docx")) {
          return ok({
            kind: "docx",
            path: args.path,
            ...tools.outlineDocx(await tools.boundedBytes(target, tools.MAX_DOC)),
          });
        }
        if (lower.endsWith(".pdf")) {
          const meta = await tools.readPdfMeta(target);
          const text = await tools.extractPdfText(target);
          return ok({ kind: "pdf", path: args.path, ...meta, text: text.text });
        }
        if (lower.endsWith(".pptx")) {
          return ok({
            kind: "pptx",
            path: args.path,
            ...tools.outlinePptx(await tools.boundedBytes(target, tools.MAX_DOC)),
          });
        }
        return fail("UNSUPPORTED_DOCUMENT", "Use a .txt, .xlsx, .docx, .pdf or .pptx path.");
      } catch (error) {
        return fail(
          (error as { code?: string }).code ?? "DOC_READ_FAILED",
          (error as Error).message,
        );
      }
    },
  );

  registry.tool(
    "ackit_doc_write_xlsx",
    "Create an XLSX workbook with approval (fictional data only)",
    {
      path: z.string().max(1024),
      sheets: z
        .array(
          z
            .object({
              name: z.string().min(1).max(31),
              rows: z.array(z.array(CELL)),
              style: XLSX_STYLE.optional(),
            })
            .strict(),
        )
        .min(1)
        .max(8),
      expectedSha256: SHA256,
    },
    async (args) => {
      try {
        const core = await tools.LocalCore.open(scopedEnv(root, env));
        return ok(
          await tools.createWorkbookGated(core, args.path, args.sheets, args.expectedSha256),
        );
      } catch (error) {
        return fail(
          (error as { code?: string }).code ?? "DOC_WRITE_FAILED",
          (error as Error).message,
        );
      }
    },
  );

  registry.tool(
    "ackit_doc_write_docx",
    "Create a DOCX document with approval (fictional data only)",
    {
      path: z.string().max(1024),
      title: z.string().min(1).max(200),
      heading: z.string().min(1).max(200),
      paragraphs: z.array(z.string().max(2000)).max(200),
      bullets: z.array(z.string().max(2000)).max(200).optional(),
      table: DOCX_TABLE.optional(),
      footerText: z.string().max(200).optional(),
      expectedSha256: SHA256,
    },
    async (args) => {
      try {
        const core = await tools.LocalCore.open(scopedEnv(root, env));
        const content = await tools.createDocx({
          title: args.title,
          heading: args.heading,
          paragraphs: args.paragraphs,
          ...(args.bullets !== undefined ? { bullets: args.bullets } : {}),
          ...(args.table !== undefined ? { table: args.table } : {}),
          ...(args.footerText !== undefined ? { footerText: args.footerText } : {}),
        });
        return ok(await tools.writeDocxGated(core, args.path, content, args.expectedSha256));
      } catch (error) {
        return fail(
          (error as { code?: string }).code ?? "DOC_WRITE_FAILED",
          (error as Error).message,
        );
      }
    },
  );

  registry.tool(
    "ackit_doc_write_pdf",
    "Create a self-contained PDF with approval (no browser, no remote content)",
    {
      path: z.string().max(1024),
      lines: z.array(z.string().max(500)).min(1).max(500),
      design: PDF_DESIGN,
      expectedSha256: SHA256,
    },
    async (args) => {
      try {
        const core = await tools.LocalCore.open(scopedEnv(root, env));
        return ok(
          await tools.createPdfGated(
            core,
            args.path,
            args.lines,
            args.expectedSha256,
            args.design ?? undefined,
          ),
        );
      } catch (error) {
        return fail(
          (error as { code?: string }).code ?? "DOC_WRITE_FAILED",
          (error as Error).message,
        );
      }
    },
  );

  registry.tool(
    "ackit_doc_edit_docx",
    "Edit DOCX text (body and every header/footer part) with approval",
    {
      path: z.string().max(1024),
      oldString: z.string().min(1).max(9000),
      newString: z.string().max(9000),
      expectedReplacements: z.number().int().min(1).max(100).optional(),
    },
    async (args) => {
      try {
        const core = await tools.LocalCore.open(scopedEnv(root, env));
        return ok(
          await tools.editDocxGated(core, args.path, {
            oldString: args.oldString,
            newString: args.newString,
            ...(args.expectedReplacements !== undefined
              ? { expectedReplacements: args.expectedReplacements }
              : {}),
          }),
        );
      } catch (error) {
        return fail(
          (error as { code?: string }).code ?? "DOC_EDIT_FAILED",
          (error as Error).message,
        );
      }
    },
  );

  registry.tool(
    "ackit_doc_write_pptx",
    "Create a PPTX presentation with approval (fictional data only; real 16:9 Office-compatible package)",
    {
      path: z.string().max(1024),
      title: z.string().min(1).max(200),
      slides: z
        .array(z.array(z.string().max(2000)).max(200))
        .min(1)
        .max(100),
      richSlides: z.array(PPTX_RICH_SLIDE).min(1).max(100).optional(),
      design: PPTX_DESIGN,
      author: z.string().max(200).optional(),
      expectedSha256: SHA256,
    },
    async (args) => {
      try {
        const core = await tools.LocalCore.open(scopedEnv(root, env));
        const content =
          args.richSlides !== undefined
            ? await tools.createPptx({
                title: args.title,
                slides: args.richSlides,
                ...(args.design !== undefined ? { design: args.design } : {}),
                ...(args.author !== undefined ? { author: args.author } : {}),
              })
            : await tools.createPptx({
                title: args.title,
                slides: args.slides,
                ...(args.design !== undefined ? { design: args.design } : {}),
                ...(args.author !== undefined ? { author: args.author } : {}),
              });
        return ok(await tools.writePptxGated(core, args.path, content, args.expectedSha256));
      } catch (error) {
        return fail(
          (error as { code?: string }).code ?? "DOC_WRITE_FAILED",
          (error as Error).message,
        );
      }
    },
  );

  registry.tool(
    "ackit_doc_edit_pptx",
    "Edit PPTX slide text (every slide part, numeric order) with approval",
    {
      path: z.string().max(1024),
      oldString: z.string().min(1).max(9000),
      newString: z.string().max(9000),
      expectedReplacements: z.number().int().min(1).max(100).optional(),
    },
    async (args) => {
      try {
        const core = await tools.LocalCore.open(scopedEnv(root, env));
        return ok(
          await tools.editPptxGated(core, args.path, {
            oldString: args.oldString,
            newString: args.newString,
            ...(args.expectedReplacements !== undefined
              ? { expectedReplacements: args.expectedReplacements }
              : {}),
          }),
        );
      } catch (error) {
        return fail(
          (error as { code?: string }).code ?? "DOC_EDIT_FAILED",
          (error as Error).message,
        );
      }
    },
  );

  return {
    registered: [
      "ackit_text_read",
      "ackit_text_write",
      "ackit_doc_read",
      "ackit_doc_write_xlsx",
      "ackit_doc_write_docx",
      "ackit_doc_write_pdf",
      "ackit_doc_write_pptx",
      "ackit_doc_edit_docx",
      "ackit_doc_edit_pptx",
    ],
    reason: "managed",
  };
}
