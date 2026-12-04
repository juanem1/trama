# Data model

> Status: **proposal**. The final schema will be defined by the SQL files in `migrations/`. Update this document when it changes.

Markdown documents and all metadata live in **D1**. Image binaries live in **R2**.

## D1

Timestamps are Unix epoch milliseconds (`INTEGER`). Actor columns store the human's email (from Cloudflare Access) or `token:<token-name>` for MCP agents.

### `documents`

| Column | Type | Notes |
|---|---|---|
| `id` | `INTEGER PRIMARY KEY` | Stable rowid. Required by the FTS5 external-content table. |
| `path` | `TEXT NOT NULL UNIQUE` | Folder-like path, for example `notes/ideas/foo.md`. This is the public identifier. |
| `title` | `TEXT NOT NULL` | The first `# heading`. If there is none, the file name without `.md`. |
| `content` | `TEXT NOT NULL` | Raw markdown. |
| `created_at` | `INTEGER NOT NULL` | |
| `updated_at` | `INTEGER NOT NULL` | |
| `created_by` | `TEXT NOT NULL` | |
| `updated_by` | `TEXT NOT NULL` | |

**Path rules:**
- Paths are relative (no leading `/`).
- Segments are separated by `/` and are never empty, `.`, or `..`.
- Paths contain no control characters.
- Paths end in `.md`, and the file name before `.md` is not empty.
- Maximum length is 512 characters.

There is no folders table. Folders are derived from path prefixes. Revision history is not part of v1.

### `documents_fts`

An FTS5 virtual table in external-content mode over `documents`:

```sql
CREATE VIRTUAL TABLE documents_fts USING fts5(
  path, title, content,
  content='documents', content_rowid='id'
);
```

Triggers on `documents` (`AFTER INSERT`, `AFTER UPDATE`, `AFTER DELETE`) keep the index in sync. Searches rank results with `bm25()` and return excerpts from `snippet()`. User queries are escaped (each term is quoted) so that FTS5 syntax errors cannot be triggered from input.

### `files`

| Column | Type | Notes |
|---|---|---|
| `id` | `TEXT PRIMARY KEY` | Random UUID. |
| `path` | `TEXT NOT NULL UNIQUE` | For example `photos/beach.png`. Same rules as document paths, but must not end in `.md`. |
| `r2_key` | `TEXT NOT NULL UNIQUE` | Object key in R2: `files/<id>`. |
| `content_type` | `TEXT NOT NULL` | Detected from the bytes: a raster image type, `application/pdf`, or `application/octet-stream`. See [security.md](security.md#file-uploads). |
| `size` | `INTEGER NOT NULL` | Bytes. |
| `created_at` | `INTEGER NOT NULL` | |
| `created_by` | `TEXT NOT NULL` | |

Files share folders with documents: a folder is a path prefix of either. Moving or renaming a file changes only its `path`; the R2 key stays the same. Documents embed images by path (`![alt](/files/photos/beach.png)`), so moving, renaming, or deleting an image breaks those references.

### `api_tokens`

| Column | Type | Notes |
|---|---|---|
| `id` | `TEXT PRIMARY KEY` | |
| `name` | `TEXT NOT NULL` | Human label, for example `claude-desktop`. 1 to 64 characters, no control characters. |
| `token_hash` | `TEXT NOT NULL UNIQUE` | Hex SHA-256 of the token. The plaintext is never stored. |
| `created_at` | `INTEGER NOT NULL` | |
| `created_by` | `TEXT NOT NULL` | Email of the human who created it. |
| `last_used_at` | `INTEGER` | |
| `revoked_at` | `INTEGER` | Non-null means the token is rejected. |

## R2

- There is a single **private** bucket, with no public access and no `r2.dev` URL.
- The key layout is `files/<id>`. The key contains no user-controlled path segments.
- The object's `Content-Type` is set at upload time from the validated type.

## Caveats

- D1 limits: a single row/value cannot exceed **2 MB**, and a database cannot exceed **10 GB**. These limits are far above what a personal markdown workspace needs.
- `wrangler d1 export` does not support databases that contain virtual tables. A backup strategy must account for the FTS5 table (for example, exporting the base tables only and rebuilding the index on restore).
