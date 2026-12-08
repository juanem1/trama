//! Path, title, and content-type rules ported from the Worker (`src/storage/documents.ts` and
//! `src/storage/files.ts`). Keep them in sync: the local API and the sync engine must accept
//! exactly what the server accepts.

use std::fmt;

pub const MAX_PATH_LENGTH: usize = 512;
pub const MAX_CONTENT_BYTES: usize = 1024 * 1024;
pub const MAX_FILE_BYTES: usize = 10 * 1024 * 1024;
pub const DEFAULT_LIMIT: usize = 50;
pub const MAX_LIMIT: usize = 200;
pub const OCTET_STREAM: &str = "application/octet-stream";

/// An error with the same shape as the Worker's `HttpError`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ApiError {
    pub status: u16,
    pub code: &'static str,
    pub message: String,
}

impl ApiError {
    pub fn new(status: u16, code: &'static str, message: impl Into<String>) -> Self {
        Self { status, code, message: message.into() }
    }

    pub fn bad_request(code: &'static str, message: impl Into<String>) -> Self {
        Self::new(400, code, message)
    }

    pub fn not_found() -> Self {
        Self::new(404, "not_found", "Not found")
    }
}

impl fmt::Display for ApiError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{} {}: {}", self.status, self.code, self.message)
    }
}

/// JavaScript's `String.length`: UTF-16 code units.
fn js_length(value: &str) -> usize {
    value.encode_utf16().count()
}

fn has_control_chars(value: &str) -> bool {
    value.chars().any(|c| (c as u32) <= 0x1f || c as u32 == 0x7f)
}

/// The checks shared by document and file paths.
pub fn validate_relative_path(path: &str) -> Result<&str, ApiError> {
    if path.is_empty() {
        return Err(ApiError::bad_request("invalid_path", "Path is required"));
    }
    if js_length(path) > MAX_PATH_LENGTH {
        return Err(ApiError::bad_request(
            "invalid_path",
            format!("Path must be at most {MAX_PATH_LENGTH} characters"),
        ));
    }
    if path.starts_with('/') {
        return Err(ApiError::bad_request("invalid_path", "Path must be relative"));
    }
    if has_control_chars(path) {
        return Err(ApiError::bad_request("invalid_path", "Path must not contain control characters"));
    }
    if path.split('/').any(|segment| segment.is_empty() || segment == "." || segment == "..") {
        return Err(ApiError::bad_request("invalid_path", "Path segments must not be empty, '.' or '..'"));
    }
    Ok(path)
}

pub fn validate_doc_path(path: &str) -> Result<&str, ApiError> {
    validate_relative_path(path)?;
    if !path.ends_with(".md") {
        return Err(ApiError::bad_request("invalid_path", "Path must end in .md"));
    }
    if path.ends_with("/.md") || path == ".md" {
        return Err(ApiError::bad_request("invalid_path", "File name must not be empty"));
    }
    Ok(path)
}

/// A file is anything that is not a markdown document.
pub fn validate_file_path(path: &str) -> Result<&str, ApiError> {
    validate_relative_path(path)?;
    if path.to_ascii_lowercase().ends_with(".md") {
        return Err(ApiError::bad_request(
            "invalid_path",
            "Markdown files are documents: create a document instead",
        ));
    }
    Ok(path)
}

/// A folder is a path prefix without the trailing slash, for example `notes/ideas`.
pub fn validate_folder(folder: &str) -> Result<&str, ApiError> {
    if folder.is_empty() {
        return Err(ApiError::bad_request("invalid_folder", "Folder is required"));
    }
    if js_length(folder) > MAX_PATH_LENGTH {
        return Err(ApiError::bad_request(
            "invalid_folder",
            format!("Folder must be at most {MAX_PATH_LENGTH} characters"),
        ));
    }
    if has_control_chars(folder) {
        return Err(ApiError::bad_request("invalid_folder", "Folder must not contain control characters"));
    }
    if folder.split('/').any(|segment| segment.is_empty() || segment == "." || segment == "..") {
        return Err(ApiError::bad_request("invalid_folder", "Folder segments must not be empty, '.' or '..'"));
    }
    Ok(folder)
}

/// Paths the desktop app never reads, writes, or syncs: hidden segments (dotfiles,
/// `.DS_Store`, and the app's own temporary files).
pub fn is_ignored(path: &str) -> bool {
    path.split('/').any(|segment| segment.starts_with('.'))
}

pub fn is_doc_path(path: &str) -> bool {
    path.ends_with(".md")
}

