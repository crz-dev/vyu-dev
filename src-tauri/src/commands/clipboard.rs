use std::fs;
use std::path::Path;

use crate::constants::RAW_IMAGE_EXTS_RUST;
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

/// Read an image-only clipboard (a screenshot or an image copied from Vyu) and
/// materialize it as a PNG in the app temp folder. The browser paste event has
/// no file entry for native CF_DIB images, so this is the only path that lets
/// the viewer paste back what it copied.
#[tauri::command]
pub async fn get_clipboard_image_path() -> Option<String> {
    const MAX_CLIPBOARD_PIXELS: usize = 64_000_000;

    tauri::async_runtime::spawn_blocking(|| {
        let mut clipboard = arboard::Clipboard::new().ok()?;
        let image = clipboard.get_image().ok()?;
        if image.width == 0 || image.height == 0 {
            return None;
        }
        let pixels = image.width.checked_mul(image.height)?;
        if pixels > MAX_CLIPBOARD_PIXELS {
            return None;
        }
        let rgba =
            image::RgbaImage::from_raw(image.width as u32, image.height as u32, image.bytes.into_owned())?;

        let dir = std::env::temp_dir().join("Vyu-temp");
        fs::create_dir_all(&dir).ok()?;
        let stamp = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .ok()?
            .as_nanos();
        let target = dir.join(format!("clipboard-{stamp}.png"));
        rgba.save(&target).ok()?;
        Some(target.to_string_lossy().to_string())
    })
    .await
    .unwrap_or(None)
}

fn get_clipboard_file_path_sync() -> Option<String> {
    #[cfg(target_os = "windows")]
    {
        use std::ffi::OsString;
        use std::os::windows::ffi::OsStringExt;
        use std::time::Duration;

        use windows::Win32::System::DataExchange::{
            CloseClipboard, GetClipboardData, IsClipboardFormatAvailable, OpenClipboard,
        };
        use windows::Win32::System::Ole::CF_HDROP;
        use windows::Win32::UI::Shell::{DragQueryFileW, HDROP};

        let format = CF_HDROP.0 as u32;
        if unsafe { IsClipboardFormatAvailable(format) }.is_err() {
            return None;
        }

        // Another process can briefly own the clipboard. Retry before giving
        // up so a paste right after Explorer copies the file still resolves.
        let mut opened = false;
        for _ in 0..20 {
            if unsafe { OpenClipboard(None) }.is_ok() {
                opened = true;
                break;
            }
            std::thread::sleep(Duration::from_millis(15));
        }
        if !opened {
            return None;
        }

        let result = (|| -> Option<String> {
            let handle = unsafe { GetClipboardData(format) }.ok()?;
            let hdrop = HDROP(handle.0);

            let count = unsafe { DragQueryFileW(hdrop, u32::MAX, None) };
            if count == 0 {
                return None;
            }
            let len = unsafe { DragQueryFileW(hdrop, 0, None) };
            if len == 0 {
                return None;
            }

            let mut buffer = vec![0u16; len as usize + 1];
            let copied = unsafe { DragQueryFileW(hdrop, 0, Some(&mut buffer)) };
            if copied == 0 {
                return None;
            }

            let path = Path::new(&OsString::from_wide(&buffer[..copied as usize])).to_path_buf();
            if !path.is_file() {
                return None;
            }
            Some(path.to_string_lossy().to_string())
        })();

        let _ = unsafe { CloseClipboard() };
        result
    }
    #[cfg(not(target_os = "windows"))]
    None
}
