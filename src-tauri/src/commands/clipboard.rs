use std::fs;
use std::path::Path;

use crate::commands::raw_image::{decode_raw_to_jpeg, is_raw_path};
use crate::constants::FFMPEG_IMAGE_EXTS_RUST;
use crate::util::{decode_image_bytes, ffmpeg_command, hash_path_xxh3, linear_light_filter, open_image_auto};

#[tauri::command]
pub fn copy_file_to_clipboard(path: String) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::ffi::OsStrExt;
        use windows::core::BOOL;
        use windows::Win32::Foundation::{GlobalFree, HANDLE, POINT};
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
                let _ = GlobalFree(Some(memory));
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

            if let Err(e) = OpenClipboard(None) {
                let _ = GlobalFree(Some(memory));
                return Err(format!("Could not open clipboard: {e}"));
            }
            let result = (|| -> Result<(), String> {
                EmptyClipboard().map_err(|e| format!("Could not clear clipboard: {e}"))?;
                SetClipboardData(CF_HDROP.0 as u32, Some(HANDLE(memory.0)))
                    .map_err(|e| format!("Could not set clipboard file: {e}"))?;
                Ok(())
            })();
            let _ = CloseClipboard();
            if result.is_err() {
                let _ = GlobalFree(Some(memory));
            }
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
        let img = decode_clipboard_image(&path)?;
        // Consume the decoded image so already-RGBA sources are not cloned.
        let rgba = img.into_rgba8();
        let (width, height) = rgba.dimensions();
        if width == 0 || height == 0 {
            return Err("Image has no pixels to copy".into());
        }
        set_clipboard_image(rgba.as_raw(), width as usize, height as usize)
    })
    .await
    .map_err(|e| format!("Thread join error: {e}"))?
}

fn decode_clipboard_image(path: &str) -> Result<image::DynamicImage, String> {
    let ext = path.rsplit('.').next().unwrap_or("").to_lowercase();
    if is_raw_path(Path::new(path)) {
        return decode_image_bytes(&decode_raw_to_jpeg(Path::new(path))?);
    }
    // Match the display pipeline: formats the image crate cannot decode are
    // converted to PNG with FFmpeg first.
    let needs_ffmpeg = FFMPEG_IMAGE_EXTS_RUST.contains(&ext.as_str());
    if needs_ffmpeg {
        let temp_png =
            std::env::temp_dir().join(format!("vyu_clipboard_{}.png", hash_path_xxh3(path)));
        let status = ffmpeg_command()
            .args([
                "-y",
                "-hide_banner",
                "-loglevel",
                "error",
                "-i",
                path,
                "-vf",
                linear_light_filter(path).unwrap_or("null"),
                temp_png.to_str().ok_or("Temp path is not valid UTF-8")?,
            ])
            .status()
            .map_err(|e| format!("Failed to run ffmpeg for clipboard: {e}"))?;
        if !status.success() {
            let _ = fs::remove_file(&temp_png);
            return Err(format!("FFmpeg could not decode .{ext} for the clipboard"));
        }
        let decoded = open_image_auto(&temp_png)
            .map_err(|e| format!("Failed to decode converted image: {e}"))?;
        let _ = fs::remove_file(&temp_png);
        Ok(decoded)
    } else {
        open_image_auto(Path::new(path)).map_err(|e| format!("Failed to open image: {e}"))
    }
}

/// Copy RGBA pixels into a bottom-up 32-bit BGRA DIB pixel block.
///
/// `CF_DIBV5` stores pixels bottom-up as B, G, R, A. Writing them directly into
/// the clipboard allocation avoids the full PNG re-encode arboard performs,
/// which is what made large image copies take many seconds.
fn write_dib_pixels(rgba: &[u8], width: usize, height: usize, dst: &mut [u8]) {
    let stride = width * 4;
    for row in 0..height {
        let src = &rgba[(height - 1 - row) * stride..(height - row) * stride];
        let out = &mut dst[row * stride..(row + 1) * stride];
        for (dst_px, src_px) in out.chunks_exact_mut(4).zip(src.chunks_exact(4)) {
            dst_px[0] = src_px[2];
            dst_px[1] = src_px[1];
            dst_px[2] = src_px[0];
            dst_px[3] = src_px[3];
        }
    }
}

#[cfg(target_os = "windows")]
fn open_clipboard_with_retry() -> Result<(), String> {
    use std::time::Duration;

    use windows::Win32::System::DataExchange::OpenClipboard;

    let mut last_error = None;
    for _ in 0..40 {
        match unsafe { OpenClipboard(None) } {
            Ok(()) => return Ok(()),
            Err(e) => last_error = Some(e),
        }
        std::thread::sleep(Duration::from_millis(15));
    }
    Err(match last_error {
        Some(e) => format!("Could not open clipboard: {e}"),
        None => "Could not open clipboard".into(),
    })
}

