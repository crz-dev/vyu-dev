use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Mutex, OnceLock};
use tauri::Manager;

use crate::commands::raw_image::{decode_raw_to_jpeg, is_raw_path};
use crate::constants::{
    BROWSER_UNSUPPORTED_IMAGE_EXTS_RUST, FFMPEG_IMAGE_EXTS_RUST,
    PLAYBACK_TRANSCODE_AUDIO_EXTS_RUST, PLAYBACK_TRANSCODE_VIDEO_EXTS_RUST,
    REMUX_VIDEO_EXTS_RUST,
};
use crate::util::{
    check_cache, ffmpeg_command, flatten_alpha_over_black, hash_path_xxh3, linear_light_filter,
    open_image_auto,
};
use crate::types::ThumbState;

const DISPLAY_CACHE_MAX: u64 = 2 * 1024 * 1024 * 1024;
const EVICTION_MARGIN: u64 = 50 * 1024 * 1024;
static DISPLAY_CACHE_USED: AtomicU64 = AtomicU64::new(u64::MAX);
static DISPLAY_CACHE_EVICTING: AtomicBool = AtomicBool::new(false);
static PREPARE_TEMP_COUNTER: AtomicU64 = AtomicU64::new(0);
static PINNED_DISPLAY_FILES: OnceLock<Mutex<HashSet<PathBuf>>> = OnceLock::new();

struct EvictionGuard(&'static AtomicBool);
impl Drop for EvictionGuard {
    fn drop(&mut self) {
        self.0.store(false, Ordering::Release);
    }
}

fn pinned_display_files() -> &'static Mutex<HashSet<PathBuf>> {
    PINNED_DISPLAY_FILES.get_or_init(|| Mutex::new(HashSet::new()))
}

fn is_display_file_pinned(path: &Path) -> bool {
    pinned_display_files()
        .lock()
        .map(|files| files.contains(path))
        .unwrap_or(false)
}

pub(crate) fn pin_display_cache_file(path: &Path) {
    if let Ok(mut files) = pinned_display_files().lock() {
        files.insert(path.to_path_buf());
    }
}

pub(crate) fn unpin_display_cache_file(path: &Path) {
    unpin_display_cache_files(&[path.to_path_buf()]);
}

pub(crate) fn unpin_display_cache_files(paths: &[PathBuf]) {
    if paths.is_empty() {
        return;
    }
    if let Ok(mut files) = pinned_display_files().lock() {
        for path in paths {
            files.remove(path);
        }
    }
    let Some(parent) = paths.first().and_then(|path| path.parent()) else {
        return;
    };
    let size = compute_display_cache_size(parent);
    DISPLAY_CACHE_USED.store(size, Ordering::Relaxed);
    if size > DISPLAY_CACHE_MAX {
        try_evict_display_cache(parent);
    }
}

pub(crate) fn cover_art_cache_dir(app: &tauri::AppHandle) -> PathBuf {
    let dir = app
        .path()
        .app_cache_dir()
        .unwrap_or_else(|_| std::env::temp_dir())
        .join("cover_art");
    let _ = fs::create_dir_all(&dir);
    dir
}

pub(crate) fn display_cache_dir(app: &tauri::AppHandle) -> PathBuf {
    let dir = app
        .path()
        .app_cache_dir()
        .unwrap_or_else(|_| std::env::temp_dir())
        .join("displays");
    let _ = fs::create_dir_all(&dir);
    dir
}

pub(crate) fn clear_display_caches(app: &tauri::AppHandle) -> u64 {
    let mut freed = 0u64;
    let display_dir = display_cache_dir(app);
    for dir in [display_dir.clone(), cover_art_cache_dir(app)] {
        let Ok(entries) = fs::read_dir(dir) else {
            continue;
        };
        for entry in entries.flatten() {
            let path = entry.path();
            if path.is_file() {
                if path.parent() == Some(display_dir.as_path())
                    && is_display_file_pinned(&path)
                {
                    continue;
                }
                freed += entry.metadata().map(|m| m.len()).unwrap_or(0);
                let _ = fs::remove_file(&path);
            }
        }
    }
    DISPLAY_CACHE_USED.store(compute_display_cache_size(&display_dir), Ordering::Relaxed);
    freed
}

