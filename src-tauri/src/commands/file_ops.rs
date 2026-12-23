use std::fs;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use base64::Engine as _;
use tauri::Manager;
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_fs::FsExt;
use tokio::sync::oneshot;

use crate::constants::{AUDIO_EXTS_RUST, IMAGE_EXTS_RUST, VIDEO_EXTS_RUST};
use crate::types::BatchStatItem;
use crate::util::{canonicalize_path, hash_path_xxh3, unique_path};

#[cfg(target_os = "windows")]
use std::ffi::OsStr;
#[cfg(target_os = "windows")]
use std::os::windows::ffi::OsStrExt;

/// Load the Windows file-dialog COM implementation in the background at
/// startup. The first native picker otherwise pays a process-wide shell/DLL
/// initialization cost inside the click handler.
#[cfg(target_os = "windows")]
pub fn prewarm_file_dialog() {
    use std::path::PathBuf;

    use windows::core::HSTRING;
    use windows::Win32::System::Com::{
        CoCreateInstance, CoInitializeEx, CoUninitialize, CLSCTX_INPROC_SERVER,
        COINIT_APARTMENTTHREADED,
    };
    use windows::Win32::UI::Shell::{
        FileOpenDialog, IFileOpenDialog, IShellItem, SHCreateItemFromParsingName,
        FOS_FILEMUSTEXIST, FOS_FORCEFILESYSTEM, FOS_PATHMUSTEXIST,
    };

    unsafe {
        if CoInitializeEx(None, COINIT_APARTMENTTHREADED).is_err() {
            return;
        }
        let result = (|| {
            let dialog: IFileOpenDialog =
                CoCreateInstance(&FileOpenDialog, None, CLSCTX_INPROC_SERVER)?;
            dialog.SetOptions(
                FOS_FORCEFILESYSTEM | FOS_FILEMUSTEXIST | FOS_PATHMUSTEXIST,
            )?;

            // Creating and assigning a shell item also initializes the shell
            // folder view and any loaded namespace extensions.
            if let Some(home) = std::env::var_os("USERPROFILE") {
                let pictures = PathBuf::from(&home).join("Pictures");
                let folder = if pictures.is_dir() {
                    pictures
                } else {
                    PathBuf::from(home)
                };
                let folder = HSTRING::from(folder.to_string_lossy().as_ref());
                if let Ok(item) =
                    SHCreateItemFromParsingName::<_, _, IShellItem>(&folder, None)
                {
                    let _ = dialog.SetFolder(&item);
                }
            }
            Ok::<(), windows::core::Error>(())
        })();
        drop(result);
        CoUninitialize();
    }
}

#[cfg(not(target_os = "windows"))]
pub fn prewarm_file_dialog() {}

static DIALOG_PREWARM: std::sync::Once = std::sync::Once::new();

/// Prewarm once and block later callers until the one-time shell setup is done.
pub fn ensure_file_dialog_prewarmed() {
    DIALOG_PREWARM.call_once(prewarm_file_dialog);
}

/// Open the native media picker without blocking a runtime worker and without
/// parenting it to the custom-decorated app window. The plugin's JavaScript
/// `open` command uses a blocking picker and always sets the parent window.
#[tauri::command]
pub async fn pick_media_file(
    app: tauri::AppHandle,
    extensions: Vec<String>,
    label: Option<String>,
) -> Vec<String> {
    let _ = tauri::async_runtime::spawn_blocking(ensure_file_dialog_prewarmed).await;
    let (tx, rx) = oneshot::channel();
    let label = label.unwrap_or_else(|| "Media".to_string());
    let extensions: Vec<&str> = extensions.iter().map(String::as_str).collect();
    app.dialog()
        .file()
        .add_filter(label, &extensions)
        .pick_files(move |paths| {
            let selected = paths
                .unwrap_or_default()
                .into_iter()
                .filter_map(|p| p.into_path().ok())
                .map(|p| p.to_string_lossy().to_string())
                .collect::<Vec<_>>();
            let _ = tx.send(selected);
        });
    rx.await.unwrap_or_default()
}

