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

/** The checks shared by document and file paths. */
export function validateRelativePath(path: unknown): string {
  if (typeof path !== "string" || path.length === 0) {
    throw badRequest("invalid_path", "Path is required");
  }
  if (path.length > MAX_PATH_LENGTH) {
    throw badRequest("invalid_path", `Path must be at most ${MAX_PATH_LENGTH} characters`);
  }
  if (path.startsWith("/")) {
    throw badRequest("invalid_path", "Path must be relative");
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

export function validatePath(value: unknown): string {
  const path = validateRelativePath(value);
  if (!path.endsWith(".md")) {
    throw badRequest("invalid_path", "Path must end in .md");
  }
  if (path.endsWith("/.md") || path === ".md") {
    throw badRequest("invalid_path", "File name must not be empty");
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

export function encodeCursor(path: string): string {
  const bytes = new TextEncoder().encode(path);
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function decodeCursor(cursor: string): string {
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

export function isUniqueViolation(error: unknown): boolean {
  return error instanceof Error && /UNIQUE constraint failed/i.test(error.message);
}

function alreadyExists(): HttpError {
  return new HttpError(409, "already_exists", "A document with this path already exists");
}

/**
 * Moves a document to a new path. The content and `updated_at` are kept; only
 * the title is recomputed, because it can come from the file name.
 */
export async function moveDocument(db: D1Database, from: string, to: string): Promise<DocumentMeta | null> {
  if (from === to) {
    throw badRequest("invalid_path", "The new path must be different");
  }
  const document = await getDocument(db, from);
  if (!document) {
    return null;
  }
  let moved: DocumentMeta | null;
  try {
    moved = await db
      .prepare(
        `UPDATE documents SET path = ?2, title = ?3
         WHERE path = ?1 AND updated_at = ?4
         RETURNING ${META_COLUMNS}`,
      )
      .bind(from, to, deriveTitle(to, document.content), document.updated_at)
      .first<DocumentMeta>();
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw alreadyExists();
    }
    throw error;
  }
  if (!moved && (await documentExists(db, from))) {
    throw new HttpError(409, "conflict", "The document changed while it was being moved");
  }
  return moved;
}

/** A folder is a path prefix without the trailing slash, for example `notes/ideas`. */
export function validateFolder(folder: unknown): string {
  if (typeof folder !== "string" || folder.length === 0) {
    throw badRequest("invalid_folder", "Folder is required");
  }
  if (folder.length > MAX_PATH_LENGTH) {
    throw badRequest("invalid_folder", `Folder must be at most ${MAX_PATH_LENGTH} characters`);
  }
  if (/[\u0000-\u001f\u007f]/.test(folder)) {
    throw badRequest("invalid_folder", "Folder must not contain control characters");
  }
  for (const segment of folder.split("/")) {
    if (segment === "" || segment === "." || segment === "..") {
      throw badRequest("invalid_folder", "Folder segments must not be empty, '.' or '..'");
    }
  }
  return folder;
}

// Valid paths never contain control characters, so this prefix cannot collide with a document or file.
const MOVE_PREFIX = "\u0001move/";
// Folders are shared by documents and files. Table names are constants, never input.
const FOLDER_TABLES = ["documents", "files"] as const;

/** Moves every document and file under `from/` to `to/`, atomically. Returns how many moved. */
export async function moveFolder(db: D1Database, from: string, to: string): Promise<number> {
  if (to === from || to.startsWith(`${from}/`)) {
    throw badRequest("invalid_folder", "A folder cannot be moved into itself");
  }
  const source = `${from}/`;
  const target = `${to}/`;
  const prefixed = (table: string, prefix: string) =>
    db
      .prepare(`SELECT path FROM ${table} WHERE substr(path, 1, length(?1)) = ?1`)
      .bind(prefix)
      .all<{ path: string }>()
      .then(({ results }) => results.map((row) => row.path));

  let total = 0;
  for (const table of FOLDER_TABLES) {
    const moving = await prefixed(table, source);
    total += moving.length;
    const movingSet = new Set(moving);
    const nextPaths = new Set<string>();
    for (const path of moving) {
      const next = target + path.slice(source.length);
      if (next.length > MAX_PATH_LENGTH) {
        throw badRequest("invalid_path", `Path must be at most ${MAX_PATH_LENGTH} characters: ${next}`);
      }
      nextPaths.add(next);
    }
    for (const existing of await prefixed(table, target)) {
      if (nextPaths.has(existing) && !movingSet.has(existing)) {
        throw new HttpError(409, "already_exists", `Something already exists at ${existing}`);
      }
    }
  }
  if (total === 0) {
    return 0;
  }

  // Two steps per table, so items in the same move never collide with each other mid-update.
  const rename = (table: string, fromPrefix: string, toPrefix: string) =>
    db
      .prepare(
        `UPDATE ${table} SET path = ?2 || substr(path, length(?1) + 1)
         WHERE substr(path, 1, length(?1)) = ?1
         RETURNING path`,
      )
      .bind(fromPrefix, toPrefix);
  try {
    const results = await db.batch<{ path: string }>(
      FOLDER_TABLES.flatMap((table) => [rename(table, source, MOVE_PREFIX), rename(table, MOVE_PREFIX, target)]),
    );
    // `meta.changes` also counts the FTS trigger writes, so count the returned rows of the second steps.
    return results.filter((_, index) => index % 2 === 1).reduce((sum, result) => sum + result.results.length, 0);
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw new HttpError(409, "already_exists", "Something already exists at the new path");
    }
    throw error;
  }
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
