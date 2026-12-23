# Trama

A tiny, self-hosted, open-source workspace for markdown notes and files, with access for AI agents over MCP. It runs entirely on Cloudflare and is private by default.

![Trama's macOS app showing a sample note in the Markdown editor, with folders and a tide chart file in the sidebar](docs/images/trama.webp)

> **Status:** pre-alpha. The JSON API (`/api/documents`, `/api/files`, `/api/folders`, `/api/search`, `/api/tokens`), a UI to list, read, edit in place, create, move, rename, delete, and search (Cmd/Ctrl+Shift+F) documents and files, agent token management in Settings, the MCP server at `/mcp`, and a macOS app that works on a local folder and syncs it with the server are implemented.

## Features

- **Markdown:** read, write, and search markdown documents organized in folder-like paths.
- **Files:** upload images, PDFs, and any other file into folders, like a drive, and show images in your documents.
- **MCP:** connect any AI agent through the Model Context Protocol to list, read, write, and search documents and files.
- **Desktop:** a macOS app runs the same UI on a local folder, works offline, and syncs the folder with the server.
- **Online:** deployed on Cloudflare's edge, so it is reachable from anywhere.
- **Private:** Cloudflare Access protects the app with an email allowlist, and agents use revocable bearer tokens.

## Stack

| Layer | Choice |
|---|---|
| Compute | Cloudflare Workers (TypeScript) |
| UI | Vanilla HTML/CSS and TypeScript, bundled by Bun, on Workers Static Assets |
| Documents and metadata | Cloudflare D1 (SQLite + FTS5) |
| Files | Cloudflare R2 (private bucket) |
| Auth | Cloudflare Access (humans), bearer tokens (MCP) |
| Tooling | Bun + Wrangler |

Trama aims for as few dependencies as possible: Web Platform APIs and small in-house code before packages.

## Documentation

All documentation lives in [`docs/`](docs/):

| Document | Description |
|---|---|
| [Architecture](docs/architecture.md) | Components, routes, request flows, runtime vs tooling, and repository layout. |
| [Data model](docs/data-model.md) | D1 schema (documents, FTS5, files, tokens) and R2 layout. |
| [Security](docs/security.md) | Threat model, Cloudflare Access, MCP tokens, content safety, and headers. |
| [Deployment](docs/deployment.md) | Cloudflare setup and steps for the first deployment. |
| [MCP server](docs/mcp.md) | Transport, authentication, and the tool catalog for agents. |

Contributors and coding agents should also read [AGENTS.md](AGENTS.md).

## Quick start

For Macs with Apple Silicon, download the `.dmg` installer from [GitHub Releases](https://github.com/juanem1/trama/releases). The app is not notarized, so macOS may ask you to allow it to open.

See the [first deployment guide](docs/deployment.md) to set up Cloudflare and deploy the workspace.

## License

[MIT](LICENSE)
