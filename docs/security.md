# Security

Trama is a private workspace for one owner and one or two collaborators. Unauthenticated parties must not be able to read or write anything.

## Threat model

| Threat | Mitigation |
|---|---|
| Anonymous access to the UI, API, or files | Cloudflare Access in front of the whole hostname, with an email allowlist. |
| Bypassing Access (for example, hitting the `*.workers.dev` URL directly) | `workers_dev` is disabled. The Worker independently validates the Access JWT on `/api/*` and `/files/*`. |
| Stolen or leaked MCP token | Tokens are shown only once and stored only as a hash. They are revocable, and their last use is tracked. |
| Stored XSS through markdown | The renderer builds DOM nodes from `marked` tokens, never parses or emits raw HTML, sanitizes URLs, and runs under a strict CSP. |
| Malicious uploads (HTML, SVG with script, polyglots) | The type comes from magic bytes. Only raster images and PDFs are served inline; everything else is a download, with `nosniff` and a sandboxing CSP. |
| CSRF on the JSON API | Writes check the `Origin` header. JSON writes also require a JSON content type. |
| Public R2 objects | The bucket is private, and every file is served through the Worker after authentication. |

## Human authentication: Cloudflare Access

- An Access **self-hosted application** covers the app's hostname. Its *Allow* policy lists explicit emails (owner plus collaborators). The identity provider is the One-time PIN or GitHub.
- Access adds `Cf-Access-Jwt-Assertion` to every authenticated request. For `/api/*` and `/files/*`, the Worker:
  1. Fetches the team's JWKS from `https://<team>.cloudflareaccess.com/cdn-cgi/access/certs` and caches it.
  2. Verifies the RS256 signature with **WebCrypto** (no JWT library).
  3. Checks `aud` against the application's AUD tag, checks `iss` against the team domain, and checks `exp` and `nbf`.
  4. Uses the `email` claim as the actor identity.
- The team domain and AUD tag are Worker configuration (vars), not secrets.
- If the JWT is missing or invalid, the Worker returns `401`. There is no fallback authentication path in production.

### Local development bypass

- `WEB_DEV_ACCESS_EMAIL` exists only for `wrangler dev`. Set it in `.env`, never in `wrangler.jsonc` or in production. `bun run deploy` never sends it.
- When it is set, requests to `localhost` or `127.0.0.1` skip the JWT check and use that email as the actor. For any other host, the Worker fails closed with `500 server_misconfigured`.
- It never applies to `/mcp`.

## Agent authentication: MCP bearer tokens

- A second Access application covers only the `/mcp` path with a **Bypass** policy, so that non-browser clients can connect.
- The Worker requires `Authorization: Bearer <token>` on `/mcp` and answers `401` with `WWW-Authenticate: Bearer` otherwise. It never accepts Access cookies or JWTs on this path, and `WEB_DEV_ACCESS_EMAIL` does not apply to it.
- Token format: `trama_` followed by 32 random bytes from `crypto.getRandomValues`, encoded as base64url.
- Storage: only the hex SHA-256 of the token is stored. Because the tokens are high-entropy, a fast hash is enough.
- Lifecycle: tokens are created and revoked in **Settings → Agent tokens**, which calls `/api/tokens` behind Access. Each token has a name of up to 64 characters, used in the actor `token:<name>`. The plaintext is displayed exactly once, until the dialog closes. Revoked tokens stay in the database, marked with `revoked_at`, and are hidden in the UI. Each use updates `last_used_at`.
- An MCP token grants full read/write access to documents and files. There are no scopes in v1.

## Content safety

### Markdown rendering

- Raw HTML in markdown is rendered as escaped text, never as HTML.
- Link URLs allow only `http:`, `https:`, `mailto:`, and relative URLs. Image URLs allow only uploaded files (`/files/<path>`), because the CSP blocks external images.
- All text output is escaped. The renderer builds DOM nodes from `marked` tokens with `textContent`, and never uses `innerHTML`.
- Pasted HTML in the editor is parsed in an inert document (`DOMParser`) and rebuilt from scratch with only the supported elements; links and images go through the same URL filters.

### File uploads

- Any file can be uploaded, up to 10 MB. Through MCP, base64 payloads are capped by the same decoded limit.
- The type is detected from magic bytes. The client-declared `Content-Type` and the file extension are not trusted. Recognized types are `image/png`, `image/jpeg`, `image/gif`, `image/webp`, `image/avif`, and `application/pdf`; everything else, including SVG and HTML, is stored as `application/octet-stream`.
- Only the raster image types can be embedded in documents.
- Uploads must come from the app's own origin (`Origin` check). The body is read as a stream and rejected as soon as it passes the limit.

### Serving files

`GET /files/<path>` responds with:

- `Content-Type`: the detected type for images and PDFs, `application/octet-stream` for everything else.
- `Content-Disposition: inline` for images and PDFs, `attachment` for everything else, so other files are never rendered.
- `Content-Security-Policy: default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox`. PDFs get the same policy without `sandbox` (plus `object-src 'self'`), because it can stop browsers' built-in PDF viewers; a PDF cannot run script in the app's origin.
- `X-Content-Type-Options: nosniff`.
- `Cache-Control: private, no-cache` with an `ETag`, so a path that now holds a different file is never served stale.

### Showing SVG files

SVG is never served as an image. On an SVG file's page (a `.svg` path stored as `application/octet-stream`), the UI downloads its bytes with `fetch`, checks that they start like an SVG document, and shows them in an `<img>` from a `blob:` URL of type `image/svg+xml`, revoked when the page changes. An image in an `<img>` runs no script and loads nothing else. The app's CSP allows `blob:` in `img-src` only for this; documents still accept only `/files/<path>` images. A `blob:` URL opened on its own keeps the app's CSP, so its inline script is blocked too.

## HTTP headers

All responses from the Worker include the headers below, except that `/files/*` sets its own `Content-Security-Policy`. Static assets do not pass through the Worker, so `public/_headers` sets the same headers on them:

```
Content-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' blob:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'
X-Content-Type-Options: nosniff
Referrer-Policy: no-referrer
```

## Secrets and configuration

- The Worker needs no shared secrets for authentication. The Access AUD tag and team domain are public identifiers.
- Never commit `.env`, tokens, or account IDs that are not meant to be public.
