//! Request and response types shared by the `trama://` protocol and the local API.

use percent_encoding::{percent_decode_str, utf8_percent_encode, AsciiSet, NON_ALPHANUMERIC};
use serde_json::{json, Value};

use crate::paths::ApiError;

/// `encodeURIComponent`: everything but `A-Z a-z 0-9 - _ . ! ~ * ' ( )`.
const COMPONENT: &AsciiSet = &NON_ALPHANUMERIC
    .remove(b'-')
    .remove(b'_')
    .remove(b'.')
    .remove(b'!')
    .remove(b'~')
    .remove(b'*')
    .remove(b'\'')
    .remove(b'(')
    .remove(b')');

pub const CSP: &str = "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' blob:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'";

#[derive(Debug)]
pub struct Req {
    pub method: String,
    /// The raw, still percent-encoded path.
    pub path: String,
    pub query: Option<String>,
    pub content_type: Option<String>,
    pub body: Vec<u8>,
}

impl Req {
    pub fn query_param(&self, name: &str) -> Option<String> {
        query_param(self.query.as_deref(), name)
    }
}

#[derive(Debug)]
pub struct Resp {
    pub status: u16,
    pub headers: Vec<(&'static str, String)>,
    pub body: Vec<u8>,
}

impl Resp {
    pub fn new(status: u16, content_type: &str, body: impl Into<Vec<u8>>) -> Self {
        Self { status, headers: vec![("Content-Type", content_type.to_string())], body: body.into() }
    }

    pub fn json(value: &Value, status: u16) -> Self {
        let mut resp = Self::new(status, "application/json; charset=utf-8", value.to_string());
        resp.headers.push(("Cache-Control", "no-store".into()));
        resp
    }

    pub fn no_content() -> Self {
        Self { status: 204, headers: vec![("Cache-Control", "no-store".into())], body: Vec::new() }
    }

    pub fn error(error: &ApiError) -> Self {
        Self::json(&json!({ "error": { "code": error.code, "message": error.message } }), error.status)
    }

    pub fn method_not_allowed(allowed: &[&str]) -> Self {
        let mut resp = Self::error(&ApiError::new(405, "method_not_allowed", "Method not allowed"));
        resp.headers.push(("Allow", allowed.join(", ")));
        resp
    }

    pub fn header(&self, name: &str) -> Option<&str> {
        self.headers.iter().find(|(n, _)| n.eq_ignore_ascii_case(name)).map(|(_, v)| v.as_str())
    }
}

impl From<ApiError> for Resp {
    fn from(error: ApiError) -> Self {
        Resp::error(&error)
    }
}

/// `decodeURIComponent`, failing on bytes that are not UTF-8.
pub fn decode_component(value: &str) -> Result<String, ApiError> {
    percent_decode_str(value)
        .decode_utf8()
        .map(|s| s.into_owned())
        .map_err(|_| ApiError::bad_request("invalid_path", "Path is not correctly encoded"))
}

pub fn encode_component(value: &str) -> String {
    utf8_percent_encode(value, COMPONENT).to_string()
}

/// Encodes each segment of a relative path, keeping the slashes.
pub fn encode_path(path: &str) -> String {
    path.split('/').map(encode_component).collect::<Vec<_>>().join("/")
}

/// `URLSearchParams.get`: `+` is a space.
pub fn query_param(query: Option<&str>, name: &str) -> Option<String> {
    query?.split('&').find_map(|pair| {
        let (key, value) = pair.split_once('=').unwrap_or((pair, ""));
        let decode = |s: &str| percent_decode_str(&s.replace('+', " ")).decode_utf8_lossy().into_owned();
        (decode(key) == name).then(|| decode(value))
    })
}

pub fn parse_json_object(body: &[u8]) -> Result<serde_json::Map<String, Value>, ApiError> {
    let value: Value = serde_json::from_slice(body)
        .map_err(|_| ApiError::bad_request("invalid_json", "Request body is not valid JSON"))?;
    match value {
        Value::Object(map) => Ok(map),
        _ => Err(ApiError::bad_request("invalid_body", "Request body must be a JSON object")),
    }
}

pub fn string_field<'a>(
    body: &'a serde_json::Map<String, Value>,
    name: &str,
    code: &'static str,
) -> Result<&'a str, ApiError> {
    body.get(name)
        .and_then(Value::as_str)
        .ok_or_else(|| ApiError::bad_request(code, format!("{name} is required")))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn encodes_and_decodes_like_the_browser() {
        assert_eq!(encode_path("a b/ñ (1).md"), "a%20b/%C3%B1%20(1).md");
        assert_eq!(decode_component("a%20b").unwrap(), "a b");
        assert!(decode_component("%FF").is_err());
        assert_eq!(query_param(Some("path=a+b%2Fc.png&x=1"), "path").as_deref(), Some("a b/c.png"));
        assert_eq!(query_param(Some("x=1"), "path"), None);
    }
}
