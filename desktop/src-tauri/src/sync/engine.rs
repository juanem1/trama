//! Runs one sync cycle: lists both sides, plans, and applies the plan.

use std::collections::BTreeMap;
use std::fs::{self, Metadata};
use std::path::Path;
use std::sync::{Mutex, MutexGuard};

use super::plan::{plan, Action, Base};
use super::scan::{scan, LocalItem};
use super::state::{BaseEntry, SyncState};
use crate::paths::{is_doc_path, is_syncable};
use crate::remote::{Remote, RemoteError};
use crate::workspace::{mtime_ms, sha256_hex, Workspace};

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SyncError {
    Auth,
    Offline(String),
    Fatal(String),
}

impl std::fmt::Display for SyncError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            SyncError::Auth => write!(f, "sign-in required"),
            SyncError::Offline(message) => write!(f, "offline ({message})"),
            SyncError::Fatal(message) => write!(f, "{message}"),
        }
    }
}

impl From<RemoteError> for SyncError {
    fn from(error: RemoteError) -> Self {
        match error {
            RemoteError::Auth => SyncError::Auth,
            RemoteError::Offline(message) => SyncError::Offline(message),
            other => SyncError::Fatal(other.to_string()),
        }
    }
}

#[derive(Debug, Default, Clone)]
pub struct Report {
    pub uploaded: usize,
    pub downloaded: usize,
    pub deleted: usize,
    pub conflicts: usize,
    pub skipped: Vec<String>,
    pub errors: Vec<String>,
}

impl Report {
    pub fn changed(&self) -> bool {
        self.uploaded + self.downloaded + self.deleted + self.conflicts > 0
    }
}

enum StepError {
    Remote(RemoteError),
    Local(String),
}

impl From<RemoteError> for StepError {
    fn from(error: RemoteError) -> Self {
        StepError::Remote(error)
    }
}

impl From<std::io::Error> for StepError {
    fn from(error: std::io::Error) -> Self {
        StepError::Local(error.to_string())
    }
}

type Step = Result<(), StepError>;

/// Today's local date, `YYYY-MM-DD`, for conflict copies.
pub fn today() -> String {
    // SAFETY: `localtime_r` only writes into the `tm` we pass it.
    unsafe {
        let now = libc::time(std::ptr::null_mut());
        let mut tm: libc::tm = std::mem::zeroed();
        libc::localtime_r(&now, &mut tm);
        format!("{:04}-{:02}-{:02}", tm.tm_year + 1900, tm.tm_mon + 1, tm.tm_mday)
    }
}

/// A free name for a conflict copy: `notes/idea (conflicto 2026-12-08).md`, then ` 2`, ` 3`…
pub fn conflict_path(ws: &Workspace, path: &str, date: &str) -> String {
    let (dir, name) = match path.rfind('/') {
        Some(i) => (&path[..=i], &path[i + 1..]),
        None => ("", path),
    };
    let (stem, ext) = match name.rfind('.') {
        Some(i) if i > 0 => (&name[..i], &name[i..]),
        _ => (name, ""),
    };
    (1..)
        .map(|n| {
            let suffix = if n == 1 { String::new() } else { format!(" {n}") };
            format!("{dir}{stem} (conflicto {date}{suffix}){ext}")
        })
        .find(|candidate| !ws.root.join(candidate).exists())
        .unwrap()
}

pub struct Engine<'a> {
    pub ws: &'a Workspace,
    pub remote: &'a Remote,
    pub lock: &'a Mutex<()>,
    pub state_file: &'a Path,
}

struct Cycle {
    local: BTreeMap<String, LocalItem>,
    remote: BTreeMap<String, String>,
    state: SyncState,
    report: Report,
}

fn doc_version(updated_at: u64) -> String {
    updated_at.to_string()
}

fn file_version(created_at: u64, size: u64) -> String {
    format!("{created_at}:{size}")
}