#[tauri::command]
pub async fn batch_stat(paths: Vec<String>) -> Result<Vec<BatchStatItem>, String> {
    const CHUNK_SIZE: usize = 8;
    let handles: Vec<_> = paths
        .chunks(CHUNK_SIZE)
        .map(|chunk| {
            let chunk = chunk.to_vec();
            tauri::async_runtime::spawn_blocking(move || {
                chunk
                    .into_iter()
                    .map(|p| {
                        let meta = fs::metadata(&p).ok();
                        BatchStatItem {
                            path: p,
                            size: meta.as_ref().map(|m| m.len()).unwrap_or(0),
                            mtime_ms: meta
                                .as_ref()
                                .and_then(|m| m.modified().ok())
                                .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                                .map(|d| d.as_secs_f64() * 1000.0)
                                .unwrap_or(0.0),
                            birthtime_ms: meta
                                .as_ref()
                                .and_then(|m| m.created().ok())
                                .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                                .map(|d| d.as_secs_f64() * 1000.0)
                                .unwrap_or(0.0),
                        }
                    })
                    .collect::<Vec<_>>()
            })
        })
        .collect();

    let results = futures::future::join_all(handles).await;
    let mut items = Vec::with_capacity(paths.len());
    for r in results {
        items.extend(r.map_err(|e| format!("Thread join error: {e}"))?);
    }
    Ok(items)
}

fn delete_or_trash_target(path: &str) -> Result<PathBuf, String> {
    let raw = PathBuf::from(path);
    let meta = fs::symlink_metadata(&raw).map_err(|e| {
        if e.kind() == std::io::ErrorKind::NotFound {
            "File does not exist".to_string()
        } else {
            format!("Failed to inspect file: {e}")
        }
    })?;
    if meta.file_type().is_symlink() {
        Ok(raw)
    } else {
        canonicalize_path(path)
    }
}

#[tauri::command]
pub async fn delete_file(path: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || -> Result<(), String> {
        let p = delete_or_trash_target(&path)?;
        std::fs::remove_file(&p).map_err(|e| format!("Failed to delete file: {e}"))
    })
    .await
    .map_err(|e| format!("Thread join error: {e}"))?
}

#[tauri::command]
pub async fn rename_file(old_path: String, new_path: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || -> Result<(), String> {
        let old = canonicalize_path(&old_path)?;
        let dest = PathBuf::from(&new_path);
        if dest.exists() {
            return Err("Destination already exists".into());
        }
        match std::fs::rename(&old, &dest) {
            Ok(()) => Ok(()),
            Err(e) if e.raw_os_error() == Some(17) => {
                // Cross-device fallback
                std::fs::copy(&old, &dest)
                    .map_err(|ce| format!("Failed to copy across devices: {ce}"))?;
                std::fs::remove_file(&old)
                    .map_err(|de| format!("Copied but failed to remove original: {de}"))?;
                Ok(())
            }
            Err(e) => Err(format!("Failed to rename file: {e}")),
        }
    })
    .await
    .map_err(|e| format!("Thread join error: {e}"))?
}

#[tauri::command]
pub async fn copy_file(source: String, destination: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || -> Result<(), String> {
        let src = canonicalize_path(&source)?;
        std::fs::copy(&src, &destination)
            .map(|_| ())
            .map_err(|e| format!("Failed to copy file: {e}"))
    })
    .await
    .map_err(|e| format!("Thread join error: {e}"))?
}

/// Build a collision-free destination in `output_dir`, keeping the source name.
fn unique_destination(source: &Path, output_dir: &Path) -> Result<PathBuf, String> {
    if !output_dir.exists() {
        fs::create_dir_all(output_dir)
            .map_err(|e| format!("Failed to create output folder: {e}"))?;
    }
    let stem = source
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("file")
        .to_string();
    let ext = source
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_string();
    let dest_name = if ext.is_empty() {
        stem
    } else {
        format!("{stem}.{ext}")
    };
    unique_path(output_dir.join(dest_name))
}

