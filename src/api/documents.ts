import { verifyAccess } from "../auth/access";
import { handleFilesApi } from "./files";
import { handleTokensApi } from "./tokens";
import { HttpError, assertSameOrigin, json, methodNotAllowed, noContent, readJsonBody } from "../http";
import {
  MAX_CONTENT_BYTES,
  MAX_PATH_LENGTH,
  createDocument,
  deleteDocument,
  documentExists,
  getDocument,
  listDocuments,
  moveDocument,
  moveFolder,
  parseLimit,
  searchDocuments,
  updateDocument,
  validateContent,
  validateExpectedUpdatedAt,
  validateFolder,
  validatePath,
} from "../storage/documents";

const DOCUMENTS_PREFIX = "/api/documents/";
const MAX_MOVE_BODY_BYTES = 4 * MAX_PATH_LENGTH + 1024;
// JSON escaping can expand content, so the body may be larger than the content limit.
const MAX_BODY_BYTES = 2 * MAX_CONTENT_BYTES + 4096;

function notFound(): HttpError {
  return new HttpError(404, "not_found", "Not found");
}

function asObject(body: unknown): Record<string, unknown> {
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    throw new HttpError(400, "invalid_body", "Request body must be a JSON object");
  }
  return body as Record<string, unknown>;
}

function pathFromUrl(pathname: string): string {
  try {
    return validatePath(decodeURIComponent(pathname.slice(DOCUMENTS_PREFIX.length)));
  } catch (error) {
    if (error instanceof URIError) {
      throw new HttpError(400, "invalid_path", "Path is not correctly encoded");
    }
    throw error;
  }
}

async function handleCollection(request: Request, env: Env, url: URL, actor: string): Promise<Response> {
  if (request.method === "GET") {
    const prefix = url.searchParams.get("prefix") ?? "";
    if (prefix.length > MAX_PATH_LENGTH) {
      throw new HttpError(400, "invalid_prefix", `Prefix must be at most ${MAX_PATH_LENGTH} characters`);
    }
    const limit = parseLimit(url.searchParams.get("limit"));
    const cursor = url.searchParams.get("cursor") ?? undefined;
    return json(await listDocuments(env.DB, { prefix, limit, cursor }));
  }

  if (request.method === "POST") {
    const body = asObject(await readJsonBody(request, MAX_BODY_BYTES));
    const path = validatePath(body.path);
    const content = validateContent(body.content);
    const created = await createDocument(env.DB, path, content, actor);
    if (!created) {
      throw new HttpError(409, "already_exists", "A document with this path already exists");
    }
    return json(created, 201);
  }

  return methodNotAllowed(["GET", "POST"]);
}

async function handleDocument(request: Request, env: Env, url: URL, actor: string): Promise<Response> {
  if (!["GET", "PUT", "DELETE"].includes(request.method)) {
    return methodNotAllowed(["GET", "PUT", "DELETE"]);
  }
  const path = pathFromUrl(url.pathname);

  if (request.method === "GET") {
    const document = await getDocument(env.DB, path);
    if (!document) {
      throw notFound();
    }
    return json(document);
  }

  if (request.method === "PUT") {
    const body = asObject(await readJsonBody(request, MAX_BODY_BYTES));
    const content = validateContent(body.content);
    const expectedUpdatedAt = validateExpectedUpdatedAt(body.expected_updated_at);
    const updated = await updateDocument(env.DB, path, content, actor, expectedUpdatedAt);
    if (!updated) {
      if (expectedUpdatedAt !== undefined && (await documentExists(env.DB, path))) {
        throw new HttpError(409, "conflict", "The document has changed since it was loaded");
      }
      throw notFound();
    }
    return json(updated);
  }

  assertSameOrigin(request);
  if (!(await deleteDocument(env.DB, path))) {
    throw notFound();
  }
  return noContent();
}

async function handleMoveDocument(request: Request, env: Env): Promise<Response> {
  if (request.method !== "POST") {
    return methodNotAllowed(["POST"]);
  }
  const body = asObject(await readJsonBody(request, MAX_MOVE_BODY_BYTES));
  const moved = await moveDocument(env.DB, validatePath(body.from), validatePath(body.to));
  if (!moved) {
    throw notFound();
  }
  return json(moved);
}

async function handleMoveFolder(request: Request, env: Env): Promise<Response> {
  if (request.method !== "POST") {
    return methodNotAllowed(["POST"]);
  }
  const body = asObject(await readJsonBody(request, MAX_MOVE_BODY_BYTES));
  const moved = await moveFolder(env.DB, validateFolder(body.from), validateFolder(body.to));
  if (moved === 0) {
    throw notFound();
  }
  return json({ moved });
}

async function handleSearch(request: Request, env: Env, url: URL): Promise<Response> {
  if (request.method !== "GET") {
    return methodNotAllowed(["GET"]);
  }
  const query = url.searchParams.get("q") ?? "";
  const limit = parseLimit(url.searchParams.get("limit"));
  return json({ items: await searchDocuments(env.DB, query, limit) });
}

export async function handleApi(request: Request, env: Env, url: URL): Promise<Response> {
  const actor = await verifyAccess(request, env);

  if (url.pathname === "/api/documents") {
    return handleCollection(request, env, url, actor);
  }
  // Not a document path: those always end in `.md`.
  if (url.pathname === "/api/documents/move") {
    return handleMoveDocument(request, env);
  }
  if (url.pathname.startsWith(DOCUMENTS_PREFIX)) {
    return handleDocument(request, env, url, actor);
  }
  if (url.pathname === "/api/folders/move") {
    return handleMoveFolder(request, env);
  }
  if (url.pathname === "/api/search") {
    return handleSearch(request, env, url);
  }
  if (url.pathname === "/api/files" || url.pathname.startsWith("/api/files/")) {
    return handleFilesApi(request, env, url, actor);
  }
  if (url.pathname === "/api/tokens" || url.pathname.startsWith("/api/tokens/")) {
    return handleTokensApi(request, env, url, actor);
  }
  throw notFound();
}
