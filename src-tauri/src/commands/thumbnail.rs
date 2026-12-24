use std::collections::HashMap;
use std::fs;
use std::io::BufReader;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::OnceLock;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use base64::Engine as _;
use futures::stream::FuturesUnordered;
use futures::StreamExt;
use tauri::Manager;

use crate::commands::comics::comic_first_page_image;
use crate::commands::thumbnail_win::{
    clean_cover_art_bytes_to_jpeg, decode_bytes_wic_to_jpeg, decode_image_wic_to_jpeg,
    encode_dynamic_image_fast_jpeg, extract_audio_cover_fast, extract_raw_embedded_jpeg_fast,
    extract_shell_thumbnail_to_jpeg,
};
use crate::constants::{
    DOCUMENT_EXTS_RUST, FFMPEG_THUMB_TIMEOUT, THUMB_SHORT_SIDE,
};
use crate::types::{MediaKind, ThumbState};
use crate::util::{
    canonicalize_path, decode_image_bytes, format_data_url, hash_path_xxh3, is_jpeg_file, linear_light_filter,
    open_image_auto, run_ffmpeg, run_ffmpeg_low_priority, IMAGE_MAX_ALLOC, IMAGE_MAX_DIMENSION,
};

const DEFAULT_MAX_CACHE_BYTES: u64 = 2 * 1024 * 1024 * 1024;
const EVICTION_MARGIN: u64 = 10 * 1024 * 1024;
const PREVIEW_WIDTH: u32 = 128;
const PREVIEW_MIN_WIDTH: u32 = 64;
const PREVIEW_MAX_WIDTH: u32 = 320;
const PREVIEW_MAX_BUCKET: u32 = 1_000_000;
const FFMPEG_PREVIEW_TIMEOUT: Duration = Duration::from_secs(3);
const FFMPEG_PREVIEW_ACCURATE_TIMEOUT: Duration = Duration::from_millis(500);
/// Upper bound for a whole thumbnail job. FFmpeg work is already bounded, but a
/// malformed image or a stuck decoder could otherwise hold a caller (and a
/// semaphore permit) forever.
const THUMBNAIL_JOB_TIMEOUT: Duration = Duration::from_secs(30);
const THUMB_MIN_SIZE: u32 = 32;
const THUMB_MAX_SIZE: u32 = 1024;
/// Bump when thumbnail pixel handling or quality changes. Startup removes older entries.
const THUMB_VERSION: &str = "v3";

fn clamp_thumb_size(size: u32) -> u32 {
    size.clamp(THUMB_MIN_SIZE, THUMB_MAX_SIZE)
}

/// Configurable cache cap (driven by System settings)
static CACHE_LIMIT_BYTES: AtomicU64 = AtomicU64::new(DEFAULT_MAX_CACHE_BYTES);
/// Total cache size tracker
static CACHE_USED: AtomicU64 = AtomicU64::new(u64::MAX);
static CACHE_EVICTING: AtomicBool = AtomicBool::new(false);

struct EvictionGuard(&'static AtomicBool);
impl Drop for EvictionGuard {
    fn drop(&mut self) {
        self.0.store(false, Ordering::Release);
    }
}

static CACHED_THUMB_DIR: OnceLock<PathBuf> = OnceLock::new();

pub fn thumb_cache_dir(app: &tauri::AppHandle) -> &Path {
    CACHED_THUMB_DIR.get_or_init(|| {
        let dir = app
            .path()
            .app_cache_dir()
            .unwrap_or_else(|_| std::env::temp_dir())
            .join("thumbnails");
        let _ = fs::create_dir_all(&dir);
        dir
    })
}

// Scaled JPEG decode
fn open_jpeg_scaled(path: &Path, short_side: u32) -> Result<image::DynamicImage, String> {
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| {
            e.eq_ignore_ascii_case("jpg")
                || e.eq_ignore_ascii_case("jpeg")
                || e.eq_ignore_ascii_case("jfif")
        })
        .unwrap_or(false);
    if !ext {
        return Err("not a JPEG".into());
    }

    let file = fs::File::open(path).map_err(|e| format!("Cannot open JPEG: {e}"))?;
    let mut decoder = jpeg_decoder::Decoder::new(BufReader::new(file));

    decoder
        .read_info()
        .map_err(|e| format!("JPEG header read: {e}"))?;
    if let Some(info) = decoder.info() {
        let iw = info.width as u32;
        let ih = info.height as u32;
        let bpp = info.pixel_format.pixel_bytes() as u64;
        let estimated_bytes = (iw as u64).saturating_mul(ih as u64).saturating_mul(bpp);
        if iw > IMAGE_MAX_DIMENSION || ih > IMAGE_MAX_DIMENSION || estimated_bytes > IMAGE_MAX_ALLOC
        {
            return Err("JPEG dimensions or memory exceed the safe decode limit".into());
        }
    }

    // Pick largest IDCT factor (1/8, 1/4, 1/2, 1/1) that yields dimensions >= short_side
    let (w, h) = decoder
        .scale(short_side as u16, short_side as u16)
        .map_err(|e| format!("JPEG scale config: {e}"))?;

    let pixels = decoder.decode().map_err(|e| format!("JPEG decode: {e}"))?;

    let w = w as u32;
    let h = h as u32;

    image::RgbImage::from_raw(w, h, pixels)
        .map(image::DynamicImage::ImageRgb8)
        .ok_or_else(|| "JPEG decode produced invalid buffer".into())
}

/// Atomically write thumbnail JPEG + `.src` metadata sidecar so concurrent
/// readers (like WebView2's asset protocol) never see a partially written file.
fn write_thumb_atomic(thumb_path: &Path, src_path: &Path, jpeg_bytes: &[u8], orig_path: &Path) {
    let tmp_path = thumb_path.with_extension("jpg.tmp");
    if fs::write(&tmp_path, jpeg_bytes).is_ok() {
        if fs::rename(&tmp_path, thumb_path).is_err() {
            let _ = fs::remove_file(&tmp_path);
            let _ = fs::write(thumb_path, jpeg_bytes);
        }
    } else {
        let _ = fs::write(thumb_path, jpeg_bytes);
    }
    let _ = fs::write(src_path, orig_path.to_string_lossy().as_ref());
}

// Encode + write thumbnail (single-pass fused integer area downscale + alpha flatten)
fn encode_and_save_thumbnail(
    img: &image::DynamicImage,
    thumb_path: &Path,
    src_path: &Path,
    short_side: u32,
    orig_path: &Path,
) -> Result<Vec<u8>, String> {
    let jpeg_bytes = encode_dynamic_image_fast_jpeg(img, short_side)?;
    write_thumb_atomic(thumb_path, src_path, &jpeg_bytes, orig_path);
    Ok(jpeg_bytes)
}

