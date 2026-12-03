-- Uploaded files (images, PDFs, and anything else). The bytes live in R2.

CREATE TABLE files (
  id           TEXT    PRIMARY KEY,
  path         TEXT    NOT NULL UNIQUE,
  r2_key       TEXT    NOT NULL UNIQUE,
  content_type TEXT    NOT NULL,
  size         INTEGER NOT NULL,
  created_at   INTEGER NOT NULL,
  created_by   TEXT    NOT NULL
);
