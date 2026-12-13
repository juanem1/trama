//! Trama for macOS: the web UI from `public/`, working on a local folder that syncs with the server.

pub mod app;
pub mod auth;
pub mod config;
mod desktop;
mod folder_watch;
pub mod http;
pub mod local_api;
mod menu;
pub mod paths;
mod protocol;
pub mod remote;
pub mod sync;
pub mod workspace;

use std::process::Command;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;

use tauri::http::Response;
use tauri::webview::NewWindowResponse;
use tauri::{AppHandle, LogicalPosition, Manager, RunEvent, TitleBarStyle, Url, WebviewUrl, WebviewWindowBuilder, WindowEvent};

use crate::app::{AppState, MAIN};
use crate::sync::scheduler::Trigger;

/// Patches for WKWebView on a custom protocol, injected before the UI's own scripts:
/// - It marks the page as the desktop app, so the UI leaves room for the window controls
///   and shows the sync status.
/// - It drops `Blob` and `File` request bodies, which would empty the UI's file uploads.
///   Sending the same bytes as a `Uint8Array` works.
/// - It cannot download from the protocol, so `<a download>` links to `/files/*` ask the app
///   to copy the file to ~/Downloads instead.
const INIT_SCRIPT: &str = r#"
(() => {
  if (location.protocol !== "trama:") return;
  document.documentElement.dataset.shell = "desktop";
  const original = window.fetch;
  window.fetch = async function (input, init) {
    if (init && init.body instanceof Blob) {
      init = { ...init, body: new Uint8Array(await init.body.arrayBuffer()) };
    }
    return original.call(this, input, init);
  };
  document.addEventListener("click", (event) => {
    const link = event.target instanceof Element ? event.target.closest("a[download]") : null;
    if (!link || link.origin !== location.origin || !link.pathname.startsWith("/files/")) return;
    event.preventDefault();
    original("/_desktop/download", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ path: link.pathname }),
    });
  }, true);
})();
"#;

static VIEWERS: AtomicUsize = AtomicUsize::new(0);

fn open_external(url: &Url) {
    if matches!(url.scheme(), "http" | "https" | "mailto") {
        let _ = Command::new("open").arg(url.as_str()).spawn();
    }
}

fn allowed_in_app(url: &Url) -> bool {
    matches!(url.scheme(), "trama" | "about" | "blob")
}

fn navigation_policy(url: &Url) -> bool {
    let allowed = allowed_in_app(url);
    if !allowed {
        // Links to other sites open in the default browser.
        open_external(url);
    }
    allowed
}

/// A file opened in a new tab (the "Open" button of a PDF, or a link in a document) gets its own
/// window. Files the app cannot show are saved to ~/Downloads instead.
fn open_viewer(app: &AppHandle, url: Url) {
    if url.path().starts_with("/files/") {
        if let Some(state) = app.try_state::<Arc<AppState>>() {
            if !desktop::is_inline_file(state.inner(), url.path()) {
                if let Ok(saved) = desktop::download_file(state.inner(), url.path()) {
                    let _ = Command::new("open").arg("-R").arg(saved).spawn();
                }
                return;
            }
        }
    }
    let label = format!("view-{}", VIEWERS.fetch_add(1, Ordering::Relaxed));
    let name = url.path_segments().and_then(|mut s| s.next_back().map(String::from)).unwrap_or_default();
    let title = percent_encoding::percent_decode_str(&name).decode_utf8_lossy().into_owned();
    let _ = WebviewWindowBuilder::new(app, label, WebviewUrl::CustomProtocol(url))
        .title(title)
        .inner_size(900.0, 760.0)
        .on_navigation(navigation_policy)
        .build();
}

fn build_main_window(app: &AppHandle, path: &str) -> tauri::Result<()> {
    let url = Url::parse(&format!("trama://localhost{path}")).expect("valid URL");
    let viewer_app = app.clone();
    let window = WebviewWindowBuilder::new(app, MAIN, WebviewUrl::CustomProtocol(url))
        .title("Trama")
        .hidden_title(true)
        .title_bar_style(TitleBarStyle::Overlay)
        // Centered on the UI's 56px top bar: the buttons' centers sit 2pt above this y.
        .traffic_light_position(LogicalPosition::new(20.0, 30.0))
        .inner_size(1200.0, 820.0)
        .min_inner_size(480.0, 360.0)
        .initialization_script(INIT_SCRIPT)
        .on_navigation(navigation_policy)
        .on_new_window(move |url, _features| {
            if url.scheme() == "trama" {
                open_viewer(&viewer_app, url);
            } else {
                open_external(&url);
            }
            NewWindowResponse::Deny
        })
        .build()?;

    let focus_app = app.clone();
    window.on_window_event(move |event| {
        if let WindowEvent::Focused(true) = event {
            if let Some(state) = focus_app.try_state::<Arc<AppState>>() {
                state.trigger(Trigger::Focus);
            }
        }
    });
    Ok(())
}

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .register_asynchronous_uri_scheme_protocol("trama", |ctx, request, responder| {
            let app = ctx.app_handle().clone();
            // Off the main thread: the local API reads files and the tokens proxy waits on the network.
            thread::spawn(move || {
                let response = match app.try_state::<Arc<AppState>>() {
                    Some(state) => protocol::handle(state.inner(), request),
                    None => Response::builder().status(503).body(Vec::new()).unwrap(),
                };
                responder.respond(response);
            });
        })
        .setup(|app| {
            let handle = app.handle().clone();
            let config_dir = app.path().app_config_dir()?;
            let data_dir = app.path().app_data_dir()?;
            let config = config::load(&config_dir);
            let token = config.as_ref().and_then(|c| auth::load_token(&c.server));
            let configured = config.is_some();

            let state = Arc::new(AppState {
                app: handle.clone(),
                config_dir,
                data_dir,
                config: Mutex::new(config),
                token: Mutex::new(token),
                lock: Arc::new(Mutex::new(())),
                scheduler: Mutex::new(None),
                folder_watcher: Mutex::new(None),
                status: Mutex::new(String::new()),
                status_item: Mutex::new(None),
                sign_in_prompted: AtomicBool::new(false),
                connected: AtomicBool::new(false),
                syncing: AtomicBool::new(false),
            });
            app.manage(state.clone());

            let (menu, status_item) = menu::build(&handle)?;
            app.set_menu(menu)?;
            *state.status_item.lock().unwrap_or_else(|e| e.into_inner()) = Some(status_item);
            app.on_menu_event(menu::on_event);

            // The folder works offline: open it right away and sync in the background.
            build_main_window(&handle, if configured { "/" } else { "/_desktop/" })?;
            if configured {
                state.watch_folder();
                thread::spawn(move || state.restart_scheduler());
            }
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building Trama")
        .run(|app, event| {
            // Closing the main window quits: there is no background sync.
            if let RunEvent::WindowEvent { label, event: WindowEvent::Destroyed, .. } = &event {
                if label == MAIN {
                    app.exit(0);
                }
            }
        });
}