fn generate_video_frame(
    path: &str,
    thumb_path: &Path,
    size: u32,
) -> Result<Option<String>, String> {
    let scale = format!("scale={size}:{size}:force_original_aspect_ratio=decrease:flags=area");
    let out_str = thumb_path.to_string_lossy();
    let at_one_second = run_ffmpeg_low_priority(
        &[
            "-y",
            "-hide_banner",
            "-loglevel",
            "error",
            "-threads",
            "1",
            "-analyzeduration",
            "1000000",
            "-probesize",
            "1000000",
            "-noaccurate_seek",
            "-skip_frame",
            "nokey",
            "-ss",
            "1",
            "-i",
            path,
            "-frames:v",
            "1",
            "-an",
            "-sn",
            "-dn",
            "-vf",
            &scale,
            "-q:v",
            "3",
            &out_str,
        ],
        thumb_path,
        FFMPEG_THUMB_TIMEOUT,
    )?;
    if matches!(at_one_second, Some(_)) {
        return Ok(at_one_second);
    }

    // Short clips or files whose first keyframe is past 1s produce no frame
    // at the 1s keyframe seek. Fall back to the first decodable frame.
    run_ffmpeg_low_priority(
        &[
            "-y",
            "-hide_banner",
            "-loglevel",
            "error",
            "-threads",
            "1",
            "-analyzeduration",
            "1000000",
            "-probesize",
            "1000000",
            "-i",
            path,
            "-frames:v",
            "1",
            "-an",
            "-sn",
            "-dn",
            "-vf",
            &scale,
            "-q:v",
            "3",
            &out_str,
        ],
        thumb_path,
        FFMPEG_THUMB_TIMEOUT,
    )
}

fn preview_cache_key(hash: &str, mtime: u64, bucket: u32, width: u32) -> String {
    // Bump `pv2` when the frontend changes its preview bucket math or the
    // backend changes how frames are selected.
    format!("{hash}_{mtime}_pv2_{bucket}_{width}")
}

fn generate_video_preview_frame(
    path: &str,
    out_path: &Path,
    time_secs: f64,
    width: u32,
    keyframe_only: bool,
) -> Result<Option<String>, String> {
    let seek = format!("{time_secs:.3}");
    let scale = format!("scale={width}:-2:flags=bilinear,format=yuvj420p");
    if keyframe_only {
        // Keyframe-only seeking keeps hover previews fast on long-GOP and
        // high-resolution sources; the frame may be from a nearby keyframe.
        run_ffmpeg(
            &[
                "-y",
                "-hide_banner",
                "-loglevel",
                "error",
                "-ss",
                &seek,
                "-noaccurate_seek",
                "-skip_frame",
                "nokey",
                "-i",
                path,
                "-frames:v",
                "1",
                "-an",
                "-sn",
                "-vf",
                &scale,
                "-q:v",
                "7",
                &out_path.to_string_lossy(),
            ],
            out_path,
            FFMPEG_PREVIEW_TIMEOUT,
        )
    } else {
        run_ffmpeg(
            &[
                "-y",
                "-hide_banner",
                "-loglevel",
                "error",
                "-ss",
                &seek,
                "-i",
                path,
                "-frames:v",
                "1",
                "-an",
                "-sn",
                "-vf",
                &scale,
                "-q:v",
                "7",
                &out_path.to_string_lossy(),
            ],
            out_path,
            FFMPEG_PREVIEW_ACCURATE_TIMEOUT,
        )
    }
}

fn generate_ffmpeg_image_frame(
    path: &str,
    thumb_path: &Path,
    size: u32,
) -> Result<Option<String>, String> {
    let mut scale = format!("scale={size}:{size}:force_original_aspect_ratio=decrease:flags=area");
    if let Some(filter) = linear_light_filter(path) {
        scale = format!("{scale},{filter}");
    }
    run_ffmpeg_low_priority(
        &[
            "-y",
            "-hide_banner",
            "-loglevel",
            "error",
            "-threads",
            "1",
            "-i",
            path,
            "-frames:v",
            "1",
            "-vf",
            &scale,
            "-q:v",
            "3",
            &thumb_path.to_string_lossy(),
        ],
        thumb_path,
        FFMPEG_THUMB_TIMEOUT,
    )
}

fn try_extract_audio_cover_art(path: &str, thumb_path: &Path) -> Result<Option<String>, String> {
    let thumb_str = thumb_path.to_string_lossy();
    let result = run_ffmpeg_low_priority(
        &[
            "-y",
            "-hide_banner",
            "-loglevel",
            "error",
            "-threads",
            "1",
            "-i",
            path,
            "-an",
            "-c:v",
            "copy",
            "-frames:v",
            "1",
            &thumb_str,
        ],
        thumb_path,
        FFMPEG_THUMB_TIMEOUT,
    )?;

    if result.is_some()
        && thumb_path.exists()
        && thumb_path.metadata().map(|m| m.len()).unwrap_or(0) > 0
        && is_jpeg_file(thumb_path)
    {
        return Ok(result);
    }
    let _ = fs::remove_file(thumb_path);

    // Embedded cover may be non-JPEG (e.g. PNG); re-encode so .jpg is valid JPEG.
    let encoded = run_ffmpeg_low_priority(
        &[
            "-y",
            "-hide_banner",
            "-loglevel",
            "error",
            "-threads",
            "1",
            "-i",
            path,
            "-an",
            "-frames:v",
            "1",
            "-c:v",
            "mjpeg",
            "-q:v",
            "4",
            "-f",
            "image2",
            &thumb_str,
        ],
        thumb_path,
        FFMPEG_THUMB_TIMEOUT,
    )?;
    if encoded.is_some()
        && thumb_path.exists()
        && thumb_path.metadata().map(|m| m.len()).unwrap_or(0) > 0
    {
        return Ok(encoded);
    }
    let _ = fs::remove_file(thumb_path);
    Ok(None)
}

// Extract embedded JPEG preview from RAW file
fn try_extract_raw_preview(path: &str, thumb_path: &Path) -> Result<Option<String>, String> {
    let stream_idx = crate::util::find_embedded_jpeg_stream(path);
    let idx = match stream_idx {
        Some(i) => i,
        None => return Ok(None),
    };

    run_ffmpeg(
        &[
            "-y",
            "-hide_banner",
            "-loglevel",
            "error",
            "-i",
            path,
            "-map",
            &format!("0:v:{idx}"),
            "-c:v",
            "copy",
            "-vframes",
            "1",
            "-q:v",
            "4",
            &thumb_path.to_string_lossy(),
        ],
        thumb_path,
        FFMPEG_THUMB_TIMEOUT,
    )
}