impl Engine<'_> {
    pub fn run(&self) -> Result<Report, SyncError> {
        if !self.ws.root.is_dir() {
            return Err(SyncError::Fatal(format!("The folder {} is not available", self.ws.root.display())));
        }
        let state = SyncState::load(self.state_file, self.remote.origin(), &self.ws.root.to_string_lossy());

        let mut remote = BTreeMap::new();
        for doc in self.remote.list_documents()? {
            if is_doc_path(&doc.path) && is_syncable(&doc.path) {
                remote.insert(doc.path, doc_version(doc.updated_at));
            }
        }
        for file in self.remote.list_files()? {
            if !is_doc_path(&file.path) && is_syncable(&file.path) {
                remote.insert(file.path, file_version(file.created_at, file.size));
            }
        }

        let local = scan(self.ws, &state.entries).map_err(|e| SyncError::Fatal(e.to_string()))?;
        if remote.is_empty() && !state.entries.is_empty() && !local.is_empty() {
            return Err(SyncError::Fatal(
                "The server has no documents or files: sync is paused so local files are not deleted".into(),
            ));
        }

        let local_hashes = local.iter().map(|(p, item)| (p.clone(), item.hash.clone())).collect();
        let base = state
            .entries
            .iter()
            .map(|(p, e)| (p.clone(), Base { hash: e.hash.clone(), remote: e.remote.clone() }))
            .collect();
        let planned = plan(&local_hashes, &remote, &base);

        let mut cycle = Cycle { local, remote, state, report: Report::default() };
        cycle.report.skipped =
            planned.skipped.iter().map(|(path, reason)| format!("{path}: {reason}")).collect();

        for (index, action) in planned.actions.iter().enumerate() {
            match self.apply(action, &mut cycle) {
                Ok(()) => {}
                Err(StepError::Remote(error @ (RemoteError::Auth | RemoteError::Offline(_)))) => {
                    let _ = cycle.state.save(self.state_file);
                    return Err(error.into());
                }
                Err(StepError::Remote(error)) => cycle.report.errors.push(format!("{}: {error}", action.path())),
                Err(StepError::Local(error)) => cycle.report.errors.push(format!("{}: {error}", action.path())),
            }
            if index % 50 == 49 {
                let _ = cycle.state.save(self.state_file);
            }
        }
        cycle.state.save(self.state_file).map_err(|e| SyncError::Fatal(e.to_string()))?;
        Ok(cycle.report)
    }

    fn guard(&self) -> MutexGuard<'_, ()> {
        self.lock.lock().unwrap_or_else(|e| e.into_inner())
    }

    fn read_local(&self, path: &str) -> Option<(Vec<u8>, Metadata)> {
        let meta = self.ws.file_meta(path)?;
        let bytes = fs::read(self.ws.resolve(path).ok()?).ok()?;
        Some((bytes, meta))
    }

    fn record(cycle: &mut Cycle, path: &str, hash: String, remote: String, meta: &Metadata) {
        let entry = BaseEntry { hash, remote, mtime: mtime_ms(meta), size: meta.len() };
        cycle.state.entries.insert(path.to_string(), entry);
    }

    /// The server's bytes and version for `path`.
    fn fetch(&self, path: &str, listed: Option<&String>) -> Result<(Vec<u8>, String), RemoteError> {
        if is_doc_path(path) {
            let (content, updated_at) = self.remote.get_document(path)?;
            return Ok((content.into_bytes(), doc_version(updated_at)));
        }
        let bytes = self.remote.get_file(path)?;
        let version = match listed {
            Some(version) => version.clone(),
            None => {
                let (created_at, size) = self.remote.get_file_meta(path)?;
                file_version(created_at, size)
            }
        };
        Ok((bytes, version))
    }

    /// Writes the server's version. Documents get a later modification time, which an editor
    /// with the document open sees as a conflict.
    fn write(&self, path: &str, bytes: &[u8]) -> std::io::Result<Metadata> {
        let previous = self.ws.file_meta(path).map(|m| mtime_ms(&m));
        self.ws.write_versioned(path, bytes, previous)
    }

    fn apply(&self, action: &Action, cycle: &mut Cycle) -> Step {
        match action {
            Action::Upload { path, create } => self.upload(path, *create, cycle),
            Action::Download { path } => self.download(path, cycle),
            Action::Reconcile { path } => self.reconcile(path, cycle),
            Action::DeleteRemote { path } => {
                if self.guard_and_exists(path) {
                    cycle.report.skipped.push(format!("{path}: recreated during sync"));
                    return Ok(());
                }
                if is_doc_path(path) {
                    self.remote.delete_document(path)?;
                } else {
                    self.remote.delete_file(path)?;
                }
                cycle.state.entries.remove(path);
                cycle.report.deleted += 1;
                Ok(())
            }
            Action::DeleteLocal { path } => {
                let _guard = self.guard();
                let base_hash = cycle.state.entries.get(path).map(|e| e.hash.clone());
                match self.read_local(path) {
                    Some((bytes, _)) if Some(sha256_hex(&bytes)) != base_hash => {
                        cycle.report.skipped.push(format!("{path}: changed during sync"));
                        return Ok(());
                    }
                    Some(_) => {
                        self.ws.remove_file(path)?;
                        cycle.report.deleted += 1;
                    }
                    None => {}
                }
                cycle.state.entries.remove(path);
                Ok(())
            }
            Action::Forget { path } => {
                cycle.state.entries.remove(path);
                Ok(())
            }
        }
    }

    fn guard_and_exists(&self, path: &str) -> bool {
        let _guard = self.guard();
        self.ws.file_meta(path).is_some()
    }

    fn upload(&self, path: &str, create: bool, cycle: &mut Cycle) -> Step {
        let Some((bytes, meta)) = ({
            let _guard = self.guard();
            self.read_local(path)
        }) else {
            cycle.report.skipped.push(format!("{path}: removed during sync"));
            return Ok(());
        };
        let hash = sha256_hex(&bytes);

        let result = if is_doc_path(path) {
            let Ok(content) = String::from_utf8(bytes) else {
                cycle.report.skipped.push(format!("{path}: not UTF-8"));
                return Ok(());
            };
            let expected = cycle.state.entries.get(path).and_then(|e| e.remote.parse::<u64>().ok());
            let result = match (create, expected) {
                (false, Some(expected)) => match self.remote.update_document(path, &content, expected) {
                    Err(RemoteError::NotFound) => self.remote.create_document(path, &content),
                    other => other,
                },
                _ => self.remote.create_document(path, &content),
            };
            result.map(doc_version)
        } else {
            if !create {
                // Files cannot be updated in place on the server: replace them.
                self.remote.delete_file(path)?;
            }
            self.remote.create_file(path, &bytes).map(|(created_at, size)| file_version(created_at, size))
        };

        match result {
            Ok(version) => {
                Self::record(cycle, path, hash, version, &meta);
                cycle.report.uploaded += 1;
                Ok(())
            }
            Err(RemoteError::Conflict) => self.reconcile(path, cycle),
            Err(error) => Err(error.into()),
        }
    }

    fn download(&self, path: &str, cycle: &mut Cycle) -> Step {
        let (bytes, version) = match self.fetch(path, cycle.remote.get(path)) {
            Err(RemoteError::NotFound) => {
                cycle.report.skipped.push(format!("{path}: removed on the server during sync"));
                return Ok(());
            }
            other => other?,
        };
        let _guard = self.guard();
        let current = self.read_local(path).map(|(b, _)| sha256_hex(&b));
        if current != cycle.local.get(path).map(|item| item.hash.clone()) {
            cycle.report.skipped.push(format!("{path}: changed during sync"));
            return Ok(());
        }
        let meta = self.write(path, &bytes)?;
        Self::record(cycle, path, sha256_hex(&bytes), version, &meta);
        cycle.report.downloaded += 1;
        Ok(())
    }

    /// Both sides have a version: keep the server's under the original name, and the local one
    /// as a conflict copy if they differ. The copy is uploaded on the next cycle.
    fn reconcile(&self, path: &str, cycle: &mut Cycle) -> Step {
        let (bytes, version) = match self.fetch(path, None) {
            Err(RemoteError::NotFound) => {
                cycle.state.entries.remove(path);
                return self.upload(path, true, cycle);
            }
            other => other?,
        };
        let remote_hash = sha256_hex(&bytes);
        let _guard = self.guard();
        match self.read_local(path) {
            Some((local, meta)) if sha256_hex(&local) == remote_hash => {
                Self::record(cycle, path, remote_hash, version, &meta);
            }
            Some(_) => {
                let copy = conflict_path(self.ws, path, &today());
                let target = self.ws.resolve(&copy).map_err(|e| StepError::Local(e.message))?;
                fs::rename(self.ws.resolve(path).map_err(|e| StepError::Local(e.message))?, target)?;
                let meta = self.write(path, &bytes)?;
                Self::record(cycle, path, remote_hash, version, &meta);
                cycle.report.conflicts += 1;
            }
            None => {
                let meta = self.write(path, &bytes)?;
                Self::record(cycle, path, remote_hash, version, &meta);
                cycle.report.downloaded += 1;
            }
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_conflict_copies() {
        let dir = std::env::temp_dir().join(format!("trama-conflict-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(dir.join("notes")).unwrap();
        let ws = Workspace::new(&dir);
        assert_eq!(conflict_path(&ws, "notes/idea.md", "2026-12-08"), "notes/idea (conflicto 2026-12-08).md");
        fs::write(dir.join("notes/idea (conflicto 2026-12-08).md"), "x").unwrap();
        assert_eq!(conflict_path(&ws, "notes/idea.md", "2026-12-08"), "notes/idea (conflicto 2026-12-08 2).md");
        assert_eq!(conflict_path(&ws, "README", "2026-12-08"), "README (conflicto 2026-12-08)");
        assert_eq!(today().len(), 10);
    }
}
