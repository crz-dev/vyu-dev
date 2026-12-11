use std::collections::HashMap;
use std::fs::{self, File};
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, AtomicUsize, Ordering};
use std::sync::Mutex;
use std::time::UNIX_EPOCH;

use serde::Serialize;
use xxhash_rust::xxh3::Xxh3;

use crate::types::MediaKind;
use crate::util::{ffmpeg_command, ffprobe_command, open_image_auto};

/// Identifies the most recent library scan. Each scan remembers the value it
/// started with and stops once a newer scan starts or the frontend cancels it.
static SCAN_TOKEN: AtomicU64 = AtomicU64::new(0);

fn begin_scan() -> u64 {
    SCAN_TOKEN.fetch_add(1, Ordering::Relaxed) + 1
}

fn scan_cancelled(token: u64) -> bool {
    SCAN_TOKEN.load(Ordering::Relaxed) != token
}

#[tauri::command]
pub fn cancel_library_scan() {
    SCAN_TOKEN.fetch_add(1, Ordering::Relaxed);
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FolderFileInfo {
    pub path: String,
    pub name: String,
    pub size: u64,
    pub modified_ms: u64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FolderHealthIssue {
    pub path: String,
    pub name: String,
    pub size: u64,
    pub kind: String,
    pub reason: String,
    pub fixable: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FolderHealthReport {
    pub scanned: u64,
    pub healthy: u64,
    pub total_size: u64,
    pub issues: Vec<FolderHealthIssue>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DuplicateGroup {
    pub size: u64,
    pub hash: String,
    pub files: Vec<FolderFileInfo>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DuplicateReport {
    pub scanned: u64,
    pub total_size: u64,
    pub wasted: u64,
    pub groups: Vec<DuplicateGroup>,
}

fn media_kind(path: &Path) -> Option<MediaKind> {
    let ext = path.extension()?.to_str()?.to_ascii_lowercase();
    let kind = MediaKind::from_ext(&ext);
    if kind.is_image || kind.is_video || kind.is_audio || kind.is_document || kind.is_comic {
        Some(kind)
    } else {
        None
    }
}

fn kind_label(kind: &MediaKind) -> &'static str {
    if kind.is_image {
        "image"
    } else if kind.is_video {
        "video"
    } else if kind.is_audio {
        "audio"
    } else if kind.is_document {
        "document"
    } else if kind.is_comic {
        "comic"
    } else {
        "media"
    }
}

fn modified_ms(path: &Path) -> u64 {
    fs::metadata(path)
        .and_then(|meta| meta.modified())
        .ok()
        .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
        .map(|duration| duration.as_millis() as u64)
        .unwrap_or(0)
}

fn file_info(path: &Path) -> FolderFileInfo {
    let name = path
        .file_name()
        .map(|value| value.to_string_lossy().into_owned())
        .unwrap_or_else(|| path.to_string_lossy().into_owned());
    FolderFileInfo {
        path: path.to_string_lossy().into_owned(),
        name,
        size: fs::metadata(path).map(|meta| meta.len()).unwrap_or(0),
        modified_ms: modified_ms(path),
    }
}

fn collect_media_files(folder: &str) -> Result<Vec<(PathBuf, MediaKind, FolderFileInfo)>, String> {
    let entries = fs::read_dir(folder).map_err(|e| format!("Failed to read folder: {e}"))?;
    let mut files = Vec::new();
    for entry in entries.flatten() {
        let path = entry.path();
        if !path.is_file() {
            continue;
        }
        let Some(kind) = media_kind(&path) else {
            continue;
        };
        files.push((path.clone(), kind, file_info(&path)));
    }
    files.sort_by(|a, b| {
        a.2.name
            .to_lowercase()
            .cmp(&b.2.name.to_lowercase())
            .then_with(|| a.2.path.cmp(&b.2.path))
    });
    Ok(files)
}

fn check_media(path: &Path, kind: &MediaKind) -> Result<(), String> {
    if kind.is_image && !kind.is_raw && !kind.is_ffmpeg_image {
        let image = open_image_auto(path).map_err(|e| e.to_string())?;
        if image.width() == 0 || image.height() == 0 {
            return Err("Image has no pixels".into());
        }
        return Ok(());
    }

    if kind.is_image || kind.is_video || kind.is_audio {
        let output = ffprobe_command()
            .args([
                "-v",
                "error",
                "-show_entries",
                "stream=codec_type",
                "-of",
                "csv=p=0",
                &path.to_string_lossy(),
            ])
            .output()
            .map_err(|e| format!("Failed to run ffprobe: {e}"))?;
        if !output.status.success() {
            let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
            return Err(if stderr.is_empty() {
                "ffprobe failed".into()
            } else {
                stderr
            });
        }
        if String::from_utf8_lossy(&output.stdout).trim().is_empty() {
            return Err("No media streams found".into());
        }

        let mut decode = ffmpeg_command();
        decode.args(["-v", "error"]);
        if kind.is_video {
            decode.args(["-i", &path.to_string_lossy(), "-map", "0:v:0"]);
            decode.args(["-frames:v", "1", "-f", "null", "-"]);
        } else {
            decode.args(["-t", "1", "-i", &path.to_string_lossy()]);
            decode.args(["-f", "null", "-"]);
        }
        let decoded = decode
            .output()
            .map_err(|e| format!("Failed to run ffmpeg: {e}"))?;
        if !decoded.status.success() {
            let stderr = String::from_utf8_lossy(&decoded.stderr).trim().to_string();
            return Err(if stderr.is_empty() {
                "Media decode failed".into()
            } else {
                stderr
            });
        }
        return Ok(());
    }

    if kind.is_document {
        lopdf::Document::load(path)
            .map(|_| ())
            .map_err(|e| format!("Failed to parse PDF: {e}"))?;
        return Ok(());
    }

    if kind.is_comic {
        let ext = path
            .extension()
            .and_then(|value| value.to_str())
            .unwrap_or("")
            .to_ascii_lowercase();
        if ext == "cbz" {
            let file = File::open(path).map_err(|e| format!("Failed to open archive: {e}"))?;
            zip::ZipArchive::new(file).map_err(|e| format!("Failed to read archive: {e}"))?;
        } else {
            rar_reader::Archive::open_path(path, rar_reader::Limits::default())
                .map_err(|e| format!("Failed to read archive: {e}"))?;
        }
        return Ok(());
    }

    Ok(())
}

fn content_hash(path: &Path) -> Result<String, String> {
    let mut file = File::open(path).map_err(|e| format!("Failed to open file: {e}"))?;
    let mut hasher = Xxh3::new();
    let mut buffer = vec![0u8; 1024 * 1024];
    loop {
        let read = file
            .read(&mut buffer)
            .map_err(|e| format!("Failed to read file: {e}"))?;
        if read == 0 {
            break;
        }
        hasher.update(&buffer[..read]);
    }
    Ok(format!("{:016x}", hasher.digest()))
}

fn duplicate_groups(files: &[FolderFileInfo]) -> Result<(Vec<DuplicateGroup>, u64), String> {
    let mut by_size: HashMap<u64, Vec<&FolderFileInfo>> = HashMap::new();
    for file in files {
        if file.size > 0 {
            by_size.entry(file.size).or_default().push(file);
        }
    }

    let mut groups = Vec::new();
    let mut wasted = 0u64;
    for (size, candidates) in by_size {
        if candidates.len() < 2 {
            continue;
        }
        let mut by_hash: HashMap<String, Vec<FolderFileInfo>> = HashMap::new();
        for file in candidates {
            let Ok(hash) = content_hash(Path::new(&file.path)) else {
                continue;
            };
            by_hash.entry(hash).or_default().push(file.clone());
        }
        for (hash, mut matches) in by_hash {
            if matches.len() < 2 {
                continue;
            }
            matches.sort_by(|a, b| {
                a.modified_ms
                    .cmp(&b.modified_ms)
                    .then_with(|| a.path.to_lowercase().cmp(&b.path.to_lowercase()))
            });
            wasted = wasted.saturating_add(size.saturating_mul(matches.len() as u64 - 1));
            groups.push(DuplicateGroup {
                size,
                hash,
                files: matches,
            });
        }
    }

    groups.sort_by(|a, b| {
        let a_waste = a.size.saturating_mul(a.files.len() as u64 - 1);
        let b_waste = b.size.saturating_mul(b.files.len() as u64 - 1);
        b_waste
            .cmp(&a_waste)
            .then_with(|| a.files[0].name.cmp(&b.files[0].name))
    });
    Ok((groups, wasted))
}

fn health_issue(
    path: &Path,
    kind: &MediaKind,
    info: &FolderFileInfo,
) -> Option<FolderHealthIssue> {
    if info.size == 0 {
        return Some(FolderHealthIssue {
            path: info.path.clone(),
            name: info.name.clone(),
            size: info.size,
            kind: kind_label(kind).into(),
            reason: "empty".into(),
            fixable: false,
        });
    }
    if check_media(path, kind).is_err() {
        return Some(FolderHealthIssue {
            path: info.path.clone(),
            name: info.name.clone(),
            size: info.size,
            kind: kind_label(kind).into(),
            reason: "corrupt".into(),
            fixable: !kind.is_comic,
        });
    }
    None
}

/// Check files with a small worker pool. Corrupt-file detection spends most of
/// its time inside per-file decoders (image/PDF/ffmpeg), so checking a handful
/// in parallel is much faster than a serial pass without flooding the machine.
fn check_files_parallel(
    files: &[(PathBuf, MediaKind, FolderFileInfo)],
    token: u64,
) -> Vec<FolderHealthIssue> {
    if files.is_empty() {
        return Vec::new();
    }
    let workers = std::thread::available_parallelism()
        .map(|value| value.get())
        .unwrap_or(4)
        .clamp(1, 6)
        .min(files.len());
    let next = AtomicUsize::new(0);
    let found: Mutex<Vec<(usize, FolderHealthIssue)>> = Mutex::new(Vec::new());

    std::thread::scope(|scope| {
        for _ in 0..workers {
            scope.spawn(|| loop {
                if scan_cancelled(token) {
                    break;
                }
                let index = next.fetch_add(1, Ordering::Relaxed);
                if index >= files.len() {
                    break;
                }
                let (path, kind, info) = &files[index];
                if let Some(issue) = health_issue(path, kind, info) {
                    if let Ok(mut issues) = found.lock() {
                        issues.push((index, issue));
                    }
                }
            });
        }
    });

    let mut issues = found.into_inner().unwrap_or_default();
    issues.sort_by_key(|(index, _)| *index);
    issues.into_iter().map(|(_, issue)| issue).collect()
}

fn health_scan_sync(folder: &str, token: u64) -> Result<Option<FolderHealthReport>, String> {
    let files = collect_media_files(folder)?;
    if scan_cancelled(token) {
        return Ok(None);
    }
    let total_size = files.iter().map(|(_, _, info)| info.size).sum();
    let issues = check_files_parallel(&files, token);
    if scan_cancelled(token) {
        return Ok(None);
    }
    let scanned = files.len() as u64;
    let healthy = scanned.saturating_sub(issues.len() as u64);

    Ok(Some(FolderHealthReport {
        scanned,
        healthy,
        total_size,
        issues,
    }))
}

fn duplicate_scan_sync(folder: &str) -> Result<DuplicateReport, String> {
    let files = collect_media_files(folder)?;
    let total_size = files.iter().map(|(_, _, info)| info.size).sum();
    let infos: Vec<FolderFileInfo> = files.into_iter().map(|(_, _, info)| info).collect();
    let (groups, wasted) = duplicate_groups(&infos)?;
    Ok(DuplicateReport {
        scanned: infos.len() as u64,
        total_size,
        wasted,
        groups,
    })
}

#[tauri::command]
pub async fn scan_folder_health(folder: String) -> Result<Option<FolderHealthReport>, String> {
    let token = begin_scan();
    tauri::async_runtime::spawn_blocking(move || health_scan_sync(&folder, token))
        .await
        .map_err(|e| format!("Thread join error: {e}"))?
}

#[tauri::command]
pub async fn scan_folder_duplicates(folder: String) -> Result<DuplicateReport, String> {
    tauri::async_runtime::spawn_blocking(move || duplicate_scan_sync(&folder))
        .await
        .map_err(|e| format!("Thread join error: {e}"))?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn groups_only_identical_content() {
        let dir = std::env::temp_dir().join(format!("vyu-library-tools-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("a.txt"), b"same").unwrap();
        fs::write(dir.join("b.txt"), b"same").unwrap();
        fs::write(dir.join("c.txt"), b"different").unwrap();

        let files = vec![
            file_info(&dir.join("a.txt")),
            file_info(&dir.join("b.txt")),
            file_info(&dir.join("c.txt")),
        ];
        let (groups, wasted) = duplicate_groups(&files).unwrap();
        assert_eq!(groups.len(), 1);
        assert_eq!(groups[0].files.len(), 2);
        assert_eq!(wasted, 4);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn health_scan_flags_empty_and_corrupt_media() {
        let dir = std::env::temp_dir().join(format!("vyu-library-health-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();

        let valid = dir.join("valid.png");
        image::RgbImage::from_pixel(2, 2, image::Rgb([20, 40, 60]))
            .save(&valid)
            .unwrap();
        fs::write(dir.join("empty.jpg"), b"").unwrap();
        fs::write(dir.join("broken.png"), b"not an image").unwrap();

        let report = health_scan_sync(dir.to_string_lossy().as_ref(), begin_scan())
            .unwrap()
            .unwrap();
        assert_eq!(report.scanned, 3);
        assert_eq!(report.healthy, 1);
        assert_eq!(report.issues.len(), 2);
        assert!(report
            .issues
            .iter()
            .any(|issue| issue.reason == "empty" && issue.name == "empty.jpg"));
        assert!(report
            .issues
            .iter()
            .any(|issue| issue.reason == "corrupt" && issue.name == "broken.png"));
        let _ = fs::remove_dir_all(&dir);
    }
}
