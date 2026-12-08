use std::fs::{self, Metadata};

use serde_json::{json, Value};

use super::{io_error, page, same_file, LocalApi};
use crate::http::{decode_component, parse_json_object, string_field, Req, Resp};
use crate::paths::{derive_title, validate_doc_path, ApiError, MAX_CONTENT_BYTES};
use crate::workspace::{created_ms, mtime_ms};

pub const PREFIX: &str = "/api/documents/";

fn validate_content(body: &serde_json::Map<String, Value>) -> Result<String, ApiError> {
    let content = body
        .get("content")
        .and_then(Value::as_str)
        .ok_or_else(|| ApiError::bad_request("invalid_content", "Content must be a string"))?;
    if content.len() > MAX_CONTENT_BYTES {
        return Err(ApiError::new(
            413,
            "payload_too_large",
            format!("Content must be at most {MAX_CONTENT_BYTES} bytes"),
        ));
    }
    Ok(content.to_string())
}

fn validate_expected(body: &serde_json::Map<String, Value>) -> Result<Option<u64>, ApiError> {
    match body.get("expected_updated_at") {
        None => Ok(None),
        Some(value) => value.as_u64().filter(|v| *v <= (1u64 << 53) - 1).map(Some).ok_or_else(|| {
            ApiError::bad_request(
                "invalid_expected_updated_at",
                "expected_updated_at must be a non-negative integer",
            )
        }),
    }
}

impl LocalApi<'_> {
    /// A document's content and metadata, or None if there is no readable document at `path`.
    pub fn read_document(&self, path: &str) -> Option<(String, Metadata)> {
        let meta = self.ws.file_meta(path)?;
        if meta.len() as usize > MAX_CONTENT_BYTES {
            return None;
        }
        let bytes = fs::read(self.ws.resolve(path).ok()?).ok()?;
        String::from_utf8(bytes).ok().map(|content| (content, meta))
    }

    fn document_meta(&self, path: &str, content: &str, meta: &Metadata) -> Value {
        json!({
            "path": path,
            "title": derive_title(path, content),
            "created_at": created_ms(meta),
            "updated_at": mtime_ms(meta),
            "created_by": self.actor,
            "updated_by": self.actor,
        })
    }

    pub(super) fn documents_collection(&self, req: &Req) -> Result<Resp, ApiError> {
        match req.method.as_str() {
            "GET" => {
                let docs: Vec<(String, String)> = self
                    .ws
                    .walk()
                    .map_err(io_error)?
                    .into_iter()
                    .filter(|(path, meta)| {
                        validate_doc_path(path).is_ok() && meta.len() as usize <= MAX_CONTENT_BYTES
                    })
                    .map(|(path, _)| (path.clone(), path))
                    .collect();
                let (paths, next) = page(docs, req)?;
                let items: Vec<Value> = paths
                    .into_iter()
                    .filter_map(|path| {
                        let (content, meta) = self.read_document(&path)?;
                        Some(json!({
                            "path": path,
                            "title": derive_title(&path, &content),
                            "updated_at": mtime_ms(&meta),
                        }))
                    })
                    .collect();
                Ok(Resp::json(&json!({ "items": items, "next_cursor": next }), 200))
            }
            "POST" => {
                let body = parse_json_object(&req.body)?;
                let path = validate_doc_path(string_field(&body, "path", "invalid_path")?)?.to_string();
                let content = validate_content(&body)?;
                let target = self.ws.resolve(&path)?;
                let _guard = self.lock();
                if target.exists() {
                    return Err(ApiError::new(409, "already_exists", "A document with this path already exists"));
                }
                let meta = self.ws.write_versioned(&path, content.as_bytes(), None).map_err(io_error)?;
                Ok(Resp::json(&self.document_meta(&path, &content, &meta), 201))
            }
            _ => Ok(Resp::method_not_allowed(&["GET", "POST"])),
        }
    }

    pub(super) fn document(&self, req: &Req) -> Result<Resp, ApiError> {
        if !["GET", "PUT", "DELETE"].contains(&req.method.as_str()) {
            return Ok(Resp::method_not_allowed(&["GET", "PUT", "DELETE"]));
        }
        let path = decode_component(&req.path[PREFIX.len()..])?;
        validate_doc_path(&path)?;
        self.ws.resolve(&path)?;

        match req.method.as_str() {
            "GET" => {
                let (content, meta) = self.read_document(&path).ok_or_else(ApiError::not_found)?;
                let mut value = self.document_meta(&path, &content, &meta);
                value["content"] = Value::String(content);
                Ok(Resp::json(&value, 200))
            }
            "PUT" => {
                let body = parse_json_object(&req.body)?;
                let content = validate_content(&body)?;
                let expected = validate_expected(&body)?;
                let _guard = self.lock();
                let current = self.ws.file_meta(&path).ok_or_else(ApiError::not_found)?;
                let version = mtime_ms(&current);
                if expected.is_some_and(|expected| expected != version) {
                    return Err(ApiError::new(409, "conflict", "The document has changed since it was loaded"));
                }
                let meta = self.ws.write_versioned(&path, content.as_bytes(), Some(version)).map_err(io_error)?;
                Ok(Resp::json(&self.document_meta(&path, &content, &meta), 200))
            }
            _ => {
                let _guard = self.lock();
                if self.ws.file_meta(&path).is_none() {
                    return Err(ApiError::not_found());
                }
                self.ws.remove_file(&path).map_err(io_error)?;
                Ok(Resp::no_content())
            }
        }
    }

    pub(super) fn move_document(&self, req: &Req) -> Result<Resp, ApiError> {
        if req.method != "POST" {
            return Ok(Resp::method_not_allowed(&["POST"]));
        }
        let body = parse_json_object(&req.body)?;
        let from = validate_doc_path(string_field(&body, "from", "invalid_path")?)?.to_string();
        let to = validate_doc_path(string_field(&body, "to", "invalid_path")?)?.to_string();
        if from == to {
            return Err(ApiError::bad_request("invalid_path", "The new path must be different"));
        }
        let _guard = self.lock();
        self.rename_item(&from, &to, "A document with this path already exists")?;
        let (content, meta) = self.read_document(&to).ok_or_else(ApiError::not_found)?;
        Ok(Resp::json(&self.document_meta(&to, &content, &meta), 200))
    }

    /// Renames one document or file. The caller holds the lock.
    pub(super) fn rename_item(&self, from: &str, to: &str, taken: &str) -> Result<(), ApiError> {
        let current = self.ws.file_meta(from).ok_or_else(ApiError::not_found)?;
        let origin = self.ws.resolve(from)?;
        let destination = self.ws.resolve(to)?;
        if let Ok(existing) = fs::symlink_metadata(&destination) {
            if !same_file(&existing, &current) {
                return Err(ApiError::new(409, "already_exists", taken));
            }
        }
        if let Some(parent) = destination.parent() {
            fs::create_dir_all(parent).map_err(io_error)?;
        }
        fs::rename(&origin, &destination).map_err(io_error)?;
        self.ws.prune_empty_dirs(origin.parent());
        Ok(())
    }
}
