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
use image::GenericImageView;
use tauri::Manager;

use crate::commands::comics::comic_first_page_image;
use crate::constants::{
    DOCUMENT_EXTS_RUST, FFMPEG_THUMB_TIMEOUT, THUMB_JPEG_QUALITY, THUMB_SHORT_SIDE,
};
use crate::types::{MediaKind, ThumbState};
use crate::util::{
    canonicalize_path, flatten_alpha_over_black, format_data_url, hash_path_xxh3, open_image_auto,
    run_ffmpeg,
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
/// Bump when thumbnail pixel handling changes so old cache entries stop being
/// served. Startup removes entries without this marker.
const THUMB_VERSION: &str = "v2";

fn clamp_thumb_size(size: u32) -> u32 {
    size.clamp(THUMB_MIN_SIZE, THUMB_MAX_SIZE)
}

/// Configurable cache cap (driven by System settings)
static CACHE_LIMIT_BYTES: AtomicU64 = AtomicU64::new(DEFAULT_MAX_CACHE_BYTES);
/// Total cache size tracker
static CACHE_USED: AtomicU64 = AtomicU64::new(u64::MAX);

static CACHED_THUMB_DIR: OnceLock<PathBuf> = OnceLock::new();
/// One eviction sweep at a time. Without this a burst of thumbnail writes
/// spawns a full-directory scan per write while the cache is over its limit.
static EVICTION_RUNNING: AtomicBool = AtomicBool::new(false);

/// Per-path outcome of a batch thumbnail request. `retry` distinguishes a
/// transient failure (timeout, lock, busy decoder) from a terminal "no
/// thumbnail" result so the frontend does not strand a cell in a grey state.
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ThumbnailOutcome {
    pub data_url: String,
    pub retry: bool,
}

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

fn encode_jpeg_rgb(img: &image::DynamicImage) -> Result<Vec<u8>, String> {
    // JPEG has no alpha channel. Converting to RGB here fixes PNG/WebP covers
    // and screenshots that otherwise failed with "Color(Rgba8)" and left a grey
    // placeholder forever.
    let rgb = img.to_rgb8();
    let mut jpeg_bytes: Vec<u8> = Vec::new();
    let mut encoder =
        image::codecs::jpeg::JpegEncoder::new_with_quality(&mut jpeg_bytes, THUMB_JPEG_QUALITY);
    encoder
        .encode(
            rgb.as_raw().as_slice(),
            rgb.width(),
            rgb.height(),
            image::ExtendedColorType::Rgb8,
        )
        .map_err(|e| format!("JPEG encode error: {e}"))?;
    Ok(jpeg_bytes)
}

// Encode + write thumbnail
fn encode_and_save_thumbnail(
    img: &image::DynamicImage,
    thumb_path: &Path,
    src_path: &Path,
    short_side: u32,
    orig_path: &Path,
) -> Result<Vec<u8>, String> {
    // Transparent covers usually carry transparent padding. Flatten it onto
    // black; cropping would change the aspect ratio and object-fit: cover
    // would then cut the artwork inside square library cells.
    let flattened = flatten_alpha_over_black(img);
    let source = flattened.as_ref().unwrap_or(img);

    let (w, h) = source.dimensions();
    if w <= short_side && h <= short_side {
        let jpeg_bytes = encode_jpeg_rgb(source)?;
        let _ = fs::write(thumb_path, &jpeg_bytes);
        let _ = fs::write(src_path, orig_path.to_string_lossy().as_ref());
        return Ok(jpeg_bytes);
    }
    let (nw, nh) = if w > h {
        (
            ((w as f64) * (short_side as f64) / (h as f64)).round() as u32,
            short_side,
        )
    } else if h > w {
        (
            short_side,
            ((h as f64) * (short_side as f64) / (w as f64)).round() as u32,
        )
    } else {
        (short_side, short_side)
    };
    let thumb = source.resize_exact(
        nw.max(1),
        nh.max(1),
        image::imageops::FilterType::Triangle,
    );
    let jpeg_bytes = encode_jpeg_rgb(&thumb)?;
    let _ = fs::write(thumb_path, &jpeg_bytes);
    let _ = fs::write(src_path, orig_path.to_string_lossy().as_ref());
    Ok(jpeg_bytes)
}

fn generate_video_frame(
    path: &str,
    thumb_path: &Path,
    size: u32,
) -> Result<Option<String>, String> {
    let scale = format!("scale={size}:{size}:force_original_aspect_ratio=decrease");
    let at_one_second = run_ffmpeg(
        &[
            "-y",
            "-hide_banner",
            "-loglevel",
            "error",
            "-ss",
            "1",
            "-i",
            path,
            "-vframes",
            "1",
            "-sws_flags",
            "lanczos",
            "-vf",
            &scale,
            "-q:v",
            "2",
            &thumb_path.to_string_lossy(),
        ],
        thumb_path,
        FFMPEG_THUMB_TIMEOUT,
    )?;
    if matches!(at_one_second, Some(_)) {
        return Ok(at_one_second);
    }

    // Very short clips or files whose first keyframe is past 1s produce no
    // frame at the 1s seek. Fall back to the first decodable frame.
    run_ffmpeg(
        &[
            "-y",
            "-hide_banner",
            "-loglevel",
            "error",
            "-i",
            path,
            "-vframes",
            "1",
            "-sws_flags",
            "lanczos",
            "-vf",
            &scale,
            "-q:v",
            "2",
            &thumb_path.to_string_lossy(),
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
    let scale = format!("scale={size}:{size}:force_original_aspect_ratio=decrease");
    run_ffmpeg(
        &[
            "-y",
            "-hide_banner",
            "-loglevel",
            "error",
            "-i",
            path,
            "-vframes",
            "1",
            "-sws_flags",
            "lanczos",
            "-vf",
            &scale,
            "-q:v",
            "2",
            &thumb_path.to_string_lossy(),
        ],
        thumb_path,
        FFMPEG_THUMB_TIMEOUT,
    )
}

fn try_extract_audio_cover_art(path: &str, thumb_path: &Path) -> Result<Option<String>, String> {
    let result = run_ffmpeg(
        &[
            "-y",
            "-hide_banner",
            "-loglevel",
            "error",
            "-i",
            path,
            "-an",
            "-c:v",
            "copy",
            "-q:v",
            "4",
            &thumb_path.to_string_lossy(),
        ],
        thumb_path,
        FFMPEG_THUMB_TIMEOUT,
    )?;

    if result.is_some()
        && thumb_path.exists()
        && thumb_path.metadata().map(|m| m.len()).unwrap_or(0) > 0
    {
        return Ok(result);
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
                // Coverless audio is a normal, permanent state. Returning an
                // error made every view respawn FFmpeg for the same file.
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

/// Generate the complementary thumbnail size from an already encoded primary.
fn write_complementary_from_jpeg(
    primary_jpeg: &[u8],
    cache_dir: &Path,
    hash: &str,
    mtime: u64,
    other: u32,
    orig_path: &Path,
) {
    let other_key = format!("{hash}_{mtime}_{THUMB_VERSION}_{other}");
    let other_thumb = cache_dir.join(format!("{other_key}.jpg"));
    let other_src = cache_dir.join(format!("{other_key}.src"));
    if other_thumb.exists() {
        return;
    }
    if let Ok(decoded) = image::load_from_memory(primary_jpeg) {
        let _ = encode_and_save_thumbnail(&decoded, &other_thumb, &other_src, other, orig_path);
        if let Ok(meta) = fs::metadata(&other_thumb) {
            record_cache_write(meta.len(), cache_dir);
        }
    }
}

// Complementary size for dual generation (120 ↔ 256)
fn complementary_thumb_size(size: u32) -> Option<u32> {
    if size == THUMB_SHORT_SIDE {
        Some(256)
    } else if size == 256 {
        Some(THUMB_SHORT_SIDE)
    } else {
        None
    }
}

fn source_mtime(path: &Path) -> u64 {
    fs::metadata(path)
        .and_then(|m| m.modified())
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

/// Read a cache hit without taking a generation permit. Video thumbnails share
/// a two-slot lane, so a pure cache read must not queue behind two FFmpeg jobs.
fn cached_thumbnail_bytes(cache_dir: &Path, path: &Path, hash: &str, size: u32) -> Option<Vec<u8>> {
    let thumb_path = cache_dir.join(format!(
        "{hash}_{}_{THUMB_VERSION}_{size}.jpg",
        source_mtime(path)
    ));
    fs::read(thumb_path).ok().filter(|bytes| !bytes.is_empty())
}

// PDFs are rendered by PDF.js in the frontend. Serve a previously stored
// render from the cache instead of asking the frontend to render it again.
fn cached_document_thumbnail(cache_dir: &Path, path: &str, size: u32) -> Result<String, String> {
    let mtime = source_mtime(Path::new(path));
    let hash = hash_path_xxh3(path);
    let thumb_path = cache_dir.join(format!("{hash}_{mtime}_{THUMB_VERSION}_{size}.jpg"));
    match fs::read(&thumb_path) {
        Ok(bytes) if !bytes.is_empty() => Ok(format_data_url(&bytes)),
        _ => Ok(String::new()),
    }
}

// Inner thumbnail logic shared by single and batch commands
async fn thumbnail_for_path(
    _app: &tauri::AppHandle,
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

    let use_image_crate = kind.is_image && !kind.is_ffmpeg_image && !kind.is_raw;

    // Canonicalize to ensure consistent cache keys across sessions (Windows path casing)
    let canonical = canonicalize_path(path)?;
    let path = canonical.to_string_lossy();

    if kind.is_document {
        return cached_document_thumbnail(cache_dir, &path, thumb_size);
    }

    // In-flight dedup (keyed by hash + size)
    let hash = hash_path_xxh3(&path);

    // Cache hits are pure reads; serve them before touching a generation lane.
    let fast_cache_dir = cache_dir.to_path_buf();
    let fast_path = path.to_string();
    let fast_hash = hash.clone();
    let cached = tauri::async_runtime::spawn_blocking(move || {
        cached_thumbnail_bytes(
            &fast_cache_dir,
            Path::new(&fast_path),
            &fast_hash,
            thumb_size,
        )
    })
    .await
    .ok()
    .flatten();
    if let Some(bytes) = cached {
        return Ok(format_data_url(&bytes));
    }

    let inflight_key = format!("{hash}_{thumb_size}");
    if let Some(rx) = state.inflight.register(&inflight_key).await {
        return rx
            .await
            .unwrap_or(Ok(std::sync::Arc::new(vec![])))
            .map(|bytes| format_data_url(&bytes[..]));
    }

    let sem = state.sem_for_kind(&kind);
    let _permit = match tokio::time::timeout(THUMBNAIL_JOB_TIMEOUT, sem.acquire()).await {
        Ok(Ok(permit)) => permit,
        Ok(Err(e)) => {
            state.inflight.cancel(&inflight_key).await;
            return Err(format!("Semaphore error: {e}"));
        }
        Err(_) => {
            state.inflight.cancel(&inflight_key).await;
            return Err("Timed out waiting for a thumbnail slot".into());
        }
    };

    // Generate the complementary size only when that size is also in-flight.
    // Unconditionally pre-building 256px for every 120px request wasted an
    // encode and disk write per cell after the library presets changed.
    let comp_needed = if let Some(other) = complementary_thumb_size(thumb_size) {
        let comp_key = format!("{hash}_{other}");
        state.inflight.contains(&comp_key).await
    } else {
        false
    };

    let path_c = path.to_string();
    let cache_dir_c = cache_dir.to_path_buf();

    let spawn_result = match tokio::time::timeout(
        THUMBNAIL_JOB_TIMEOUT,
        tauri::async_runtime::spawn_blocking(
            move || -> Result<(Vec<u8>, String, String), String> {
                let src_meta =
                    fs::metadata(&path_c).map_err(|e| format!("Cannot access file: {e}"))?;
                let mtime = src_meta
                    .modified()
                    .map_err(|e| format!("Cannot read mtime: {e}"))?
                    .duration_since(UNIX_EPOCH)
                    .map(|d| d.as_secs())
                    .unwrap_or(0);

                let cache_key = format!("{hash}_{mtime}_{THUMB_VERSION}_{thumb_size}");
                let thumb_path = cache_dir_c.join(format!("{cache_key}.jpg"));
                let src_path = cache_dir_c.join(format!("{cache_key}.src"));

                if thumb_path.exists() {
                    if let Ok(jpeg_bytes) = fs::read(&thumb_path) {
                        let data_url = format_data_url(&jpeg_bytes);
                        return Ok((jpeg_bytes, cache_key, data_url));
                    }
                }

                // Non-JPEG images > 50MB use FFmpeg to avoid full-resolution memory spike
                let is_jpeg = matches!(
                    path_c.rsplit('.').next().unwrap_or(""),
                    "jpg" | "jpeg" | "jfif"
                );
                let use_ffmpeg_for_large =
                    use_image_crate && !is_jpeg && src_meta.len() > 50 * 1024 * 1024;

                let jpeg_bytes: Vec<u8> = if kind.is_comic {
                    let img = comic_first_page_image(&path_c)?;
                    encode_and_save_thumbnail(
                        &img,
                        &thumb_path,
                        &src_path,
                        thumb_size,
                        Path::new(&path_c),
                    )?
                } else if use_image_crate && !use_ffmpeg_for_large {
                    // Decode once and produce both common sizes (120 + 256) from the same image
                    let decoded = open_jpeg_scaled(Path::new(&path_c), thumb_size).or_else(|_| {
                        open_image_auto(Path::new(&path_c))
                            .map_err(|e| format!("Failed to open image: {e}"))
                    });

                    match decoded {
                        Ok(img) => {
                            let primary = encode_and_save_thumbnail(
                                &img,
                                &thumb_path,
                                &src_path,
                                thumb_size,
                                Path::new(&path_c),
                            )?;

                            // Generate complementary size only when the other size is also in-flight
                            if comp_needed {
                                if let Some(other) = complementary_thumb_size(thumb_size) {
                                    let other_key = format!("{hash}_{mtime}_{THUMB_VERSION}_{other}");
                                    let other_thumb = cache_dir_c.join(format!("{other_key}.jpg"));
                                    let other_src = cache_dir_c.join(format!("{other_key}.src"));
                                    if !other_thumb.exists() {
                                        let _ = encode_and_save_thumbnail(
                                            &img,
                                            &other_thumb,
                                            &other_src,
                                            other,
                                            Path::new(&path_c),
                                        );
                                        if let Ok(meta) = fs::metadata(&other_thumb) {
                                            record_cache_write(meta.len(), &cache_dir_c);
                                        }
                                    }
                                }
                            }

                            primary
                        }
                        Err(_) => {
                            // Some standard image extensions have containers the
                            // native decoder rejects (notably ICO entries stored
                            // as non-RGBA PNG). Let FFmpeg try before giving up.
                            let primary = thumbnail_via_ffmpeg(
                                &path_c,
                                &thumb_path,
                                &src_path,
                                &kind,
                                thumb_size,
                            )?;

                            if comp_needed {
                                if let Some(other) = complementary_thumb_size(thumb_size) {
                                    write_complementary_from_jpeg(
                                        &primary,
                                        &cache_dir_c,
                                        &hash,
                                        mtime,
                                        other,
                                        Path::new(&path_c),
                                    );
                                }
                            }

                            primary
                        }
                    }
                } else {
                    let primary =
                        thumbnail_via_ffmpeg(&path_c, &thumb_path, &src_path, &kind, thumb_size)?;

                    // Generate complementary size only when the other size is also in-flight
                    if comp_needed {
                        if let Some(other) = complementary_thumb_size(thumb_size) {
                            let other_key = format!("{hash}_{mtime}_{THUMB_VERSION}_{other}");
                            let other_thumb = cache_dir_c.join(format!("{other_key}.jpg"));
                            let other_src = cache_dir_c.join(format!("{other_key}.src"));
                            if !other_thumb.exists() {
                                if let Ok(primary_jpeg) = fs::read(&thumb_path) {
                                    if let Ok(decoded) = image::load_from_memory(&primary_jpeg) {
                                        let _ = encode_and_save_thumbnail(
                                            &decoded,
                                            &other_thumb,
                                            &other_src,
                                            other,
                                            Path::new(&path_c),
                                        );
                                        if let Ok(meta) = fs::metadata(&other_thumb) {
                                            record_cache_write(meta.len(), &cache_dir_c);
                                        }
                                    }
                                }
                            }
                        }
                    }

                    primary
                };

                if let Ok(meta) = fs::metadata(&thumb_path) {
                    record_cache_write(meta.len(), &cache_dir_c);
                }

                let data_url = format_data_url(&jpeg_bytes);
                Ok((jpeg_bytes, cache_key, data_url))
            },
        ),
    )
    .await
    {
        Ok(joined) => joined,
        Err(_) => {
            state.inflight.cancel(&inflight_key).await;
            return Err("Thumbnail generation timed out".into());
        }
    };

    let (jpeg_bytes, _cache_key, data_url) = match spawn_result {
        Ok(Ok(result)) => result,
        Ok(Err(e)) => {
            state.inflight.cancel(&inflight_key).await;
            return Err(e);
        }
        Err(e) => {
            state.inflight.cancel(&inflight_key).await;
            return Err(format!("Thread join error: {e}"));
        }
    };

    state.inflight.complete(&inflight_key, Ok(jpeg_bytes)).await;

    Ok(data_url)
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
    if let Some(rx) = state.inflight.register(&inflight_key).await {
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
            state.inflight.cancel(&inflight_key).await;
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
            state.inflight.cancel(&inflight_key).await;
            return Err(e);
        }
        Err(e) => {
            state.inflight.cancel(&inflight_key).await;
            return Err(format!("Thread join error: {e}"));
        }
    };

    state
        .inflight
        .complete(&inflight_key, Ok(bytes.clone()))
        .await;
    if bytes.is_empty() {
        return Ok(String::new());
    }
    Ok(format_data_url(&bytes))
}

/// Batch thumbnail command — process multiple paths in a single IPC call.
#[tauri::command]
pub async fn get_thumbnails(
    app: tauri::AppHandle,
    state: tauri::State<'_, ThumbState>,
    paths: Vec<String>,
    size: Option<u32>,
) -> Result<HashMap<String, ThumbnailOutcome>, String> {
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
        let outcome = match result {
            Ok(data_url) => ThumbnailOutcome {
                data_url,
                retry: false,
            },
            Err(_) => {
                // Transient failure (timeout, lock, busy decoder). The frontend
                // retries with backoff instead of painting a terminal grey cell.
                ThumbnailOutcome {
                    data_url: String::new(),
                    retry: true,
                }
            }
        };
        results.insert(path, outcome);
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
        remove_thumbnail_entries(&cache_dir, &std::collections::HashSet::from([target]))
    })
    .await
    .map_err(|e| format!("Thread join error: {e}"))?
}

/// Remove cached thumbnails for several changed paths in one directory scan.
/// The folder watcher reports the exact files that changed, so this keeps the
/// cache fresh without an O(n) scan per file.
#[tauri::command]
pub async fn remove_thumbnails(
    app: tauri::AppHandle,
    paths: Vec<String>,
) -> Result<u64, String> {
    if paths.is_empty() {
        return Ok(0);
    }
    let cache_dir = thumb_cache_dir(&app).to_path_buf();
    tauri::async_runtime::spawn_blocking(move || -> Result<u64, String> {
        let targets: std::collections::HashSet<String> = paths
            .into_iter()
            .map(|path| {
                canonicalize_path(&path)
                    .map(|p| p.to_string_lossy().to_string())
                    .unwrap_or(path)
            })
            .collect();
        remove_thumbnail_entries(&cache_dir, &targets)
    })
    .await
    .map_err(|e| format!("Thread join error: {e}"))?
}

fn remove_thumbnail_entries(
    cache_dir: &Path,
    targets: &std::collections::HashSet<String>,
) -> Result<u64, String> {
    // Cache files are named `{path-hash}_{mtime}_{size}.jpg` with a matching
    // `.src` sidecar. Match the hash prefix from the directory listing instead
    // of reading every sidecar, which made an edit cost a full-cache read.
    let hashes: std::collections::HashSet<String> =
        targets.iter().map(|path| hash_path_xxh3(path)).collect();
    let entries = fs::read_dir(cache_dir).map_err(|e| e.to_string())?;
    let mut freed = 0u64;
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().into_owned();
        let Some((stem, _)) = name.split_once('_') else {
            continue;
        };
        if !hashes.contains(stem) {
            continue;
        }
        freed += entry.metadata().map(|m| m.len()).unwrap_or(0);
        let _ = fs::remove_file(entry.path());
    }
    if freed > 0 {
        // Force a recount on the next cache write instead of tracking deltas.
        CACHE_USED.store(u64::MAX, Ordering::Release);
    }
    Ok(freed)
}

// Record cache entry
fn record_cache_write(written_bytes: u64, cache_dir: &Path) {
    let prev = CACHE_USED.fetch_add(written_bytes, Ordering::AcqRel);
    if prev == u64::MAX {
        // First write — sentinel wrapped; correct immediately.
        let actual = compute_cache_size(cache_dir);
        CACHE_USED.store(actual, Ordering::Release);
        if actual > cache_limit_bytes() {
            spawn_eviction(cache_dir);
        }
        return;
    }
    let new_val = prev.wrapping_add(written_bytes);
    let limit = cache_limit_bytes();
    if new_val > limit + EVICTION_MARGIN {
        spawn_eviction(cache_dir);
    }
}

/// Coalesce eviction sweeps: a burst of writes should trigger one scan, not one
/// scan per file. Reads that update mtimes keep the hot set alive.
fn spawn_eviction(cache_dir: &Path) {
    if EVICTION_RUNNING.swap(true, Ordering::AcqRel) {
        return;
    }
    let dir = cache_dir.to_path_buf();
    let _ = std::thread::spawn(move || {
        let actual = compute_cache_size(&dir);
        CACHE_USED.store(actual, Ordering::SeqCst);
        if actual > cache_limit_bytes() {
            try_evict_cache(&dir);
        }
        EVICTION_RUNNING.store(false, Ordering::Release);
    });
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
    CACHE_USED.fetch_sub(freed, Ordering::Relaxed);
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

            if let Some(relative) = stored_path.strip_prefix(&old_dir) {
                let relative = relative.trim_start_matches('\\').trim_start_matches('/');
                let new_path = Path::new(&new_dir).join(relative);
                let new_hash = hash_path_xxh3(&new_path.to_string_lossy());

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
                        let _ = fs::copy(&jpg_path, &new_jpg);
                        let _ = fs::copy(&path, &new_src);
                        migrated += 1;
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
    fn encodes_rgba_thumbnail_as_jpeg() {
        let img = image::DynamicImage::ImageRgba8(image::RgbaImage::from_pixel(
            8,
            8,
            image::Rgba([240, 30, 60, 128]),
        ));
        let bytes = encode_jpeg_rgb(&img).expect("RGBA thumbnails must encode");
        assert!(!bytes.is_empty());
        assert_eq!(&bytes[..2], &[0xff, 0xd8]);
    }
}
