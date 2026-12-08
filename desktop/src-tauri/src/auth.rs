//! Signing in through Cloudflare Access: a window shows the Access login for the server, and
//! once the server's own page loads, its `CF_Authorization` cookie is the token for the API.
//! The token lives in the macOS Keychain.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::thread;

use tauri::webview::PageLoadEvent;
use tauri::{Manager, Url, WebviewUrl, WebviewWindowBuilder};

use crate::app::{AppState, LOGIN, MAIN};
use crate::remote::Remote;
use crate::sync::scheduler::Trigger;

const SERVICE: &str = "app.trama.desktop";
const COOKIE: &str = "CF_Authorization";

pub fn load_token(origin: &str) -> Option<String> {
    keyring::Entry::new(SERVICE, origin).ok()?.get_password().ok()
}

fn save_token(origin: &str, token: &str) {
    if let Err(error) = keyring::Entry::new(SERVICE, origin).and_then(|e| e.set_password(token)) {
        eprintln!("trama: cannot save the token in the Keychain: {error}");
    }
}

fn delete_token(origin: &str) {
    if let Ok(entry) = keyring::Entry::new(SERVICE, origin) {
        let _ = entry.delete_credential();
    }
}

/// The `email` claim of an Access JWT. Not verified: it is only shown, never trusted.
pub fn email_from_token(token: &str) -> Option<String> {
    let payload = crate::paths::decode_cursor(token.split('.').nth(1)?).ok()?;
    let claims: serde_json::Value = serde_json::from_str(&payload).ok()?;
    claims["email"].as_str().map(String::from)
}

/// Opens (or focuses) the login window.
pub fn open_login(state: &Arc<AppState>) {
    let Some(config) = state.config() else { return };
    if let Some(window) = state.app.get_webview_window(LOGIN) {
        let _ = window.set_focus();
        return;
    }
    let Ok(url) = Url::parse(&config.server) else { return };
    let origin = config.server.clone();
    let weak = Arc::downgrade(state);
    let checking = Arc::new(AtomicBool::new(false));
    let built = WebviewWindowBuilder::new(&state.app, LOGIN, WebviewUrl::External(url.clone()))
        .title("Sign in to Trama")
        .inner_size(520.0, 720.0)
        .on_page_load(move |window, payload| {
            if payload.event() != PageLoadEvent::Finished {
                return;
            }
            let page = payload.url();
            // Back on the server after the Access login (not on Access's own pages).
            if page.origin().ascii_serialization() != origin || page.path().starts_with("/cdn-cgi/") {
                return;
            }
            if checking.swap(true, Ordering::SeqCst) {
                return;
            }
            let (weak, origin, url, checking) = (weak.clone(), origin.clone(), url.clone(), checking.clone());
            // Reading cookies waits on the main thread, so never do it from this callback.
            thread::spawn(move || {
                let token = window
                    .cookies_for_url(url)
                    .ok()
                    .and_then(|cookies| cookies.into_iter().find(|c| c.name() == COOKIE))
                    .map(|cookie| cookie.value().to_string());
                if Remote::new(&origin, token.clone()).probe().is_ok() {
                    if let Some(state) = weak.upgrade() {
                        complete_sign_in(&state, token);
                    }
                }
                checking.store(false, Ordering::SeqCst);
            });
        })
        .build();
    if let Err(error) = built {
        eprintln!("trama: cannot open the login window: {error}");
    }
}

/// The token works: keep it, close the login window, and sync.
pub fn complete_sign_in(state: &Arc<AppState>, token: Option<String>) {
    let Some(config) = state.config() else { return };
    if let Some(token) = &token {
        save_token(&config.server, token);
    }
    let email = token.as_deref().and_then(email_from_token);
    state.set_token(token);
    state.update_config(|c| {
        c.signed_out = false;
        if email.is_some() {
            c.email = email;
        }
    });
    state.sign_in_prompted.store(false, Ordering::SeqCst);
    state.connected.store(true, Ordering::SeqCst);
    if let Some(window) = state.app.get_webview_window(LOGIN) {
        let _ = window.close();
    }
    state.trigger(Trigger::Now);
}

/// Forgets the token and the Access session, and pauses sync. The folder stays as it is.
pub fn sign_out(state: &Arc<AppState>) {
    if let Some(config) = state.config() {
        delete_token(&config.server);
    }
    state.set_token(None);
    state.connected.store(false, Ordering::SeqCst);
    state.update_config(|c| c.signed_out = true);
    if let Some(window) = state.app.get_webview_window(LOGIN) {
        let _ = window.close();
    }
    // Removes the Access cookies, so the next sign-in asks for credentials again.
    if let Some(window) = state.app.get_webview_window(MAIN) {
        let _ = window.clear_all_browsing_data();
    }
    state.trigger(Trigger::Now);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_the_email_claim() {
        // {"alg":"RS256"}.{"email":"a@b.c"}.sig
        let token = "eyJhbGciOiJSUzI1NiJ9.eyJlbWFpbCI6ImFAYi5jIn0.c2ln";
        assert_eq!(email_from_token(token).as_deref(), Some("a@b.c"));
        assert_eq!(email_from_token("nope"), None);
    }
}
