# Decision log

Short, append-only records of architectural decisions. When a decision changes, add a new entry that supersedes the old one instead of rewriting history.

Format: **Context → Decision → Alternatives considered.**

---

## D-001: Cloudflare as the only platform

- **Context:** The app must be online, cheap to run, and simple to operate for a single owner.
- **Decision:** Use Cloudflare Workers for compute, Workers Static Assets for the UI, D1 for data, R2 for files, and Access for authentication.
- **Alternatives:** A VPS (more operations work) or other serverless providers (would need several vendors for storage and auth).

## D-002: Bun for tooling, Workers for runtime

- **Context:** The goal is "pure Bun" with as few packages as possible, but Cloudflare Workers run on `workerd`, not Bun.
- **Decision:** Bun is the package manager, test runner, and script runner. Runtime code uses only Web Platform APIs. `wrangler` is the one unavoidable dev dependency.
- **Alternatives:** Running on Bun elsewhere (gives up the Cloudflare stack) or npm/pnpm (no benefit).

## D-003: Minimal dependencies

- **Context:** Keep the project small, auditable, and easy to maintain.
- **Decision:** The only runtime dependencies are `@modelcontextprotocol/sdk` and its peer `zod`. The only dev dependencies are `wrangler` and `typescript`. Worker types come from `wrangler types`. Any new dependency must be justified in this log.
- **Alternatives:** Web frameworks (Hono and similar), JWT libraries, and markdown libraries. All were rejected because Web APIs and small in-house code are enough.

## D-004: TypeScript

- **Context:** The language choice must work with both Workers and Bun.
- **Decision:** Use TypeScript everywhere.
- **Alternatives:** JavaScript with JSDoc.

## D-005: Vanilla frontend

- **Decision:** Plain HTML, CSS, and JS, served by Workers Static Assets. No UI framework.
- **Alternatives:** React, Svelte, and similar frameworks. Rejected because they add dependencies and build complexity.

## D-006: In-house markdown renderer

- **Decision:** A small renderer for a CommonMark subset that runs in the browser. Raw HTML is never rendered.
- **Alternatives:** `marked` or `markdown-it` (adds a dependency, and HTML sanitization would still be needed).

## D-007: Markdown content stored in D1 with FTS5

- **Context:** Documents must be searchable from both the UI and MCP. If the content lived in R2, every search would require scanning objects or keeping a duplicate index.
- **Decision:** Store the markdown content in D1, indexed with an FTS5 external-content table that triggers keep in sync. There is one source of truth and one write per change.
- **Alternatives:** Markdown in R2 with an FTS index in D1 (two writes and a risk of desync), or markdown in R2 searched by scanning (does not scale).

## D-008: Folder-like paths, no history in v1

- **Decision:** Documents are identified by a unique path such as `notes/ideas/foo.md`. Folders are implicit. Revision history is not included in v1.
- **Alternatives:** A flat list with tags, or flat titles only.

## D-009: Images in a private R2 bucket, standalone

- **Decision:** Image binaries live in a private R2 bucket, with their metadata in D1. Images are independent of documents and are referenced by `/img/<id>`. The Worker serves them after authentication. SVG is not allowed.
- **Alternatives:** Images attached to a document (more coupling), or a public bucket (breaks privacy).

## D-010: Cloudflare Access for humans

- **Context:** Only the owner and one or two collaborators should have access.
- **Decision:** Cloudflare Access with an email allowlist protects the whole hostname. The Worker also validates the Access JWT with WebCrypto as defense in depth.
- **Alternatives:** Custom passkeys/WebAuthn, or GitHub OAuth. Both mean more code and more attack surface.

## D-011: Bearer tokens for MCP

- **Context:** MCP clients cannot complete an interactive Access login.
- **Decision:** `/mcp` bypasses Access and requires app-issued bearer tokens. Tokens are stored as SHA-256 hashes in D1 and are revocable.
- **Alternatives:** Access service tokens (require custom headers in every client), or full MCP OAuth 2.1 (much more code for 1–3 users).

## D-012: MCP via the official SDK, stateless

- **Decision:** `@modelcontextprotocol/sdk` with `WebStandardStreamableHTTPServerTransport` in stateless mode.
- **Alternatives:** A hand-written JSON-RPC server (zero dependencies, but must track the spec manually), or Cloudflare `agents` with Durable Objects (more infrastructure than needed).

## D-013: MIT license

- **Decision:** The project is open source under the MIT license.

## D-014: Plain JS modules for the frontend, no build step

