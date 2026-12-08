//! The `trama://localhost` protocol: the UI from `public/`, the local API, and the desktop pages.
//! The UI runs as-is: same origin, relative URLs, no TCP port.

use std::sync::Arc;

use serde_json::json;
use tauri::http::{Request, Response};

use crate::app::AppState;
use crate::http::{Req, Resp, CSP};
use crate::local_api::LocalApi;
use crate::paths::ApiError;
use crate::remote::{Remote, RemoteError};
use crate::workspace::Workspace;

pub fn handle(state: &Arc<AppState>, request: Request<Vec<u8>>) -> Response<Vec<u8>> {
    let req = Req {
        method: request.method().as_str().to_string(),
        path: request.uri().path().to_string(),
        query: request.uri().query().map(String::from),
        content_type: request
            .headers()
            .get("content-type")
            .and_then(|v| v.to_str().ok())
            .map(String::from),
        body: request.into_body(),
    };
    let resp = route(state, &req);

    let mut builder = Response::builder().status(resp.status);
    for (name, value) in &resp.headers {
        builder = builder.header(*name, value);
    }
    // The Worker's headers. A route may set a stricter policy of its own, as `/files/*` does.
    if resp.header("Content-Security-Policy").is_none() {
        builder = builder.header("Content-Security-Policy", CSP);
    }
    builder
        .header("X-Content-Type-Options", "nosniff")
        .header("Referrer-Policy", "no-referrer")
        .body(resp.body)
        .unwrap_or_else(|_| Response::builder().status(500).body(Vec::new()).unwrap())
}

fn is_api(path: &str) -> bool {
    path == "/api" || path.starts_with("/api/") || path.starts_with("/files/")
}

fn route(state: &Arc<AppState>, req: &Req) -> Resp {
    let path = req.path.as_str();
    if path == "/_desktop" || path.starts_with("/_desktop/") {
        return crate::desktop::handle(state, req);
    }
    // The UI's "Sign out" goes to Access's logout URL.
    if path == "/cdn-cgi/access/logout" {
        crate::auth::sign_out(state);
        return crate::desktop::page();
    }

    let Some(config) = state.config() else {
        return if is_api(path) {
            Resp::error(&ApiError::new(503, "not_configured", "Choose a server and a folder first"))
        } else {
            crate::desktop::page()
        };
    };

    if path == "/api/tokens" || path.starts_with("/api/tokens/") {
        return proxy(state, &config.server, req);
    }
    if is_api(path) {
        let ws = Workspace::new(&config.folder);
        if !ws.root.is_dir() {
            return Resp::error(&ApiError::new(
                503,
                "folder_unavailable",
                format!("The folder {} is not available", ws.root.display()),
            ));
        }
        let actor = config.email.as_deref().unwrap_or("local");
        return LocalApi { ws: &ws, lock: &state.lock, actor }.handle(req);
    }
    if path == "/mcp" {
        return Resp::error(&ApiError::not_found());
    }
    if req.method != "GET" && req.method != "HEAD" {
        return Resp::method_not_allowed(&["GET", "HEAD"]);
    }
    if path == "/config.js" {
        return config_script();
    }
    // Static files from `public/`, embedded in the binary. Unknown paths get `index.html`.
    match state.app.asset_resolver().get(path.to_string()) {
        Some(asset) => Resp::new(200, &asset.mime_type, asset.bytes),
        None => Resp::error(&ApiError::not_found()),
    }
}

/// Unset or any value shows a section; "false" or "0" hides it.
fn shown(value: Option<&str>) -> bool {
    !matches!(value.map(|v| v.trim().to_ascii_lowercase()).as_deref(), Some("false" | "0"))
}

/// `/config.js`: the settings sections the UI shows, from the `DESKTOP_SETTINGS_*` variables
/// of the repository's `.env` when the app was built.
fn config_script() -> Resp {
    let config = json!({
        "settings": {
            "reading": shown(option_env!("DESKTOP_SETTINGS_READING")),
            "sync": shown(option_env!("DESKTOP_SETTINGS_SYNC")),
        }
    });
    let mut resp = Resp::new(200, "text/javascript; charset=utf-8", format!("export default {config};\n"));
    resp.headers.push(("Cache-Control", "no-store".into()));
    resp
}

/// MCP tokens live on the server: pass `/api/tokens` through.
fn proxy(state: &Arc<AppState>, server: &str, req: &Req) -> Resp {
    let path_and_query = match &req.query {
        Some(query) => format!("{}?{query}", req.path),
        None => req.path.clone(),
    };
    let remote = Remote::new(server, state.token());
    match remote.proxy(&req.method, &path_and_query, req.content_type.as_deref(), &req.body) {
        Ok(raw) if (300..400).contains(&raw.status) || raw.status == 401 || raw.content_type.contains("html") => {
            Resp::error(&ApiError::new(401, "unauthorized", "Sign in to manage tokens"))
        }
        Ok(raw) => {
            let mut resp = Resp::new(raw.status, &raw.content_type, raw.body);
            resp.headers.push(("Cache-Control", "no-store".into()));
            resp
        }
        Err(RemoteError::Offline(_)) => Resp::json(
            &json!({ "error": { "code": "offline", "message": "Managing tokens needs a connection to the server" } }),
            502,
        ),
        Err(error) => Resp::error(&ApiError::new(502, "bad_gateway", error.to_string())),
    }
}
