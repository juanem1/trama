//! The local side of a sync: every syncable file in the folder, with its content hash.

use std::collections::BTreeMap;
use std::fs;
use std::io;

use super::state::BaseEntry;
use crate::paths::{is_doc_path, is_syncable, MAX_CONTENT_BYTES, MAX_FILE_BYTES};
use crate::workspace::{mtime_ms, sha256_hex, Workspace};

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LocalItem {
    pub hash: String,
    pub mtime: u64,
    pub size: u64,
}

/// Files that cannot exist on the server (too large, hidden, invalid names, documents that are
/// not UTF-8) are left out, silently.
pub fn scan(ws: &Workspace, base: &BTreeMap<String, BaseEntry>) -> io::Result<BTreeMap<String, LocalItem>> {
    let mut items = BTreeMap::new();
    for (path, meta) in ws.walk()? {
        if !is_syncable(&path) {
            continue;
        }
        let doc = is_doc_path(&path);
        let size = meta.len();
        if size as usize > if doc { MAX_CONTENT_BYTES } else { MAX_FILE_BYTES } {
            continue;
        }
        let mtime = mtime_ms(&meta);
        if let Some(entry) = base.get(&path).filter(|e| e.mtime == mtime && e.size == size) {
            items.insert(path, LocalItem { hash: entry.hash.clone(), mtime, size });
            continue;
        }
        let Ok(bytes) = fs::read(ws.root.join(&path)) else { continue };
        if doc && std::str::from_utf8(&bytes).is_err() {
            continue;
        }
        items.insert(path, LocalItem { hash: sha256_hex(&bytes), mtime, size: bytes.len() as u64 });
    }
    Ok(items)
}