// FFmpeg thumbnail
fn thumbnail_via_ffmpeg(
    path: &str,
    thumb_path: &Path,
    src_path: &Path,
    kind: &MediaKind,
    size: u32,
) -> Result<Vec<u8>, String> {
    let result = if kind.is_video {
        generate_video_frame(path, thumb_path, size)
    } else if kind.is_ffmpeg_image || (kind.is_image && !kind.is_raw) {
        // ICO and a few other image containers can contain frames that the
        // `image` crate refuses (for example RGB PNG entries inside ICO). This
        // is also the fallback when the native decoder fails.
        generate_ffmpeg_image_frame(path, thumb_path, size)
    } else if kind.is_raw {
        // Fast path: extract embedded JPEG preview, decode + scale via image crate
        let fast_result = try_extract_raw_preview(path, thumb_path);
        if let Ok(Some(_)) = fast_result {
            let cached_thumb = thumb_path.to_path_buf();
            match open_jpeg_scaled(thumb_path, size).or_else(|_| {
                open_image_auto(thumb_path)
                    .map_err(|e| format!("Failed to open embedded JPEG: {e}"))
            }) {
                Ok(img) => {
                    let bytes = encode_and_save_thumbnail(
                        &img,
                        &cached_thumb,
                        src_path,
                        size,
                        Path::new(path),
                    )?;
                    let _ = fs::write(src_path, path);
                    return Ok(bytes);
                }
                Err(_) => {
                    let _ = fs::remove_file(thumb_path);
                }
            }
        }
        generate_ffmpeg_image_frame(path, thumb_path, size)
    } else if kind.is_audio {
        match try_extract_audio_cover_art(path, thumb_path) {
            Ok(Some(_)) => Ok(Some(thumb_path.to_string_lossy().to_string())),
            // No waveform fallback — placeholder icon shown by frontend
            _ => Ok(None),
        }
    } else {
        return Err("Unsupported media type for thumbnail".into());
    };
    match result {
        Ok(Some(_)) => {
            let _ = fs::write(src_path, path);
            fs::read(thumb_path).map_err(|e| format!("Failed to read FFmpeg output: {e}"))
        }
        Ok(None) => {
            let _ = fs::remove_file(thumb_path);
            if kind.is_audio {
                // Coverless audio is a normal, permanent state.
                Ok(Vec::new())
            } else {
                Err("FFmpeg thumbnail generation failed (no output)".into())
            }
        }
        Err(e) => {
            let _ = fs::remove_file(thumb_path);
            Err(e)
        }
    }
}

/// Fast canonicalization: caches canonicalized parent directories so scanning a
/// folder of 1,000 files makes 1 `fs::canonicalize` syscall instead of 1,000.
fn fast_canonicalize_path(state: &ThumbState, path: &str) -> Result<PathBuf, String> {
    let p = Path::new(path);
    if let (Some(parent), Some(file_name)) = (p.parent(), p.file_name()) {
        if !parent.as_os_str().is_empty() {
            if let Ok(cache) = state.dir_canon_cache.read() {
                if let Some(canon_parent) = cache.get(parent) {
                    return Ok(canon_parent.join(file_name));
                }
            }
            if let Ok(canon_parent) = fs::canonicalize(parent) {
                if let Ok(mut cache) = state.dir_canon_cache.write() {
                    if cache.len() >= 512 {
                        cache.clear();
                    }
                    cache.insert(parent.to_path_buf(), canon_parent.clone());
                }
                return Ok(canon_parent.join(file_name));
            }
        }
    }
    canonicalize_path(path)
}

/// Check if an exact cached thumbnail exists, or if a larger library preset
/// (`384`/`512`) is already cached when a smaller thumbnail bar size (`<= 128`)
/// is requested — reusing the larger JPEG avoids duplicate decoding and looks
/// crisper on HiDPI displays.
fn find_existing_cached_thumb(
    cache_dir: &Path,
    hash: &str,
    mtime: u64,
    thumb_size: u32,
) -> Option<PathBuf> {
    let exact = cache_dir.join(format!("{hash}_{mtime}_{THUMB_VERSION}_{thumb_size}.jpg"));
    if exact.is_file() {
        return Some(exact);
    }
    if thumb_size <= 128 {
        for larger in [384u32, 512u32] {
            let candidate = cache_dir.join(format!("{hash}_{mtime}_{THUMB_VERSION}_{larger}.jpg"));
            if candidate.is_file() {
                return Some(candidate);
            }
        }
    }
    None
}

