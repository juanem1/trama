# Security

> Status: design phase. These are requirements for the implementation, not a description of existing code.

Trama is a private workspace for one owner and one or two collaborators. Unauthenticated parties must not be able to read or write anything.

## Threat model

| Threat | Mitigation |
|---|---|
| Anonymous access to the UI, API, or images | Cloudflare Access in front of the whole hostname, with an email allowlist. |
| Bypassing Access (for example, hitting the `*.workers.dev` URL directly) | `workers_dev` is disabled. The Worker independently validates the Access JWT on `/api/*` and `/img/*`. |
| Stolen or leaked MCP token | Tokens are shown only once and stored only as a hash. They are revocable, and their last use is tracked. |
| Stored XSS through markdown | The renderer builds DOM nodes from `marked` tokens, never parses or emits raw HTML, sanitizes URLs, and runs under a strict CSP. |
| Malicious image uploads (SVG with script, polyglots) | Raster types only (no SVG). Uploads are validated by magic bytes, and images are served with `nosniff`. |
| CSRF on the JSON API | Writes require a JSON content type, and the Worker checks the `Origin` header. |
| Public R2 objects | The bucket is private, and every image is served through the Worker after authentication. |

## Human authentication: Cloudflare Access

- An Access **self-hosted application** covers the app's hostname. Its *Allow* policy lists explicit emails (owner plus collaborators). The identity provider is the One-time PIN or GitHub.
- Access adds `Cf-Access-Jwt-Assertion` to every authenticated request. For `/api/*` and `/img/*`, the Worker:
  1. Fetches the team's JWKS from `https://<team>.cloudflareaccess.com/cdn-cgi/access/certs` and caches it.
  2. Verifies the RS256 signature with **WebCrypto** (no JWT library).
  3. Checks `aud` against the application's AUD tag, checks `iss` against the team domain, and checks `exp` and `nbf`.
  4. Uses the `email` claim as the actor identity.
- The team domain and AUD tag are Worker configuration (vars), not secrets.
- If the JWT is missing or invalid, the Worker returns `401`. There is no fallback authentication path in production.

### Local development bypass

- `DEV_ACCESS_EMAIL` exists only for `wrangler dev`. Set it in `.dev.vars`, never in `wrangler.jsonc` or in production.
- When it is set, requests to `localhost` or `127.0.0.1` skip the JWT check and use that email as the actor. For any other host, the Worker fails closed with `500 server_misconfigured`.
- It never applies to `/mcp`.

## Agent authentication: MCP bearer tokens

- A second Access application covers only the `/mcp` path with a **Bypass** policy, so that non-browser clients can connect.
- The Worker requires `Authorization: Bearer <token>` on `/mcp`. It never accepts Access cookies or JWTs on this path.
- Token format: `trama_` followed by 32 random bytes from `crypto.getRandomValues`, encoded as base64url.
- Storage: only the hex SHA-256 of the token is stored. Because the tokens are high-entropy, a fast hash is enough.
- Lifecycle: tokens are created and revoked from the UI, which is behind Access. The plaintext is displayed exactly once. Each use updates `last_used_at`.
- An MCP token grants full read/write access to documents and images. There are no scopes in v1.

## Content safety

### Markdown rendering

- Raw HTML in markdown is rendered as escaped text, never as HTML.
- Link URLs allow only `http:`, `https:`, `mailto:`, and relative URLs. Image URLs allow only relative URLs (`/img/...`), because the CSP blocks external images.
- All text output is escaped. The renderer builds DOM nodes from `marked` tokens with `textContent`, and never uses `innerHTML`.
- Pasted HTML in the editor is parsed in an inert document (`DOMParser`) and rebuilt from scratch with only the supported elements; links and images go through the same URL filters.

### Image uploads

- Allowed types: `image/png`, `image/jpeg`, `image/gif`, `image/webp`, `image/avif`. **SVG is rejected.**
- The type is detected from magic bytes. The client-declared `Content-Type` and file extension are not trusted.
- The maximum size is 10 MB. Through MCP, base64 payloads are capped by the same decoded limit.
- Images are served with:
  - the stored `Content-Type`
  - `X-Content-Type-Options: nosniff`
  - `Content-Disposition: inline`
  - `Cache-Control: private`

## HTTP headers

All responses from the Worker include the headers below. Static assets do not pass through the Worker, so `public/_headers` sets the same headers on them:

```
Content-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'
X-Content-Type-Options: nosniff
Referrer-Policy: no-referrer
```

## Secrets and configuration

- The Worker needs no shared secrets for authentication. The Access AUD tag and team domain are public identifiers.
- Never commit `.dev.vars`, tokens, or account IDs that are not meant to be public.