pub(crate) fn record_display_cache_write(written_bytes: u64, cache_dir: &Path) {
    let current = DISPLAY_CACHE_USED.load(Ordering::Acquire);
    let new_val = if current == u64::MAX {
        let actual = compute_display_cache_size(cache_dir);
        let _ = DISPLAY_CACHE_USED.compare_exchange(
            u64::MAX,
            actual,
            Ordering::AcqRel,
            Ordering::Acquire,
        );
        actual
    } else {
        DISPLAY_CACHE_USED
            .fetch_add(written_bytes, Ordering::AcqRel)
            .saturating_add(written_bytes)
    };
    if new_val > DISPLAY_CACHE_MAX + EVICTION_MARGIN
        && DISPLAY_CACHE_EVICTING
            .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
            .is_ok()
    {
        let guard = EvictionGuard(&DISPLAY_CACHE_EVICTING);
        let dir = cache_dir.to_path_buf();
        let _ = std::thread::Builder::new().spawn(move || {
            let _guard = guard;
            let actual = compute_display_cache_size(&dir);
            DISPLAY_CACHE_USED.store(actual, Ordering::SeqCst);
            if actual > DISPLAY_CACHE_MAX {
                try_evict_display_cache(&dir);
            }
        });
    }
}

/// Move a finished FFmpeg rendition into the shared cache. Writing to a unique
/// temp file first keeps concurrent preparations from corrupting each other and
/// keeps partial outputs out of `check_cache`.
fn commit_prepared_file(temp: &Path, cached: &Path, cache_dir: &Path) -> Result<(), String> {
    if let Err(e) = fs::rename(temp, cached) {
        let _ = fs::remove_file(temp);
        // A concurrent preparation may have committed the same cache entry
        // first (Windows rename fails when the target already exists).
        if cached.exists() {
            return Ok(());
        }
        return Err(format!(
            "Failed to move prepared media into the display cache: {e}"
        ));
    }
    if let Ok(meta) = fs::metadata(cached) {
        record_display_cache_write(meta.len(), cache_dir);
    }
    Ok(())
}

fn is_display_cache_entry(path: &Path) -> bool {
    matches!(
        path.extension().and_then(|e| e.to_str()).unwrap_or_default(),
        "jpg" | "mp4" | "webm" | "m4a" | "png" | "vtt" | "ass" | "json"
    )
}

fn compute_display_cache_size(cache_dir: &Path) -> u64 {
    let Ok(entries) = fs::read_dir(cache_dir) else {
        return 0;
    };
    let mut total: u64 = 0;
    for entry in entries.flatten() {
        if is_display_cache_entry(&entry.path()) {
            total += entry.metadata().map(|m| m.len()).unwrap_or(0);
        }
    }
    total
}

fn try_evict_display_cache(cache_dir: &Path) {
    let Ok(entries) = fs::read_dir(cache_dir) else {
        return;
    };
    let mut cached_entries: Vec<(PathBuf, std::time::SystemTime)> = Vec::new();
    let mut total: u64 = 0;
    let pinned = pinned_display_files()
        .lock()
        .map(|files| files.clone())
        .unwrap_or_default();
    for entry in entries.flatten() {
        let p = entry.path();
        if is_display_cache_entry(&p) {
            if let Ok(meta) = entry.metadata() {
                total += meta.len();
                if !pinned.contains(&p) {
                    if let Ok(mtime) = meta.modified() {
                        cached_entries.push((p, mtime));
                    }
                }
            }
        }
    }
    if total <= DISPLAY_CACHE_MAX {
        DISPLAY_CACHE_USED.store(total, Ordering::Relaxed);
        return;
    }
    cached_entries.sort_by(|a, b| a.1.cmp(&b.1));
    let mut freed: u64 = 0;
    let target = total - DISPLAY_CACHE_MAX;
    for (path, _) in &cached_entries {
        if freed >= target {
            break;
        }
        if let Ok(meta) = path.metadata() {
            freed += meta.len();
        }
        let _ = fs::remove_file(path);
    }
    DISPLAY_CACHE_USED.store(total.saturating_sub(freed), Ordering::Relaxed);
}

