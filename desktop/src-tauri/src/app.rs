//! Shared app state, and the glue between the sync scheduler and the UI (menu, window title).

use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, Weak};
use std::time::{SystemTime, UNIX_EPOCH};

use tauri::menu::MenuItem;
use tauri::{AppHandle, Manager, Url, Wry};

use crate::config::{self, Config};
use crate::folder_watch::FolderWatcher;
use crate::sync::scheduler::{Host, Scheduler, Settings, Status, Trigger};

pub const MAIN: &str = "main";
pub const LOGIN: &str = "login";

pub struct AppState {
    pub app: AppHandle,
    pub config_dir: PathBuf,
    pub data_dir: PathBuf,
    pub config: Mutex<Option<Config>>,
    pub token: Mutex<Option<String>>,
    /// Held by local API writes and by the sync engine while it touches the folder.
    pub lock: Arc<Mutex<()>>,
    pub scheduler: Mutex<Option<Scheduler>>,
    /// Tells the UI about changes in the folder, made by the app or outside it.
    pub folder_watcher: Mutex<Option<FolderWatcher>>,
    pub status: Mutex<String>,
    pub status_item: Mutex<Option<MenuItem<Wry>>>,
    /// The login window was already opened for the current "sign-in required" state.
    pub sign_in_prompted: AtomicBool,
    /// The server accepted the current credentials (or needs none, as a local development server).
    pub connected: AtomicBool,
    /// A sync cycle is running.
    pub syncing: AtomicBool,
}

fn locked<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(|e| e.into_inner())
}

/// `HH:MM` in local time.
fn clock(time: SystemTime) -> String {
    let secs = time.duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0) as libc::time_t;
    // SAFETY: `localtime_r` only writes into the `tm` we pass it.
    unsafe {
        let mut tm: libc::tm = std::mem::zeroed();
        libc::localtime_r(&secs, &mut tm);
        format!("{:02}:{:02}", tm.tm_hour, tm.tm_min)
    }
}

pub fn describe(status: &Status) -> String {
    match status {
        Status::Syncing(None) => "Syncing…".into(),
        Status::Syncing(Some((done, total))) => format!("Syncing {done}/{total}…"),
        Status::Synced { at, report } if !report.errors.is_empty() => {
            format!("Synced at {} with {} errors", clock(*at), report.errors.len())
        }
        Status::Synced { at, .. } => format!("Synced at {}", clock(*at)),
        Status::Offline => "Offline: changes stay on this Mac".into(),
        Status::SignInRequired => "Sign-in required".into(),
        Status::SignedOut => "Signed out: not syncing".into(),
        Status::Error(message) => format!("Sync paused: {message}"),
    }
}

impl AppState {
    pub fn config(&self) -> Option<Config> {
        locked(&self.config).clone()
    }

    pub fn set_config(&self, config: Config) -> std::io::Result<()> {
        config::save(&self.config_dir, &config)?;
        *locked(&self.config) = Some(config);
        Ok(())
    }

    pub fn update_config(&self, change: impl FnOnce(&mut Config)) {
        let mut guard = locked(&self.config);
        if let Some(config) = guard.as_mut() {
            change(config);
            if let Err(error) = config::save(&self.config_dir, config) {
                eprintln!("trama: cannot save settings: {error}");
            }
        }
    }

    pub fn token(&self) -> Option<String> {
        locked(&self.token).clone()
    }

    pub fn set_token(&self, token: Option<String>) {
        *locked(&self.token) = token;
    }

    pub fn status(&self) -> String {
        locked(&self.status).clone()
    }

    pub fn trigger(&self, trigger: Trigger) {
        if let Some(scheduler) = locked(&self.scheduler).as_ref() {
            scheduler.trigger(trigger);
        }
    }

