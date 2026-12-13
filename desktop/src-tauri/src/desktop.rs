//! `/_desktop/*`: the setup and sign-in pages, served like the rest of the UI so they need no IPC.

use std::path::PathBuf;
use std::sync::Arc;
use std::thread;

use serde_json::json;
use tauri_plugin_dialog::DialogExt;

use crate::app::AppState;
use crate::config::{normalize_server, Config, SyncOptions, MAX_INTERVAL_SECS, MIN_INTERVAL_SECS};
use crate::http::{decode_component, parse_json_object, string_field, Req, Resp};
use crate::local_api::io_error;
use crate::paths::{validate_file_path, ApiError};
use crate::sync::scheduler::Trigger;
use crate::workspace::Workspace;

const HTML: &str = include_str!("onboarding/index.html");
const JS: &str = include_str!("onboarding/onboarding.js");
const CSS: &str = include_str!("onboarding/onboarding.css");

pub fn page() -> Resp {
    let mut resp = Resp::new(200, "text/html; charset=utf-8", HTML);
    resp.headers.push(("Cache-Control", "no-store".into()));
    resp
}

pub fn handle(state: &Arc<AppState>, req: &Req) -> Resp {
    match route(state, req) {
        Ok(resp) => resp,
        Err(error) => Resp::error(&error),
    }
}

fn route(state: &Arc<AppState>, req: &Req) -> Result<Resp, ApiError> {
    match (req.method.as_str(), req.path.as_str()) {
        ("GET", "/_desktop" | "/_desktop/") => Ok(page()),
        ("GET", "/_desktop/onboarding.js") => Ok(Resp::new(200, "text/javascript; charset=utf-8", JS)),
        ("GET", "/_desktop/onboarding.css") => Ok(Resp::new(200, "text/css; charset=utf-8", CSS)),
        ("GET", "/_desktop/state") => {
            let config = state.config();
            Ok(Resp::json(
                &json!({
                    "configured": config.is_some(),
                    "server": config.as_ref().map(|c| c.server.clone()),
                    "folder": config.as_ref().map(|c| c.folder.to_string_lossy().into_owned()),
                    "signed_out": config.as_ref().is_some_and(|c| c.signed_out),
                    "connected": config.as_ref().is_some_and(|c| !c.signed_out) && state.connected.load(std::sync::atomic::Ordering::SeqCst),
                    "status": state.status(),
                    "syncing": state.syncing.load(std::sync::atomic::Ordering::SeqCst),
                }),
                200,
            ))
        }
        ("POST", "/_desktop/pick-folder") => {
            let folder = state.app.dialog().file().set_title("Choose the folder for Trama").blocking_pick_folder();
            let folder = folder.and_then(|f| f.into_path().ok()).map(|p| p.to_string_lossy().into_owned());
            Ok(Resp::json(&json!({ "folder": folder }), 200))
        }
        ("POST", "/_desktop/setup") => setup(state, req),
        ("POST", "/_desktop/download") => {
            let body = parse_json_object(&req.body)?;
            let saved = download_file(state, string_field(&body, "path", "invalid_path")?)?;
            // Like a browser's download list: show where the file went.
            let _ = std::process::Command::new("open").arg("-R").arg(saved).spawn();
            Ok(Resp::no_content())
        }
        ("POST", "/_desktop/sign-in") => {
            state.update_config(|c| c.signed_out = false);
            crate::auth::open_login(state);
            Ok(Resp::no_content())
        }
        ("GET", "/_desktop/sync-settings") => {
            let config = state.config().ok_or_else(not_configured)?;
            Ok(Resp::json(&json!(config.sync), 200))
        }
        ("POST", "/_desktop/sync-settings") => save_sync_settings(state, req),
        ("POST", "/_desktop/sync-now") => {
            state.config().ok_or_else(not_configured)?;
            state.trigger(Trigger::Now);
            Ok(Resp::no_content())
        }
        _ => Err(ApiError::not_found()),
    }
}

fn not_configured() -> ApiError {
    ApiError::new(503, "not_configured", "Choose a server and a folder first")
}

fn bool_field(body: &serde_json::Map<String, serde_json::Value>, name: &str) -> Result<bool, ApiError> {
    body.get(name)
        .and_then(|v| v.as_bool())
        .ok_or_else(|| ApiError::bad_request("invalid_sync_settings", format!("{name} must be true or false")))
}

