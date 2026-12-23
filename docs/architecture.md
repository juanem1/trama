# Architecture

Trama is a single Cloudflare Worker that serves a small web UI, a JSON API, uploaded files, and an MCP endpoint. Markdown documents and metadata live in D1, file bytes live in R2, and access is gated by Cloudflare Access (humans) or bearer tokens (MCP agents).

## Components

| Component | Technology | Responsibility |
|---|---|---|
| Edge auth | Cloudflare Access (Zero Trust) | Authenticates humans before any request reaches the Worker. Allowlist of 1–3 emails. |
| Worker | Cloudflare Workers (TypeScript) | Routing, Access JWT validation, JSON API, file upload/serving, MCP server. |
| Static UI | Workers Static Assets | Vanilla HTML/CSS/JS editor and viewer. No framework. |
| Documents | Cloudflare D1 (SQLite) | Markdown content, metadata, and full-text index (FTS5). |
| Files | Cloudflare R2 (private bucket) | Uploaded files (images, PDFs, anything else). Never exposed publicly; always served through the Worker. |
| MCP | `@modelcontextprotocol/sdk` | Stateless Streamable HTTP server exposing document and image tools. |

## Diagram

```mermaid
flowchart LR
    subgraph Clients
        B[Browser<br/>owner + collaborators]
        A[MCP client / agent]
    end

    subgraph Cloudflare
        ACC[Cloudflare Access]
        W[Worker]
        SA[Static Assets<br/>HTML/CSS/JS]
        D1[(D1<br/>documents, FTS5,<br/>files meta, tokens)]
        R2[(R2<br/>file bytes)]
    end

    B -->|login via Access| ACC
    ACC -->|Cf-Access-Jwt-Assertion| W
    ACC --> SA
    A -->|Authorization: Bearer token<br/>/mcp bypasses Access| W
    W --> D1
    W --> R2
```

## Routes

