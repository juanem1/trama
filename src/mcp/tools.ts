import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { HttpError } from "../http";
import {
  MAX_LIMIT,
  MAX_PATH_LENGTH,
  DEFAULT_LIMIT,
  createDocument,
  deleteDocument,
  documentExists,
  getDocument,
  listDocuments,
  searchDocuments,
  updateDocument,
  validateContent,
  validateExpectedUpdatedAt,
  validatePath,
} from "../storage/documents";
import {
  IMAGE_TYPES,
  MAX_FILE_BYTES,
  createFile,
  deleteFile,
  fileExists,
  getFileRow,
  listFiles,
  moveFile,
  validateFilePath,
} from "../storage/files";

export interface ToolContext {
  env: Env;
  actor: string;
  /** The app's origin, for absolute file URLs. */
  origin: string;
}

const path = z.string().describe("Relative path, for example `notes/ideas.md` or `photos/beach.png`.");
const docPath = z.string().describe("Relative document path ending in `.md`, for example `notes/ideas.md`.");
const prefix = z.string().max(MAX_PATH_LENGTH).optional().describe("Only paths starting with this text, for example `notes/`.");
const limit = z.number().int().min(1).max(MAX_LIMIT).optional().describe(`Maximum items, 1 to ${MAX_LIMIT}. Default ${DEFAULT_LIMIT}.`);
const cursor = z.string().optional().describe("`next_cursor` from a previous call, to get the next page.");

function ok(data: Record<string, unknown>): CallToolResult {
  return { content: [{ type: "text", text: JSON.stringify(data) }], structuredContent: data };
}

function fail(code: string, message: string): CallToolResult {
  return { isError: true, content: [{ type: "text", text: `${code}: ${message}` }] };
}

function notFound(): HttpError {
  return new HttpError(404, "not_found", "Not found");
}

/** Runs a tool, turning validation and storage errors into tool errors the agent can read. */
async function run(handler: () => Promise<CallToolResult>): Promise<CallToolResult> {
  try {
    return await handler();
  } catch (error) {
    if (error instanceof HttpError) {
      return fail(error.code, error.message);
    }
    console.error(error);
    return fail("internal_error", "Internal server error");
  }
}

function fileUrl(filePath: string): string {
  return "/files/" + filePath.split("/").map(encodeURIComponent).join("/");
}

/** A markdown image for a file, as the editor writes it: the name without its extension as the alt text. */
function imageMarkdown(filePath: string): string {
  const name = filePath.slice(filePath.lastIndexOf("/") + 1);
  const dot = name.lastIndexOf(".");
  const alt = (dot > 0 ? name.slice(0, dot) : name).replace(/[\\[\]]/g, (char) => "\\" + char);
  return `![${alt}](${fileUrl(filePath).replace(/[()]/g, (char) => "\\" + char)})`;
}

function decodeBase64(data: string): Uint8Array {
  const clean = data.replace(/\s+/g, "");
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(clean) || clean.length % 4 === 1) {
    throw new HttpError(400, "invalid_data", "Data must be base64");
  }
  const padding = clean.endsWith("==") ? 2 : clean.endsWith("=") ? 1 : 0;
  if (Math.floor((clean.length * 3) / 4) - padding > MAX_FILE_BYTES) {
    throw new HttpError(413, "payload_too_large", `Files must be at most ${MAX_FILE_BYTES / (1024 * 1024)} MB`);
  }
  let binary: string;
  try {
    binary = atob(clean);
  } catch {
    throw new HttpError(400, "invalid_data", "Data must be base64");
  }
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function encodeBase64(bytes: Uint8Array): string {
  const chunks: string[] = [];
  const size = 0x8000;
  for (let i = 0; i < bytes.length; i += size) {
    chunks.push(String.fromCharCode(...bytes.subarray(i, i + size)));
  }
  return btoa(chunks.join(""));
}

