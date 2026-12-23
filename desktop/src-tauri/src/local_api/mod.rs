//! The same HTTP API as the Worker, served from the local folder, so `public/` runs unchanged.

pub mod documents;
pub mod files;

use std::fs;
use std::os::unix::fs::MetadataExt;
use std::sync::Mutex;

use serde_json::json;

use crate::http::{parse_json_object, string_field, Req, Resp};
use crate::paths::{
    is_syncable, validate_doc_path, validate_file_path, validate_folder, ApiError, MAX_PATH_LENGTH,
};
use crate::workspace::Workspace;

pub struct LocalApi<'a> {
    pub ws: &'a Workspace,
    /// Held during every write, by the API and by the sync engine.
    pub lock: &'a Mutex<()>,
    /// Shown as `created_by` / `updated_by`.
    pub actor: &'a str,
}

pub fn io_error(error: std::io::Error) -> ApiError {
    use std::io::ErrorKind::*;
    match error.kind() {
        NotFound => ApiError::not_found(),
        AlreadyExists | NotADirectory | IsADirectory | DirectoryNotEmpty => {
            ApiError::new(409, "already_exists", "Something already exists at this path")
        }
        _ => ApiError::new(500, "internal_error", error.to_string()),
    }
}

/// Whether two paths are the same file, as with a case-only rename on a case-insensitive disk.
pub fn same_file(a: &fs::Metadata, b: &fs::Metadata) -> bool {
    a.dev() == b.dev() && a.ino() == b.ino()
}

/// A page of a sorted list, with the Worker's cursor format.
pub fn page<T>(
    items: Vec<(String, T)>,
    req: &Req,
) -> Result<(Vec<T>, Option<String>), ApiError> {
    let prefix = req.query_param("prefix").unwrap_or_default();
    if prefix.encode_utf16().count() > MAX_PATH_LENGTH {
        return Err(ApiError::bad_request(
            "invalid_prefix",
            format!("Prefix must be at most {MAX_PATH_LENGTH} characters"),
        ));
    }
    let limit = crate::paths::parse_limit(req.query_param("limit").as_deref())?;
    let after = match req.query_param("cursor") {
        Some(cursor) if !cursor.is_empty() => crate::paths::decode_cursor(&cursor)?,
        _ => String::new(),
    };
    let mut selected: Vec<(String, T)> = items
        .into_iter()
        .filter(|(path, _)| path.starts_with(&prefix) && path.as_str() > after.as_str())
        .take(limit + 1)
        .collect();
    let next = if selected.len() > limit {
        selected.truncate(limit);
        selected.last().map(|(path, _)| crate::paths::encode_cursor(path))
    } else {
        None
    };
    Ok((selected.into_iter().map(|(_, item)| item).collect(), next))
}

