import { HttpError } from "../http";

export const MAX_PATH_LENGTH = 512;
export const MAX_CONTENT_BYTES = 1024 * 1024;
export const DEFAULT_LIMIT = 50;
export const MAX_LIMIT = 200;
const MAX_QUERY_LENGTH = 256;

export interface DocumentSummary {
  path: string;
  title: string;
  updated_at: number;
}

export interface DocumentMeta extends DocumentSummary {
  created_at: number;
  created_by: string;
  updated_by: string;
}

export interface Document extends DocumentMeta {
  content: string;
}

export interface SearchResult {
  path: string;
  title: string;
  snippet: string;
}

const META_COLUMNS = "path, title, created_at, updated_at, created_by, updated_by";

function badRequest(code: string, message: string): HttpError {
  return new HttpError(400, code, message);
}

export function validatePath(path: unknown): string {
  if (typeof path !== "string" || path.length === 0) {
    throw badRequest("invalid_path", "Path is required");
  }
  if (path.length > MAX_PATH_LENGTH) {
    throw badRequest("invalid_path", `Path must be at most ${MAX_PATH_LENGTH} characters`);
  }
  if (path.startsWith("/")) {
    throw badRequest("invalid_path", "Path must be relative");
  }
  if (!path.endsWith(".md")) {
    throw badRequest("invalid_path", "Path must end in .md");
  }
  // Control characters (U+0000–U+001F, U+007F) are never valid in a path.
  if (/[\u0000-\u001f\u007f]/.test(path)) {
    throw badRequest("invalid_path", "Path must not contain control characters");
  }
  for (const segment of path.split("/")) {
    if (segment === "" || segment === "." || segment === "..") {
      throw badRequest("invalid_path", "Path segments must not be empty, '.' or '..'");
    }
  }
  return path;
}

export function validateContent(content: unknown): string {
  if (typeof content !== "string") {
    throw badRequest("invalid_content", "Content must be a string");
  }
  if (new TextEncoder().encode(content).byteLength > MAX_CONTENT_BYTES) {
    throw new HttpError(413, "payload_too_large", `Content must be at most ${MAX_CONTENT_BYTES} bytes`);
  }
  return content;
}

export function parseLimit(value: string | null): number {
  if (value === null || value === "") {
    return DEFAULT_LIMIT;
  }
  const limit = Number(value);
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_LIMIT) {
    throw badRequest("invalid_limit", `Limit must be an integer between 1 and ${MAX_LIMIT}`);
  }
  return limit;
}