#[tauri::command]
pub async fn copy_file_unique(source: String, output_dir: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || -> Result<String, String> {
        let src = canonicalize_path(&source)?;
        let dest = unique_destination(&src, Path::new(&output_dir))?;
        std::fs::copy(&src, &dest)
            .map(|_| dest.to_string_lossy().to_string())
            .map_err(|e| format!("Failed to copy file: {e}"))
    })
    .await
    .map_err(|e| format!("Thread join error: {e}"))?
}

/// Move a file without losing timestamps or ACLs when the platform supports it.
/// `rename` handles same-volume moves; on Windows `MoveFileExW` with
/// `MOVEFILE_COPY_ALLOWED` performs a metadata-preserving copy across volumes.
/// Only when both fail do we fall back to a plain copy-and-delete.
fn move_file_preserving_metadata(source: &Path, destination: &Path) -> Result<(), String> {
    let rename_error = match std::fs::rename(source, destination) {
        Ok(()) => return Ok(()),
        Err(error) => error,
    };

    #[cfg(target_os = "windows")]
    {
        if move_file_ex(source, destination).is_ok() {
            return Ok(());
        }
    }

    std::fs::copy(source, destination)
        .map_err(|e| format!("Failed to move file ({rename_error}); copy failed: {e}"))?;
    std::fs::remove_file(source)
        .map_err(|e| format!("Copied but failed to remove original: {e}"))?;
    Ok(())
}

#[cfg(target_os = "windows")]
fn move_file_ex(source: &Path, destination: &Path) -> Result<(), String> {
    use windows::core::PCWSTR;
    use windows::Win32::Storage::FileSystem::{
        MoveFileExW, MOVEFILE_COPY_ALLOWED, MOVEFILE_WRITE_THROUGH,
    };

    fn wide(path: &Path) -> Vec<u16> {
        OsStr::new(path.as_os_str())
            .encode_wide()
            .chain(std::iter::once(0))
            .collect()
    }

    let source = wide(source);
    let destination = wide(destination);
    unsafe {
        MoveFileExW(
            PCWSTR::from_raw(source.as_ptr()),
            PCWSTR::from_raw(destination.as_ptr()),
            MOVEFILE_COPY_ALLOWED | MOVEFILE_WRITE_THROUGH,
        )
        .map_err(|e| e.to_string())
    }
}

#[tauri::command]
pub async fn move_file(source: String, destination: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || -> Result<(), String> {
        let src = canonicalize_path(&source)?;
        let dest = PathBuf::from(&destination);
        if dest.exists() {
            return Err("Destination already exists".into());
        }
        move_file_preserving_metadata(&src, &dest)
    })
    .await
    .map_err(|e| format!("Thread join error: {e}"))?
}

#[tauri::command]
pub async fn move_file_unique(source: String, output_dir: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || -> Result<String, String> {
        let src = canonicalize_path(&source)?;
        let dest = unique_destination(&src, Path::new(&output_dir))?;
        move_file_preserving_metadata(&src, &dest)?;
        Ok(dest.to_string_lossy().to_string())
    })
    .await
    .map_err(|e| format!("Thread join error: {e}"))?
}

#[tauri::command]
pub async fn trash_file(path: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || -> Result<(), String> {
        let p = delete_or_trash_target(&path)?;
        trash_file_inner(&p)
    })
    .await
    .map_err(|e| format!("Thread join error: {e}"))?
}

/// `SHFileOperationW` rejects extended-length (`\\?\`) paths, while
/// `std::fs::canonicalize` always returns them on Windows. Strip the verbatim
/// prefix so the shell API receives a normal drive or UNC path.
#[cfg(target_os = "windows")]
fn strip_verbatim_prefix(path: &Path) -> PathBuf {
    let text = path.to_string_lossy();
    if let Some(rest) = text.strip_prefix(r"\\?\UNC\") {
        PathBuf::from(format!(r"\\{rest}"))
    } else if let Some(rest) = text.strip_prefix(r"\\?\") {
        PathBuf::from(rest)
    } else {
        path.to_path_buf()
    }
}

