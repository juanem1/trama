# AGENTS.md

Guidance for AI coding agents (and humans) working on Trama.

Trama is a small, private markdown and file workspace with an MCP server. It runs on Cloudflare Workers, uses D1 for documents and metadata, R2 for files, and Cloudflare Access for authentication. Start with [README.md](README.md), which is the index for all documentation.

## Ground rules

- **Keep changes minimal and surgical.** Implement exactly what is asked. Do not add unrequested features, refactors, or docs.

## Documentation

- All documentation is written in **English**.
- All documentation lives in [`docs/`](docs/). The only Markdown files at the repository root are `README.md` and `AGENTS.md`.
- `README.md` is the entry point and the docs index. When you add, rename, or remove a file in `docs/`, update the index in `README.md`.
- Keep docs in sync with the code. If an implementation diverges from a doc, update the doc in the same change.

## Dependencies

- Use as few packages as possible. Prefer Web Platform APIs (Fetch, WebCrypto, Streams, URL) and small in-house code.
- Allowed today:
  - Runtime: `@modelcontextprotocol/sdk`, `zod`, `marked` (browser only, bundled into `public/app.js` by `bun run build:web`).
  - Dev: `wrangler`. Bun builds and type-checks the TypeScript (`bun build --check`, `bun check`): do not add `typescript`.
  - Desktop app (`desktop/`): Rust crates `tauri`, `tauri-plugin-dialog`, `serde`, `serde_json`, `sha2`, `ureq` (with `native-tls`, the macOS TLS stack), `notify`, `keyring`, `percent-encoding`, `libc`; dev `@tauri-apps/cli`.
- Any new dependency must be justified and added to this list.
- Use **Bun** for package management and scripts (`bun install`, `bun add`, `bun test`, `bunx`). Never use npm, yarn, or pnpm.

## Runtime

- Production code runs on **Cloudflare Workers (`workerd`)**, not on Bun. Do not use `Bun.*` APIs or Node-only modules in `src/`.
- Generate binding types with `wrangler types`. Do not add `@cloudflare/workers-types`.
- The UI source in `web/` runs in the browser and in the desktop app's web view. Bun bundles it into `public/app.js`, which is generated and ignored by git.

## Security invariants (non-negotiable)

- Never remove or weaken Cloudflare Access JWT validation on `/api/*` and `/files/*`.
- `/mcp` must require a valid, non-revoked bearer token. It must never accept Access cookies.
- Never store tokens or secrets in plaintext. Store only hashes of tokens.
- Never render raw HTML from markdown. Never use `innerHTML` with unescaped content.
- Never serve SVG, HTML, or other active content inline. Detect file types by magic bytes; anything that is not a raster image or PDF is served as a download.
- The R2 bucket stays private. Files are served only through the Worker.
- Never commit secrets, `.env`, or real tokens.

See [docs/security.md](docs/security.md) for details.

## Repository layout (tentative)

```
src/          Worker source (router, auth, api, mcp, storage)
web/          UI source (TypeScript), bundled into public/app.js
public/       Static assets (UI)
migrations/   D1 SQL migrations
scripts/      Tooling run with Bun (deploy)
docs/         Documentation
desktop/      macOS app (Tauri): embeds public/ with the built UI
```

## Commands

| Command | Purpose |
|---|---|
| `bun install` | Install dependencies. |
| `bun run dev` | Build the UI and run the Worker locally with `wrangler dev`, rebuilding the UI when `web/` changes. `/api/*` returns `401` locally because there is no Access JWT, unless `WEB_DEV_ACCESS_EMAIL` is set in `.env` (see [security.md](docs/security.md#local-development-bypass)). |
| `bun run typecheck` | Type-check the Worker and the UI with `bun check`. |
| `bun run build:web` | Type-check `web/` and bundle it into `public/app.js`. `dev`, `deploy`, and the desktop app run it. |
| `bun run types` | Regenerate `worker-configuration.d.ts` after changing `wrangler.jsonc`. |
| `bun run db:migrate:local` | Apply D1 migrations to the local database. |
| `bun run db:migrate:remote` | Apply D1 migrations to the remote database, using `wrangler.local.jsonc` (see [deployment.md](docs/deployment.md)). |
| `bun run deploy` | Build the UI and deploy the Worker, using `wrangler.local.jsonc` and the `WEB_SETTINGS_*` variables of `.env` (see [deployment.md](docs/deployment.md#settings-sections)). |
| `cd desktop && bun run dev` | Run the macOS app in development, with the `DESKTOP_*` variables of the root `.env`. Needs Rust (`rustup`) and `bun install` in both the root and `desktop/`: the app bundles the UI with the root's dependencies. |
| `cd desktop && bun run build` | Build `Trama.app` and a `.dmg` (unsigned) in `desktop/src-tauri/target/release/bundle/`. Same requirements as `bun run dev`. |
| `cd desktop && bun run test` | Run the desktop app's Rust tests. The sync tests against a server are `#[ignore]`d; see `desktop/src-tauri/tests/sync_integration.rs`. |

If the UI in `web/` changes the endpoints it calls, update the desktop app's local API (`desktop/src-tauri/src/local_api/`) in the same change.