fn source_mtime(path: &Path) -> u64 {
    fs::metadata(path)
        .and_then(|m| m.modified())
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

/// Extract just the `.jpg` filename from a cache path for `vyuthumb://` serving.
#[inline]
fn thumb_file_name(path: &Path) -> String {
    path.file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default()
}

// PDFs are rendered by PDF.js in the frontend. Serve a previously stored
// render from the cache filename directly instead of reading/base64-encoding it.
fn cached_document_thumbnail(
    cache_dir: &Path,
    hash: &str,
    mtime: u64,
    size: u32,
) -> Result<String, String> {
    if let Some(thumb_path) = find_existing_cached_thumb(cache_dir, hash, mtime, size) {
        return Ok(thumb_file_name(&thumb_path));
    }
    Ok(String::new())
}

// Inner thumbnail logic shared by single and batch commands.
// Returns the on-disk cached JPEG path (served via Tauri's zero-copy asset
// protocol) or an empty string when the file has no thumbnail.
async fn thumbnail_for_path(
    _app: &tauri::AppHandle,
    state: &ThumbState,
    cache_dir: &Path,
    path: &str,
    thumb_size: u32,
) -> Result<String, String> {
    thumbnail_for_path_inner(state, cache_dir, path, thumb_size).await
}

async fn thumbnail_for_path_inner(
    state: &ThumbState,
    cache_dir: &Path,
    path: &str,
    thumb_size: u32,
) -> Result<String, String> {
    // Callers control this value over IPC; keep it inside a sane range instead
    // of trusting it for cache keys and image resizes.
    let thumb_size = clamp_thumb_size(thumb_size);
    let ext = path.rsplit('.').next().unwrap_or("").to_lowercase();
    let kind = MediaKind::from_ext(&ext);

    if !kind.is_image && !kind.is_video && !kind.is_audio && !kind.is_document && !kind.is_comic {
        return Ok(String::new());
    }

    // Fast canonicalization (1 syscall per folder instead of per file).
    let canonical = fast_canonicalize_path(state, path)?;
    let src_meta = fs::metadata(&canonical).map_err(|e| format!("Cannot access file: {e}"))?;
    let mtime = src_meta
        .modified()
        .map_err(|e| format!("Cannot read mtime: {e}"))?
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let file_len = src_meta.len();
    let canon_str = canonical.to_string_lossy().to_string();
    let hash = hash_path_xxh3(&canon_str);

    if kind.is_document {
        return cached_document_thumbnail(cache_dir, &hash, mtime, thumb_size);
    }

    // Fast path 1: disk cache hit (zero worker threads, zero file read, zero base64!).
    if let Some(existing) = find_existing_cached_thumb(cache_dir, &hash, mtime, thumb_size) {
        return Ok(thumb_file_name(&existing));
    }

    // Fast path 2: negative cache hit (coverless audio / permanently unthumbnailable).
    let neg_key = format!("{hash}_{mtime}");
    if let Ok(neg) = state.negative_cache.read() {
        if neg.contains(&neg_key) {
            return Ok(String::new());
        }
    }

    // Fast path 3: pure-Rust audio cover check before touching any worker thread
    // for coverless audio (takes ~0.05 ms, avoids thread dispatch & FFmpeg!).
    let inflight_key = format!("{hash}_{thumb_size}");
    if let Some(rx) = state.inflight.register(&inflight_key).await {
        return rx.await.unwrap_or(Ok(String::new()));
    }

    let path_c = canon_str;
    let cache_dir_c = cache_dir.to_path_buf();
    let ext_c = ext;
    let kind_c = kind.clone();
    let hash_c = hash;

    let pool = state.pool_for_kind(&kind);
    let job_result = match tokio::time::timeout(
        THUMBNAIL_JOB_TIMEOUT,
        pool.run(move || -> Result<Option<String>, String> {
            let cache_key = format!("{hash_c}_{mtime}_{THUMB_VERSION}_{thumb_size}");
            let thumb_path = cache_dir_c.join(format!("{cache_key}.jpg"));
            let src_path = cache_dir_c.join(format!("{cache_key}.src"));

            // Double-check disk cache inside worker in case a peer just finished it.
            if thumb_path.is_file() {
                return Ok(Some(thumb_file_name(&thumb_path)));
            }

            let orig = Path::new(&path_c);

            let produced_bytes: Option<Vec<u8>> = if kind_c.is_comic {
                let img = comic_first_page_image(&path_c)?;
                let bytes = encode_and_save_thumbnail(&img, &thumb_path, &src_path, thumb_size, orig)?;
                Some(bytes)
            } else if kind_c.is_audio {
                match extract_audio_cover_fast(orig, &ext_c) {
                    Some(Ok(cover_bytes)) => {
                        // Trim any ugly transparent/letterbox bars and flatten alpha over black.
                        let jpeg = clean_cover_art_bytes_to_jpeg(&cover_bytes, thumb_size)
                            .or_else(|_| decode_bytes_wic_to_jpeg(&cover_bytes, thumb_size))
                            .or_else(|_| {
                                let img = decode_image_bytes(&cover_bytes)?;
                                encode_and_save_thumbnail(
                                    &img,
                                    &thumb_path,
                                    &src_path,
                                    thumb_size,
                                    orig,
                                )
                            })?;
                        if !thumb_path.is_file() {
                            write_thumb_atomic(&thumb_path, &src_path, &jpeg, orig);
                        }
                        Some(jpeg)
                    }
                    Some(Err(())) => {
                        // Definitively no cover art in ID3/FLAC/MP4/WAV.
                        None
                    }
                    None => {
                        // Unhandled container (e.g., OGG/WMA): low-priority FFmpeg fallback.
                        let bytes =
                            thumbnail_via_ffmpeg(&path_c, &thumb_path, &src_path, &kind_c, thumb_size)?;
                        if bytes.is_empty() {
                            None
                        } else {
                            Some(bytes)
                        }
                    }
                }
            } else if kind_c.is_video {
                // Tier 1: Windows Shell (`IShellItemImageFactory` — hits thumbcache_*.db
                // or Media Foundation hardware decoder in 0.5–25 ms with zero FFmpeg).
                if let Ok(jpeg) = extract_shell_thumbnail_to_jpeg(&path_c, thumb_size, false) {
                    write_thumb_atomic(&thumb_path, &src_path, &jpeg, orig);
                    Some(jpeg)
                } else {
                    // Tier 2: Optimized low-priority keyframe-only FFmpeg fallback.
                    let bytes =
                        thumbnail_via_ffmpeg(&path_c, &thumb_path, &src_path, &kind_c, thumb_size)?;
                    if bytes.is_empty() {
                        None
                    } else {
                        Some(bytes)
                    }
                }
            } else if kind_c.is_raw {
                // Tier 1: Pure-Rust embedded JPEG preview scanner + WIC (~1 ms).
                let fast_raw = extract_raw_embedded_jpeg_fast(orig)
                    .and_then(|raw_jpg| decode_bytes_wic_to_jpeg(&raw_jpg, thumb_size).ok());
                if let Some(jpeg) = fast_raw {
                    write_thumb_atomic(&thumb_path, &src_path, &jpeg, orig);
                    Some(jpeg)
                } else if let Ok(jpeg) = extract_shell_thumbnail_to_jpeg(&path_c, thumb_size, false)
                {
                    write_thumb_atomic(&thumb_path, &src_path, &jpeg, orig);
                    Some(jpeg)
                } else {
                    let bytes =
                        thumbnail_via_ffmpeg(&path_c, &thumb_path, &src_path, &kind_c, thumb_size)?;
                    Some(bytes)
                }
            } else if kind_c.is_ffmpeg_image {
                // GIF/HEIC/HEIF: try SIMD WIC or Shell first before spawning FFmpeg.
                if let Ok(jpeg) = decode_image_wic_to_jpeg(orig, thumb_size) {
                    write_thumb_atomic(&thumb_path, &src_path, &jpeg, orig);
                    Some(jpeg)
                } else if let Ok(jpeg) = extract_shell_thumbnail_to_jpeg(&path_c, thumb_size, false)
                {
                    write_thumb_atomic(&thumb_path, &src_path, &jpeg, orig);
                    Some(jpeg)
                } else {
                    let bytes =
                        thumbnail_via_ffmpeg(&path_c, &thumb_path, &src_path, &kind_c, thumb_size)?;
                    Some(bytes)
                }
            } else {
                // Standard image (JPEG, PNG, WebP, BMP, TIFF, AVIF, ICO):
                let is_jpeg = matches!(ext_c.as_str(), "jpg" | "jpeg" | "jfif");
                let is_webp = ext_c == "webp";

                // Tier 1: Windows SIMD WIC for JPEG/PNG/BMP/TIFF/ICO (skips slow
                // out-of-proc UWP WebP WIC codec so WebP stays fast and low-RAM).
                let fast_img = if !is_webp {
                    decode_image_wic_to_jpeg(orig, thumb_size).ok().map(|jpeg| {
                        write_thumb_atomic(&thumb_path, &src_path, &jpeg, orig);
                        jpeg
                    })
                } else {
                    None
                };

                if let Some(jpeg) = fast_img {
                    Some(jpeg)
                } else {
                    // Tier 2: Pure-Rust in-process decoder (WebP, AVIF, etc.) + fused
                    // single-pass integer box downscale, or FFmpeg for >50MB non-JPEG.
                    let use_ffmpeg_for_large = !is_jpeg && file_len > 50 * 1024 * 1024;
                    if !use_ffmpeg_for_large {
                        let decoded = open_jpeg_scaled(orig, thumb_size).or_else(|_| {
                            open_image_auto(orig)
                                .map_err(|e| format!("Failed to open image: {e}"))
                        });
                        match decoded {
                            Ok(img) => {
                                let bytes = encode_and_save_thumbnail(
                                    &img,
                                    &thumb_path,
                                    &src_path,
                                    thumb_size,
                                    orig,
                                )?;
                                Some(bytes)
                            }
                            Err(_) => {
                                let bytes = thumbnail_via_ffmpeg(
                                    &path_c,
                                    &thumb_path,
                                    &src_path,
                                    &kind_c,
                                    thumb_size,
                                )?;
                                Some(bytes)
                            }
                        }
                    } else {
                        let bytes = thumbnail_via_ffmpeg(
                            &path_c,
                            &thumb_path,
                            &src_path,
                            &kind_c,
                            thumb_size,
                        )?;
                        Some(bytes)
                    }
                }
            };

            match produced_bytes {
                Some(bytes) if !bytes.is_empty() => {
                    record_cache_write(bytes.len() as u64, &cache_dir_c);
                    Ok(Some(thumb_file_name(&thumb_path)))
                }
                _ => Ok(None),
            }
        }),
    )
    .await
    {
        Ok(Ok(Ok(result))) => result,
        Ok(Ok(Err(e))) => {
            state.inflight.cancel(&inflight_key).await;
            return Err(e);
        }
        Ok(Err(e)) => {
            state.inflight.cancel(&inflight_key).await;
            return Err(e);
        }
        Err(_) => {
            state.inflight.cancel(&inflight_key).await;
            return Err("Thumbnail generation timed out".into());
        }
    };

    let out_path = match job_result {
        Some(p) => p,
        None => {
            if let Ok(mut neg) = state.negative_cache.write() {
                if neg.len() >= 16_384 {
                    neg.clear();
                }
                neg.insert(neg_key);
            }
            String::new()
        }
    };

    state.inflight.complete(&inflight_key, Ok(out_path.clone())).await;
    Ok(out_path)
}

/// Single frame from a video at a bucketed timestamp, cached in the shared
/// thumbnail cache. Returns an empty string when a frame cannot be produced.
#[tauri::command]
pub async fn get_video_preview(
    app: tauri::AppHandle,
    state: tauri::State<'_, ThumbState>,
    path: String,
    bucket: u32,
    time_secs: f64,
    width: Option<u32>,
    fast: Option<bool>,
) -> Result<String, String> {
    let width = width
        .unwrap_or(PREVIEW_WIDTH)
        .clamp(PREVIEW_MIN_WIDTH, PREVIEW_MAX_WIDTH);
    if bucket > PREVIEW_MAX_BUCKET || !time_secs.is_finite() || time_secs < 0.0 {
        return Ok(String::new());
    }

    let ext = path.rsplit('.').next().unwrap_or("").to_lowercase();
    if !MediaKind::from_ext(&ext).is_video {
        return Ok(String::new());
    }

    let canonical = canonicalize_path(&path)?;
    let canonical_str = canonical.to_string_lossy().to_string();
    let hash = hash_path_xxh3(&canonical_str);
    let mtime = source_mtime(&canonical);
    let cache_dir = thumb_cache_dir(&app).to_path_buf();
    let cache_key = preview_cache_key(&hash, mtime, bucket, width);
    let preview_path = cache_dir.join(format!("{cache_key}.jpg"));

    if let Ok(bytes) = fs::read(&preview_path) {
        if !bytes.is_empty() {
            return Ok(format_data_url(&bytes));
        }
    }

    let inflight_key = format!("preview_{cache_key}");
    if let Some(rx) = state.preview_inflight.register(&inflight_key).await {
        return rx
            .await
            .unwrap_or(Ok(std::sync::Arc::new(vec![])))
            .map(|bytes| {
                if bytes.is_empty() {
                    String::new()
                } else {
                    format_data_url(&bytes[..])
                }
            });
    }

    let _permit = match state.preview_sem.acquire().await {
        Ok(permit) => permit,
        Err(e) => {
            state.preview_inflight.cancel(&inflight_key).await;
            return Err(format!("Semaphore error: {e}"));
        }
    };

    let path_c = canonical_str;
    let preview_path_c = preview_path.clone();
    let cache_dir_c = cache_dir.clone();
    let prefer_fast = fast.unwrap_or(false);
    let spawn_result = tauri::async_runtime::spawn_blocking(move || -> Result<Vec<u8>, String> {
        // Try an accurate frame first, but bail out quickly. Long-GOP or very
        // high-resolution sources fall back to a nearby keyframe. A failed or
        // timed-out attempt must not abort the fallback chain.
        let mut generated = if prefer_fast {
            None
        } else {
            generate_video_preview_frame(&path_c, &preview_path_c, time_secs, width, false)
                .ok()
                .flatten()
        };
        if generated.is_none() {
            generated = generate_video_preview_frame(
                &path_c,
                &preview_path_c,
                time_secs,
                width,
                true,
            )
            .ok()
            .flatten();
        }
        // Near the end of a video the next keyframe may be past EOF; step back.
        if generated.is_none() && time_secs > 10.0 {
            generated = generate_video_preview_frame(
                &path_c,
                &preview_path_c,
                time_secs - 10.0,
                width,
                true,
            )
            .ok()
            .flatten();
        }
        // Absolute last resort: the first decodable frame, so the hover frame
        // never collapses into a timestamp-only tooltip.
        if generated.is_none() {
            generated = generate_video_preview_frame(&path_c, &preview_path_c, 0.0, width, true)
                .ok()
                .flatten();
        }
        if generated.is_none() {
            generated = generate_video_preview_frame(&path_c, &preview_path_c, 0.0, width, false)
                .ok()
                .flatten();
        }
        if generated.is_none() {
            let _ = fs::remove_file(&preview_path_c);
            return Ok(Vec::new());
        }

        let bytes =
            fs::read(&preview_path_c).map_err(|e| format!("Failed to read preview frame: {e}"))?;
        if bytes.is_empty() {
            let _ = fs::remove_file(&preview_path_c);
            return Ok(Vec::new());
        }

        record_cache_write(bytes.len() as u64, &cache_dir_c);
        Ok(bytes)
    })
    .await;

    let bytes = match spawn_result {
        Ok(Ok(bytes)) => bytes,
        Ok(Err(e)) => {
            state.preview_inflight.cancel(&inflight_key).await;
            return Err(e);
        }
        Err(e) => {
            state.preview_inflight.cancel(&inflight_key).await;
            return Err(format!("Thread join error: {e}"));
        }
    };

    state
        .preview_inflight
        .complete(&inflight_key, Ok(bytes.clone()))
        .await;
    if bytes.is_empty() {
        return Ok(String::new());
    }
    Ok(format_data_url(&bytes))
}

#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ThumbStreamItem {
    pub path: String,
    pub thumb: String,
}