fn set_clipboard_image(rgba: &[u8], width: usize, height: usize) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        use windows::Win32::Foundation::{GlobalFree, HANDLE};
        use windows::Win32::Graphics::Gdi::{
            BITMAPV5HEADER, BI_BITFIELDS, CIEXYZTRIPLE, LCS_GM_IMAGES,
        };
        use windows::Win32::System::DataExchange::{
            CloseClipboard, EmptyClipboard, SetClipboardData,
        };
        use windows::Win32::System::Memory::{
            GlobalAlloc, GlobalLock, GlobalUnlock, GMEM_MOVEABLE,
        };
        use windows::Win32::System::Ole::CF_DIBV5;

        // LCS_sRGB is missing from windows-rs.
        const LCS_SRGB: u32 = 0x7352_4742;

        let header_size = std::mem::size_of::<BITMAPV5HEADER>();
        let pixels_len = width * height * 4;
        let header = BITMAPV5HEADER {
            bV5Size: header_size as u32,
            bV5Width: width as i32,
            bV5Height: height as i32,
            bV5Planes: 1,
            bV5BitCount: 32,
            bV5Compression: BI_BITFIELDS,
            bV5SizeImage: pixels_len as u32,
            bV5XPelsPerMeter: 0,
            bV5YPelsPerMeter: 0,
            bV5ClrUsed: 0,
            bV5ClrImportant: 0,
            bV5RedMask: 0x00ff_0000,
            bV5GreenMask: 0x0000_ff00,
            bV5BlueMask: 0x0000_00ff,
            bV5AlphaMask: 0xff00_0000,
            bV5CSType: LCS_SRGB,
            bV5Endpoints: CIEXYZTRIPLE::default(),
            bV5GammaRed: 0,
            bV5GammaGreen: 0,
            bV5GammaBlue: 0,
            bV5Intent: LCS_GM_IMAGES as u32,
            bV5ProfileData: 0,
            bV5ProfileSize: 0,
            bV5Reserved: 0,
        };

        unsafe {
            let memory = GlobalAlloc(GMEM_MOVEABLE, header_size + pixels_len)
                .map_err(|e| format!("Could not allocate clipboard image: {e}"))?;
            let pointer = GlobalLock(memory);
            if pointer.is_null() {
                let _ = GlobalFree(Some(memory));
                return Err("Could not lock clipboard image memory".into());
            }

            std::ptr::write(pointer as *mut BITMAPV5HEADER, header);
            let pixels =
                std::slice::from_raw_parts_mut((pointer as *mut u8).add(header_size), pixels_len);
            write_dib_pixels(rgba, width, height, pixels);
            let _ = GlobalUnlock(memory);

            if let Err(e) = open_clipboard_with_retry() {
                let _ = GlobalFree(Some(memory));
                return Err(e);
            }
            let result = (|| -> Result<(), String> {
                EmptyClipboard().map_err(|e| format!("Could not clear clipboard: {e}"))?;
                SetClipboardData(CF_DIBV5.0 as u32, Some(HANDLE(memory.0)))
                    .map(|_| ())
                    .map_err(|e| format!("Could not set clipboard image: {e}"))
            })();
            let _ = CloseClipboard();
            if result.is_err() {
                let _ = GlobalFree(Some(memory));
            }
            result
        }
    }
    #[cfg(not(target_os = "windows"))]
    {
        let data = arboard::ImageData {
            width,
            height,
            bytes: std::borrow::Cow::Owned(rgba.to_vec()),
        };
        let mut clipboard =
            arboard::Clipboard::new().map_err(|e| format!("Failed to open clipboard: {e}"))?;
        clipboard
            .set_image(data)
            .map_err(|e| format!("Failed to set clipboard image: {e}"))
    }
}

#[cfg(test)]
mod tests {
    use super::write_dib_pixels;

    #[test]
    fn dib_pixels_are_bottom_up_bgra() {
        let rgba = [
            1, 2, 3, 4, 5, 6, 7, 8, // top row
            9, 10, 11, 12, 13, 14, 15, 16, // bottom row
        ];
        let mut out = [0u8; 16];
        write_dib_pixels(&rgba, 2, 2, &mut out);
        assert_eq!(out, [11, 10, 9, 12, 15, 14, 13, 16, 3, 2, 1, 4, 7, 6, 5, 8]);
    }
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

/// Materialize an image-only clipboard as a temp PNG. WebView2 exposes no file
/// entry for native CF_DIB images, so this is what lets paste-back work.
#[tauri::command]
pub async fn get_clipboard_image_path() -> Option<String> {
    const MAX_CLIPBOARD_PIXELS: usize = 64_000_000;

    tauri::async_runtime::spawn_blocking(|| {
        let mut clipboard = arboard::Clipboard::new().ok()?;
        let image = clipboard.get_image().ok()?;
        if image.width == 0 || image.height == 0 {
            return None;
        }
        if image.width.checked_mul(image.height)? > MAX_CLIPBOARD_PIXELS {
            return None;
        }
        let rgba = image::RgbaImage::from_raw(
            image.width as u32,
            image.height as u32,
            image.bytes.into_owned(),
        )?;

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
        for _ in 0..8 {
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
