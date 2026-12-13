//! Tells the UI when something in the folder changes, so the list and the open page follow edits
//! made outside the app. Strictly local: it has nothing to do with syncing.

use std::path::{Path, PathBuf};
use std::sync::mpsc::{self, RecvTimeoutError};
use std::thread;
use std::time::Duration;

use notify::{EventKind, RecommendedWatcher, RecursiveMode, Watcher};

use crate::paths::is_ignored;

/// Changes usually come in bursts (a save is a write and a rename): wait for a quiet moment.
const DEBOUNCE: Duration = Duration::from_millis(300);

pub struct FolderWatcher {
    pub folder: PathBuf,
    // Dropping it ends the watch and, with it, the debounce thread.
    _watcher: RecommendedWatcher,
}

/// Whether a change at `path` can show in the UI: hidden files and folders, like the temporary
/// files of atomic writes, never do.
fn is_visible(root: &Path, path: &Path) -> bool {
    path.strip_prefix(root).is_ok_and(|rel| !is_ignored(&rel.to_string_lossy()))
}

impl FolderWatcher {
    /// Calls `changed` once after each burst of changes in `folder`.
    pub fn start(folder: &Path, changed: impl Fn() + Send + 'static) -> notify::Result<Self> {
        let root = folder.canonicalize().unwrap_or_else(|_| folder.to_path_buf());
        let (tx, rx) = mpsc::channel::<()>();

        let watch_root = root.clone();
        let mut watcher = notify::recommended_watcher(move |result: notify::Result<notify::Event>| {
            let Ok(event) = result else { return };
            if matches!(event.kind, EventKind::Access(_)) {
                return;
            }
            if event.paths.iter().any(|p| is_visible(&watch_root, p)) {
                let _ = tx.send(());
            }
        })?;
        watcher.watch(&root, RecursiveMode::Recursive)?;

        thread::spawn(move || {
            while rx.recv().is_ok() {
                loop {
                    match rx.recv_timeout(DEBOUNCE) {
                        Ok(()) => continue,
                        Err(RecvTimeoutError::Timeout) => break,
                        Err(RecvTimeoutError::Disconnected) => return,
                    }
                }
                changed();
            }
        });

        Ok(Self { folder: folder.to_path_buf(), _watcher: watcher })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hidden_paths_are_not_visible() {
        let root = Path::new("/w");
        assert!(is_visible(root, Path::new("/w/notes/a.md")));
        assert!(is_visible(root, Path::new("/w")));
        assert!(!is_visible(root, Path::new("/w/notes/.trama-tmp-1-2")));
        assert!(!is_visible(root, Path::new("/w/.git/index")));
        assert!(!is_visible(root, Path::new("/elsewhere/a.md")));
    }
}