| Route | Auth | Purpose |
|---|---|---|
| `/`, `/d/<path>`, static files | Cloudflare Access | Web UI (editor, viewer, files, token management). `/d/<path>` opens a document if the path ends in `.md`, and a file's page otherwise; it falls back to `index.html`. |
| `/api/*` | Cloudflare Access + JWT validation in the Worker | JSON API used by the UI. |
| `/files/<path>` | Cloudflare Access + JWT validation in the Worker | Streams a file's bytes from R2. Markdown embeds images by this URL. See [security.md](security.md#serving-files). |
| `/mcp` | Bearer token (Access bypass for this path only) | MCP Streamable HTTP endpoint. See [mcp.md](mcp.md). |
| `/config.js` | Cloudflare Access | ES module with the Settings sections the UI shows, from the `WEB_SETTINGS_*` variables. See [deployment.md](deployment.md#settings-sections). |

### Tokens API

| Method and path | Purpose |
|---|---|
| `GET /api/tokens` | Lists MCP tokens: `id`, `name`, `created_at`, `created_by`, `last_used_at`, `revoked_at`. Never the hash. |
| `POST /api/tokens` | Creates a token (`{ name }`). The response includes the plaintext `token`, the only time it is returned. |
| `DELETE /api/tokens/<id>` | Revokes a token. It stays listed with `revoked_at` set. |

### Files API

| Method and path | Purpose |
|---|---|
| `GET /api/files?prefix=&limit=&cursor=` | Lists files: `path`, `content_type`, `size`, `created_at`, `created_by`, plus `next_cursor`. |
| `POST /api/files?path=<path>` | Uploads a file. The body is the file's raw bytes. `409` if the path is taken, `413` over 10 MB. |
| `GET /api/files/<path>` | A file's metadata. |
| `DELETE /api/files/<path>` | Deletes a file. |
| `POST /api/files/move` | Moves or renames a file (`{ from, to }`). |

`POST /api/folders/move` moves documents and files together.

## Request flows

### Human (browser)

1. The browser requests the app. Cloudflare Access redirects to login if there is no valid session.
2. After login, Access forwards the request with a signed `Cf-Access-Jwt-Assertion` header.
3. Static assets are served directly. For `/api/*` and `/files/*`, the Worker verifies the JWT (signature, `aud`, `iss`, expiry) and extracts the user's email.
4. The Worker reads or writes D1/R2 and records the email as `created_by` / `updated_by`.

### Agent (MCP)

1. The agent sends a JSON-RPC request to `/mcp` with `Authorization: Bearer <token>`.
2. Access does not intercept this path because of the bypass policy. The Worker hashes the token and looks it up in D1. Requests with missing, unknown, or revoked tokens are rejected with `401`.
3. The Worker builds a fresh MCP server and transport for the request in stateless mode, runs the tool, and returns the response.

## Rendering

- Markdown is stored and transferred raw. The API and MCP never return HTML.
- The browser parses markdown with `marked` (lexer only, with GitHub Flavored Markdown: tables, task lists, strikethrough, and autolinks) and builds the DOM from its tokens. Raw HTML is never rendered, and link and image URLs are sanitized. See [security.md](security.md).
- The rendered document is edited in place and serialized back to markdown.

## Runtime vs tooling

- **Runtime:** Cloudflare Workers (`workerd`). Bun APIs (`Bun.*`) are **not** available at runtime. Use Web Platform APIs (Fetch, WebCrypto, Streams).
- **Tooling:** Bun is the package manager, test runner, and script runner. `wrangler` handles local dev, D1 migrations, type generation, and deploys.
- **Frontend:** TypeScript modules in `web/`, without a framework. `bun run build:web` type-checks them and bundles them, with `marked`, into `public/app.js`, which is generated and ignored by git; `bun run dev`, `bun run deploy`, and the desktop app run it first. `/config.js` stays out of the bundle: it is generated on each request. Workers Static Assets serves `public/` directly, in single-page application mode, and the Worker runs first only for `/api/*`, `/files/*`, `/mcp`, and `/config.js`.

## Desktop app (macOS)

`desktop/` is a Tauri app that runs the same UI on a local folder, offline, and syncs the folder with the server. It changes nothing in the Worker or in the UI: it builds `web/` like the Worker does and embeds `public/`.

```mermaid
flowchart LR
    UI[UI from public/] -->|trama://localhost| L[Local API in Rust]
    L --> F[(Local folder)]
    W[Watcher, poll] --> S[Sync engine]
    S --> F
    S -->|cf-access-token + Origin| A[Cloudflare Access] --> WK[Worker]
```

- The UI calls the same API paths; the app answers them from the folder. Documents are `.md` files, files are everything else, and a document's `updated_at` is its file's modification time.
- `/api/search` has no index in the app: it reads every document and keeps those where each term appears, ignoring case, in the path, title, or content. Matches in the path or title rank first.
- The app watches the folder and tells the UI about changes, whether made in the app or outside it, through a `trama:folder-changed` event. This is local and independent of syncing. The drawer follows these changes, and the open document or file reloads in place. A document deleted or moved outside the app stays on screen marked as deleted, like in a code editor, and saving writes it again. In the app, the last save wins: there are no edit conflicts with the folder.
- Signing in opens the server's Access login in a window; the app keeps the Access token in the Keychain.
- The app answers `/config.js` with the `DESKTOP_SETTINGS_*` variables it was built with: its Settings show Sync instead of MCP.
- Sync runs on start, a moment after files change, on a timer (30 seconds by default), when the window gains focus, and on **Sync Now**. **Settings → Sync** changes the timer, turns off syncing on changes, or switches to manual: only Sync Now, from the menu or from a button next to the sync status in the top bar. The choice is saved in the app's `config.json` through `/_desktop/sync-settings`.
- Sync compares the folder and the server with the state of the last sync. Changes on one side are copied to the other; changes on both keep the server's version and a dated conflict copy of the local one.
- Local deletes go first, one by one; then up to 6 transfers run at the same time, because most of the time of each one is spent waiting for the server. The sync status shows how many are done, such as `Syncing 12/43…`. A file that fails does not stop the others. Losing the connection or the session does: no more transfers start, the ones in progress finish, and what was done is saved.

## Tentative repository layout

```
src/          Worker source (router, auth, api, mcp, storage)
web/          UI source (TypeScript), bundled into public/app.js
public/       Static assets served by Workers Static Assets
migrations/   D1 SQL migrations
scripts/      Tooling run with Bun (deploy)
docs/         Documentation (this folder)
desktop/      macOS app (Tauri + Rust): local API, sync engine, onboarding
```
