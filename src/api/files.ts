import { verifyAccess } from "../auth/access";
import { HttpError, assertSameOrigin, json, methodNotAllowed, noContent, readJsonBody } from "../http";
import { MAX_PATH_LENGTH, parseLimit } from "../storage/documents";
import {
  INLINE_TYPES,
  MAX_FILE_BYTES,
  OCTET_STREAM,
  createFile,
  deleteFile,
  fileExists,
  getFile,
  getFileRow,
  listFiles,
  moveFile,
  validateFilePath,
} from "../storage/files";

const API_PREFIX = "/api/files/";
const CONTENT_PREFIX = "/files/";
const MAX_MOVE_BODY_BYTES = 4 * MAX_PATH_LENGTH + 1024;

function notFound(): HttpError {
  return new HttpError(404, "not_found", "Not found");
}

function tooLarge(): HttpError {
  return new HttpError(413, "payload_too_large", `Files must be at most ${MAX_FILE_BYTES / (1024 * 1024)} MB`);
}

function pathFromUrl(pathname: string, prefix: string): string {
  try {
    return validateFilePath(decodeURIComponent(pathname.slice(prefix.length)));
  } catch (error) {
    if (error instanceof URIError) {
      throw new HttpError(400, "invalid_path", "Path is not correctly encoded");
    }
    throw error;
  }
}

/** Reads the raw request body, failing as soon as it grows past the limit. */
async function readUpload(request: Request): Promise<Uint8Array> {
  const declaredLength = Number(request.headers.get("Content-Length") ?? "0");
  if (declaredLength > MAX_FILE_BYTES) {
    throw tooLarge();
  }
  const bytes = new Uint8Array(Math.min(Math.max(declaredLength, 0), MAX_FILE_BYTES) || 64 * 1024);
  let buffer = bytes;
  let length = 0;
  if (request.body) {
    const reader = request.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      if (length + value.byteLength > MAX_FILE_BYTES) {
        await reader.cancel();
        throw tooLarge();
      }
      if (length + value.byteLength > buffer.byteLength) {
        const grown = new Uint8Array(Math.min(MAX_FILE_BYTES, Math.max(buffer.byteLength * 2, length + value.byteLength)));
        grown.set(buffer.subarray(0, length));
        buffer = grown;
      }
      buffer.set(value, length);
      length += value.byteLength;
    }
  }
  return buffer.subarray(0, length);
}

async function handleCollection(request: Request, env: Env, url: URL, actor: string): Promise<Response> {
  if (request.method === "GET") {
    const prefix = url.searchParams.get("prefix") ?? "";
    if (prefix.length > MAX_PATH_LENGTH) {
      throw new HttpError(400, "invalid_prefix", `Prefix must be at most ${MAX_PATH_LENGTH} characters`);
    }
    const limit = parseLimit(url.searchParams.get("limit"));
    const cursor = url.searchParams.get("cursor") ?? undefined;
    return json(await listFiles(env.DB, { prefix, limit, cursor }));
  }

  if (request.method === "POST") {
    // The body is the file itself, so the path travels in the query string.
    assertSameOrigin(request);
    const path = validateFilePath(url.searchParams.get("path") ?? "");
    if (await fileExists(env.DB, path)) {
      throw alreadyExists();
    }
    const bytes = await readUpload(request);
    const created = await createFile(env.DB, env.FILES, path, bytes, actor);
    if (!created) {
      throw alreadyExists();
    }
    return json(created, 201);
  }

  return methodNotAllowed(["GET", "POST"]);
}

function alreadyExists(): HttpError {
  return new HttpError(409, "already_exists", "A file with this path already exists");
}

async function handleFile(request: Request, env: Env, url: URL): Promise<Response> {
  const path = pathFromUrl(url.pathname, API_PREFIX);

  if (request.method === "GET") {
    const file = await getFile(env.DB, path);
    if (!file) {
      throw notFound();
    }
    return json(file);
  }

  if (request.method === "DELETE") {
    assertSameOrigin(request);
    if (!(await deleteFile(env.DB, env.FILES, path))) {
      throw notFound();
    }
    return noContent();
  }

  return methodNotAllowed(["GET", "DELETE"]);
}

async function handleMove(request: Request, env: Env): Promise<Response> {
  const body = await readJsonBody(request, MAX_MOVE_BODY_BYTES);
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    throw new HttpError(400, "invalid_body", "Request body must be a JSON object");
  }
  const { from, to } = body as Record<string, unknown>;
  const moved = await moveFile(env.DB, validateFilePath(from), validateFilePath(to));
  if (!moved) {
    throw notFound();
  }
  return json(moved);
}

/** `/api/files` and `/api/files/*`. The caller has already verified Access. */
export async function handleFilesApi(request: Request, env: Env, url: URL, actor: string): Promise<Response> {
  if (url.pathname === "/api/files") {
    return handleCollection(request, env, url, actor);
  }
  // Files have no POST of their own, so a POST here is always a move, even if a file is named "move".
  if (url.pathname === "/api/files/move" && request.method === "POST") {
    return handleMove(request, env);
  }
  return handleFile(request, env, url);
}

function contentDisposition(type: "inline" | "attachment", path: string): string {
  const name = path.slice(path.lastIndexOf("/") + 1);
  const fallback = name.replace(/[^\x20-\x7e]|["\\%]/g, "_");
  return `${type}; filename="${fallback}"; filename*=UTF-8''${encodeURIComponent(name)}`;
}

/** `GET /files/<path>`: the file's bytes, from R2. */
export async function handleFileContent(request: Request, env: Env, url: URL): Promise<Response> {
  await verifyAccess(request, env);
  if (request.method !== "GET") {
    return methodNotAllowed(["GET"]);
  }
  const path = pathFromUrl(url.pathname, CONTENT_PREFIX);
  const file = await getFileRow(env.DB, path);
  if (!file) {
    throw notFound();
  }
  // Only If-None-Match: other conditions would also come back without a body, and are not a 304.
  const conditions = new Headers();
  const ifNoneMatch = request.headers.get("If-None-Match");
  if (ifNoneMatch) {
    conditions.set("If-None-Match", ifNoneMatch);
  }
  const object = await env.FILES.get(file.r2_key, { onlyIf: conditions });
  if (!object) {
    throw notFound();
  }

  const inline = INLINE_TYPES.has(file.content_type);
  const headers = new Headers({
    "Content-Type": inline ? file.content_type : OCTET_STREAM,
    "Content-Disposition": contentDisposition(inline ? "inline" : "attachment", path),
    // Nothing served here may run script or reach the app, even if a browser renders it.
    // PDFs skip `sandbox`, which can stop browsers' built-in viewers; they cannot run script in this origin.
    "Content-Security-Policy":
      file.content_type === "application/pdf"
        ? "default-src 'none'; object-src 'self'; img-src 'self'; style-src 'unsafe-inline'"
        : "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox",
    "Cache-Control": "private, no-cache",
    ETag: object.httpEtag,
  });
  if (!("body" in object)) {
    return new Response(null, { status: 304, headers });
  }
  headers.set("Content-Length", String(object.size));
  return new Response(object.body, { headers });
}