/// Streaming thumbnail command — emits each thumbnail over a Tauri `Channel`
/// the exact millisecond it finishes, eliminating head-of-line batch stalls.
#[tauri::command]
pub async fn stream_thumbnails(
    app: tauri::AppHandle,
    state: tauri::State<'_, ThumbState>,
    paths: Vec<String>,
    size: Option<u32>,
    on_event: tauri::ipc::Channel<ThumbStreamItem>,
) -> Result<(), String> {
    let thumb_size = size.unwrap_or(THUMB_SHORT_SIDE);
    let cache_dir = thumb_cache_dir(&app).to_path_buf();
    let state_ref: &ThumbState = &state;

    let mut tasks: FuturesUnordered<_> = paths
        .into_iter()
        .map(|path| {
            let app = app.clone();
            let cache_dir = cache_dir.clone();
            async move {
                let result =
                    thumbnail_for_path(&app, state_ref, &cache_dir, &path, thumb_size).await;
                (path, result)
            }
        })
        .collect();

    while let Some((path, result)) = tasks.next().await {
        let thumb = result.unwrap_or_default();
        // Keep draining after a page reload closes the channel: dropping the
        // remaining jobs would leave their in-flight entries registered forever.
        let _ = on_event.send(ThumbStreamItem { path, thumb });
    }
    Ok(())
}

