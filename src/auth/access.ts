import { HttpError } from "../http";

const JWKS_TTL_MS = 60 * 60 * 1000;
const JWKS_MIN_REFRESH_MS = 60 * 1000;
const CLOCK_SKEW_SECONDS = 30;

interface JwksCache {
  teamDomain: string;
  fetchedAt: number;
  keys: Map<string, CryptoKey>;
}

let jwksCache: JwksCache | null = null;

function unauthorized(message: string): HttpError {
  return new HttpError(401, "unauthorized", message);
}

function base64UrlDecode(input: string): Uint8Array<ArrayBuffer> {
  const base64 = input.replace(/-/g, "+").replace(/_/g, "/");
  const padded = base64 + "=".repeat((4 - (base64.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function decodeJsonSegment(segment: string): Record<string, unknown> {
  const value: unknown = JSON.parse(new TextDecoder().decode(base64UrlDecode(segment)));
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("JWT segment is not an object");
  }
  return value as Record<string, unknown>;
}

function normalizeTeamDomain(value: string): string {
  return value.trim().replace(/^https:\/\//, "").replace(/\/+$/, "");
}

async function fetchJwks(teamDomain: string): Promise<Map<string, CryptoKey>> {
  const response = await fetch(`https://${teamDomain}/cdn-cgi/access/certs`);
  if (!response.ok) {
    throw new Error(`Failed to fetch Access JWKS: ${response.status}`);
  }
  const body = (await response.json()) as { keys?: unknown };
  const keys = new Map<string, CryptoKey>();
  if (!Array.isArray(body.keys)) {
    return keys;
  }
  for (const jwk of body.keys as (JsonWebKey & { kid?: string })[]) {
    if (jwk.kty !== "RSA" || typeof jwk.kid !== "string") {
      continue;
    }
    const key = await crypto.subtle.importKey(
      "jwk",
      jwk,
      { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
      false,
      ["verify"],
    );
    keys.set(jwk.kid, key);
  }
  return keys;
}

async function getSigningKey(teamDomain: string, kid: string): Promise<CryptoKey | undefined> {
  const now = Date.now();
  const cache = jwksCache?.teamDomain === teamDomain ? jwksCache : null;
  const fresh = cache !== null && now - cache.fetchedAt < JWKS_TTL_MS;
  const cached = fresh ? cache.keys.get(kid) : undefined;
  if (cached) {
    return cached;
  }
  // Refetch on expiry or on an unknown kid (key rotation), but not more than once per minute.
  if (cache === null || !fresh || now - cache.fetchedAt >= JWKS_MIN_REFRESH_MS) {
    jwksCache = { teamDomain, fetchedAt: now, keys: await fetchJwks(teamDomain) };
  }
  return jwksCache?.keys.get(kid);
}

/**
 * Verifies the Cloudflare Access JWT on the request and returns the user's email.
 * Throws a 401 HttpError if the token is missing or invalid.
 */
export async function verifyAccess(request: Request, env: Env): Promise<string> {
  const devEmail = (env.WEB_DEV_ACCESS_EMAIL ?? "").trim();
  if (devEmail) {
    const hostname = new URL(request.url).hostname;
    if (hostname !== "localhost" && hostname !== "127.0.0.1") {
      throw new HttpError(500, "server_misconfigured", "WEB_DEV_ACCESS_EMAIL must not be set outside local development");
    }
    return devEmail;
  }

  const token = request.headers.get("Cf-Access-Jwt-Assertion");
  if (!token) {
    throw unauthorized("Missing Cloudflare Access token");
  }

  const teamDomain = normalizeTeamDomain(env.ACCESS_TEAM_DOMAIN ?? "");
  const audience = (env.ACCESS_AUD ?? "").trim();
  if (!teamDomain || !audience) {
    throw new HttpError(500, "server_misconfigured", "Cloudflare Access is not configured");
  }

  const parts = token.split(".");
  if (parts.length !== 3) {
    throw unauthorized("Malformed Cloudflare Access token");
  }
  const [encodedHeader, encodedPayload, encodedSignature] = parts as [string, string, string];

  let header: Record<string, unknown>;
  let payload: Record<string, unknown>;
  let signature: Uint8Array<ArrayBuffer>;
  try {
    header = decodeJsonSegment(encodedHeader);
    payload = decodeJsonSegment(encodedPayload);
    signature = base64UrlDecode(encodedSignature);
  } catch {
    throw unauthorized("Malformed Cloudflare Access token");
  }

  if (header.alg !== "RS256" || typeof header.kid !== "string") {
    throw unauthorized("Unsupported Cloudflare Access token");
  }

  const key = await getSigningKey(teamDomain, header.kid);
  if (!key) {
    throw unauthorized("Unknown Cloudflare Access signing key");
  }

  const signedData = new TextEncoder().encode(`${encodedHeader}.${encodedPayload}`);
  const valid = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, signature, signedData);
  if (!valid) {
    throw unauthorized("Invalid Cloudflare Access token signature");
  }

  if (payload.iss !== `https://${teamDomain}`) {
    throw unauthorized("Invalid Cloudflare Access token issuer");
  }

  const aud = payload.aud;
  const audiences = Array.isArray(aud) ? aud : [aud];
  if (!audiences.includes(audience)) {
    throw unauthorized("Invalid Cloudflare Access token audience");
  }

  const nowSeconds = Math.floor(Date.now() / 1000);
  if (typeof payload.exp !== "number" || payload.exp + CLOCK_SKEW_SECONDS <= nowSeconds) {
    throw unauthorized("Cloudflare Access token has expired");
  }
  if (typeof payload.nbf === "number" && payload.nbf - CLOCK_SKEW_SECONDS > nowSeconds) {
    throw unauthorized("Cloudflare Access token is not yet valid");
  }

  if (typeof payload.email !== "string" || payload.email.length === 0) {
    throw unauthorized("Cloudflare Access token has no email");
  }
  return payload.email;
}