/** The first level-1 ATX heading outside code fences, or the file name without `.md`. */
export function deriveTitle(path: string, content: string): string {
  let fence: string | null = null;
  for (const line of content.split(/\r?\n/)) {
    const fenceMatch = /^ {0,3}(`{3,}|~{3,})/.exec(line);
    if (fenceMatch) {
      const marker = fenceMatch[1]!;
      if (fence === null) {
        fence = marker;
      } else if (marker[0] === fence[0] && marker.length >= fence.length) {
        fence = null;
      }
      continue;
    }
    if (fence !== null) {
      continue;
    }
    const heading = /^ {0,3}#[ \t]+(.*?)(?:[ \t]+#+)?[ \t]*$/.exec(line);
    if (heading && heading[1]!.trim() !== "") {
      return heading[1]!.trim();
    }
  }
  const fileName = path.slice(path.lastIndexOf("/") + 1);
  return fileName.slice(0, -".md".length);
}

function encodeCursor(path: string): string {
  const bytes = new TextEncoder().encode(path);
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function decodeCursor(cursor: string): string {
  try {
    const base64 = cursor.replace(/-/g, "+").replace(/_/g, "/");
    const binary = atob(base64 + "=".repeat((4 - (base64.length % 4)) % 4));
    const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: false }).decode(bytes);
  } catch {
    throw badRequest("invalid_cursor", "Cursor is invalid");
  }
}

export async function listDocuments(
  db: D1Database,
  options: { prefix?: string; limit: number; cursor?: string },
): Promise<{ items: DocumentSummary[]; next_cursor: string | null }> {
  const prefix = options.prefix ?? "";
  const after = options.cursor ? decodeCursor(options.cursor) : "";
  const { results } = await db
    .prepare(
      `SELECT path, title, updated_at FROM documents
       WHERE substr(path, 1, length(?1)) = ?1 AND path > ?2
       ORDER BY path LIMIT ?3`,
    )
    .bind(prefix, after, options.limit + 1)
    .all<DocumentSummary>();

  const hasMore = results.length > options.limit;
  const items = hasMore ? results.slice(0, options.limit) : results;
  const last = items[items.length - 1];
  return { items, next_cursor: hasMore && last ? encodeCursor(last.path) : null };
}

export async function getDocument(db: D1Database, path: string): Promise<Document | null> {
  return db
    .prepare(`SELECT ${META_COLUMNS}, content FROM documents WHERE path = ?1`)
    .bind(path)
    .first<Document>();
}

export async function createDocument(
  db: D1Database,
  path: string,
  content: string,
  actor: string,
): Promise<DocumentMeta | null> {
  const now = Date.now();
  return db
    .prepare(
      `INSERT INTO documents (path, title, content, created_at, updated_at, created_by, updated_by)
       VALUES (?1, ?2, ?3, ?4, ?4, ?5, ?5)
       ON CONFLICT (path) DO NOTHING
       RETURNING ${META_COLUMNS}`,
    )
    .bind(path, deriveTitle(path, content), content, now, actor)
    .first<DocumentMeta>();
}

export function validateExpectedUpdatedAt(value: unknown): number | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    throw badRequest("invalid_expected_updated_at", "expected_updated_at must be a non-negative integer");
  }
  return value;
}

/**
 * Updates a document. With `expectedUpdatedAt`, the update only applies if the
 * document has not changed since then (optimistic concurrency).
 */
export async function updateDocument(
  db: D1Database,
  path: string,
  content: string,
  actor: string,
  expectedUpdatedAt?: number,
): Promise<DocumentMeta | null> {
  return db
    .prepare(
      `UPDATE documents SET title = ?2, content = ?3, updated_at = max(?4, updated_at + 1), updated_by = ?5
       WHERE path = ?1 AND (?6 IS NULL OR updated_at = ?6)
       RETURNING ${META_COLUMNS}`,
    )
    .bind(path, deriveTitle(path, content), content, Date.now(), actor, expectedUpdatedAt ?? null)
    .first<DocumentMeta>();
}

export async function documentExists(db: D1Database, path: string): Promise<boolean> {
  return (await db.prepare("SELECT 1 FROM documents WHERE path = ?1").bind(path).first()) !== null;
}

export async function deleteDocument(db: D1Database, path: string): Promise<boolean> {
  const result = await db.prepare("DELETE FROM documents WHERE path = ?1").bind(path).run();
  return result.meta.changes > 0;
}

/** Quotes every term so user input can never be parsed as FTS5 syntax. */
export function toFtsQuery(query: string): string {
  return query
    .split(/\s+/)
    .filter((term) => term !== "")
    .map((term) => `"${term.replace(/"/g, '""')}"`)
    .join(" ");
}

export async function searchDocuments(
  db: D1Database,
  query: string,
  limit: number,
): Promise<SearchResult[]> {
  if (query.length > MAX_QUERY_LENGTH) {
    throw badRequest("invalid_query", `Query must be at most ${MAX_QUERY_LENGTH} characters`);
  }
  const match = toFtsQuery(query);
  if (match === "") {
    throw badRequest("invalid_query", "Query is required");
  }
  const { results } = await db
    .prepare(
      `SELECT d.path AS path, d.title AS title,
              snippet(documents_fts, -1, '', '', '…', 16) AS snippet
       FROM documents_fts
       JOIN documents d ON d.id = documents_fts.rowid
       WHERE documents_fts MATCH ?1
       ORDER BY bm25(documents_fts)
       LIMIT ?2`,
    )
    .bind(match, limit)
    .all<SearchResult>();
  return results;
}
