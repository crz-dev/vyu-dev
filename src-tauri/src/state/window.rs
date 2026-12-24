use std::fs;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Arc;
use std::time::Duration;
use tauri::{LogicalSize, Manager, PhysicalPosition, PhysicalSize, Position, Size};
use webview2_com::Microsoft::Web::WebView2::Win32::{ICoreWebView2Settings3, ICoreWebView2Settings4};
use windows::core::Interface;
use windows::Win32::Graphics::Dwm::{DwmSetWindowAttribute, DWMWA_CLOAK};

use crate::constants::WINDOW_STATE_FILE;
use crate::types::SavedWindowState;

/// WebView2 ships browser affordances (native context menu, print, reload,
/// find, view source, devtools, form autofill) that do not belong in the
/// viewer. Disable them at the host level so they cannot appear on surfaces the
/// app does not cover, such as portalled overlays or the empty state.
pub fn disable_browser_ui(window: &tauri::WebviewWindow) {
    let result = window.with_webview(|webview| unsafe {
        let Ok(core) = webview.controller().CoreWebView2() else {
            return;
        };
        let Ok(settings) = core.Settings() else {
            return;
        };
        let _ = settings.SetAreDefaultContextMenusEnabled(false);
        if let Ok(settings3) = settings.cast::<ICoreWebView2Settings3>() {
            let _ = settings3.SetAreBrowserAcceleratorKeysEnabled(false);
        }
        if let Ok(settings4) = settings.cast::<ICoreWebView2Settings4>() {
            let _ = settings4.SetIsGeneralAutofillEnabled(false);
        }
    });
    if let Err(e) = result {
        eprintln!("Failed to disable WebView2 browser UI: {e}");
    }
}

/// Longest the window stays cloaked when the frontend never reports ready.
const REVEAL_TIMEOUT: Duration = Duration::from_secs(4);

/// A cloaked window is laid out and painted but not drawn on screen.
fn set_cloaked(window: &tauri::WebviewWindow, cloaked: bool) {
    let Ok(hwnd) = window.hwnd() else {
        return;
    };
    let value = windows::core::BOOL::from(cloaked);
    let result = unsafe {
        DwmSetWindowAttribute(
            hwnd,
            DWMWA_CLOAK,
            &value as *const _ as *const _,
            std::mem::size_of_val(&value) as u32,
        )
    };
    if let Err(e) = result {
        eprintln!("Failed to change window cloaking: {e}");
    }
}

/// The window is created hidden (tauri.conf.json) so its default size never
/// appears. This restores the saved bounds and shows it cloaked, so the webview
/// can paint its first frame before `reveal` puts it on screen.
pub fn show_at_startup(window: &tauri::WebviewWindow, skip: &Arc<AtomicBool>, minimized: bool) {
    restore_window_state(window, skip);
    set_cloaked(window, true);
    let _ = window.show();

    if minimized {
        let _ = window.minimize();
        reveal(window);
        return;
    }

    let window = window.clone();
    std::thread::spawn(move || {
        std::thread::sleep(REVEAL_TIMEOUT);
        reveal(&window);
    });
}

pub fn reveal(window: &tauri::WebviewWindow) {
    set_cloaked(window, false);
}

/// Set while the window is in picture-in-picture mode. The mini geometry must
/// never replace the user's real window geometry on disk.
#[derive(Default)]
pub struct PipActive(pub AtomicBool);

/// Generation counter for window geometry animations. A newer request
/// supersedes a running one so overlapping PiP moves never fight for the frame.
#[derive(Default, Clone)]
pub struct WindowAnimation(pub Arc<AtomicU64>);

impl WindowAnimation {
    pub fn next(&self) -> u64 {
        self.0.fetch_add(1, Ordering::SeqCst) + 1
    }
}

pub fn is_pip_active(app: &tauri::AppHandle) -> bool {
    app.try_state::<PipActive>()
        .map(|state| state.0.load(Ordering::Relaxed))
        .unwrap_or(false)
}

pub fn window_state_path(app: &tauri::AppHandle) -> Option<PathBuf> {
    app.path()
        .app_config_dir()
        .ok()
        .map(|dir| dir.join(WINDOW_STATE_FILE))
}

