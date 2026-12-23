// The JSON the UI reads from `/api/*`. The Worker (src/storage/) and the desktop app's local
// API (desktop/src-tauri/src/local_api/) answer with the same shapes.

export interface DocumentSummary {
  path: string;
  title: string;
  updated_at: number;
}

export interface DocumentMeta extends DocumentSummary {
  created_at: number;
  created_by: string;
  updated_by: string;
}

export interface Document extends DocumentMeta {
  content: string;
}

export interface FileMeta {
  path: string;
  content_type: string;
  size: number;
  created_at: number;
  created_by: string;
}

export interface SearchResult {
  path: string;
  title: string;
  snippet: string;
}

export interface Page<T> {
  items: T[];
  next_cursor: string | null;
}

/** A document or a file, as the drawer lists them. */
export type ListItem = (DocumentSummary & { kind: "doc" }) | (FileMeta & { kind: "file" });

// Events the desktop app (and sync.ts) send to the page.
declare global {
  interface WindowEventMap {
    "trama:sync-status": CustomEvent<{ syncing?: boolean; text?: string } | null | undefined>;
    "trama:sync-settings": CustomEvent<{ manual?: boolean } | null | undefined>;
    "trama:folder-changed": Event;
  }
}