impl LocalApi<'_> {
    pub fn handle(&self, req: &Req) -> Resp {
        match self.route(req) {
            Ok(resp) => resp,
            Err(error) => Resp::error(&error),
        }
    }

    fn route(&self, req: &Req) -> Result<Resp, ApiError> {
        let path = req.path.as_str();
        match path {
            "/api/documents" => self.documents_collection(req),
            // Not a document path: those always end in `.md`.
            "/api/documents/move" => self.move_document(req),
            "/api/folders/move" => self.move_folder(req),
            "/api/files" => self.files_collection(req),
            "/api/files/move" if req.method == "POST" => self.move_file(req),
            "/api/search" => self.search(req),
            _ if path.starts_with(documents::PREFIX) => self.document(req),
            _ if path.starts_with(files::API_PREFIX) => self.file(req),
            _ if path.starts_with(files::CONTENT_PREFIX) => self.file_content(req),
            _ => Err(ApiError::not_found()),
        }
    }

    pub fn lock(&self) -> std::sync::MutexGuard<'_, ()> {
        self.lock.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// Moves every document and file under `from/` to `to/`. Fails with 409 before moving
    /// anything if a destination is taken.
    fn move_folder(&self, req: &Req) -> Result<Resp, ApiError> {
        if req.method != "POST" {
            return Ok(Resp::method_not_allowed(&["POST"]));
        }
        let body = parse_json_object(&req.body)?;
        let from = validate_folder(string_field(&body, "from", "invalid_folder")?)?.to_string();
        let to = validate_folder(string_field(&body, "to", "invalid_folder")?)?.to_string();
        if to == from || to.starts_with(&format!("{from}/")) {
            return Err(ApiError::bad_request("invalid_folder", "A folder cannot be moved into itself"));
        }
        let source = format!("{from}/");
        let target = format!("{to}/");

        let _guard = self.lock();
        let moving: Vec<String> = self
            .ws
            .walk()
            .map_err(io_error)?
            .into_iter()
            .map(|(path, _)| path)
            .filter(|path| path.starts_with(&source) && is_syncable(path))
            .collect();
        if moving.is_empty() {
            return Err(ApiError::not_found());
        }
        for path in &moving {
            let next = format!("{target}{}", &path[source.len()..]);
            if next.encode_utf16().count() > MAX_PATH_LENGTH {
                return Err(ApiError::bad_request(
                    "invalid_path",
                    format!("Path must be at most {MAX_PATH_LENGTH} characters: {next}"),
                ));
            }
            let valid = if crate::paths::is_doc_path(path) {
                validate_doc_path(&next).is_ok()
            } else {
                validate_file_path(&next).is_ok()
            };
            if !valid || crate::paths::is_ignored(&next) {
                return Err(ApiError::bad_request("invalid_path", format!("Invalid path: {next}")));
            }
            if let (Some(existing), Some(current)) = (self.ws.file_meta(&next), self.ws.file_meta(path)) {
                if !same_file(&existing, &current) {
                    return Err(ApiError::new(409, "already_exists", format!("Something already exists at {next}")));
                }
            }
        }

        let source_dir = self.ws.resolve(&from)?;
        let target_dir = self.ws.resolve(&to)?;
        let target_is_source = match (fs::metadata(&source_dir), fs::metadata(&target_dir)) {
            (Ok(a), Ok(b)) => same_file(&a, &b),
            _ => false,
        };
        if !target_dir.exists() || target_is_source {
            // The destination folder is new (or only differs in case): rename it whole.
            if let Some(parent) = target_dir.parent() {
                fs::create_dir_all(parent).map_err(io_error)?;
            }
            fs::rename(&source_dir, &target_dir).map_err(io_error)?;
            self.ws.prune_empty_dirs(source_dir.parent());
        } else {
            for path in &moving {
                let next = format!("{target}{}", &path[source.len()..]);
                let destination = self.ws.resolve(&next)?;
                if let Some(parent) = destination.parent() {
                    fs::create_dir_all(parent).map_err(io_error)?;
                }
                let origin = self.ws.resolve(path)?;
                fs::rename(&origin, &destination).map_err(io_error)?;
                self.ws.prune_empty_dirs(origin.parent());
            }
        }
        Ok(Resp::json(&json!({ "moved": moving.len() }), 200))
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use serde_json::Value;

    pub fn temp_ws(name: &str) -> Workspace {
        let dir = std::env::temp_dir().join(format!("trama-api-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        Workspace::new(dir)
    }

    pub fn call(api: &LocalApi, method: &str, path: &str, query: Option<&str>, body: &[u8]) -> (u16, Value) {
        let req = Req {
            method: method.into(),
            path: path.into(),
            query: query.map(Into::into),
            content_type: None,
            body: body.to_vec(),
        };
        let resp = api.handle(&req);
        let value = serde_json::from_slice(&resp.body).unwrap_or(Value::Null);
        (resp.status, value)
    }

    #[test]
    fn documents_round_trip() {
        let ws = temp_ws("docs");
        let lock = Mutex::new(());
        let api = LocalApi { ws: &ws, lock: &lock, actor: "me@example.com" };

        let (status, created) = call(&api, "POST", "/api/documents", None, br##"{"path":"a b/x.md","content":"# Hi\n"}"##);
        assert_eq!(status, 201);
        assert_eq!(created["title"], "Hi");
        let (status, _) = call(&api, "POST", "/api/documents", None, br#"{"path":"a b/x.md","content":""}"#);
        assert_eq!(status, 409);

        let (status, list) = call(&api, "GET", "/api/documents", Some("limit=1"), b"");
        assert_eq!(status, 200);
        assert_eq!(list["items"][0]["path"], "a b/x.md");

        let (_, doc) = call(&api, "GET", "/api/documents/a%20b/x.md", None, b"");
        assert_eq!(doc["content"], "# Hi\n");
        let version = doc["updated_at"].as_u64().unwrap();

        let stale = format!(r#"{{"content":"new","expected_updated_at":{}}}"#, version - 1);
        let (status, _) = call(&api, "PUT", "/api/documents/a%20b/x.md", None, stale.as_bytes());
        assert_eq!(status, 409);
        let fresh = format!(r#"{{"content":"new","expected_updated_at":{version}}}"#);
        let (status, updated) = call(&api, "PUT", "/api/documents/a%20b/x.md", None, fresh.as_bytes());
        assert_eq!(status, 200);
        assert!(updated["updated_at"].as_u64().unwrap() > version);

        let (status, moved) = call(&api, "POST", "/api/documents/move", None, br#"{"from":"a b/x.md","to":"y.md"}"#);
        assert_eq!(status, 200);
        assert_eq!(moved["path"], "y.md");
        assert!(!ws.root.join("a b").exists());

        let (status, _) = call(&api, "DELETE", "/api/documents/y.md", None, b"");
        assert_eq!(status, 204);
        let (status, _) = call(&api, "GET", "/api/documents/y.md", None, b"");
        assert_eq!(status, 404);
    }

    #[test]
    fn search() {
        let ws = temp_ws("search");
        let lock = Mutex::new(());
        let api = LocalApi { ws: &ws, lock: &lock, actor: "me@example.com" };

        call(&api, "POST", "/api/documents", None, br##"{"path":"notes/plan.md","content":"# Plan\n\nShip the Search box soon."}"##);
        call(&api, "POST", "/api/documents", None, br##"{"path":"search.md","content":"# Ideas\n\nNothing here."}"##);
        call(&api, "POST", "/api/documents", None, br##"{"path":"other.md","content":"# Other\n\nShip it."}"##);

        let (status, found) = call(&api, "GET", "/api/search", Some("q=search"), b"");
        assert_eq!(status, 200);
        let paths: Vec<&str> = found["items"].as_array().unwrap().iter().map(|item| item["path"].as_str().unwrap()).collect();
        assert_eq!(paths, ["search.md", "notes/plan.md"]);
        assert_eq!(found["items"][1]["title"], "Plan");
        assert_eq!(found["items"][1]["snippet"], "# Plan Ship the Search box soon.");

        let (_, found) = call(&api, "GET", "/api/search", Some("q=SHIP+box"), b"");
        assert_eq!(found["items"].as_array().unwrap().len(), 1);

        let (status, _) = call(&api, "GET", "/api/search", Some("q=+"), b"");
        assert_eq!(status, 400);
    }

    #[test]
    fn files_and_folders() {
        let ws = temp_ws("files");
        let lock = Mutex::new(());
        let api = LocalApi { ws: &ws, lock: &lock, actor: "me@example.com" };

        let png = b"\x89PNG\r\n\x1a\nimage";
        let (status, meta) = call(&api, "POST", "/api/files", Some("path=pics%2Fa+b.png"), png);
        assert_eq!(status, 201);
        assert_eq!(meta["content_type"], "image/png");
        assert_eq!(meta["created_by"], "me@example.com");
        let (status, _) = call(&api, "POST", "/api/files", Some("path=pics/x.md"), b"x");
        assert_eq!(status, 400);

        let req = Req { method: "GET".into(), path: "/files/pics/a%20b.png".into(), query: None, content_type: None, body: vec![] };
        let resp = api.handle(&req);
        assert_eq!(resp.status, 200);
        assert_eq!(resp.body, png);
        assert!(resp.header("Content-Disposition").unwrap().starts_with("inline"));

        call(&api, "POST", "/api/documents", None, br#"{"path":"pics/n.md","content":"x"}"#);
        let (status, moved) = call(&api, "POST", "/api/folders/move", None, br#"{"from":"pics","to":"archive/pics"}"#);
        assert_eq!(status, 200);
        assert_eq!(moved["moved"], 2);
        assert!(ws.root.join("archive/pics/a b.png").exists());

        call(&api, "POST", "/api/documents", None, br#"{"path":"other/n.md","content":"x"}"#);
        let (status, _) = call(&api, "POST", "/api/folders/move", None, br#"{"from":"other","to":"archive/pics"}"#);
        assert_eq!(status, 409);

        let (status, file) = call(&api, "POST", "/api/files/move", None, br#"{"from":"archive/pics/a b.png","to":"c.png"}"#);
        assert_eq!(status, 200);
        assert_eq!(file["path"], "c.png");
        let (status, _) = call(&api, "DELETE", "/api/files/c.png", None, b"");
        assert_eq!(status, 204);
    }
}