/// Batch thumbnail command — process multiple paths in a single IPC call.
#[tauri::command]
pub async fn get_thumbnails(
    app: tauri::AppHandle,
    state: tauri::State<'_, ThumbState>,
    paths: Vec<String>,
    size: Option<u32>,
) -> Result<HashMap<String, String>, String> {
    let thumb_size = size.unwrap_or(THUMB_SHORT_SIDE);
    let cache_dir = thumb_cache_dir(&app).to_path_buf();

    let state_ref: &ThumbState = &state;

    let mut tasks: FuturesUnordered<_> = paths
        .into_iter()
        .map(|path| {
            let app = app.clone();
            let cache_dir = cache_dir.clone();
            async move {
                let result =
                    thumbnail_for_path(&app, state_ref, &cache_dir, &path, thumb_size).await;
                (path, result)
            }
        })
        .collect();

    let mut results = HashMap::new();
    while let Some((path, result)) = tasks.next().await {
        match result {
            Ok(data_url) => {
                results.insert(path, data_url);
            }
            Err(_) => {
                results.insert(path, String::new());
            }
        }
    }
    Ok(results)
}

/// Persist a frontend-rendered PDF thumbnail in the shared thumbnail cache.
#[tauri::command]
pub async fn store_thumbnail(
    app: tauri::AppHandle,
    path: String,
    size: u32,
    data_url: String,
) -> Result<(), String> {
    const MAX_THUMB_BYTES: usize = 8 * 1024 * 1024;
    if !(1..=2048).contains(&size) {
        return Err("Invalid thumbnail size".into());
    }

    let ext = path.rsplit('.').next().unwrap_or("").to_lowercase();
    if !DOCUMENT_EXTS_RUST.contains(&ext.as_str()) {
        return Err("Unsupported document type for stored thumbnail".into());
    }

    let payload = data_url
        .strip_prefix("data:image/jpeg;base64,")
        .ok_or("Expected a JPEG data URL")?;
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(payload.as_bytes())
        .map_err(|e| format!("Invalid thumbnail data: {e}"))?;
    if bytes.is_empty() || bytes.len() > MAX_THUMB_BYTES {
        return Err("Invalid thumbnail size".into());
    }

    let cache_dir = thumb_cache_dir(&app).to_path_buf();
    tauri::async_runtime::spawn_blocking(move || -> Result<(), String> {
        let canonical = canonicalize_path(&path)?;
        let path = canonical.to_string_lossy();
        let mtime = source_mtime(&canonical);
        let hash = hash_path_xxh3(&path);
        let cache_key = format!("{hash}_{mtime}_{THUMB_VERSION}_{size}");
        let thumb_path = cache_dir.join(format!("{cache_key}.jpg"));
        let src_path = cache_dir.join(format!("{cache_key}.src"));

        fs::write(&thumb_path, &bytes).map_err(|e| format!("Failed to write thumbnail: {e}"))?;
        let _ = fs::write(&src_path, path.as_ref());
        record_cache_write(bytes.len() as u64, &cache_dir);
        Ok(())
    })
    .await
    .map_err(|e| format!("Thread join error: {e}"))?
}

/// Remove every cached thumbnail for one source path. Used when a protected
/// document is closed so its rendered pages do not outlive the viewer session.
#[tauri::command]
pub async fn remove_thumbnail(app: tauri::AppHandle, path: String) -> Result<u64, String> {
    let cache_dir = thumb_cache_dir(&app).to_path_buf();
    tauri::async_runtime::spawn_blocking(move || -> Result<u64, String> {
        let target = canonicalize_path(&path)
            .map(|p| p.to_string_lossy().to_string())
            .unwrap_or(path);
        let entries = fs::read_dir(&cache_dir).map_err(|e| e.to_string())?;
        let mut freed = 0u64;
        for entry in entries.flatten() {
            let src_path = entry.path();
            if src_path.extension().and_then(|e| e.to_str()) != Some("src") {
                continue;
            }
            let stored = match fs::read_to_string(&src_path) {
                Ok(value) => value,
                Err(_) => continue,
            };
            if stored.trim() != target {
                continue;
            }
            let thumb_path = src_path.with_extension("jpg");
            freed += fs::metadata(&thumb_path).map(|m| m.len()).unwrap_or(0);
            freed += entry.metadata().map(|m| m.len()).unwrap_or(0);
            let _ = fs::remove_file(&thumb_path);
            let _ = fs::remove_file(&src_path);
        }
        if freed > 0 {
            // Force a recount on the next cache write instead of tracking deltas.
            CACHE_USED.store(u64::MAX, Ordering::Release);
        }
        Ok(freed)
    })
    .await
    .map_err(|e| format!("Thread join error: {e}"))?
}

