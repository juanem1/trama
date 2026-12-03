# MCP server

> Status: design phase. The tool catalog below is the v1 target; input and output shapes may change during implementation.

Trama exposes a [Model Context Protocol](https://modelcontextprotocol.io) server so that AI agents can read and write documents and files.

## Transport

- Endpoint: `POST /mcp` (Streamable HTTP).
- Implementation: `@modelcontextprotocol/sdk` with `WebStandardStreamableHTTPServerTransport`, which runs natively on Workers.
- **Stateless mode:** a new server and transport are created for each request, and no MCP session ID is issued. There are no Durable Objects and no dependency on the Cloudflare `agents` package.
- Server-initiated features (sampling, elicitation, notifications) are not used in v1.

## Authentication

Every request needs `Authorization: Bearer <token>`. Tokens are created in the web UI. See [security.md](security.md#agent-authentication-mcp-bearer-tokens).

## Tools (v1)

Documents and files are identified by `path`.

| Tool | Input | Output |
|---|---|---|
| `list_documents` | `prefix?: string`, `limit?: number`, `cursor?: string` | `path`, `title`, and `updated_at` for each document, plus `next_cursor`. |
| `read_document` | `path: string` | `path`, `title`, `content` (raw markdown), `updated_at`, `updated_by`. |
| `create_document` | `path: string`, `content: string` | The created document's metadata. Fails if the path already exists. |
| `update_document` | `path: string`, `content: string` | The updated document's metadata. Fails if the path does not exist. |
| `delete_document` | `path: string` | Confirmation. |
| `search_documents` | `query: string`, `limit?: number` | Ranked matches with `path`, `title`, and `snippet`. Uses D1 FTS5. |
| `upload_file` | `path: string`, `data: string` (base64) | The file's metadata, and for images a ready-to-paste markdown reference (`![name](/files/<path>)`). |
| `list_files` | `prefix?: string`, `limit?: number`, `cursor?: string` | `path`, `content_type`, `size`, and `created_at` for each file. |
| `get_file` | `path: string` | MCP image content for images (base64 plus MIME type), or base64 resource content otherwise. |

All writes record the actor as `token:<token-name>`. Validation rules for paths and files are the same as in the web UI. See [data-model.md](data-model.md) and [security.md](security.md).

## Connecting a client

The exact configuration will be documented once the server exists. Any MCP client that supports Streamable HTTP with custom headers should work:

- URL: `https://<your-host>/mcp`
- Header: `Authorization: Bearer trama_...`
