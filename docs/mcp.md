# MCP server

Trama exposes a [Model Context Protocol](https://modelcontextprotocol.io) server so that AI agents can read and write documents and files.

## Transport

- Endpoint: `POST /mcp` (Streamable HTTP).
- Implementation: `@modelcontextprotocol/sdk` with `WebStandardStreamableHTTPServerTransport`, which runs natively on Workers (no `nodejs_compat`). The code is in `src/mcp/`.
- **Stateless mode:** a new server and transport are created for each request, no MCP session ID is issued, and responses are plain JSON (no SSE). `GET` and `DELETE /mcp` return `405`. There are no Durable Objects and no dependency on the Cloudflare `agents` package.
- Server-initiated features (sampling, elicitation, notifications) are not used. Because elicitation is never sent, the server replaces the SDK's default Ajv JSON Schema validator, which compiles code at runtime, with one that refuses to run.
- Request bodies can be up to about 15 MB, enough for a 10 MB `upload_file` in base64.
- Clients discover the tools with `tools/list`. Read-only tools are marked with `readOnlyHint`, and tools that delete or overwrite with `destructiveHint`.

## Authentication

Every request needs `Authorization: Bearer <token>`. Missing, unknown, and revoked tokens get `401` with `WWW-Authenticate: Bearer`. Tokens are created and revoked in the web UI, in **Settings → Agent tokens**. See [security.md](security.md#agent-authentication-mcp-bearer-tokens).

## Tools

Documents and files are identified by `path`. Results are JSON, both as text and as `structuredContent`, except `get_file`.

| Tool | Input | Output |
|---|---|---|
| `list_documents` | `prefix?: string`, `limit?: number` (1–200, default 50), `cursor?: string` | `items` with `path`, `title`, and `updated_at`, plus `next_cursor`. |
| `read_document` | `path: string` | `path`, `title`, `content` (raw markdown), `created_at`, `updated_at`, `created_by`, `updated_by`. |
| `create_document` | `path: string`, `content: string` | The created document's metadata. Fails if the path already exists. |
| `update_document` | `path: string`, `content: string`, `expected_updated_at?: number` | The updated document's metadata. Fails if the path does not exist, or with `conflict` if `expected_updated_at` is given and the document changed since. |
| `delete_document` | `path: string` | `{ deleted: path }`. |
| `search_documents` | `query: string`, `limit?: number` | `items`, ranked, with `path`, `title`, and `snippet`. Uses D1 FTS5. |
| `upload_file` | `path: string`, `data: string` (base64) | The file's metadata, and for images a ready-to-paste `markdown` reference (`![name](/files/<path>)`). Fails if the path already exists. |
| `list_files` | `prefix?: string`, `limit?: number`, `cursor?: string` | `items` with `path`, `content_type`, `size`, `created_at`, and `created_by`, plus `next_cursor`. |
| `get_file` | `path: string` | The file's metadata as text, then the whole file: image content (base64 plus MIME type) for raster images, or an embedded resource with a base64 `blob` otherwise. |
| `move_file` | `from: string`, `to: string` | The file's metadata at its new path. Fails if `to` is taken. |
| `delete_file` | `path: string` | `{ deleted: path }`. |

All writes record the actor as `token:<token-name>`. Validation rules for paths, content, and files are the same as in the web UI: see [data-model.md](data-model.md) and [security.md](security.md). As in the UI, moving or deleting a file does not rewrite references to it in documents.

### Errors

A failed tool call returns a result with `isError: true` and a single text item, `<code>: <message>`, with the same codes as the JSON API: for example `invalid_path`, `not_found`, `already_exists`, `conflict`, `payload_too_large`, or `invalid_data` (bad base64). Inputs that do not match a tool's schema are rejected by the SDK the same way.

## Connecting a client

Any MCP client that supports Streamable HTTP with custom headers works:

- URL: `https://<your-host>/mcp`
- Header: `Authorization: Bearer trama_...`

For example, in a client that reads a JSON configuration:

```json
{
  "mcpServers": {
    "trama": {
      "type": "http",
      "url": "https://trama.example.com/mcp",
      "headers": { "Authorization": "Bearer trama_..." }
    }
  }
}
```

`/mcp` must be excluded from Cloudflare Access with a Bypass policy. See [deployment.md](deployment.md#6-let-agents-reach-mcp).