// Record cache entry
fn record_cache_write(written_bytes: u64, cache_dir: &Path) {
    let prev = CACHE_USED.fetch_add(written_bytes, Ordering::AcqRel);
    if prev == u64::MAX {
        // First write — sentinel wrapped; correct immediately.
        let actual = compute_cache_size(cache_dir);
        CACHE_USED.store(actual, Ordering::Release);
        // Don't check eviction here — the next write will.
        return;
    }
    let new_val = prev.saturating_add(written_bytes);
    let limit = cache_limit_bytes();
    if new_val > limit + EVICTION_MARGIN
        && CACHE_EVICTING
            .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
            .is_ok()
    {
        let guard = EvictionGuard(&CACHE_EVICTING);
        let dir = cache_dir.to_path_buf();
        let _ = std::thread::Builder::new().spawn(move || {
            let _guard = guard;
            // Recompute from disk (counter may have drifted).
            let actual = compute_cache_size(&dir);
            CACHE_USED.store(actual, Ordering::SeqCst);
            if actual > cache_limit_bytes() {
                try_evict_cache(&dir);
            }
        });
    }
}

// Cache folder size
fn compute_cache_size(cache_dir: &Path) -> u64 {
    let Ok(entries) = fs::read_dir(cache_dir) else {
        return 0;
    };
    let mut total: u64 = 0;
    for entry in entries.flatten() {
        if entry.path().extension().map_or(false, |e| e == "jpg") {
            total += entry.metadata().map(|m| m.len()).unwrap_or(0);
        }
    }
    total
}

pub fn cache_limit_bytes() -> u64 {
    CACHE_LIMIT_BYTES.load(Ordering::Relaxed)
}

// Evict oldest entries
fn try_evict_cache(cache_dir: &Path) -> u64 {
    let Ok(entries) = fs::read_dir(cache_dir) else {
        return 0;
    };
    let mut jpeg_entries: Vec<(PathBuf, SystemTime)> = Vec::new();
    let mut total: u64 = 0;
    for entry in entries.flatten() {
        let p = entry.path();
        if p.extension().map_or(false, |e| e == "jpg") {
            if let Ok(meta) = entry.metadata() {
                total += meta.len();
                if let Ok(mtime) = meta.modified() {
                    jpeg_entries.push((p, mtime));
                }
            }
        }
    }
    let limit = cache_limit_bytes();
    if total <= limit {
        CACHE_USED.store(total, Ordering::Relaxed);
        return 0;
    }
    jpeg_entries.sort_by(|a, b| a.1.cmp(&b.1));
    let mut freed: u64 = 0;
    let target = total - limit;
    for (jpg_path, _) in &jpeg_entries {
        if freed >= target {
            break;
        }
        if let Ok(meta) = jpg_path.metadata() {
            freed += meta.len();
        }
        let _ = fs::remove_file(jpg_path);
        let src_path = jpg_path.with_extension("src");
        let _ = fs::remove_file(src_path);
    }
    CACHE_USED.store(total.saturating_sub(freed), Ordering::Relaxed);
    freed
}

/// Clear cache
#[tauri::command]
pub async fn clear_thumbnail_cache(app: tauri::AppHandle) -> Result<u64, String> {
    let cache_dir = thumb_cache_dir(&app);
    if !cache_dir.exists() {
        return Ok(0);
    }
    let mut freed: u64 = 0;
    let entries = fs::read_dir(cache_dir).map_err(|e| e.to_string())?;
    for entry in entries.flatten() {
        let p = entry.path();
        let ext = p.extension().map(|e| e.to_os_string()).unwrap_or_default();
        if ext == "jpg" || ext == "src" {
            freed += entry.metadata().map(|m| m.len()).unwrap_or(0);
            let _ = fs::remove_file(&p);
        }
    }
    CACHE_USED.store(0, Ordering::Relaxed);
    Ok(freed)
}

fn strip_dir_prefix<'a>(path: &'a str, dir: &str) -> Option<&'a str> {
    let dir = dir.trim_end_matches(['\\', '/']);
    if dir.is_empty() {
        return None;
    }
    let mut chars = path.char_indices();
    for expected in dir.chars() {
        let (_, actual) = chars.next()?;
        if !actual.eq_ignore_ascii_case(&expected) {
            return None;
        }
    }
    let offset = chars.next().map(|(index, _)| index).unwrap_or(path.len());
    let rest = &path[offset..];
    if rest.starts_with('\\') || rest.starts_with('/') {
        Some(rest.trim_start_matches(['\\', '/']))
    } else {
        None
    }
}