pub fn load_window_state(app: &tauri::AppHandle) -> Option<SavedWindowState> {
    let path = window_state_path(app)?;
    let contents = fs::read_to_string(path).ok()?;
    serde_json::from_str(&contents).ok()
}

pub fn persist_window_state(window: &tauri::WebviewWindow, skip: &Arc<AtomicBool>) {
    if skip.load(Ordering::Relaxed)
        || is_pip_active(&window.app_handle())
        || window.is_minimized().unwrap_or(false)
    {
        return;
    }

    let Some(path) = window_state_path(&window.app_handle()) else {
        return;
    };

    let maximized = window.is_maximized().unwrap_or(false);
    let Ok(size) = window.inner_size() else {
        return;
    };

    // Kept while maximized too, so the window returns to the same monitor.
    let Ok(pos) = window.outer_position() else {
        return;
    };
    let (x, y) = (pos.x, pos.y);

    let state = SavedWindowState {
        x,
        y,
        width: size.width.max(400),
        height: size.height.max(300),
        maximized,
    };

    if let Some(parent) = path.parent() {
        let _ = fs::create_dir_all(parent);
    }

    if let Ok(serialized) = serde_json::to_string_pretty(&state) {
        let _ = fs::write(path, serialized);
    }
}

/// Keep the window's top-left on a connected monitor's work area so the
/// title bar stays reachable after monitor layout changes.
fn position_on_monitor(window: &tauri::WebviewWindow, x: i32, y: i32) -> bool {
    const SLACK: i64 = 16;
    let Ok(monitors) = window.available_monitors() else {
        return false;
    };
    monitors.iter().any(|monitor| {
        let area = monitor.work_area();
        let left = area.position.x as i64;
        let top = area.position.y as i64;
        let right = left + area.size.width as i64;
        let bottom = top + area.size.height as i64;
        let wx = x as i64;
        let wy = y as i64;
        wx >= left - SLACK && wx < right + SLACK && wy >= top - SLACK && wy < bottom + SLACK
    })
}

/// Restores the normal geometry persisted when PiP started. A webview reload
/// leaves the PiP-sized window behind with the guard still set, so the
/// frontend calls this on startup to land back on the user's real bounds.
pub fn recover_pip_window(window: &tauri::WebviewWindow) -> bool {
    let Some(state) = window.app_handle().try_state::<PipActive>() else {
        return false;
    };
    if !state.0.load(Ordering::Relaxed) {
        return false;
    }

    let skip = Arc::new(AtomicBool::new(false));
    restore_window_state(window, &skip);
    // Clear the guard only after the geometry is back so the restore frames are
    // not persisted in between.
    state.0.store(false, Ordering::Relaxed);

    // PiP lowers the limit while it is active. Mirrors tauri.conf.json.
    let _ = window.set_min_size(Some(Size::Logical(LogicalSize::new(400.0, 300.0))));
    let _ = window.set_background_color(None);
    true
}

pub fn restore_window_state(window: &tauri::WebviewWindow, skip: &Arc<AtomicBool>) {
    skip.store(true, Ordering::Relaxed);

    let Some(state) = load_window_state(&window.app_handle()) else {
        skip.store(false, Ordering::Relaxed);
        return;
    };

    let position_valid = position_on_monitor(window, state.x, state.y);

    if state.maximized {
        if state.width > 0 && state.height > 0 {
            let _ = window.set_size(Size::Physical(PhysicalSize::new(state.width, state.height)));
        }
        if position_valid {
            let _ =
                window.set_position(Position::Physical(PhysicalPosition::new(state.x, state.y)));
        }
        let _ = window.maximize();
    } else {
        let valid_size = state.width >= 400 && state.height >= 300;

        if valid_size {
            let _ = window.set_size(Size::Physical(PhysicalSize::new(state.width, state.height)));
        }

        if position_valid {
            let _ =
                window.set_position(Position::Physical(PhysicalPosition::new(state.x, state.y)));
        }
    }

    skip.store(false, Ordering::Relaxed);
}
