//! Client for the Trama server's HTTP API, behind Cloudflare Access.

use std::io::Read;
use std::time::Duration;

use serde_json::{json, Value};

use crate::http::{encode_component, encode_path};
use crate::paths::MAX_FILE_BYTES;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum RemoteError {
    /// Access rejected or redirected the request: the user must sign in again.
    Auth,
    /// The server or the network could not be reached.
    Offline(String),
    Conflict,
    NotFound,
    Http(u16, String),
}

impl std::fmt::Display for RemoteError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            RemoteError::Auth => write!(f, "sign-in required"),
            RemoteError::Offline(message) => write!(f, "offline: {message}"),
            RemoteError::Conflict => write!(f, "conflict"),
            RemoteError::NotFound => write!(f, "not found"),
            RemoteError::Http(status, message) => write!(f, "HTTP {status}: {message}"),
        }
    }
}

/// How many requests a sync makes at the same time.
pub const MAX_CONNECTIONS: usize = 6;

pub type Result<T> = std::result::Result<T, RemoteError>;

#[derive(Debug, Clone)]
pub struct RemoteDoc {
    pub path: String,
    pub updated_at: u64,
}

#[derive(Debug, Clone)]
pub struct RemoteFile {
    pub path: String,
    pub size: u64,
    pub created_at: u64,
}

/// A raw response, for proxying.
pub struct Raw {
    pub status: u16,
    pub content_type: String,
    pub body: Vec<u8>,
}

pub struct Remote {
    origin: String,
    token: Option<String>,
    agent: ureq::Agent,
}

impl Remote {
    /// `origin` is the server's origin, such as `https://trama.example.com`.
    pub fn new(origin: &str, token: Option<String>) -> Self {
        let mut builder = ureq::AgentBuilder::new()
            .redirects(0)
            .timeout_connect(Duration::from_secs(10))
            .timeout(Duration::from_secs(120))
            // The default keeps only one, so most parallel requests would repeat the TLS handshake.
            .max_idle_connections_per_host(MAX_CONNECTIONS)
            .user_agent(concat!("trama-desktop/", env!("CARGO_PKG_VERSION")));
        // The macOS TLS stack, so certificates are trusted exactly as in Safari and the login window.
        match native_tls::TlsConnector::new() {
            Ok(connector) => builder = builder.tls_connector(std::sync::Arc::new(connector)),
            Err(error) => eprintln!("trama: cannot set up TLS: {error}"),
        }
        let agent = builder.build();
        Self { origin: origin.trim_end_matches('/').to_string(), token: token.filter(|t| !t.is_empty()), agent }
    }

    pub fn origin(&self) -> &str {
        &self.origin
    }

    fn request(&self, method: &str, path_and_query: &str) -> ureq::Request {
        let mut request = self
            .agent
            .request(method, &format!("{}{}", self.origin, path_and_query))
            .set("Accept", "application/json")
            // The Worker's CSRF check: writes must come from the server's own origin.
            .set("Origin", &self.origin);
        if let Some(token) = &self.token {
            request = request
                .set("cf-access-token", token)
                .set("Cookie", &format!("CF_Authorization={token}"));
        }
        request
    }

    fn send(&self, method: &str, path_and_query: &str, content_type: Option<&str>, body: Option<&[u8]>) -> Result<Raw> {
        let mut request = self.request(method, path_and_query);
        if let Some(content_type) = content_type {
            request = request.set("Content-Type", content_type);
        }
        let result = match body {
            Some(bytes) => request.send_bytes(bytes),
            None => request.call(),
        };
        let response = match result {
            Ok(response) => response,
            Err(ureq::Error::Status(_, response)) => response,
            Err(ureq::Error::Transport(error)) => return Err(RemoteError::Offline(error.to_string())),
        };
        let status = response.status();
        let content_type = response.header("Content-Type").unwrap_or("").to_string();
        let mut body = Vec::new();
        // A 204 has no body; ureq reports reading one as an unexpected end of file.
        if status != 204 && status != 304 {
            response
                .into_reader()
                .take(MAX_FILE_BYTES as u64 + 1024 * 1024)
                .read_to_end(&mut body)
                .map_err(|e| RemoteError::Offline(e.to_string()))?;
        }
        Ok(Raw { status, content_type, body })
    }

    /// Like `send`, but maps error statuses. Access answers an expired or missing token with a
    /// redirect to its login page, or with 401/403.
    fn checked(&self, method: &str, path_and_query: &str, content_type: Option<&str>, body: Option<&[u8]>) -> Result<Raw> {
        let raw = self.send(method, path_and_query, content_type, body)?;
        match raw.status {
            200..=299 => Ok(raw),
            300..=399 | 401 => Err(RemoteError::Auth),
            403 if !raw.content_type.contains("json") => Err(RemoteError::Auth),
            404 => Err(RemoteError::NotFound),
            409 => Err(RemoteError::Conflict),
            status => {
                let message = serde_json::from_slice::<Value>(&raw.body)
                    .ok()
                    .and_then(|v| v["error"]["message"].as_str().map(String::from))
                    .unwrap_or_else(|| String::from_utf8_lossy(&raw.body).chars().take(200).collect());
                Err(RemoteError::Http(status, message))
            }
        }
    }

    fn json(&self, method: &str, path_and_query: &str, body: Option<&Value>) -> Result<Value> {
        let bytes = body.map(|b| b.to_string().into_bytes());
        let raw = self.checked(
            method,
            path_and_query,
            bytes.as_ref().map(|_| "application/json"),
            bytes.as_deref(),
        )?;
        if raw.status == 204 {
            return Ok(Value::Null);
        }
        serde_json::from_slice(&raw.body).map_err(|_| {
            // Access serves an HTML login page when it does not accept the token.
            if raw.content_type.contains("html") {
                RemoteError::Auth
            } else {
                RemoteError::Http(raw.status, "invalid JSON".into())
            }
        })
    }