/// Whether `path` can exist both on the server and in the local folder.
pub fn is_syncable(path: &str) -> bool {
    !is_ignored(path)
        && (validate_doc_path(path).is_ok() || validate_file_path(path).is_ok())
}

pub fn parse_limit(value: Option<&str>) -> Result<usize, ApiError> {
    match value {
        None | Some("") => Ok(DEFAULT_LIMIT),
        Some(raw) => match raw.parse::<usize>() {
            Ok(limit) if (1..=MAX_LIMIT).contains(&limit) => Ok(limit),
            _ => Err(ApiError::bad_request(
                "invalid_limit",
                format!("Limit must be an integer between 1 and {MAX_LIMIT}"),
            )),
        },
    }
}

/// The length of a fence marker (three or more backticks or tildes after up to three spaces).
fn fence_marker(line: &str) -> Option<(char, usize)> {
    let indent = line.len() - line.trim_start_matches(' ').len();
    if indent > 3 {
        return None;
    }
    let rest = &line[indent..];
    let first = rest.chars().next()?;
    if first != '`' && first != '~' {
        return None;
    }
    let count = rest.chars().take_while(|&c| c == first).count();
    (count >= 3).then_some((first, count))
}

/// The text of a level-1 ATX heading: `^ {0,3}#[ \t]+(.*?)(?:[ \t]+#+)?[ \t]*$`.
fn heading_text(line: &str) -> Option<&str> {
    let indent = line.len() - line.trim_start_matches(' ').len();
    if indent > 3 {
        return None;
    }
    let rest = line[indent..].strip_prefix('#')?;
    if !rest.starts_with([' ', '\t']) {
        return None;
    }
    let mut text = rest.trim_start_matches([' ', '\t']).trim_end_matches([' ', '\t']);
    let without_hashes = text.trim_end_matches('#');
    if without_hashes.len() < text.len() && without_hashes.ends_with([' ', '\t']) {
        text = without_hashes.trim_end_matches([' ', '\t']);
    }
    Some(text)
}

/// The first level-1 ATX heading outside code fences, or the file name without `.md`.
pub fn derive_title(path: &str, content: &str) -> String {
    let mut fence: Option<(char, usize)> = None;
    for raw_line in content.split('\n') {
        let line = raw_line.strip_suffix('\r').unwrap_or(raw_line);
        if let Some((marker, length)) = fence_marker(line) {
            match fence {
                None => fence = Some((marker, length)),
                Some((open, open_length)) if marker == open && length >= open_length => fence = None,
                Some(_) => {}
            }
            continue;
        }
        if fence.is_some() {
            continue;
        }
        if let Some(text) = heading_text(line) {
            if !text.trim().is_empty() {
                return text.trim().to_string();
            }
        }
    }
    let name = path.rsplit('/').next().unwrap_or(path);
    name.strip_suffix(".md").unwrap_or(name).to_string()
}

const BASE64URL: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

pub fn encode_cursor(path: &str) -> String {
    let bytes = path.as_bytes();
    let mut out = String::with_capacity(bytes.len() * 4 / 3 + 4);
    for chunk in bytes.chunks(3) {
        let n = (chunk[0] as u32) << 16
            | (*chunk.get(1).unwrap_or(&0) as u32) << 8
            | *chunk.get(2).unwrap_or(&0) as u32;
        for i in 0..=chunk.len() {
            out.push(BASE64URL[((n >> (18 - 6 * i)) & 63) as usize] as char);
        }
    }
    out
}

pub fn decode_cursor(cursor: &str) -> Result<String, ApiError> {
    let invalid = || ApiError::bad_request("invalid_cursor", "Cursor is invalid");
    let mut bits = 0u32;
    let mut count = 0;
    let mut bytes = Vec::with_capacity(cursor.len() * 3 / 4);
    for c in cursor.trim_end_matches('=').bytes() {
        let value = BASE64URL.iter().position(|&b| b == c).ok_or_else(invalid)? as u32;
        bits = bits << 6 | value;
        count += 6;
        if count >= 8 {
            count -= 8;
            bytes.push((bits >> count) as u8);
            bits &= (1 << count) - 1;
        }
    }
    String::from_utf8(bytes).map_err(|_| invalid())
}

fn starts_with_at(bytes: &[u8], signature: &[u8], offset: usize) -> bool {
    bytes.len() >= offset + signature.len() && &bytes[offset..offset + signature.len()] == signature
}

