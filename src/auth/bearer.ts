import { HttpError } from "../http";
import { TOKEN_PREFIX, authenticateToken } from "../storage/tokens";

function unauthorized(message: string): HttpError {
  return new HttpError(401, "unauthorized", message);
}

/**
 * Verifies the MCP bearer token and returns the actor, `token:<name>`.
 * Only the Authorization header is read: Access cookies and JWTs are never accepted here.
 */
export async function verifyBearer(request: Request, env: Env): Promise<string> {
  const header = request.headers.get("Authorization") ?? "";
  const match = /^Bearer[ \t]+(\S+)[ \t]*$/i.exec(header);
  if (!match) {
    throw unauthorized("Missing bearer token");
  }
  const token = match[1]!;
  if (!token.startsWith(TOKEN_PREFIX)) {
    throw unauthorized("Invalid bearer token");
  }
  const name = await authenticateToken(env.DB, token);
  if (name === null) {
    throw unauthorized("Invalid bearer token");
  }
  return `token:${name}`;
}