/// Migrate cache entries
#[tauri::command]
pub async fn migrate_thumbnail_cache(
    app: tauri::AppHandle,
    old_dir: String,
    new_dir: String,
) -> Result<usize, String> {
    let cache_dir = thumb_cache_dir(&app).to_path_buf();

    tauri::async_runtime::spawn_blocking(move || {
        let mut migrated = 0usize;

        let entries = fs::read_dir(&cache_dir).map_err(|e| format!("Failed to read cache: {e}"))?;

        for entry in entries {
            let entry = entry.map_err(|e| format!("Failed to read entry: {e}"))?;
            let path = entry.path();

            if path.extension().and_then(|e| e.to_str()) != Some("src") {
                continue;
            }

            let src_content = match fs::read_to_string(&path) {
                Ok(c) => c,
                Err(_) => continue,
            };
            let stored_path = src_content.trim();

            if let Some(relative) = strip_dir_prefix(stored_path, &old_dir) {
                let new_path = Path::new(&new_dir).join(relative);
                let new_path_str = new_path.to_string_lossy();
                let new_hash = hash_path_xxh3(&new_path_str);

                let filename = match path.file_stem().and_then(|s| s.to_str()) {
                    Some(f) => f.to_string(),
                    None => continue,
                };

                if let Some(pos) = filename.find('_') {
                    let rest = &filename[pos + 1..];
                    let new_filename = format!("{}_{}", new_hash, rest);

                    let jpg_path = path.with_extension("jpg");
                    let new_jpg = cache_dir.join(format!("{}.jpg", new_filename));
                    let new_src = cache_dir.join(format!("{}.src", new_filename));

                    if jpg_path.exists() && !new_jpg.exists() {
                        if fs::copy(&jpg_path, &new_jpg).is_ok() {
                            let _ = fs::write(&new_src, new_path_str.as_bytes());
                            migrated += 1;
                        }
                    }
                }
            }
        }

        Ok(migrated)
    })
    .await
    .map_err(|e| format!("Thread join error: {e}"))?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn strip_dir_prefix_respects_separators_and_case() {
        assert_eq!(
            strip_dir_prefix("C:\\Photos\\a.jpg", "C:\\Photos"),
            Some("a.jpg")
        );
        assert_eq!(
            strip_dir_prefix("c:\\photos\\sub\\a.jpg", "C:\\Photos\\"),
            Some("sub\\a.jpg")
        );
        assert_eq!(strip_dir_prefix("C:\\Photos2\\a.jpg", "C:\\Photos"), None);
        assert_eq!(strip_dir_prefix("C:\\Photos", "C:\\Photos"), None);
    }

    #[test]
    fn encodes_rgba_thumbnail_as_jpeg() {
        let img = image::DynamicImage::ImageRgba8(image::RgbaImage::from_pixel(
            8,
            8,
            image::Rgba([240, 30, 60, 128]),
        ));
        let bytes =
            encode_dynamic_image_fast_jpeg(&img, 120).expect("RGBA thumbnails must encode");
        assert!(!bytes.is_empty());
        assert_eq!(&bytes[..2], &[0xff, 0xd8]);
    }

    #[test]
    fn fast_downscaler_flattens_alpha_over_black_and_preserves_aspect() {
        let img = image::DynamicImage::ImageRgba8(image::RgbaImage::from_pixel(
            400,
            200,
            image::Rgba([255, 255, 255, 0]),
        ));
        let bytes =
            encode_dynamic_image_fast_jpeg(&img, 120).expect("fast downscale should encode");
        assert_eq!(&bytes[..2], &[0xff, 0xd8]);
        let decoded = image::load_from_memory(&bytes).expect("valid JPEG output");
        assert_eq!(decoded.width(), 240);
        assert_eq!(decoded.height(), 120);
        let px = decoded.to_rgb8().get_pixel(120, 60).0;
        assert!(px[0] <= 2 && px[1] <= 2 && px[2] <= 2, "transparent pixels must flatten to black, got {px:?}");
    }

    #[test]
    fn reuses_larger_library_thumbnail_for_thumbnail_bar() {
        let dir = std::env::temp_dir().join("vyu-thumb-reuse-test");
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();

        let hash = "0123456789abcdef";
        let mtime = 1_700_000_000u64;
        let lib_thumb = dir.join(format!("{hash}_{mtime}_{THUMB_VERSION}_384.jpg"));
        fs::write(&lib_thumb, b"\xff\xd8\xff\xd9").unwrap();

        let reused = find_existing_cached_thumb(&dir, hash, mtime, 120);
        assert_eq!(reused.as_deref(), Some(lib_thumb.as_path()));

        // A 512px request must NOT reuse a smaller 384px cache entry.
        assert!(find_existing_cached_thumb(&dir, hash, mtime, 512).is_none());

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn trims_gray_letterbox_bars_from_audio_cover_art() {
        // 100x100 square with 20px light-gray bars top & bottom around colorful art
        let mut img = image::RgbaImage::from_pixel(100, 100, image::Rgba([220, 220, 220, 255]));
        for y in 20..80 {
            for x in 0..100 {
                img.put_pixel(x, y, image::Rgba([(x * 2) as u8, 40, (y * 2) as u8, 255]));
            }
        }
        let trimmed = crate::commands::thumbnail_win::trim_cover_letterbox_bars(
            &image::DynamicImage::ImageRgba8(img),
        );
        assert_eq!(trimmed.width(), 100);
        assert_eq!(trimmed.height(), 60);
    }

    #[test]
    #[ignore]
    fn bench_thumbnail_pipeline() {
        let corpus_dir = std::env::temp_dir().join("vyu-thumb-bench");
        assert!(corpus_dir.exists(), "Run corpus generator first");

        // Initialize bundled ffmpeg path
        let res_dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("resources");
        crate::util::init_ffmpeg_path(&res_dir);

        let mut files: Vec<String> = fs::read_dir(&corpus_dir)
            .unwrap()
            .flatten()
            .map(|e| e.path().to_string_lossy().to_string())
            .collect();
        files.sort();

        let rt = tokio::runtime::Builder::new_multi_thread()
            .enable_all()
            .build()
            .unwrap();

        let bench_cache = std::env::temp_dir().join("vyu-thumb-bench-cache");
        let _ = fs::remove_dir_all(&bench_cache);
        fs::create_dir_all(&bench_cache).unwrap();

        let state = ThumbState::new();

        let run_pass = |label: &str, size: u32, paths: &[String]| {
            let t0 = std::time::Instant::now();
            let (ok_count, total_ipc_bytes): (usize, usize) = rt.block_on(async {
                let mut futs: FuturesUnordered<_> = paths
                    .iter()
                    .map(|p| {
                        let p_c = p.clone();
                        let state_ref = &state;
                        let cache_ref = bench_cache.as_path();
                        async move {
                            let r = thumbnail_for_path_inner(state_ref, cache_ref, &p_c, size).await;
                            r
                        }
                    })
                    .collect();
                let mut ok = 0usize;
                let mut ipc_bytes = 0usize;
                while let Some(res) = futs.next().await {
                    if let Ok(s) = res {
                        ipc_bytes += s.len();
                        if !s.is_empty() {
                            ok += 1;
                        }
                    }
                }
                (ok, ipc_bytes)
            });
            let elapsed_ms = t0.elapsed().as_secs_f64() * 1000.0;
            println!(
                "[{label}] count={} ok={} elapsed={:.1}ms ({:.1} thumbs/s) ipc_payload={:.1}KB",
                paths.len(),
                ok_count,
                elapsed_ms,
                (paths.len() as f64) / (elapsed_ms / 1000.0).max(0.0001),
                (total_ipc_bytes as f64) / 1024.0
            );
        };

        // Per-category cold at size 384 (Library)
        for (cat, exts) in [
            ("JPEG", &["jpg"][..]),
            ("PNG", &["png"][..]),
            ("WEBP", &["webp"][..]),
            ("MP4", &["mp4"][..]),
            ("MKV", &["mkv"][..]),
            ("MP3_NOCOVER", &["nocover"][..]),
            ("MP3_COVER", &["cover_"][..]),
        ] {
            let subset: Vec<String> = files
                .iter()
                .filter(|f| {
                    let lower = f.to_lowercase();
                    exts.iter().any(|e| lower.contains(e))
                })
                .cloned()
                .collect();
            run_pass(&format!("COLD_384_{cat}"), 384, &subset);
        }

        // Clear cache and run full mixed corpus at 120 (ThumbnailBar) and 384 (Library)
        let _ = fs::remove_dir_all(&bench_cache);
        fs::create_dir_all(&bench_cache).unwrap();
        run_pass("FULL_COLD_120_BAR", 120, &files);
        run_pass("FULL_WARM_120_BAR", 120, &files);

        let _ = fs::remove_dir_all(&bench_cache);
        fs::create_dir_all(&bench_cache).unwrap();
        run_pass("FULL_COLD_384_LIB", 384, &files);
        run_pass("FULL_WARM_384_LIB", 384, &files);

        let _ = fs::remove_dir_all(&bench_cache);
    }
}