- **Context:** The UI is small, and every build step is one more tool to run and keep in sync.
- **Decision:** The frontend is plain ES modules, HTML, and CSS in `public/`, served as-is by Workers Static Assets. Unknown paths fall back to `index.html` (single-page application mode), and the Worker runs first only for `/api/*`, `/files/*`, and `/mcp`. Static assets do not pass through the Worker, so `public/_headers` repeats the Worker's security headers.
- **Alternatives:** TypeScript bundled with `bun build` (adds a build step and generated files for little gain at this size).

## D-015: Development-only Access bypass

- **Context:** Locally there is no Cloudflare Access, so `/api/*` always returns `401` and the UI cannot be used.
- **Decision:** When the `DEV_ACCESS_EMAIL` var is set (only in `.dev.vars`), `/api/*` and `/files/*` requests to `localhost` or `127.0.0.1` skip the JWT check and use that email as the actor. If the var is set and the request is for any other host, the Worker fails closed with `500`. It never applies to `/mcp`.
- **Alternatives:** Minting fake Access JWTs locally (more code), or only testing against the deployed app (slow feedback).

## D-016: marked as the markdown parser

- **Context:** The in-house renderer from [D-006](#d-006-in-house-markdown-renderer) is a lot of code to maintain for a parser that other projects already do well.
- **Decision:** Supersedes D-006 and adds `marked` to the dependencies allowed by [D-003](#d-003-minimal-dependencies). It is MIT, has no dependencies, and is fast. The browser uses only its lexer (`gfm: false`) and builds the DOM from the tokens, so HTML is never parsed or injected: raw HTML shows as text, and link and image URLs are filtered. Because there is no build step ([D-014](#d-014-plain-js-modules-for-the-frontend-no-build-step)), `bun run vendor` copies `marked.esm.js` into `public/vendor/`, and the copy is committed.
- **Alternatives:** Keeping the in-house renderer; `markdown-it` (larger); `marked.parse` with an escaping renderer and `innerHTML` (relies on escaping instead of never parsing HTML).

## D-017: WYSIWYG editing with canonical markdown

- **Context:** Documents should be edited in place, like Google Docs, not in a separate source view.
- **Decision:** The rendered document is `contenteditable`. `public/serialize.js` turns the DOM back into markdown in one canonical style (ATX headings, `-` bullets, `**strong**`, `_em_`, fenced code), so the first save after an edit can rewrite the syntax but not the content. Opening a document never writes it. Changes are saved automatically about a second after typing stops.
- **Alternatives:** A raw markdown textarea; a hybrid view that shows the source of the block being edited.

## D-018: Optimistic concurrency for document updates

- **Context:** A collaborator or an agent can change a document while it is open in the editor.
- **Decision:** `PUT /api/documents/<path>` accepts an optional `expected_updated_at`. If the document has changed since then, it responds `409 conflict`, and the editor stops saving and offers to reload or overwrite. `updated_at` always increases on every update, so it works as a version.
- **Alternatives:** Last write wins; real-time collaborative editing (much more infrastructure).

## D-019: GitHub Flavored Markdown

- **Context:** Notes often need tables, task lists, strikethrough, and bare URLs, which plain CommonMark does not have.
- **Decision:** Supersedes the `gfm: false` of [D-016](#d-016-marked-as-the-markdown-parser): the lexer runs with `gfm: true`. The renderer still builds every node itself, so raw HTML stays text and URLs are still filtered; task checkboxes are `<input>` elements created by the renderer, and table alignment is a `data-align` attribute because the editor strips inline styles. The canonical style of [D-017](#d-017-wysiwyg-editing-with-canonical-markdown) adds `~~del~~`, tables with pipes on both ends, and `- [ ]` / `- [x]` items. Clicking a checkbox saves the document. Table cells hold one line of inline content. The toolbar inserts a table, and right-clicking a cell (or Shift+F10) opens a menu to insert, delete, and align rows and columns, or delete the table; Tab in the last cell adds a row.
- **Alternatives:** Keeping CommonMark only; GFM rendering without editing support (edits would drop tables and checkboxes on save).

## D-020: Moving documents and folders

- **Context:** Documents need to be created, renamed, moved between folders, and deleted from the UI. Folders only exist as path prefixes ([D-008](#d-008-folder-like-paths-no-history-in-v1)).
- **Decision:** `POST /api/documents/move` (`{ from, to }`) changes one document's path, and `POST /api/folders/move` (`{ from, to }`) changes the prefix of every document in a folder, atomically, failing with `409` if any destination already exists. A move keeps the content and `updated_at`, so an editor that has the document open keeps saving without a conflict; the UI just updates its path and URL. Links to the old path in other documents are not rewritten. In the drawer, documents and folders have a menu to move, rename, or delete them, folders have a button to create a document inside, and documents and folders can be dragged onto another folder or to the top level.
- **Alternatives:** Moving as create plus delete from the client (not atomic, loses `created_at`); rewriting links on move (rewrites other people's documents without them editing).

## D-021: Files in folders

- **Context:** Besides images inside documents, the workspace should hold loose files (images, PDFs, Word documents, anything) in folders, like a file drive.
- **Decision:** Supersedes [D-009](#d-009-images-in-a-private-r2-bucket-standalone). Any file up to 10 MB can be uploaded to a path such as `photos/beach.png`, in the same implicit folders as documents ([D-008](#d-008-folder-like-paths-no-history-in-v1)). Metadata lives in a D1 `files` table and the bytes in the private R2 bucket under a random key, so moving or renaming touches only D1. `POST /api/folders/move` moves documents and files together, atomically. Uploads send the raw bytes with the path in the query string (`POST /api/files?path=`), and a taken name gets a ` (2)` suffix in the UI. Uploading a `.md` file imports it as a document. Types come from magic bytes ([security.md](security.md#file-uploads)): only raster images and PDFs are shown inline, and only images can be embedded in documents, by path (`![alt](/files/<path>)`). Moving, renaming, or deleting a file does not rewrite those references. In the UI, files appear in the drawer with documents and can be uploaded from the header, from a folder, or by dropping them on a folder; they have a menu to download, move, rename, or delete them, and `/d/<path>` shows a file's page. In the editor, the toolbar's image button and dropping image files upload them to the document's folder and insert them at the caret.
- **Alternatives:** Images by id, outside folders (D-009: cannot browse files like a drive); referencing by id (survives moves, but markdown is unreadable); multipart uploads (more parsing for the same result).

## D-022: Markdown source view

- **Context:** Some edits are easier in markdown, and the editor's canonical style ([D-017](#d-017-wysiwyg-editing-with-canonical-markdown)) hides the stored syntax.
- **Decision:** A switch in the header, shown only for documents, toggles between the editor (the default on every open) and a textarea with the markdown source. Without unsaved edits it shows the source exactly as stored. Edits there are saved verbatim, with the same autosave and conflict handling; switching back renders the source in the editor without writing it, so the canonical rewrite only happens on the next edit in the editor.
- **Alternatives:** A read-only source view; a hybrid view that shows the source of the block being edited.

## D-023: Slash commands

- **Context:** Creating blocks needs the toolbar, a shortcut, or knowing the markdown to type, which breaks the flow of writing.
- **Decision:** Typing `/` at the start of a block or after a space opens a menu of blocks, as in Notion: text, headings 1 to 6, bulleted, numbered, and to-do lists, quote, code block, table, divider, and image. What follows the `/` filters the menu by name or alias (`h2`, `todo`, `hr`); arrows move, Enter or Tab choose, and Escape closes it, leaving the text. Choosing removes the `/` and the filter, then converts the block if it is empty, or inserts a new block below it otherwise. It is one undo step. The menu is not offered in code, links, or table cells. It reuses the toolbar's actions, and to-do items are list items with a checkbox, as in [D-019](#d-019-github-flavored-markdown); Enter in a to-do item starts another one.
- **Alternatives:** Only the toolbar and markdown autoformat; a menu only on empty blocks.

## D-024: MCP tools follow the HTTP API

- **Context:** Agents edit the same documents as people in the editor, and need to manage the files they upload. [D-018](#d-018-optimistic-concurrency-for-document-updates) and [D-021](#d-021-files-in-folders) left open how much of the HTTP API MCP should mirror.
- **Decision:** `update_document` accepts an optional `expected_updated_at` and fails with `conflict`, like `PUT /api/documents/<path>`. Besides the v1 catalog, agents get `move_file` and `delete_file`, with the same rules as the UI. Tools are registered explicitly with the SDK ([D-012](#d-012-mcp-via-the-official-sdk-stateless)), and clients discover them with `tools/list`. Tokens are managed from the settings dialog through `/api/tokens`, behind Access.
- **Alternatives:** Last write wins for agents; Cloudflare Code Mode (`codeMcpServer()` or `openApiMcpServer()` from `@cloudflare/codemode`), which exposes the tools as one `code` tool, or as `search` and `execute`, run in a sandboxed Worker. It was rejected for now because it is experimental, needs Dynamic Workers (Workers Paid plan only), the `agents` package, and `nodejs_compat`, and saves little context with about ten tools. The explicit tools are what it would wrap, so it can be added later.

---

## Open questions

- MCP: should agents get `move_document` and `move_folder` tools, like the HTTP API ([D-020](#d-020-moving-documents-and-folders))?
- Backups: how to export D1 (which has FTS5 virtual tables) and R2 on a schedule.