#[cfg(target_os = "windows")]
fn trash_file_inner(p: &std::path::Path) -> Result<(), String> {
    use windows::Win32::Foundation::HWND;
    use windows::Win32::UI::Shell::{
        SHFileOperationW, FOF_ALLOWUNDO, FOF_WANTNUKEWARNING, FO_DELETE, SHFILEOPSTRUCTW,
    };

    let shell_path = strip_verbatim_prefix(p);
    let wide: Vec<u16> = OsStr::new(shell_path.as_os_str())
        .encode_wide()
        .chain(std::iter::once(0))
        .chain(std::iter::once(0))
        .collect();

    let mut op = SHFILEOPSTRUCTW {
        hwnd: HWND::default(),
        wFunc: FO_DELETE,
        pFrom: windows::core::PCWSTR::from_raw(wide.as_ptr()),
        pTo: windows::core::PCWSTR::null(),
        // Warn before a file that cannot be recycled is destroyed instead.
        fFlags: (FOF_ALLOWUNDO.0 | FOF_WANTNUKEWARNING.0) as u16,
        fAnyOperationsAborted: false.into(),
        hNameMappings: std::ptr::null_mut(),
        lpszProgressTitle: windows::core::PCWSTR::null(),
    };

    let result = unsafe { SHFileOperationW(&mut op) };
    if result == 0 && op.fAnyOperationsAborted.as_bool() {
        Err("The file was not deleted".into())
    } else if result == 0 {
        Ok(())
    } else {
        Err(format!("Failed to move to trash: error code {result}"))
    }
}

#[cfg(not(target_os = "windows"))]
fn trash_file_inner(_p: &std::path::Path) -> Result<(), String> {
    Err("Trash is not supported on this platform".into())
}

