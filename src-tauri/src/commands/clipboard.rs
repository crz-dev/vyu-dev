use std::fs;
#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;
use std::path::Path;
use std::process::Command;

use crate::constants::{CREATE_NO_WINDOW, RAW_IMAGE_EXTS_RUST};
use crate::util::{ffmpeg_command, hash_path_xxh3, open_image_auto};

#[tauri::command]
pub fn copy_file_to_clipboard(path: String) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::ffi::OsStrExt;
        use windows::core::BOOL;
        use windows::Win32::Foundation::{HANDLE, POINT};
        use windows::Win32::System::DataExchange::{
            CloseClipboard, EmptyClipboard, OpenClipboard, SetClipboardData,
        };
        use windows::Win32::System::Memory::{
            GlobalAlloc, GlobalLock, GlobalUnlock, GMEM_MOVEABLE,
        };
        use windows::Win32::System::Ole::CF_HDROP;
        use windows::Win32::UI::Shell::DROPFILES;

        let source = Path::new(&path);
        if !source.is_file() {
            return Err("File does not exist".into());
        }

        let wide: Vec<u16> = source.as_os_str().encode_wide().chain([0, 0]).collect();
        let header_size = std::mem::size_of::<DROPFILES>();
        let total_size = header_size + wide.len() * std::mem::size_of::<u16>();

        unsafe {
            let memory = GlobalAlloc(GMEM_MOVEABLE, total_size)
                .map_err(|e| format!("Could not allocate clipboard data: {e}"))?;
            let pointer = GlobalLock(memory);
            if pointer.is_null() {
                return Err("Could not lock clipboard data".into());
            }

            let files = DROPFILES {
                pFiles: header_size as u32,
                pt: POINT { x: 0, y: 0 },
                fNC: BOOL(0),
                fWide: BOOL(1),
            };
            std::ptr::write(pointer as *mut DROPFILES, files);
            std::ptr::copy_nonoverlapping(
                wide.as_ptr() as *const u8,
                (pointer as *mut u8).add(header_size),
                wide.len() * std::mem::size_of::<u16>(),
            );
            let _ = GlobalUnlock(memory);

            OpenClipboard(None).map_err(|e| format!("Could not open clipboard: {e}"))?;
            let result = (|| -> Result<(), String> {
                EmptyClipboard().map_err(|e| format!("Could not clear clipboard: {e}"))?;
                SetClipboardData(CF_HDROP.0 as u32, Some(HANDLE(memory.0)))
                    .map_err(|e| format!("Could not set clipboard file: {e}"))?;
                Ok(())
            })();
            let _ = CloseClipboard();
            result
        }
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = path;
        Err("Copying files to the clipboard is only supported on Windows".into())
    }
}

#[tauri::command]
pub async fn copy_image_to_clipboard(path: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let ext = path.rsplit('.').next().unwrap_or("").to_lowercase();
        let is_raw = RAW_IMAGE_EXTS_RUST.contains(&ext.as_str());

        let img = if is_raw {
            let temp_png =
                std::env::temp_dir().join(format!("vyu_clipboard_{}.png", hash_path_xxh3(&path)));
            ffmpeg_command()
                .args([
                    "-y",
                    "-hide_banner",
                    "-loglevel",
                    "error",
                    "-i",
                    &path,
                    temp_png.to_str().ok_or("Temp path is not valid UTF-8")?,
                ])
                .status()
                .map_err(|e| format!("Failed to run ffmpeg for RAW clipboard: {e}"))?;
            let decoded = open_image_auto(&temp_png)
                .map_err(|e| format!("Failed to decode RAW for clipboard: {e}"))?;
            let _ = fs::remove_file(&temp_png);
            decoded
        } else {
            open_image_auto(std::path::Path::new(&path))
                .map_err(|e| format!("Failed to open image: {e}"))?
        };

        let rgba = img.to_rgba8();
        let (w, h) = rgba.dimensions();
        let data = arboard::ImageData {
            width: w as usize,
            height: h as usize,
            bytes: std::borrow::Cow::Owned(rgba.into_raw()),
        };
        let mut clipboard =
            arboard::Clipboard::new().map_err(|e| format!("Failed to open clipboard: {e}"))?;
        clipboard
            .set_image(data)
            .map_err(|e| format!("Failed to set clipboard image: {e}"))
    })
    .await
    .map_err(|e| format!("Thread join error: {e}"))?
}

#[tauri::command]
pub async fn get_clipboard_file_path() -> Option<String> {
    tauri::async_runtime::spawn_blocking(get_clipboard_file_path_sync)
        .await
        .unwrap_or(None)
}

#[tauri::command]
pub async fn get_clipboard_text() -> Option<String> {
    tauri::async_runtime::spawn_blocking(|| {
        let mut clipboard = arboard::Clipboard::new().ok()?;
        clipboard
            .get_text()
            .ok()
            .filter(|text| !text.trim().is_empty())
    })
    .await
    .unwrap_or(None)
}

fn get_clipboard_file_path_sync() -> Option<String> {
    #[cfg(target_os = "windows")]
    {
        let output = Command::new("powershell")
            .creation_flags(CREATE_NO_WINDOW)
            .args([
                "-NoProfile",
                "-Command",
                "Add-Type -Assembly PresentationCore; $files = [System.Windows.Clipboard]::GetFileDropList(); if ($files.Count -gt 0) { $files[0] }",
            ])
            .output()
            .ok()?;
        let path = String::from_utf8_lossy(&output.stdout).trim().to_string();
        if path.is_empty() {
            return None;
        }
        let p = Path::new(&path);
        if !p.has_root() || path.contains('\n') {
            return None;
        }
        Some(path)
    }
    #[cfg(not(target_os = "windows"))]
    None
}