/// ISO base media files (AVIF) list their brands in a leading `ftyp` box.
fn has_brand(bytes: &[u8], brands: &[&[u8]]) -> bool {
    if !starts_with_at(bytes, b"ftyp", 4) {
        return false;
    }
    let size = u32::from_be_bytes([bytes[0], bytes[1], bytes[2], bytes[3]]) as usize;
    let end = size.min(bytes.len());
    let mut offset = 8;
    while offset + 4 <= end {
        if brands.iter().any(|brand| starts_with_at(bytes, brand, offset)) {
            return true;
        }
        offset += if offset == 8 { 8 } else { 4 };
    }
    false
}

/// The content type, from the file's magic bytes only. Unrecognized content is an octet stream.
pub fn detect_content_type(bytes: &[u8]) -> &'static str {
    if starts_with_at(bytes, &[0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0) {
        "image/png"
    } else if starts_with_at(bytes, &[0xff, 0xd8, 0xff], 0) {
        "image/jpeg"
    } else if starts_with_at(bytes, b"GIF87a", 0) || starts_with_at(bytes, b"GIF89a", 0) {
        "image/gif"
    } else if starts_with_at(bytes, b"RIFF", 0) && starts_with_at(bytes, b"WEBP", 8) {
        "image/webp"
    } else if has_brand(bytes, &[b"avif", b"avis"]) {
        "image/avif"
    } else if starts_with_at(bytes, b"%PDF-", 0) {
        "application/pdf"
    } else {
        OCTET_STREAM
    }
}

/// Types served inline. Everything else is served as a download.
pub fn is_inline_type(content_type: &str) -> bool {
    matches!(
        content_type,
        "image/png" | "image/jpeg" | "image/gif" | "image/webp" | "image/avif" | "application/pdf"
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_paths_like_the_worker() {
        assert!(validate_doc_path("notes/a.md").is_ok());
        assert!(validate_doc_path("notes/a.MD").is_err());
        assert!(validate_doc_path("notes/.md").is_err());
        assert!(validate_doc_path("/a.md").is_err());
        assert!(validate_doc_path("a//b.md").is_err());
        assert!(validate_doc_path("../a.md").is_err());
        assert!(validate_doc_path("a\u{7f}.md").is_err());
        assert!(validate_file_path("photos/a.png").is_ok());
        assert!(validate_file_path("photos/a.MD").is_err());
        assert!(validate_folder("a/b").is_ok());
        assert!(validate_folder("a/").is_err());
        let long = format!("{}.md", "é".repeat(510));
        assert!(validate_doc_path(&long).is_err());
    }

    #[test]
    fn ignores_hidden_and_unsyncable_paths() {
        assert!(is_ignored(".DS_Store"));
        assert!(is_ignored("a/.git/config"));
        assert!(!is_syncable("a/.hidden.md"));
        assert!(!is_syncable("A.MD"));
        assert!(is_syncable("a/b.md"));
        assert!(is_syncable("a/b"));
    }

    #[test]
    fn derives_titles() {
        assert_eq!(derive_title("a/b.md", "# Hello ##\n"), "Hello");
        assert_eq!(derive_title("a/b.md", "  #\tTabbed  \r\nx"), "Tabbed");
        assert_eq!(derive_title("a/b.md", "## Two\n"), "b");
        assert_eq!(derive_title("a/b.md", "```\n# In code\n```\n# Out\n"), "Out");
        assert_eq!(derive_title("a/b.md", "~~~~\n# x\n~~~\n# still code\n~~~~\n# Done"), "Done");
        assert_eq!(derive_title("a/b.md", "# Foo#\n"), "Foo#");
        assert_eq!(derive_title("a/b.md", "#   \n# Real"), "Real");
        assert_eq!(derive_title("b.md", "    # indented code"), "b");
    }

    #[test]
    fn cursors_round_trip() {
        for path in ["a.md", "notes/ideas/ñandú.md", "ab", "abc"] {
            assert_eq!(decode_cursor(&encode_cursor(path)).unwrap(), path);
        }
        assert_eq!(encode_cursor("a.md"), "YS5tZA");
        assert!(decode_cursor("***").is_err());
    }

    #[test]
    fn detects_types_by_magic_bytes() {
        assert_eq!(detect_content_type(b"\x89PNG\r\n\x1a\nrest"), "image/png");
        assert_eq!(detect_content_type(b"%PDF-1.7"), "application/pdf");
        assert_eq!(detect_content_type(b"<svg></svg>"), OCTET_STREAM);
        let avif = b"\x00\x00\x00\x1cftypmif1\x00\x00\x00\x00mif1avifmiaf";
        assert_eq!(detect_content_type(avif), "image/avif");
    }
}
