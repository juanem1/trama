import { HttpError, assertSameOrigin, json, methodNotAllowed, readJsonBody } from "../http";
import { MAX_TOKEN_NAME_LENGTH, createToken, listTokens, revokeToken, validateTokenName } from "../storage/tokens";

const TOKENS_PREFIX = "/api/tokens/";
const MAX_BODY_BYTES = 4 * MAX_TOKEN_NAME_LENGTH + 1024;

/** `/api/tokens` and `/api/tokens/<id>`. The caller has already verified Access. */
export async function handleTokensApi(request: Request, env: Env, url: URL, actor: string): Promise<Response> {
  if (url.pathname === "/api/tokens") {
    if (request.method === "GET") {
      return json({ items: await listTokens(env.DB) });
    }
    if (request.method === "POST") {
      const body = await readJsonBody(request, MAX_BODY_BYTES);
      if (typeof body !== "object" || body === null || Array.isArray(body)) {
        throw new HttpError(400, "invalid_body", "Request body must be a JSON object");
      }
      const name = validateTokenName((body as Record<string, unknown>).name);
      return json(await createToken(env.DB, name, actor), 201);
    }
    return methodNotAllowed(["GET", "POST"]);
  }

  // Revoking is a DELETE: the token stays listed, marked as revoked.
  if (request.method !== "DELETE") {
    return methodNotAllowed(["DELETE"]);
  }
  assertSameOrigin(request);
  const id = url.pathname.slice(TOKENS_PREFIX.length);
  const revoked = id.includes("/") ? null : await revokeToken(env.DB, id);
  if (!revoked) {
    throw new HttpError(404, "not_found", "Not found");
  }
  return json(revoked);
}