    /// Starts syncing the configured folder, replacing any previous scheduler. Never call it on
    /// the main thread: stopping the old scheduler waits for its cycle, which may need the main thread.
    pub fn restart_scheduler(self: &Arc<Self>) {
        let previous = locked(&self.scheduler).take();
        drop(previous);
        let Some(config) = self.config() else { return };
        let settings = Settings {
            folder: config.folder.clone(),
            origin: config.server.clone(),
            state_file: self.data_dir.join("sync-state.json"),
            lock: self.lock.clone(),
            options: config.sync,
        };
        let host: Arc<dyn Host> = Arc::new(AppHost(Arc::downgrade(self)));
        *locked(&self.scheduler) = Some(Scheduler::start(settings, host));
    }

    /// Watches the configured folder for the UI, replacing the watcher of a previous folder.
    pub fn watch_folder(&self) {
        let Some(config) = self.config() else { return };
        let mut watcher = locked(&self.folder_watcher);
        if watcher.as_ref().is_some_and(|w| w.folder == config.folder) {
            return;
        }
        let app = self.app.clone();
        *watcher = match FolderWatcher::start(&config.folder, move || {
            if let Some(window) = app.get_webview_window(MAIN) {
                let _ = window.eval("window.dispatchEvent(new CustomEvent(\"trama:folder-changed\"))");
            }
        }) {
            Ok(started) => Some(started),
            Err(error) => {
                eprintln!("trama: cannot watch {}: {error}", config.folder.display());
                None
            }
        };
    }

    /// Loads a path of the app (`/`, `/_desktop/`) in the main window.
    pub fn navigate_main(&self, path: &str) {
        if let (Some(window), Ok(url)) =
            (self.app.get_webview_window(MAIN), Url::parse(&format!("trama://localhost{path}")))
        {
            let _ = window.navigate(url);
        }
    }

    fn show_status(&self, text: String, syncing: bool) {
        *locked(&self.status) = text.clone();
        self.syncing.store(syncing, Ordering::SeqCst);
        if let Some(item) = locked(&self.status_item).as_ref() {
            let _ = item.set_text(&text);
        }
        if let Some(window) = self.app.get_webview_window(MAIN) {
            let detail = serde_json::json!({ "text": text, "syncing": syncing });
            let _ = window.eval(format!(
                "window.dispatchEvent(new CustomEvent(\"trama:sync-status\", {{ detail: {detail} }}))"
            ));
        }
    }
}

struct AppHost(Weak<AppState>);

impl Host for AppHost {
    fn token(&self) -> Option<String> {
        self.0.upgrade()?.token()
    }

    fn signed_out(&self) -> bool {
        self.0.upgrade().and_then(|s| s.config()).is_some_and(|c| c.signed_out)
    }

    fn set_status(&self, status: Status) {
        let Some(state) = self.0.upgrade() else { return };
        state.show_status(describe(&status), matches!(status, Status::Syncing(_)));
        match status {
            Status::SignInRequired => {
                state.connected.store(false, Ordering::SeqCst);
                if !state.sign_in_prompted.swap(true, Ordering::SeqCst) {
                    crate::auth::open_login(&state);
                }
            }
            Status::SignedOut => state.connected.store(false, Ordering::SeqCst),
            Status::Synced { report, .. } => {
                state.connected.store(true, Ordering::SeqCst);
                state.sign_in_prompted.store(false, Ordering::SeqCst);
                // The UI reads the list once per page: show what the sync brought in, but only on
                // the home page, so an open document is never reloaded under the user.
                if report.downloaded + report.deleted + report.conflicts > 0 {
                    if let Some(window) = state.app.get_webview_window(MAIN) {
                        if window.url().is_ok_and(|url| url.path() == "/") {
                            let _ = window.reload();
                        }
                    }
                }
            }
            _ => {}
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn describes_the_progress_of_a_sync() {
        assert_eq!(describe(&Status::Syncing(None)), "Syncing…");
        assert_eq!(describe(&Status::Syncing(Some((12, 43)))), "Syncing 12/43…");
    }
}