export function registerTools(server: McpServer, { env, actor, origin }: ToolContext): void {
  const db = env.DB;

  server.registerTool(
    "list_documents",
    {
      description: "List markdown documents by path, in path order. Paginate with `cursor`.",
      inputSchema: { prefix, limit, cursor },
      annotations: { readOnlyHint: true },
    },
    (args) =>
      run(async () =>
        ok(await listDocuments(db, { prefix: args.prefix, limit: args.limit ?? DEFAULT_LIMIT, cursor: args.cursor })),
      ),
  );

  server.registerTool(
    "read_document",
    {
      description: "Read a document's raw markdown and metadata.",
      inputSchema: { path: docPath },
      annotations: { readOnlyHint: true },
    },
    (args) =>
      run(async () => {
        const document = await getDocument(db, validatePath(args.path));
        if (!document) {
          throw notFound();
        }
        return ok({ ...document });
      }),
  );

  server.registerTool(
    "create_document",
    {
      description:
        "Create a markdown document. Fails if the path already exists. The title is the first `# heading`, or the file name.",
      inputSchema: { path: docPath, content: z.string().describe("Raw markdown.") },
    },
    (args) =>
      run(async () => {
        const created = await createDocument(db, validatePath(args.path), validateContent(args.content), actor);
        if (!created) {
          throw new HttpError(409, "already_exists", "A document with this path already exists");
        }
        return ok({ ...created });
      }),
  );

  server.registerTool(
    "update_document",
    {
      description:
        "Replace a document's markdown. Fails if it does not exist. Pass `expected_updated_at` (from read_document) to fail with `conflict` if someone changed it since.",
      inputSchema: {
        path: docPath,
        content: z.string().describe("The new raw markdown, replacing all of it."),
        expected_updated_at: z
          .number()
          .int()
          .nonnegative()
          .optional()
          .describe("The document's `updated_at` when it was read. Optional."),
      },
      annotations: { destructiveHint: true, idempotentHint: true },
    },
    (args) =>
      run(async () => {
        const docPathValue = validatePath(args.path);
        const expected = validateExpectedUpdatedAt(args.expected_updated_at);
        const updated = await updateDocument(db, docPathValue, validateContent(args.content), actor, expected);
        if (!updated) {
          if (expected !== undefined && (await documentExists(db, docPathValue))) {
            throw new HttpError(409, "conflict", "The document has changed since it was read");
          }
          throw notFound();
        }
        return ok({ ...updated });
      }),
  );

  server.registerTool(
    "delete_document",
    {
      description: "Delete a document. This cannot be undone.",
      inputSchema: { path: docPath },
      annotations: { destructiveHint: true, idempotentHint: true },
    },
    (args) =>
      run(async () => {
        const docPathValue = validatePath(args.path);
        if (!(await deleteDocument(db, docPathValue))) {
          throw notFound();
        }
        return ok({ deleted: docPathValue });
      }),
  );

  server.registerTool(
    "search_documents",
    {
      description: "Full-text search over document paths, titles, and content. Results are ranked, with a snippet.",
      inputSchema: { query: z.string().describe("Words to search for. Every word must match."), limit },
      annotations: { readOnlyHint: true },
    },
    (args) => run(async () => ok({ items: await searchDocuments(db, args.query, args.limit ?? DEFAULT_LIMIT) })),
  );

  server.registerTool(
    "upload_file",
    {
      description: `Upload a file (not markdown) up to ${MAX_FILE_BYTES / (1024 * 1024)} MB. Fails if the path already exists. For images, the result includes a \`markdown\` reference to paste into a document.`,
      inputSchema: { path, data: z.string().describe("The file's bytes, base64-encoded.") },
    },
    (args) =>
      run(async () => {
        const filePath = validateFilePath(args.path);
        const bytes = decodeBase64(args.data);
        const exists = () => new HttpError(409, "already_exists", "A file with this path already exists");
        if (await fileExists(db, filePath)) {
          throw exists();
        }
        const created = await createFile(db, env.FILES, filePath, bytes, actor);
        if (!created) {
          throw exists();
        }
        return ok(IMAGE_TYPES.has(created.content_type) ? { ...created, markdown: imageMarkdown(filePath) } : { ...created });
      }),
  );

  server.registerTool(
    "list_files",
    {
      description: "List uploaded files by path, in path order. Paginate with `cursor`.",
      inputSchema: { prefix, limit, cursor },
      annotations: { readOnlyHint: true },
    },
    (args) =>
      run(async () =>
        ok(await listFiles(db, { prefix: args.prefix, limit: args.limit ?? DEFAULT_LIMIT, cursor: args.cursor })),
      ),
  );

  server.registerTool(
    "get_file",
    {
      description: "Get a file's bytes. Images come back as image content; other files as a base64 resource.",
      inputSchema: { path },
      annotations: { readOnlyHint: true },
    },
    (args) =>
      run(async () => {
        const filePath = validateFilePath(args.path);
        const row = await getFileRow(db, filePath);
        const object = row ? await env.FILES.get(row.r2_key) : null;
        if (!row || !object) {
          throw notFound();
        }
        const { r2_key: _key, ...meta } = row;
        const data = encodeBase64(new Uint8Array(await object.arrayBuffer()));
        const metadata = { type: "text" as const, text: JSON.stringify(meta) };
        if (IMAGE_TYPES.has(row.content_type)) {
          return { content: [metadata, { type: "image", data, mimeType: row.content_type }] };
        }
        return {
          content: [
            metadata,
            { type: "resource", resource: { uri: origin + fileUrl(filePath), mimeType: row.content_type, blob: data } },
          ],
        };
      }),
  );

  server.registerTool(
    "move_file",
    {
      description:
        "Move or rename a file. Fails if the new path is taken. References to the old path in documents are not rewritten.",
      inputSchema: { from: path.describe("The file's current path."), to: path.describe("The new path.") },
      annotations: { destructiveHint: false },
    },
    (args) =>
      run(async () => {
        const moved = await moveFile(db, validateFilePath(args.from), validateFilePath(args.to));
        if (!moved) {
          throw notFound();
        }
        return ok({ ...moved });
      }),
  );

  server.registerTool(
    "delete_file",
    {
      description: "Delete a file. This cannot be undone, and documents that embed it will show a broken image.",
      inputSchema: { path },
      annotations: { destructiveHint: true, idempotentHint: true },
    },
    (args) =>
      run(async () => {
        const filePath = validateFilePath(args.path);
        if (!(await deleteFile(db, env.FILES, filePath))) {
          throw notFound();
        }
        return ok({ deleted: filePath });
      }),
  );
}