fn save_sync_settings(state: &Arc<AppState>, req: &Req) -> Result<Resp, ApiError> {
    let body = parse_json_object(&req.body)?;
    let interval_secs = body
        .get("interval_secs")
        .and_then(|v| v.as_u64())
        .filter(|secs| (MIN_INTERVAL_SECS..=MAX_INTERVAL_SECS).contains(secs))
        .ok_or_else(|| {
            ApiError::bad_request(
                "invalid_interval",
                format!("The interval must be between {MIN_INTERVAL_SECS} and {MAX_INTERVAL_SECS} seconds"),
            )
        })?;
    let sync = SyncOptions {
        manual: bool_field(&body, "manual")?,
        interval_secs,
        on_change: bool_field(&body, "on_change")?,
    };

    let previous = state.config().ok_or_else(not_configured)?;
    if previous.sync != sync {
        state.update_config(|c| c.sync = sync);
        let state = state.clone();
        thread::spawn(move || state.restart_scheduler());
    }
    Ok(Resp::json(&json!(sync), 200))
}

/// The workspace path of a `/files/<path>` URL path.
pub fn file_path(url_path: &str) -> Result<String, ApiError> {
    let encoded = url_path.strip_prefix("/files/").ok_or_else(ApiError::not_found)?;
    let path = decode_component(encoded)?;
    validate_file_path(&path)?;
    Ok(path)
}

/// Whether a `/files/<path>` URL path is a type the app shows (raster images and PDFs).
pub fn is_inline_file(state: &Arc<AppState>, url_path: &str) -> bool {
    let Some(config) = state.config() else { return false };
    let ws = Workspace::new(&config.folder);
    let lock = std::sync::Mutex::new(());
    let api = crate::local_api::LocalApi { ws: &ws, lock: &lock, actor: "" };
    file_path(url_path).is_ok_and(|path| crate::paths::is_inline_type(api.sniff(&path)))
}

/// Copies a file of the workspace to ~/Downloads, under a free name, and returns where.
pub fn download_file(state: &Arc<AppState>, url_path: &str) -> Result<PathBuf, ApiError> {
    let path = file_path(url_path)?;
    let config = state.config().ok_or_else(ApiError::not_found)?;
    let ws = Workspace::new(&config.folder);
    ws.file_meta(&path).ok_or_else(ApiError::not_found)?;
    let source = ws.resolve(&path)?;

    let home = std::env::var_os("HOME").map(PathBuf::from).unwrap_or_default();
    let downloads = home.join("Downloads");
    let name = path.rsplit('/').next().unwrap_or(&path);
    let (stem, ext) = match name.rfind('.') {
        Some(i) if i > 0 => (&name[..i], &name[i..]),
        _ => (name, ""),
    };
    let target = (0..)
        .map(|n| match n {
            0 => downloads.join(name),
            n => downloads.join(format!("{stem} ({n}){ext}")),
        })
        .find(|candidate| !candidate.exists())
        .unwrap();
    std::fs::create_dir_all(&downloads).map_err(io_error)?;
    std::fs::copy(source, &target).map_err(io_error)?;
    Ok(target)
}

fn setup(state: &Arc<AppState>, req: &Req) -> Result<Resp, ApiError> {
    let body = parse_json_object(&req.body)?;
    let server = normalize_server(string_field(&body, "server", "invalid_server")?)
        .map_err(|message| ApiError::bad_request("invalid_server", message))?;
    let folder = PathBuf::from(string_field(&body, "folder", "invalid_folder")?);
    if !folder.is_absolute() || !folder.is_dir() {
        return Err(ApiError::bad_request("invalid_folder", "Choose an existing folder"));
    }

    let previous = state.config();
    let unchanged = previous.as_ref().is_some_and(|c| c.server == server && c.folder == folder);
    if !unchanged {
        let sync = previous.as_ref().map(|c| c.sync).unwrap_or_default();
        let email = previous.filter(|c| c.server == server).and_then(|c| c.email);
        state
            .set_config(Config { server: server.clone(), folder, signed_out: false, email, sync })
            .map_err(|e| ApiError::new(500, "internal_error", e.to_string()))?;
        state.set_token(crate::auth::load_token(&server));
        state.watch_folder();
    } else {
        state.update_config(|c| c.signed_out = false);
    }

    // The first cycle tells whether the token works; without one, it opens the login window.
    let state = state.clone();
    thread::spawn(move || state.restart_scheduler());
    Ok(Resp::no_content())
}
