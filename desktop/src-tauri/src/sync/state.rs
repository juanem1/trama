//! The base of the three-way sync: what both sides looked like after the last sync. Stored as
//! JSON in the app's data folder, outside the workspace.

use std::collections::BTreeMap;
use std::fs;
use std::io;
use std::path::Path;

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct BaseEntry {
    /// SHA-256 of the content both sides had.
    pub hash: String,
    /// The server's version: `updated_at` for documents, `created_at:size` for files.
    pub remote: String,
    /// The local file's modification time and size then, to skip rehashing unchanged files.
    pub mtime: u64,
    pub size: u64,
}

#[derive(Debug, Default, Serialize, Deserialize)]
pub struct SyncState {
    pub server: String,
    pub folder: String,
    pub entries: BTreeMap<String, BaseEntry>,
}

impl SyncState {
    /// The saved state, or an empty one (a first sync) if it belongs to another server or folder.
    pub fn load(file: &Path, server: &str, folder: &str) -> Self {
        let saved: Option<SyncState> = fs::read(file).ok().and_then(|bytes| serde_json::from_slice(&bytes).ok());
        match saved {
            Some(state) if state.server == server && state.folder == folder => state,
            _ => SyncState { server: server.into(), folder: folder.into(), entries: BTreeMap::new() },
        }
    }

    pub fn save(&self, file: &Path) -> io::Result<()> {
        if let Some(parent) = file.parent() {
            fs::create_dir_all(parent)?;
        }
        let tmp = file.with_extension("json.tmp");
        fs::write(&tmp, serde_json::to_vec(self)?)?;
        fs::rename(tmp, file)
    }
}