#[tauri::command]
pub fn show_in_explorer(path: String) -> Result<(), String> {
    let p = canonicalize_path(&path)?;
    #[cfg(target_os = "windows")]
    {
        let path_str = strip_verbatim_prefix(&p).to_string_lossy().to_string();
        std::process::Command::new("explorer")
            .args(["/select,", &path_str])
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    #[cfg(target_os = "macos")]
    {
        let path_str = p.to_string_lossy().to_string();
        std::process::Command::new("open")
            .args(["-R", &path_str])
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    #[cfg(target_os = "linux")]
    {
        std::process::Command::new("xdg-open")
            .arg(p.parent().unwrap_or(&p))
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
pub fn open_directory(path: String) -> Result<(), String> {
    let p = canonicalize_path(&path)?;
    let dir = if p.is_dir() {
        p
    } else {
        p.parent().unwrap_or(&p).to_path_buf()
    };
    #[cfg(target_os = "windows")]
    {
        std::process::Command::new("explorer")
            .arg(strip_verbatim_prefix(&dir))
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg(dir)
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    #[cfg(target_os = "linux")]
    {
        std::process::Command::new("xdg-open")
            .arg(dir)
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
pub fn set_file_modified_time(path: String, timestamp_ms: u64) -> Result<(), String> {
    let modified = std::time::UNIX_EPOCH
        .checked_add(std::time::Duration::from_millis(timestamp_ms))
        .ok_or_else(|| "Invalid timestamp".to_string())?;
    let file = fs::OpenOptions::new()
        .write(true)
        .open(&path)
        .map_err(|e| format!("Failed to open file for timestamp update: {e}"))?;
    file.set_times(fs::FileTimes::new().set_modified(modified))
        .map_err(|e| format!("Failed to set file timestamp: {e}"))
}

#[tauri::command]
pub fn cleanup_temp_folder() {
    crate::util::cleanup_vyu_temp();
}

/// Extend the filesystem and asset-protocol scopes for a user-opened path.
/// Dialog and drag-drop already add their selections; this covers stored,
/// recent, CLI, and other paths that do not pass through those APIs.
/// Returns `true` when `path` is a directory (granted recursively) and `false` for a single file.
#[tauri::command]
pub async fn allow_media_path(app: tauri::AppHandle, path: String) -> Result<bool, String> {
    // Canonicalizing a UNC path can block for seconds when the share is slow,
    // so keep scope extension off the UI thread.
    tauri::async_runtime::spawn_blocking(move || -> Result<bool, String> {
        let canonical = canonicalize_path(&path)?;
        let fs_scope = app.fs_scope();
        let asset_scope = app.asset_protocol_scope();
        if canonical.is_dir() {
            fs_scope
                .allow_directory(&canonical, true)
                .map_err(|e| e.to_string())?;
            asset_scope
                .allow_directory(&canonical, true)
                .map_err(|e| e.to_string())?;
            Ok(true)
        } else {
            fs_scope
                .allow_file(&canonical)
                .map_err(|e| e.to_string())?;
            asset_scope
                .allow_file(&canonical)
                .map_err(|e| e.to_string())?;
            Ok(false)
        }
    })
    .await
    .map_err(|e| format!("Thread join error: {e}"))?
}

fn allowed_output_extension(path: &Path) -> bool {
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    matches!(
        ext.as_str(),
        "png" | "jpg" | "jpeg" | "webp" | "txt" | "json" | "m3u" | "m3u8" | "pls"
    )
}

/// Write bytes to a temporary file next to the target, then replace it atomically.
#[tauri::command]
pub async fn write_file_atomic(path: String, data_base64: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || write_file_atomic_sync(path, data_base64))
        .await
        .map_err(|e| format!("Thread join error: {e}"))?
}

fn write_file_atomic_sync(path: String, data_base64: String) -> Result<(), String> {
    let target = PathBuf::from(&path);
    if !allowed_output_extension(&target) {
        return Err("Unsupported output format".into());
    }
    let parent = target
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .ok_or_else(|| "Output path has no parent directory".to_string())?;
    if !parent.is_dir() {
        return Err("Output directory does not exist".into());
    }

    let bytes = base64::engine::general_purpose::STANDARD
        .decode(data_base64.as_bytes())
        .map_err(|e| format!("Failed to decode output data: {e}"))?;
    write_bytes_atomic(&target, &bytes)
}

fn write_bytes_atomic(target: &Path, bytes: &[u8]) -> Result<(), String> {
    let parent = target
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .ok_or_else(|| "Output path has no parent directory".to_string())?;
    if !parent.is_dir() {
        return Err("Output directory does not exist".into());
    }
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let temp = parent.join(format!(
        ".vyu-write-{}-{nanos}.tmp",
        hash_path_xxh3(target.to_string_lossy().as_ref())
    ));

    fs::write(&temp, bytes).map_err(|e| {
        let _ = fs::remove_file(&temp);
        format!("Failed to write output: {e}")
    })?;
    if let Err(e) = fs::rename(&temp, target) {
        let _ = fs::remove_file(&temp);
        return Err(format!("Failed to replace output: {e}"));
    }
    Ok(())
}

/// Write PDF bytes back to an existing PDF file, replacing it atomically.
#[tauri::command]
pub async fn write_pdf_atomic(path: String, data_base64: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let target = PathBuf::from(&path);
        let is_pdf = target
            .extension()
            .and_then(|e| e.to_str())
            .map(|ext| ext.eq_ignore_ascii_case("pdf"))
            .unwrap_or(false);
        if !is_pdf || !target.is_file() {
            return Err("Not an existing PDF file".into());
        }
        let bytes = base64::engine::general_purpose::STANDARD
            .decode(data_base64.as_bytes())
            .map_err(|e| format!("Failed to decode PDF data: {e}"))?;
        write_bytes_atomic(&target, &bytes)
    })
    .await
    .map_err(|e| format!("Thread join error: {e}"))?
}

/// Write pasted clipboard bytes to a unique file inside the app temp directory.
#[tauri::command]
pub async fn write_temp_file(data_base64: String, ext: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || write_temp_file_sync(data_base64, ext))
        .await
        .map_err(|e| format!("Thread join error: {e}"))?
}

const MAX_TEMP_FILE_BYTES: u64 = 64 * 1024 * 1024;
const MAX_TEMP_FILE_BASE64_BYTES: u64 = (MAX_TEMP_FILE_BYTES / 3 + 1) * 4;
static TEMP_FILE_COUNTER: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);

fn allowed_temp_extension(ext: &str) -> bool {
    IMAGE_EXTS_RUST.contains(&ext)
        || VIDEO_EXTS_RUST.contains(&ext)
        || AUDIO_EXTS_RUST.contains(&ext)
}

fn write_temp_file_sync(data_base64: String, ext: String) -> Result<String, String> {
    if data_base64.len() as u64 > MAX_TEMP_FILE_BASE64_BYTES {
        return Err("Clipboard file exceeds the maximum allowed size".into());
    }
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(data_base64.as_bytes())
        .map_err(|e| format!("Failed to decode clipboard data: {e}"))?;
    if bytes.len() as u64 > MAX_TEMP_FILE_BYTES {
        return Err("Clipboard file exceeds the maximum allowed size".into());
    }
    let clean_ext: String = ext
        .chars()
        .filter(|c| c.is_ascii_alphanumeric())
        .take(8)
        .collect::<String>()
        .to_ascii_lowercase();
    let ext = if clean_ext.is_empty() {
        "png".to_string()
    } else {
        clean_ext
    };
    if !allowed_temp_extension(&ext) {
        return Err("Unsupported clipboard media format".into());
    }
    let dir = std::env::temp_dir().join("Vyu-temp");
    fs::create_dir_all(&dir).map_err(|e| format!("Failed to create temp directory: {e}"))?;
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let counter = TEMP_FILE_COUNTER.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    let name = format!(
        "vyu-paste-{}-{counter}.{}",
        hash_path_xxh3(&format!("{nanos}:{counter}:{ext}")),
        ext
    );
    let path = dir.join(name);
    fs::write(&path, &bytes).map_err(|e| format!("Failed to save pasted file: {e}"))?;
    Ok(path.to_string_lossy().to_string())
}

#[tauri::command]
pub async fn get_files_total_size(paths: Vec<String>) -> Result<u64, String> {
    const CHUNK_SIZE: usize = 8;
    let handles: Vec<_> = paths
        .chunks(CHUNK_SIZE)
        .map(|chunk| {
            let chunk = chunk.to_vec();
            tauri::async_runtime::spawn_blocking(move || {
                let mut total: u64 = 0;
                for p in &chunk {
                    if let Ok(meta) = fs::metadata(p) {
                        total = total.saturating_add(meta.len());
                    }
                }
                total
            })
        })
        .collect();

    let results = futures::future::join_all(handles).await;
    let mut total: u64 = 0;
    for r in results {
        total = total.saturating_add(r.map_err(|e| format!("Thread join error: {e}"))?);
    }
    Ok(total)
}

#[cfg(test)]
mod tests {
    use super::{allowed_output_extension, allowed_temp_extension};
    use std::path::Path;

    #[test]
    fn pasted_files_keep_media_extensions_only() {
        for ext in ["png", "jpg", "webp", "mp4", "mkv", "mp3", "flac"] {
            assert!(allowed_temp_extension(ext), "{ext} should be allowed");
        }
        for ext in ["svg", "exe", "bat", "cmd", "ps1", "scr", "lnk", ""] {
            assert!(!allowed_temp_extension(ext), "{ext} should be rejected");
        }
    }

    #[cfg(target_os = "windows")]
    #[test]
    fn verbatim_paths_are_stripped_for_shell_operations() {
        use super::strip_verbatim_prefix;
        use std::path::PathBuf;

        assert_eq!(
            strip_verbatim_prefix(Path::new(r"\\?\C:\Media\clip.mp4")),
            PathBuf::from(r"C:\Media\clip.mp4")
        );
        assert_eq!(
            strip_verbatim_prefix(Path::new(r"\\?\UNC\server\share\clip.mp4")),
            PathBuf::from(r"\\server\share\clip.mp4")
        );
        assert_eq!(
            strip_verbatim_prefix(Path::new(r"C:\Media\clip.mp4")),
            PathBuf::from(r"C:\Media\clip.mp4")
        );
    }

    #[test]
    fn playlist_extensions_are_allowed_outputs() {
        for name in ["mix.m3u", "mix.M3U8", "mix.pls"] {
            assert!(
                allowed_output_extension(Path::new(name)),
                "{name} should be an allowed output"
            );
        }
    }

    #[test]
    fn executable_extensions_are_rejected() {
        assert!(!allowed_output_extension(Path::new("mix.exe")));
        assert!(!allowed_output_extension(Path::new("mix")));
    }
}
