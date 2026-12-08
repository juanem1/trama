use std::fs::{self, File, Metadata};
use std::io::Read;

use serde_json::{json, Value};

use super::{io_error, page, LocalApi};
use crate::http::{decode_component, encode_component, parse_json_object, string_field, Req, Resp};
use crate::paths::{
    detect_content_type, is_inline_type, validate_file_path, ApiError, MAX_FILE_BYTES, OCTET_STREAM,
};
use crate::workspace::created_ms;

pub const API_PREFIX: &str = "/api/files/";
pub const CONTENT_PREFIX: &str = "/files/";

fn too_large() -> ApiError {
    ApiError::new(413, "payload_too_large", format!("Files must be at most {} MB", MAX_FILE_BYTES / (1024 * 1024)))
}

fn content_disposition(kind: &str, path: &str) -> String {
    let name = path.rsplit('/').next().unwrap_or(path);
    let fallback: String = name
        .chars()
        .map(|c| if (' '..='~').contains(&c) && !matches!(c, '"' | '\\' | '%') { c } else { '_' })
        .collect();
    format!("{kind}; filename=\"{fallback}\"; filename*=UTF-8''{}", encode_component(name))
}

impl LocalApi<'_> {
    /// The content type from the first bytes of the file.
    pub fn sniff(&self, path: &str) -> &'static str {
        let mut head = [0u8; 512];
        let Ok(resolved) = self.ws.resolve(path) else { return OCTET_STREAM };
        let Ok(mut file) = File::open(resolved) else { return OCTET_STREAM };
        let mut read = 0;
        while read < head.len() {
            match file.read(&mut head[read..]) {
                Ok(0) | Err(_) => break,
                Ok(n) => read += n,
            }
        }
        detect_content_type(&head[..read])
    }

    /// Metadata of a file the server could hold, or None.
    fn file_entry(&self, path: &str) -> Option<Metadata> {
        validate_file_path(path).ok()?;
        self.ws.file_meta(path).filter(|meta| meta.len() as usize <= MAX_FILE_BYTES)
    }

    fn file_meta_json(&self, path: &str, meta: &Metadata) -> Value {
        json!({
            "path": path,
            "content_type": self.sniff(path),
            "size": meta.len(),
            "created_at": created_ms(meta),
            "created_by": self.actor,
        })
    }

    pub(super) fn files_collection(&self, req: &Req) -> Result<Resp, ApiError> {
        match req.method.as_str() {
            "GET" => {
                let files: Vec<(String, (String, Metadata))> = self
                    .ws
                    .walk()
                    .map_err(io_error)?
                    .into_iter()
                    .filter(|(path, meta)| {
                        validate_file_path(path).is_ok() && meta.len() as usize <= MAX_FILE_BYTES
                    })
                    .map(|(path, meta)| (path.clone(), (path, meta)))
                    .collect();
                let (selected, next) = page(files, req)?;
                let items: Vec<Value> =
                    selected.iter().map(|(path, meta)| self.file_meta_json(path, meta)).collect();
                Ok(Resp::json(&json!({ "items": items, "next_cursor": next }), 200))
            }
            "POST" => {
                // The body is the file itself, so the path travels in the query string.
                let path = req.query_param("path").unwrap_or_default();
                validate_file_path(&path)?;
                let target = self.ws.resolve(&path)?;
                if req.body.len() > MAX_FILE_BYTES {
                    return Err(too_large());
                }
                let _guard = self.lock();
                if target.exists() {
                    return Err(ApiError::new(409, "already_exists", "A file with this path already exists"));
                }
                self.ws.write_atomic(&path, &req.body).map_err(io_error)?;
                let meta = self.ws.file_meta(&path).ok_or_else(ApiError::not_found)?;
                Ok(Resp::json(&self.file_meta_json(&path, &meta), 201))
            }
            _ => Ok(Resp::method_not_allowed(&["GET", "POST"])),
        }
    }

    pub(super) fn file(&self, req: &Req) -> Result<Resp, ApiError> {
        let path = decode_component(&req.path[API_PREFIX.len()..])?;
        validate_file_path(&path)?;
        self.ws.resolve(&path)?;
        match req.method.as_str() {
            "GET" => {
                let meta = self.file_entry(&path).ok_or_else(ApiError::not_found)?;
                Ok(Resp::json(&self.file_meta_json(&path, &meta), 200))
            }
            "DELETE" => {
                let _guard = self.lock();
                self.file_entry(&path).ok_or_else(ApiError::not_found)?;
                self.ws.remove_file(&path).map_err(io_error)?;
                Ok(Resp::no_content())
            }
            _ => Ok(Resp::method_not_allowed(&["GET", "DELETE"])),
        }
    }

    pub(super) fn move_file(&self, req: &Req) -> Result<Resp, ApiError> {
        let body = parse_json_object(&req.body)?;
        let from = validate_file_path(string_field(&body, "from", "invalid_path")?)?.to_string();
        let to = validate_file_path(string_field(&body, "to", "invalid_path")?)?.to_string();
        if from == to {
            return Err(ApiError::bad_request("invalid_path", "The new path must be different"));
        }
        let _guard = self.lock();
        self.file_entry(&from).ok_or_else(ApiError::not_found)?;
        self.rename_item(&from, &to, "A file with this path already exists")?;
        let meta = self.ws.file_meta(&to).ok_or_else(ApiError::not_found)?;
        Ok(Resp::json(&self.file_meta_json(&to, &meta), 200))
    }

    /// `GET /files/<path>`: the bytes, with the Worker's headers.
    pub(super) fn file_content(&self, req: &Req) -> Result<Resp, ApiError> {
        if req.method != "GET" {
            return Ok(Resp::method_not_allowed(&["GET"]));
        }
        let path = decode_component(&req.path[CONTENT_PREFIX.len()..])?;
        validate_file_path(&path)?;
        self.file_entry(&path).ok_or_else(ApiError::not_found)?;
        let bytes = fs::read(self.ws.resolve(&path)?).map_err(io_error)?;
        let content_type = detect_content_type(&bytes);
        let inline = is_inline_type(content_type);
        let csp = if content_type == "application/pdf" {
            "default-src 'none'; object-src 'self'; img-src 'self'; style-src 'unsafe-inline'"
        } else {
            "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox"
        };
        let mut resp = Resp::new(200, if inline { content_type } else { OCTET_STREAM }, bytes);
        resp.headers.push((
            "Content-Disposition",
            content_disposition(if inline { "inline" } else { "attachment" }, &path),
        ));
        resp.headers.push(("Content-Security-Policy", csp.into()));
        resp.headers.push(("Cache-Control", "private, no-cache".into()));
        Ok(resp)
    }
}