    /// Passes a request through unchanged, for `/api/tokens`.
    pub fn proxy(&self, method: &str, path_and_query: &str, content_type: Option<&str>, body: &[u8]) -> Result<Raw> {
        let body = (!body.is_empty() || method == "POST" || method == "PUT").then_some(body);
        self.send(method, path_and_query, content_type, body)
    }

    /// Checks that the current token is accepted.
    pub fn probe(&self) -> Result<()> {
        self.json("GET", "/api/documents?limit=1", None).map(|_| ())
    }

    fn list(&self, collection: &str) -> Result<Vec<Value>> {
        let mut items = Vec::new();
        let mut cursor: Option<String> = None;
        loop {
            let mut url = format!("/api/{collection}?limit=200");
            if let Some(cursor) = &cursor {
                url.push_str(&format!("&cursor={}", encode_component(cursor)));
            }
            let page = self.json("GET", &url, None)?;
            if let Some(list) = page["items"].as_array() {
                items.extend(list.iter().cloned());
            }
            match page["next_cursor"].as_str() {
                Some(next) if !next.is_empty() => cursor = Some(next.to_string()),
                _ => return Ok(items),
            }
        }
    }

    pub fn list_documents(&self) -> Result<Vec<RemoteDoc>> {
        Ok(self
            .list("documents")?
            .into_iter()
            .filter_map(|item| {
                Some(RemoteDoc { path: item["path"].as_str()?.to_string(), updated_at: item["updated_at"].as_u64()? })
            })
            .collect())
    }

    pub fn list_files(&self) -> Result<Vec<RemoteFile>> {
        Ok(self
            .list("files")?
            .into_iter()
            .filter_map(|item| {
                Some(RemoteFile {
                    path: item["path"].as_str()?.to_string(),
                    size: item["size"].as_u64()?,
                    created_at: item["created_at"].as_u64()?,
                })
            })
            .collect())
    }

    /// The document's content and `updated_at`.
    pub fn get_document(&self, path: &str) -> Result<(String, u64)> {
        let doc = self.json("GET", &format!("/api/documents/{}", encode_path(path)), None)?;
        let content = doc["content"].as_str().ok_or(RemoteError::Http(200, "missing content".into()))?;
        let updated_at = doc["updated_at"].as_u64().ok_or(RemoteError::Http(200, "missing updated_at".into()))?;
        Ok((content.to_string(), updated_at))
    }

    /// Creates a document and returns its `updated_at`. `Conflict` if the path is taken.
    pub fn create_document(&self, path: &str, content: &str) -> Result<u64> {
        let doc = self.json("POST", "/api/documents", Some(&json!({ "path": path, "content": content })))?;
        doc["updated_at"].as_u64().ok_or(RemoteError::Http(201, "missing updated_at".into()))
    }

    /// Updates a document only if it is still at `expected_updated_at`. Returns the new `updated_at`.
    pub fn update_document(&self, path: &str, content: &str, expected_updated_at: u64) -> Result<u64> {
        let doc = self.json(
            "PUT",
            &format!("/api/documents/{}", encode_path(path)),
            Some(&json!({ "content": content, "expected_updated_at": expected_updated_at })),
        )?;
        doc["updated_at"].as_u64().ok_or(RemoteError::Http(200, "missing updated_at".into()))
    }

    pub fn delete_document(&self, path: &str) -> Result<()> {
        match self.json("DELETE", &format!("/api/documents/{}", encode_path(path)), None) {
            Ok(_) | Err(RemoteError::NotFound) => Ok(()),
            Err(error) => Err(error),
        }
    }

    /// A file's `(created_at, size)`.
    pub fn get_file_meta(&self, path: &str) -> Result<(u64, u64)> {
        let meta = self.json("GET", &format!("/api/files/{}", encode_path(path)), None)?;
        match (meta["created_at"].as_u64(), meta["size"].as_u64()) {
            (Some(created_at), Some(size)) => Ok((created_at, size)),
            _ => Err(RemoteError::Http(200, "missing file metadata".into())),
        }
    }

    pub fn get_file(&self, path: &str) -> Result<Vec<u8>> {
        let raw = self.checked("GET", &format!("/files/{}", encode_path(path)), None, None)?;
        if raw.content_type.contains("html") {
            return Err(RemoteError::Auth);
        }
        Ok(raw.body)
    }

    /// Uploads a file and returns its `(created_at, size)`. `Conflict` if the path is taken.
    pub fn create_file(&self, path: &str, bytes: &[u8]) -> Result<(u64, u64)> {
        let raw = self.checked(
            "POST",
            &format!("/api/files?path={}", encode_component(path)),
            Some("application/octet-stream"),
            Some(bytes),
        )?;
        let meta: Value = serde_json::from_slice(&raw.body).map_err(|_| RemoteError::Auth)?;
        match (meta["created_at"].as_u64(), meta["size"].as_u64()) {
            (Some(created_at), Some(size)) => Ok((created_at, size)),
            _ => Err(RemoteError::Http(raw.status, "missing file metadata".into())),
        }
    }

    pub fn delete_file(&self, path: &str) -> Result<()> {
        match self.json("DELETE", &format!("/api/files/{}", encode_path(path)), None) {
            Ok(_) | Err(RemoteError::NotFound) => Ok(()),
            Err(error) => Err(error),
        }
    }
}
