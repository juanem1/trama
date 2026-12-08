//! The app's settings: which server and which folder. Stored as JSON in the app's config folder.

use std::fs;
use std::io;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use tauri::Url;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct Config {
    /// The server's origin, such as `https://trama.example.com`.
    pub server: String,
    pub folder: PathBuf,
    /// The user signed out: sync stays paused until they sign in.
    #[serde(default)]
    pub signed_out: bool,
    /// The signed-in user's email, from the Access token. Shown as the author of local changes.
    #[serde(default)]
    pub email: Option<String>,
}

fn file(dir: &Path) -> PathBuf {
    dir.join("config.json")
}

pub fn load(dir: &Path) -> Option<Config> {
    serde_json::from_slice(&fs::read(file(dir)).ok()?).ok()
}

pub fn save(dir: &Path, config: &Config) -> io::Result<()> {
    fs::create_dir_all(dir)?;
    let tmp = dir.join("config.json.tmp");
    fs::write(&tmp, serde_json::to_vec_pretty(config)?)?;
    fs::rename(tmp, file(dir))
}

/// The origin of a server URL. HTTPS only, except for a local development server.
pub fn normalize_server(input: &str) -> Result<String, String> {
    let url = Url::parse(input.trim()).map_err(|_| "Enter the server's full URL, like https://trama.example.com".to_string())?;
    let local = matches!(url.host_str(), Some("localhost" | "127.0.0.1"));
    match url.scheme() {
        "https" => {}
        "http" if local => {}
        _ => return Err("The server URL must start with https://".into()),
    }
    if url.host_str().is_none() {
        return Err("The server URL has no host".into());
    }
    Ok(url.origin().ascii_serialization())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalizes_server_urls() {
        assert_eq!(normalize_server(" https://t.example.com/d/x.md ").unwrap(), "https://t.example.com");
        assert_eq!(normalize_server("http://localhost:8787").unwrap(), "http://localhost:8787");
        assert!(normalize_server("http://t.example.com").is_err());
        assert!(normalize_server("t.example.com").is_err());
    }
}
