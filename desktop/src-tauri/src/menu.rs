//! The native menu: sync status and actions, next to the standard macOS menus.

use std::process::Command;
use std::sync::Arc;
use std::thread;

use tauri::menu::{Menu, MenuEvent, MenuItem, PredefinedMenuItem, Submenu};
use tauri::{AppHandle, Manager, Wry};

use crate::app::AppState;
use crate::sync::scheduler::Trigger;

pub fn build(app: &AppHandle) -> tauri::Result<(Menu<Wry>, MenuItem<Wry>)> {
    // The default menu has the Edit items that copy and paste need in a webview.
    let menu = Menu::default(app)?;
    let status = MenuItem::with_id(app, "sync-status", "Not syncing", false, None::<&str>)?;
    let sync = Submenu::with_items(
        app,
        "Sync",
        true,
        &[
            &status,
            &PredefinedMenuItem::separator(app)?,
            &MenuItem::with_id(app, "sync-now", "Sync Now", true, None::<&str>)?,
            &MenuItem::with_id(app, "open-folder", "Open Folder in Finder", true, None::<&str>)?,
            &PredefinedMenuItem::separator(app)?,
            &MenuItem::with_id(app, "change-setup", "Change Server or Folder…", true, None::<&str>)?,
            &MenuItem::with_id(app, "sign-out", "Sign Out", true, None::<&str>)?,
        ],
    )?;
    // After App, File, Edit and View; before Window and Help.
    let position = menu.items()?.len().saturating_sub(2);
    menu.insert(&sync, position)?;
    Ok((menu, status))
}

pub fn on_event(app: &AppHandle, event: MenuEvent) {
    let Some(state) = app.try_state::<Arc<AppState>>().map(|s| s.inner().clone()) else { return };
    match event.id().as_ref() {
        "sync-now" => state.trigger(Trigger::Now),
        "open-folder" => {
            if let Some(config) = state.config() {
                let _ = Command::new("open").arg(&config.folder).spawn();
            }
        }
        "change-setup" => state.navigate_main("/_desktop/?change"),
        "sign-out" => {
            // Off the main thread: signing out talks to windows, which needs the main thread free.
            thread::spawn(move || {
                crate::auth::sign_out(&state);
                state.navigate_main("/_desktop/");
            });
        }
        _ => {}
    }
}
