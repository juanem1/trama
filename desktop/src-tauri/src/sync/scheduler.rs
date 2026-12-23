//! Decides when to sync: on start, on changes in the folder (debounced), on a timer (30 seconds
//! by default), when the window gains focus, and on demand. The Sync settings change the timer,
//! turn off syncing on changes, or switch to manual: only on demand. Cycles never overlap: they
//! all run on one thread.

use std::path::{Path, PathBuf};
use std::sync::mpsc::{self, RecvTimeoutError, Sender};
use std::sync::{Arc, Mutex};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant, SystemTime};

use notify::{EventKind, RecommendedWatcher, RecursiveMode, Watcher};

use super::engine::{Engine, Report, SyncError};
use crate::config::SyncOptions;
use crate::remote::Remote;
use crate::workspace::Workspace;

const DEBOUNCE: Duration = Duration::from_millis(1500);
const FOCUS_MIN_INTERVAL: Duration = Duration::from_secs(10);
/// Each progress update redraws the menu and the top bar: limit how often.
const PROGRESS_INTERVAL: Duration = Duration::from_millis(100);

#[derive(Debug, Clone)]
pub enum Status {
    /// With the transfers done and their total, once they are known.
    Syncing(Option<(usize, usize)>),
    Synced { at: SystemTime, report: Report },
    Offline,
    SignInRequired,
    SignedOut,
    Error(String),
}

/// What the scheduler needs from the app.
pub trait Host: Send + Sync + 'static {
    /// The Access token, if there is one. Without one, requests go out unauthenticated, which
    /// works against a local development server.
    fn token(&self) -> Option<String>;
    /// The user signed out: do not sync until they sign in again.
    fn signed_out(&self) -> bool;
    fn set_status(&self, status: Status);
}

pub struct Settings {
    pub folder: PathBuf,
    pub origin: String,
    pub state_file: PathBuf,
    pub lock: Arc<Mutex<()>>,
    pub options: SyncOptions,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Trigger {
    /// Something changed in the folder.
    Changed,
    Now,
    Focus,
    Stop,
}

pub struct Scheduler {
    tx: Sender<Trigger>,
    thread: Option<JoinHandle<()>>,
    _watcher: Option<RecommendedWatcher>,
}

fn is_hidden(root: &Path, path: &Path) -> bool {
    path.strip_prefix(root)
        .map(|rel| rel.components().any(|c| c.as_os_str().to_string_lossy().starts_with('.')))
        .unwrap_or(false)
}

impl Scheduler {
    pub fn start(settings: Settings, host: Arc<dyn Host>) -> Self {
        let (tx, rx) = mpsc::channel();

        let options = settings.options;
        let watcher = if options.manual || !options.on_change {
            None
        } else {
            watch(&settings.folder, tx.clone())
        };
        let poll = (!options.manual).then(|| Duration::from_secs(options.interval_secs));

        let thread = thread::spawn(move || {
            // Manual mode does not sync on start either.
            let mut next_poll = poll.map(|_| Instant::now());
            let mut pending: Option<Instant> = None;
            let mut last_run: Option<Instant> = None;
            loop {
                let deadline = pending.into_iter().chain(next_poll).min();
                let trigger = match deadline {
                    Some(deadline) => rx.recv_timeout(deadline.saturating_duration_since(Instant::now())),
                    None => rx.recv().map_err(|_| RecvTimeoutError::Disconnected),
                };
                match trigger {
                    Ok(Trigger::Stop) | Err(RecvTimeoutError::Disconnected) => break,
                    Ok(Trigger::Changed) => {
                        pending = Some(Instant::now() + DEBOUNCE);
                        continue;
                    }
                    Ok(Trigger::Focus) if options.manual => continue,
                    Ok(Trigger::Focus) if last_run.is_some_and(|t| t.elapsed() < FOCUS_MIN_INTERVAL) => continue,
                    Ok(Trigger::Now | Trigger::Focus) => {}
                    Err(RecvTimeoutError::Timeout) => {
                        if deadline.is_some_and(|d| Instant::now() < d) {
                            continue;
                        }
                    }
                }
                let report = run_cycle(&settings, host.as_ref());
                last_run = Some(Instant::now());
                next_poll = poll.map(|p| Instant::now() + p);
                // Conflict copies are new local files: upload them right away.
                pending = report.filter(|r| r.conflicts > 0).map(|_| Instant::now() + DEBOUNCE);
            }
        });

        Self { tx, thread: Some(thread), _watcher: watcher }
    }

    pub fn trigger(&self, trigger: Trigger) {
        let _ = self.tx.send(trigger);
    }
}

/// Sends `Trigger::Changed` on changes in the folder, except in hidden files and folders.
fn watch(folder: &Path, tx: Sender<Trigger>) -> Option<RecommendedWatcher> {
    let root = folder.canonicalize().unwrap_or_else(|_| folder.to_path_buf());
    let watch_root = root.clone();
    let watcher = notify::recommended_watcher(move |result: notify::Result<notify::Event>| {
        let Ok(event) = result else { return };
        if matches!(event.kind, EventKind::Access(_)) {
            return;
        }
        if event.paths.iter().any(|p| !is_hidden(&watch_root, p)) {
            let _ = tx.send(Trigger::Changed);
        }
    })
    .and_then(|mut watcher| watcher.watch(&root, RecursiveMode::Recursive).map(|_| watcher));
    match watcher {
        Ok(watcher) => Some(watcher),
        Err(error) => {
            eprintln!("trama: cannot watch {}: {error}", root.display());
            None
        }
    }
}

impl Drop for Scheduler {
    fn drop(&mut self) {
        let _ = self.tx.send(Trigger::Stop);
        if let Some(thread) = self.thread.take() {
            let _ = thread.join();
        }
    }
}

fn run_cycle(settings: &Settings, host: &dyn Host) -> Option<Report> {
    if host.signed_out() {
        host.set_status(Status::SignedOut);
        return None;
    }
    host.set_status(Status::Syncing(None));
    let remote = Remote::new(&settings.origin, host.token());
    let workspace = Workspace::new(&settings.folder);
    let engine = Engine { ws: &workspace, remote: &remote, lock: &settings.lock, state_file: &settings.state_file };
    let mut shown: Option<Instant> = None;
    let progress = |done, total| {
        if done == total || shown.is_none_or(|t| t.elapsed() >= PROGRESS_INTERVAL) {
            host.set_status(Status::Syncing(Some((done, total))));
            shown = Some(Instant::now());
        }
    };
    match engine.run(progress) {
        Ok(report) => {
            for line in report.skipped.iter().chain(&report.errors) {
                eprintln!("trama sync: {line}");
            }
            host.set_status(Status::Synced { at: SystemTime::now(), report: report.clone() });
            Some(report)
        }
        Err(SyncError::Auth) => {
            host.set_status(Status::SignInRequired);
            None
        }
        Err(SyncError::Offline(message)) => {
            eprintln!("trama sync: offline: {message}");
            host.set_status(Status::Offline);
            None
        }
        Err(SyncError::Fatal(message)) => {
            eprintln!("trama sync: {message}");
            host.set_status(Status::Error(message));
            None
        }
    }
}
