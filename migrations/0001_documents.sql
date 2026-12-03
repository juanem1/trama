-- Markdown documents and their full-text index.

CREATE TABLE documents (
  id         INTEGER PRIMARY KEY,
  path       TEXT    NOT NULL UNIQUE,
  title      TEXT    NOT NULL,
  content    TEXT    NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  created_by TEXT    NOT NULL,
  updated_by TEXT    NOT NULL
);

CREATE VIRTUAL TABLE documents_fts USING fts5(
  path, title, content,
  content='documents', content_rowid='id'
);

CREATE TRIGGER documents_ai AFTER INSERT ON documents BEGIN
  INSERT INTO documents_fts (rowid, path, title, content)
  VALUES (new.id, new.path, new.title, new.content);
END;

CREATE TRIGGER documents_ad AFTER DELETE ON documents BEGIN
  INSERT INTO documents_fts (documents_fts, rowid, path, title, content)
  VALUES ('delete', old.id, old.path, old.title, old.content);
END;

CREATE TRIGGER documents_au AFTER UPDATE ON documents BEGIN
  INSERT INTO documents_fts (documents_fts, rowid, path, title, content)
  VALUES ('delete', old.id, old.path, old.title, old.content);
  INSERT INTO documents_fts (rowid, path, title, content)
  VALUES (new.id, new.path, new.title, new.content);
END;