/// Decode unsupported image
#[tauri::command]
pub async fn prepare_display_image(
    app: tauri::AppHandle,
    state: tauri::State<'_, ThumbState>,
    path: String,
) -> Result<Option<String>, String> {
    let ext = path.rsplit('.').next().unwrap_or("").to_lowercase();

    if !BROWSER_UNSUPPORTED_IMAGE_EXTS_RUST.contains(&ext.as_str()) {
        return Ok(None);
    }

    let display_dir = display_cache_dir(&app);

    let input_path = Path::new(&path);
    if let Some(cached) = check_cache(input_path, &display_dir, "jpg") {
        return Ok(Some(cached.to_string_lossy().to_string()));
    }

    let hash = hash_path_xxh3(&path);
    let cached_jpg = display_dir.join(format!("{hash}.jpg"));
    // Write to a unique temp file and rename into place so a concurrent request
    // never observes a partially written JPEG.
    let temp_jpg = display_dir.join(format!(
        "{hash}.tmp-{}",
        PREPARE_TEMP_COUNTER.fetch_add(1, Ordering::Relaxed)
    ));

    let path_clone = path.clone();
    let cached_clone = cached_jpg.clone();
    let temp_clone = temp_jpg.clone();
    let ext_clone = ext.clone();
    let is_ffmpeg = FFMPEG_IMAGE_EXTS_RUST.contains(&ext.as_str());

    let _permit = state
        .image_sem
        .acquire()
        .await
        .map_err(|e| format!("Semaphore error: {e}"))?;

    tauri::async_runtime::spawn_blocking(move || {
        if is_raw_path(Path::new(&path_clone)) {
            let jpeg = decode_raw_to_jpeg(Path::new(&path_clone))
                .map_err(|e| format!("Failed to decode {ext_clone} for display: {e}"))?;
            fs::write(&temp_clone, &jpeg).map_err(|e| {
                let _ = fs::remove_file(&temp_clone);
                format!("Failed to write display cache: {e}")
            })?;
            commit_prepared_file(&temp_clone, &cached_clone, &display_dir)?;
            Ok(Some(cached_clone.to_string_lossy().to_string()))
        } else if is_ffmpeg {
            let temp_str = temp_clone.to_string_lossy();
            let out = crate::util::run_ffmpeg(
                &[
                    "-y",
                    "-hide_banner",
                    "-loglevel",
                    "error",
                    "-i",
                    &path_clone,
                    "-frames:v",
                    "1",
                    "-vf",
                    linear_light_filter(&path_clone).unwrap_or("null"),
                    "-c:v",
                    "mjpeg",
                    "-q:v",
                    "4",
                    "-f",
                    "image2",
                    &temp_str,
                ],
                &temp_clone,
                std::time::Duration::from_secs(60),
            )
            .map_err(|e| format!("Failed to run ffmpeg for {} display: {e}", ext_clone))?;

            if out.is_none() {
                let _ = fs::remove_file(&temp_clone);
                return Err(format!(
                    "ffmpeg failed to convert {} for display",
                    ext_clone
                ));
            }
            commit_prepared_file(&temp_clone, &cached_clone, &display_dir)?;
            Ok(Some(cached_clone.to_string_lossy().to_string()))
        } else {
            let img = open_image_auto(Path::new(&path_clone))
                .map_err(|e| format!("Failed to decode {} for display: {e}", ext_clone))?;
            let flattened = flatten_alpha_over_black(&img);
            let source = flattened.as_ref().unwrap_or(&img);
            let rgb = source.to_rgb8();

            let mut jpeg_bytes: Vec<u8> = Vec::new();
            let mut encoder =
                image::codecs::jpeg::JpegEncoder::new_with_quality(&mut jpeg_bytes, 85);
            encoder
                .encode(
                    rgb.as_raw().as_slice(),
                    rgb.width(),
                    rgb.height(),
                    image::ExtendedColorType::Rgb8,
                )
                .map_err(|e| format!("Failed to encode display JPEG: {e}"))?;

            fs::write(&temp_clone, &jpeg_bytes).map_err(|e| {
                let _ = fs::remove_file(&temp_clone);
                format!("Failed to write display cache: {e}")
            })?;

            commit_prepared_file(&temp_clone, &cached_clone, &display_dir)?;
            Ok(Some(cached_clone.to_string_lossy().to_string()))
        }
    })
    .await
    .map_err(|e| format!("Thread join error: {e}"))?
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum VideoPrepareMode {
    Remux,
    Transcode,
}

fn video_prepare_mode(ext: &str) -> Option<VideoPrepareMode> {
    if REMUX_VIDEO_EXTS_RUST.contains(&ext) {
        Some(VideoPrepareMode::Remux)
    } else if PLAYBACK_TRANSCODE_VIDEO_EXTS_RUST.contains(&ext) {
        Some(VideoPrepareMode::Transcode)
    } else {
        None
    }
}

/// Prepare a browser-playable video rendition. TS/M2TS/MTS are remuxed because
/// WebView2 cannot demux them; containers with unsupported codecs are
/// transcoded to H.264/AAC MP4.
#[tauri::command]
pub async fn prepare_video_display(
    app: tauri::AppHandle,
    state: tauri::State<'_, ThumbState>,
    path: String,
) -> Result<Option<String>, String> {
    let ext = path.rsplit('.').next().unwrap_or("").to_lowercase();

    let Some(mode) = video_prepare_mode(&ext) else {
        return Ok(None);
    };

    let display_dir = display_cache_dir(&app);

    let input_path = Path::new(&path);
    if let Some(cached) = check_cache(input_path, &display_dir, "mp4") {
        return Ok(Some(cached.to_string_lossy().to_string()));
    }

    let hash = hash_path_xxh3(&path);
    let cached_mp4 = display_dir.join(format!("{hash}.mp4"));

    let path_clone = path.clone();
    let cached_clone = cached_mp4.clone();

    let _permit = state
        .video_sem
        .acquire()
        .await
        .map_err(|e| format!("Semaphore error: {e}"))?;

    tauri::async_runtime::spawn_blocking(move || {
        let temp_path = display_dir.join(format!(
            "{hash}.tmp-{}",
            PREPARE_TEMP_COUNTER.fetch_add(1, Ordering::Relaxed)
        ));
        let mut command = ffmpeg_command();
        command.args([
            "-y",
            "-hide_banner",
            "-loglevel",
            "error",
            "-i",
            &path_clone,
        ]);

        match mode {
            VideoPrepareMode::Remux => {
                // AVCHD audio is usually AC-3, which WebView2 plays as silence.
                let audio = if matches!(ext.as_str(), "mts" | "m2ts") {
                    "aac"
                } else {
                    "copy"
                };
                command.args(["-c", "copy", "-c:a", audio, "-movflags", "+faststart"]);
            }
            VideoPrepareMode::Transcode => {
                command.args([
                    "-map",
                    "0:v:0",
                    "-map",
                    "0:a:0?",
                    "-c:v",
                    "libx264",
                    "-preset",
                    "veryfast",
                    "-crf",
                    "23",
                    "-pix_fmt",
                    "yuv420p",
                    "-vf",
                    "yadif=deint=interlaced,scale=trunc(iw/2)*2:trunc(ih/2)*2",
                    "-c:a",
                    "aac",
                    "-b:a",
                    "160k",
                    "-sn",
                    "-movflags",
                    "+faststart",
                ]);
            }
        }

        let status = command
            .args(["-f", "mp4"])
            .arg(&temp_path)
            .status()
            .map_err(|e| format!("Failed to run ffmpeg for video display: {e}"))?;

        if !status.success() {
            let _ = fs::remove_file(&temp_path);
            return Err(match mode {
                VideoPrepareMode::Remux => "ffmpeg remux failed".into(),
                VideoPrepareMode::Transcode => "ffmpeg transcode failed".into(),
            });
        }

        commit_prepared_file(&temp_path, &cached_clone, &display_dir)?;
        Ok(Some(cached_clone.to_string_lossy().to_string()))
    })
    .await
    .map_err(|e| format!("Thread join error: {e}"))?
}

/// Transcode audio WebView2 cannot decode (WMA, AIFF, APE...) to a cached AAC M4A rendition.
#[tauri::command]
pub async fn prepare_audio_display(
    app: tauri::AppHandle,
    state: tauri::State<'_, ThumbState>,
    path: String,
) -> Result<Option<String>, String> {
    let ext = path.rsplit('.').next().unwrap_or("").to_lowercase();

    if !PLAYBACK_TRANSCODE_AUDIO_EXTS_RUST.contains(&ext.as_str()) {
        return Ok(None);
    }

    let display_dir = display_cache_dir(&app);

    let input_path = Path::new(&path);
    if let Some(cached) = check_cache(input_path, &display_dir, "m4a") {
        return Ok(Some(cached.to_string_lossy().to_string()));
    }

    let hash = hash_path_xxh3(&path);
    let cached_m4a = display_dir.join(format!("{hash}.m4a"));

    let path_clone = path.clone();
    let cached_clone = cached_m4a.clone();

    let _permit = state
        .audio_sem
        .acquire()
        .await
        .map_err(|e| format!("Semaphore error: {e}"))?;

    tauri::async_runtime::spawn_blocking(move || {
        let temp_path = display_dir.join(format!(
            "{hash}.tmp-{}",
            PREPARE_TEMP_COUNTER.fetch_add(1, Ordering::Relaxed)
        ));
        let status = ffmpeg_command()
            .args([
                "-y",
                "-hide_banner",
                "-loglevel",
                "error",
                "-i",
                &path_clone,
                "-vn",
                // Some sources (TTA) carry no channel layout, which AAC needs.
                "-af",
                "aformat=channel_layouts=mono|stereo|5.1|7.1",
                "-c:a",
                "aac",
                "-b:a",
                "192k",
                "-movflags",
                "+faststart",
                "-f",
                "mp4",
                &temp_path.to_string_lossy(),
            ])
            .status()
            .map_err(|e| format!("Failed to run ffmpeg for audio display: {e}"))?;

        if !status.success() {
            let _ = fs::remove_file(&temp_path);
            return Err("ffmpeg audio transcode failed".into());
        }

        commit_prepared_file(&temp_path, &cached_clone, &display_dir)?;
        Ok(Some(cached_clone.to_string_lossy().to_string()))
    })
    .await
    .map_err(|e| format!("Thread join error: {e}"))?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn video_prepare_mode_matches_supported_containers() {
        assert_eq!(video_prepare_mode("ts"), Some(VideoPrepareMode::Remux));
        assert_eq!(video_prepare_mode("m2ts"), Some(VideoPrepareMode::Remux));
        assert_eq!(video_prepare_mode("mts"), Some(VideoPrepareMode::Remux));
        assert_eq!(video_prepare_mode("flv"), Some(VideoPrepareMode::Transcode));
        assert_eq!(video_prepare_mode("avi"), Some(VideoPrepareMode::Transcode));
        assert_eq!(video_prepare_mode("wmv"), Some(VideoPrepareMode::Transcode));
        assert_eq!(
            video_prepare_mode("mpeg"),
            Some(VideoPrepareMode::Transcode)
        );
        assert_eq!(video_prepare_mode("mpg"), Some(VideoPrepareMode::Transcode));
        assert_eq!(video_prepare_mode("mp4"), None);
        assert_eq!(video_prepare_mode("mkv"), None);
    }

    #[test]
    fn audio_transcode_list_covers_undecodable_formats() {
        for ext in ["aif", "aiff", "alac", "ape", "dsf"] {
            assert!(PLAYBACK_TRANSCODE_AUDIO_EXTS_RUST.contains(&ext), "{ext}");
        }
        assert!(!PLAYBACK_TRANSCODE_AUDIO_EXTS_RUST.contains(&"oga"));
        assert!(PLAYBACK_TRANSCODE_AUDIO_EXTS_RUST.contains(&"wma"));
        assert!(!PLAYBACK_TRANSCODE_AUDIO_EXTS_RUST.contains(&"mp3"));
    }
}

/// Extract cover art
#[tauri::command]
pub async fn extract_cover_art(
    app: tauri::AppHandle,
    path: String,
) -> Result<Option<String>, String> {
    use crate::commands::thumbnail_win::{
        clean_cover_art_bytes_to_jpeg, extract_audio_cover_fast,
    };
    use crate::constants::FFMPEG_THUMB_TIMEOUT;
    use crate::util::run_ffmpeg_low_priority;

    let cache_dir = cover_art_cache_dir(&app);
    let hash = hash_path_xxh3(&path);

    let src_meta = fs::metadata(&path).map_err(|e| format!("Cannot access file: {e}"))?;
    let mtime = src_meta
        .modified()
        .map_err(|e| format!("Cannot read mtime: {e}"))?
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);

    // Bump to `_v2` so previously cached covers with white/gray letterbox bars
    // are cleanly regenerated with bar trimming & alpha-over-black flattening.
    let cached_jpg = cache_dir.join(format!("{hash}_{mtime}_v2.jpg"));
    if cached_jpg.is_file() {
        return Ok(Some(cached_jpg.to_string_lossy().to_string()));
    }

    let path_c = path.clone();
    let cached_c = cached_jpg.clone();

    let result =
        tauri::async_runtime::spawn_blocking(move || -> Result<Option<PathBuf>, String> {
            let ext = path_c.rsplit('.').next().unwrap_or("").to_lowercase();
            // Fast path: pure-Rust ID3/FLAC/MP4 cover extraction (0.1 ms, zero FFmpeg!)
            match extract_audio_cover_fast(Path::new(&path_c), &ext) {
                Some(Ok(raw_cover)) => {
                    if let Ok(clean_jpg) = clean_cover_art_bytes_to_jpeg(&raw_cover, 640) {
                        let tmp = cached_c.with_extension("jpg.tmp");
                        if fs::write(&tmp, &clean_jpg).is_ok()
                            && fs::rename(&tmp, &cached_c).is_ok()
                        {
                            return Ok(Some(cached_c));
                        }
                        let _ = fs::remove_file(&tmp);
                        if fs::write(&cached_c, &clean_jpg).is_ok() {
                            return Ok(Some(cached_c));
                        }
                    }
                }
                Some(Err(())) => {
                    // Definitively no embedded cover art in MP3/FLAC/M4A/WAV.
                    return Ok(None);
                }
                None => {}
            }

            // Fallback for exotic audio containers (OGG/WMA): low-priority FFmpeg
            let raw_tmp = cached_c.with_extension("raw.tmp");
            let raw_str = raw_tmp.to_string_lossy();
            let out = run_ffmpeg_low_priority(
                &[
                    "-y",
                    "-hide_banner",
                    "-loglevel",
                    "error",
                    "-threads",
                    "1",
                    "-i",
                    &path_c,
                    "-an",
                    "-c:v",
                    "copy",
                    "-frames:v",
                    "1",
                    &raw_str,
                ],
                &raw_tmp,
                FFMPEG_THUMB_TIMEOUT,
            )?;

            if out.is_some() {
                if let Ok(raw_bytes) = fs::read(&raw_tmp) {
                    let _ = fs::remove_file(&raw_tmp);
                    if let Ok(clean_jpg) = clean_cover_art_bytes_to_jpeg(&raw_bytes, 640) {
                        if fs::write(&cached_c, &clean_jpg).is_ok() {
                            return Ok(Some(cached_c));
                        }
                    }
                }
            }
            let _ = fs::remove_file(&raw_tmp);

            let cached_str = cached_c.to_string_lossy();
            let encoded = run_ffmpeg_low_priority(
                &[
                    "-y",
                    "-hide_banner",
                    "-loglevel",
                    "error",
                    "-threads",
                    "1",
                    "-i",
                    &path_c,
                    "-an",
                    "-frames:v",
                    "1",
                    "-c:v",
                    "mjpeg",
                    "-q:v",
                    "4",
                    "-f",
                    "image2",
                    &cached_str,
                ],
                &cached_c,
                FFMPEG_THUMB_TIMEOUT,
            )?;
            if encoded.is_some()
                && cached_c.exists()
                && cached_c.metadata().map(|m| m.len()).unwrap_or(0) > 0
            {
                return Ok(Some(cached_c));
            }
            let _ = fs::remove_file(&cached_c);
            Ok(None)
        })
        .await
        .map_err(|e| format!("Thread join error: {e}"))?;

    Ok(result?.map(|p| p.to_string_lossy().to_string()))
}

/// Save the embedded audio cover as a PNG.
#[tauri::command]
pub async fn save_cover_art(path: String, output_path: String) -> Result<(), String> {
    crate::util::ensure_safe_ffmpeg_output(Path::new(&output_path))?;
    tauri::async_runtime::spawn_blocking(move || {
        let output = ffmpeg_command()
            .args([
                "-y",
                "-hide_banner",
                "-loglevel",
                "error",
                "-i",
                &path,
                "-an",
                "-map",
                "0:v:0",
                "-frames:v",
                "1",
                "-c:v",
                "png",
                &output_path,
            ])
            .output()
            .map_err(|e| format!("Could not run FFmpeg: {e}"))?;

        if !output.status.success() {
            let _ = fs::remove_file(&output_path);
            return Err("NO_COVER".into());
        }

        match fs::metadata(&output_path) {
            Ok(metadata) if metadata.len() > 0 => Ok(()),
            _ => {
                let _ = fs::remove_file(&output_path);
                Err("NO_COVER".into())
            }
        }
    })
    .await
    .map_err(|e| format!("Thread join error: {e}"))?
}
