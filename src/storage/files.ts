import { HttpError } from "../http";
import { decodeCursor, encodeCursor, isUniqueViolation, validateRelativePath } from "./documents";

export const MAX_FILE_BYTES = 10 * 1024 * 1024;
export const OCTET_STREAM = "application/octet-stream";

/** Raster image types: the only files documents can embed. SVG is never one of them. */
export const IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/gif", "image/webp", "image/avif"]);

/** Types served inline. Everything else is served as a download. */
export const INLINE_TYPES = new Set([...IMAGE_TYPES, "application/pdf"]);

export interface FileMeta {
  path: string;
  content_type: string;
  size: number;
  created_at: number;
  created_by: string;
}

interface FileRow extends FileMeta {
  r2_key: string;
}

const META_COLUMNS = "path, content_type, size, created_at, created_by";

/** A file is anything that is not a markdown document. */
export function validateFilePath(value: unknown): string {
  const path = validateRelativePath(value);
  if (/\.md$/i.test(path)) {
    throw new HttpError(400, "invalid_path", "Markdown files are documents: create a document instead");
  }
  return path;
}

function startsWith(bytes: Uint8Array, signature: number[], offset = 0): boolean {
  return bytes.length >= offset + signature.length && signature.every((byte, index) => bytes[offset + index] === byte);
}

function ascii(text: string): number[] {
  return [...text].map((char) => char.charCodeAt(0));
}

/** ISO base media files (AVIF) list their brands in a leading `ftyp` box. */
function hasBrand(bytes: Uint8Array, brands: string[]): boolean {
  if (!startsWith(bytes, ascii("ftyp"), 4)) {
    return false;
  }
  const size = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(0);
  const end = Math.min(size, bytes.length);
  const wanted = brands.map(ascii);
  // The major brand at 8, then compatible brands from 16.
  for (let offset = 8; offset + 4 <= end; offset += offset === 8 ? 8 : 4) {
    if (wanted.some((brand) => startsWith(bytes, brand, offset))) {
      return true;
    }
  }
  return false;
}

/**
 * The content type, from the file's magic bytes only. The name and the
 * declared type are never trusted. Unrecognized content is an octet stream.
 */
export function detectContentType(bytes: Uint8Array): string {
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "image/png";
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return "image/jpeg";
  if (startsWith(bytes, ascii("GIF87a")) || startsWith(bytes, ascii("GIF89a"))) return "image/gif";
  if (startsWith(bytes, ascii("RIFF")) && startsWith(bytes, ascii("WEBP"), 8)) return "image/webp";
  if (hasBrand(bytes, ["avif", "avis"])) return "image/avif";
  if (startsWith(bytes, ascii("%PDF-"))) return "application/pdf";
  return OCTET_STREAM;
}

export async function listFiles(
  db: D1Database,
  options: { prefix?: string; limit: number; cursor?: string },
): Promise<{ items: FileMeta[]; next_cursor: string | null }> {
  const prefix = options.prefix ?? "";
  const after = options.cursor ? decodeCursor(options.cursor) : "";
  const { results } = await db
    .prepare(
      `SELECT ${META_COLUMNS} FROM files
       WHERE substr(path, 1, length(?1)) = ?1 AND path > ?2
       ORDER BY path LIMIT ?3`,
    )
    .bind(prefix, after, options.limit + 1)
    .all<FileMeta>();

  const hasMore = results.length > options.limit;
  const items = hasMore ? results.slice(0, options.limit) : results;
  const last = items[items.length - 1];
  return { items, next_cursor: hasMore && last ? encodeCursor(last.path) : null };
}

export async function getFileRow(db: D1Database, path: string): Promise<FileRow | null> {
  return db.prepare(`SELECT ${META_COLUMNS}, r2_key FROM files WHERE path = ?1`).bind(path).first<FileRow>();
}

export async function getFile(db: D1Database, path: string): Promise<FileMeta | null> {
  return db.prepare(`SELECT ${META_COLUMNS} FROM files WHERE path = ?1`).bind(path).first<FileMeta>();
}

export async function fileExists(db: D1Database, path: string): Promise<boolean> {
  return (await db.prepare("SELECT 1 FROM files WHERE path = ?1").bind(path).first()) !== null;
}

/**
 * Stores the bytes in R2 under a random key, then records the file in D1.
 * Resolves to null if a file already exists at `path`.
 */
export async function createFile(
  db: D1Database,
  bucket: R2Bucket,
  path: string,
  bytes: Uint8Array,
  actor: string,
): Promise<FileMeta | null> {
  const id = crypto.randomUUID();
  const key = `files/${id}`;
  const contentType = detectContentType(bytes);
  await bucket.put(key, bytes, { httpMetadata: { contentType } });

  let created: FileMeta | null;
  try {
    created = await db
      .prepare(
        `INSERT INTO files (id, path, r2_key, content_type, size, created_at, created_by)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
         ON CONFLICT (path) DO NOTHING
         RETURNING ${META_COLUMNS}`,
      )
      .bind(id, path, key, contentType, bytes.byteLength, Date.now(), actor)
      .first<FileMeta>();
  } catch (error) {
    await bucket.delete(key);
    throw error;
  }
  if (!created) {
    await bucket.delete(key);
  }
  return created;
}

export async function moveFile(db: D1Database, from: string, to: string): Promise<FileMeta | null> {
  if (from === to) {
    throw new HttpError(400, "invalid_path", "The new path must be different");
  }
  try {
    return await db
      .prepare(`UPDATE files SET path = ?2 WHERE path = ?1 RETURNING ${META_COLUMNS}`)
      .bind(from, to)
      .first<FileMeta>();
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw new HttpError(409, "already_exists", "A file with this path already exists");
    }
    throw error;
  }
}

/** Deletes the record, then the bytes. Resolves false if there was no file at `path`. */
export async function deleteFile(db: D1Database, bucket: R2Bucket, path: string): Promise<boolean> {
  const row = await db.prepare("DELETE FROM files WHERE path = ?1 RETURNING r2_key").bind(path).first<{ r2_key: string }>();
  if (!row) {
    return false;
  }
  try {
    await bucket.delete(row.r2_key);
  } catch (error) {
    // The record is gone, so the object is unreachable; it only costs storage.
    console.error(`Failed to delete R2 object ${row.r2_key}`, error);
  }
  return true;
}
