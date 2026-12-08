//! The local folder: path resolution, atomic writes, and walking. Paths are always the
//! server's relative, `/`-separated form.

use std::fs::{self, File, Metadata};
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use sha2::{Digest, Sha256};

use crate::paths::{is_ignored, ApiError};

static TMP_COUNTER: AtomicU64 = AtomicU64::new(0);

#[derive(Debug, Clone)]
pub struct Workspace {
    pub root: PathBuf,
}

pub fn millis(time: SystemTime) -> u64 {
    time.duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

pub fn mtime_ms(meta: &Metadata) -> u64 {
    meta.modified().map(millis).unwrap_or(0)
}

pub fn created_ms(meta: &Metadata) -> u64 {
    meta.created().or_else(|_| meta.modified()).map(millis).unwrap_or(0)
}

pub fn sha256_hex(bytes: &[u8]) -> String {
    Sha256::digest(bytes).iter().map(|b| format!("{b:02x}")).collect()
}

impl Workspace {
    pub fn new(root: impl Into<PathBuf>) -> Self {
        Self { root: root.into() }
    }

    /// The absolute path for a validated relative path. Hidden segments and symlinks are refused,
    /// so nothing outside the folder is ever read or written.
    pub fn resolve(&self, rel: &str) -> Result<PathBuf, ApiError> {
        if is_ignored(rel) {
            return Err(ApiError::bad_request("invalid_path", "Hidden paths are not supported"));
        }
        let mut path = self.root.clone();
        for segment in rel.split('/') {
            path.push(segment);
            if let Ok(meta) = fs::symlink_metadata(&path) {
                if meta.file_type().is_symlink() {
                    return Err(ApiError::bad_request("invalid_path", "Symbolic links are not supported"));
                }
            }
        }
        Ok(path)
    }

    /// Metadata of a regular file at `rel`, or None if there is none.
    pub fn file_meta(&self, rel: &str) -> Option<Metadata> {
        let path = self.resolve(rel).ok()?;
        fs::symlink_metadata(path).ok().filter(|m| m.is_file())
    }

    /// Writes through a temporary file in the same folder and renames it into place.
    pub fn write_atomic(&self, rel: &str, bytes: &[u8]) -> io::Result<PathBuf> {
        let target = self.resolve(rel).map_err(|e| io::Error::new(io::ErrorKind::InvalidInput, e.message))?;
        let parent = target.parent().unwrap_or(&self.root).to_path_buf();
        fs::create_dir_all(&parent)?;
        let tmp = parent.join(format!(
            ".trama-tmp-{}-{}",
            std::process::id(),
            TMP_COUNTER.fetch_add(1, Ordering::Relaxed)
        ));
        let result = (|| {
            let mut file = File::create(&tmp)?;
            file.write_all(bytes)?;
            file.sync_all()?;
            fs::rename(&tmp, &target)
        })();
        if result.is_err() {
            let _ = fs::remove_file(&tmp);
        }
        result.map(|_| target)
    }

    /// Writes `bytes` and makes sure the new modification time is later than `previous_ms`,
    /// so it works as a version like the server's `updated_at`.
    pub fn write_versioned(&self, rel: &str, bytes: &[u8], previous_ms: Option<u64>) -> io::Result<Metadata> {
        let target = self.write_atomic(rel, bytes)?;
        let mut meta = fs::metadata(&target)?;
        if let Some(previous) = previous_ms {
            if mtime_ms(&meta) <= previous {
                let bumped = UNIX_EPOCH + Duration::from_millis(previous + 1);
                File::options().write(true).open(&target)?.set_modified(bumped)?;
                meta = fs::metadata(&target)?;
            }
        }
        Ok(meta)
    }

    /// Removes a file and then any folders it leaves empty, up to the root.
    pub fn remove_file(&self, rel: &str) -> io::Result<()> {
        let path = self.resolve(rel).map_err(|e| io::Error::new(io::ErrorKind::InvalidInput, e.message))?;
        fs::remove_file(&path)?;
        self.prune_empty_dirs(path.parent());
        Ok(())
    }

    /// Removes empty folders from `dir` upwards. A folder holding only `.DS_Store` counts as empty.
    pub fn prune_empty_dirs(&self, mut dir: Option<&Path>) {
        while let Some(current) = dir {
            if current == self.root || !current.starts_with(&self.root) {
                break;
            }
            let entries: Vec<_> = match fs::read_dir(current) {
                Ok(entries) => entries.flatten().map(|e| e.file_name()).collect(),
                Err(_) => break,
            };
            if entries.iter().any(|name| name != ".DS_Store") {
                break;
            }
            let _ = fs::remove_file(current.join(".DS_Store"));
            if fs::remove_dir(current).is_err() {
                break;
            }
            dir = current.parent();
        }
    }

    /// Every regular, non-hidden file under the root, with its relative path. Symlinks and
    /// names that are not valid UTF-8 are skipped.
    pub fn walk(&self) -> io::Result<Vec<(String, Metadata)>> {
        let mut out = Vec::new();
        let mut stack = vec![(self.root.clone(), String::new())];
        while let Some((dir, prefix)) = stack.pop() {
            let entries = match fs::read_dir(&dir) {
                Ok(entries) => entries,
                Err(error) if dir == self.root => return Err(error),
                Err(_) => continue,
            };
            for entry in entries.flatten() {
                let Ok(name) = entry.file_name().into_string() else { continue };
                if name.starts_with('.') {
                    continue;
                }
                let Ok(meta) = fs::symlink_metadata(entry.path()) else { continue };
                let rel = if prefix.is_empty() { name } else { format!("{prefix}/{name}") };
                if meta.is_dir() {
                    stack.push((entry.path(), rel));
                } else if meta.is_file() {
                    out.push((rel, meta));
                }
            }
        }
        out.sort_by(|a, b| a.0.cmp(&b.0));
        Ok(out)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    pub fn temp_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("trama-test-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn writes_walks_and_prunes() {
        let ws = Workspace::new(temp_dir("ws"));
        ws.write_atomic("a/b/c.md", b"x").unwrap();
        ws.write_atomic("top.png", b"y").unwrap();
        fs::write(ws.root.join("a/.DS_Store"), b"").unwrap();
        let paths: Vec<_> = ws.walk().unwrap().into_iter().map(|(p, _)| p).collect();
        assert_eq!(paths, vec!["a/b/c.md", "top.png"]);
        ws.remove_file("a/b/c.md").unwrap();
        assert!(!ws.root.join("a").exists());
        assert!(ws.resolve(".git/x").is_err());
    }

    #[test]
    fn versioned_writes_always_move_forward() {
        let ws = Workspace::new(temp_dir("ver"));
        let first = ws.write_versioned("a.md", b"1", None).unwrap();
        let far_future = mtime_ms(&first) + 10_000;
        let second = ws.write_versioned("a.md", b"2", Some(far_future)).unwrap();
        assert_eq!(mtime_ms(&second), far_future + 1);
    }
}
