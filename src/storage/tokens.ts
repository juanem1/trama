import { HttpError } from "../http";

export const TOKEN_PREFIX = "trama_";
export const MAX_TOKEN_NAME_LENGTH = 64;
const TOKEN_BYTES = 32;

export interface TokenMeta {
  id: string;
  name: string;
  created_at: number;
  created_by: string;
  last_used_at: number | null;
  revoked_at: number | null;
}

const META_COLUMNS = "id, name, created_at, created_by, last_used_at, revoked_at";

export function validateTokenName(value: unknown): string {
  if (typeof value !== "string" || value.trim() === "") {
    throw new HttpError(400, "invalid_name", "Name is required");
  }
  const name = value.trim();
  if (name.length > MAX_TOKEN_NAME_LENGTH) {
    throw new HttpError(400, "invalid_name", `Name must be at most ${MAX_TOKEN_NAME_LENGTH} characters`);
  }
  if (/[\u0000-\u001f\u007f]/.test(name)) {
    throw new HttpError(400, "invalid_name", "Name must not contain control characters");
  }
  return name;
}

function base64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** Tokens are high-entropy, so a fast hash is enough. */
export async function hashToken(token: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** Creates a token. The plaintext is returned here once and never stored. */
export async function createToken(
  db: D1Database,
  name: string,
  actor: string,
): Promise<TokenMeta & { token: string }> {
  const token = TOKEN_PREFIX + base64Url(crypto.getRandomValues(new Uint8Array(TOKEN_BYTES)));
  const created = await db
    .prepare(
      `INSERT INTO api_tokens (id, name, token_hash, created_at, created_by)
       VALUES (?1, ?2, ?3, ?4, ?5)
       RETURNING ${META_COLUMNS}`,
    )
    .bind(crypto.randomUUID(), name, await hashToken(token), Date.now(), actor)
    .first<TokenMeta>();
  if (!created) {
    throw new Error("Failed to create token");
  }
  return { ...created, token };
}

export async function listTokens(db: D1Database): Promise<TokenMeta[]> {
  const { results } = await db
    .prepare(`SELECT ${META_COLUMNS} FROM api_tokens ORDER BY created_at DESC`)
    .all<TokenMeta>();
  return results;
}

/** Revokes a token. Resolves to null if there is no token with this id. */
export async function revokeToken(db: D1Database, id: string): Promise<TokenMeta | null> {
  return db
    .prepare(
      `UPDATE api_tokens SET revoked_at = coalesce(revoked_at, ?2)
       WHERE id = ?1
       RETURNING ${META_COLUMNS}`,
    )
    .bind(id, Date.now())
    .first<TokenMeta>();
}

/** The name of the token if it is known and not revoked, recording its use. */
export async function authenticateToken(db: D1Database, token: string): Promise<string | null> {
  const row = await db
    .prepare(
      `UPDATE api_tokens SET last_used_at = ?2
       WHERE token_hash = ?1 AND revoked_at IS NULL
       RETURNING name`,
    )
    .bind(await hashToken(token), Date.now())
    .first<{ name: string }>();
  return row?.name ?? null;
}
