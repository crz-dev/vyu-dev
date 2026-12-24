use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::OnceLock;
use std::time::{Duration, Instant};
use xxhash_rust::xxh3::xxh3_64;

use image::ImageDecoder as _;

use crate::constants::{BELOW_NORMAL_PRIORITY_CLASS, CREATE_NO_WINDOW};
#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;

static BUNDLED_FFMPEG_DIR: OnceLock<Option<PathBuf>> = OnceLock::new();

/// Returned instead of a bare executable name when no bundled FFmpeg was found
/// in a release build. The angle brackets make this an invalid Windows filename,
/// so spawning fails and callers report FFmpeg as unavailable instead of
/// silently trusting a PATH binary that was never integrity-checked.
const MISSING_FFMPEG_EXE: &str = "<ffmpeg-unavailable>";
const MISSING_FFPROBE_EXE: &str = "<ffprobe-unavailable>";

fn find_ffmpeg_dir(dir: &Path) -> Option<PathBuf> {
    let ffmpeg = dir.join("ffmpeg.exe");
    let ffprobe = dir.join("ffprobe.exe");
    const MIN_SIZE: u64 = 1_000_000;
    if ffmpeg.exists()
        && ffprobe.exists()
        && ffmpeg.metadata().map(|m| m.len()).unwrap_or(0) >= MIN_SIZE
        && ffprobe.metadata().map(|m| m.len()).unwrap_or(0) >= MIN_SIZE
    {
        return Some(dir.to_path_buf());
    }
    None
}

// Bundled FFmpeg path
pub fn init_ffmpeg_path(resource_dir: &Path) {
    let dir = find_ffmpeg_dir(resource_dir).or_else(|| {
        // Nested resources/ (some Tauri configurations use a subdirectory)
        find_ffmpeg_dir(&resource_dir.join("resources"))
    });
    // Dev mode: resource_dir is the binary dir (target/debug), real resources
    // live in the source tree. Debug-only: env! embeds the local build path.
    #[cfg(debug_assertions)]
    let dir = dir
        .or_else(|| find_ffmpeg_dir(&Path::new(env!("CARGO_MANIFEST_DIR")).join("resources")));
    _ = BUNDLED_FFMPEG_DIR.set(dir);
}

/// Directory containing the bundled FFmpeg binaries, if one was found at startup.
pub fn bundled_ffmpeg_dir() -> Option<PathBuf> {
    BUNDLED_FFMPEG_DIR.get().cloned().flatten()
}

/// Cache filename hash
pub fn hash_path_xxh3(path: &str) -> String {
    format!("{:016x}", xxh3_64(path.as_bytes()))
}

pub const IMAGE_MAX_DIMENSION: u32 = 32_768;
pub const IMAGE_MAX_ALLOC: u64 = 512 * 1024 * 1024;

/// Decode limits shared by every image-crate decode path. A malformed header
/// cannot request a multi-gigabyte allocation before the decoder is rejected.
pub fn image_limits() -> image::Limits {
    let mut limits = image::Limits::default();
    limits.max_image_width = Some(IMAGE_MAX_DIMENSION);
    limits.max_image_height = Some(IMAGE_MAX_DIMENSION);
    limits.max_alloc = Some(IMAGE_MAX_ALLOC);
    limits
}

fn image_error_string(error: image::ImageError) -> String {
    match error {
        image::ImageError::Limits(_) => {
            "Image dimensions or memory exceed the safe decode limit".to_string()
        }
        other => other.to_string(),
    }
}

/// Decode an image by sniffing its content instead of trusting the extension.
/// This keeps JPEG aliases such as `.jfif` working with the image crate.
pub fn open_image_auto(path: &Path) -> Result<image::DynamicImage, image::ImageError> {
    let reader = image::ImageReader::open(path)?.with_guessed_format()?;
    let mut decoder = reader.into_decoder()?;
    decoder.set_limits(image_limits())?;
    image::DynamicImage::from_decoder(decoder)
}

/// EXR and Radiance HDR store linear light, which looks far too dark when it is
/// written to an 8-bit image as is. Returns the FFmpeg filter that converts it.
pub fn linear_light_filter(path: &str) -> Option<&'static str> {
    let ext = path.rsplit('.').next().unwrap_or("").to_ascii_lowercase();
    matches!(ext.as_str(), "exr" | "hdr").then_some(
        "format=gbrpf32le,zscale=tin=linear:t=iec61966-2-1:pin=bt709:p=bt709:m=gbr:r=full,format=gbrp",
    )
}

/// Decode image bytes with the shared safety limits and clear limit errors.
pub fn decode_image_bytes(bytes: &[u8]) -> Result<image::DynamicImage, String> {
    let reader = image::ImageReader::new(std::io::Cursor::new(bytes))
        .with_guessed_format()
        .map_err(|e| e.to_string())?;
    let mut decoder = reader.into_decoder().map_err(image_error_string)?;
    decoder.set_limits(image_limits()).map_err(image_error_string)?;
    image::DynamicImage::from_decoder(decoder).map_err(image_error_string)
}

/// Flatten an alpha channel onto black. JPEG cannot store alpha, and ignoring
/// the channel preserves the RGB of fully transparent pixels (usually white),
/// which made transparent cover padding look like opaque white bars.
pub fn flatten_alpha_over_black(img: &image::DynamicImage) -> Option<image::DynamicImage> {
    if !img.color().has_alpha() {
        return None;
    }
    let rgba = img.to_rgba8();
    let (width, height) = rgba.dimensions();
    let mut rgb = image::RgbImage::new(width, height);
    for (x, y, pixel) in rgba.enumerate_pixels() {
        let alpha = pixel[3] as u32;
        rgb.put_pixel(
            x,
            y,
            image::Rgb([
                ((pixel[0] as u32 * alpha + 127) / 255) as u8,
                ((pixel[1] as u32 * alpha + 127) / 255) as u8,
                ((pixel[2] as u32 * alpha + 127) / 255) as u8,
            ]),
        );
    }
    Some(image::DynamicImage::ImageRgb8(rgb))
}

/// Copy a file into the Vyu temp `originals` folder so an in-place rewrite can
/// be recovered. A failed copy leaves no partial backup behind.
pub fn backup_original(path: &Path) -> Result<(), String> {
    let temp_dir = std::env::temp_dir().join("Vyu-temp").join("originals");
    fs::create_dir_all(&temp_dir).map_err(|e| format!("Failed to create backup dir: {e}"))?;
    let ext = path.extension().and_then(|e| e.to_str()).unwrap_or("bak");
    let hash = hash_path_xxh3(&path.to_string_lossy());
    let backup_path = temp_dir.join(format!("{}.{}", hash, ext));
    // Keep the first backup: a second edit must not replace the true original
    // with an already-modified copy.
    if backup_path.exists() {
        return Ok(());
    }
    if let Err(e) = fs::copy(path, &backup_path) {
        let _ = fs::remove_file(&backup_path);
        return Err(format!("Failed to backup PDF: {e}"));
    }
    Ok(())
}

/// Canonicalize path
pub fn canonicalize_path(path: &str) -> Result<PathBuf, String> {
    let p = Path::new(path);
    if !p.exists() {
        return Err("File does not exist".into());
    }
    std::fs::canonicalize(p).map_err(|e| format!("Failed to resolve path: {e}"))
}

pub fn format_clip_tag(seconds: f64) -> String {
    let safe = if seconds.is_finite() && seconds > 0.0 {
        seconds.floor() as u64
    } else {
        0
    };
    let h = safe / 3600;
    let m = (safe % 3600) / 60;
    let s = safe % 60;
    if h > 0 {
        format!("{:02}-{:02}-{:02}", h, m, s)
    } else {
        format!("{:02}-{:02}", m, s)
    }
}

pub fn sanitize_segments(
    mut segments: Vec<crate::types::ClipSegment>,
) -> Vec<crate::types::ClipSegment> {
    segments.sort_by(|a, b| {
        a.start
            .partial_cmp(&b.start)
            .unwrap_or(std::cmp::Ordering::Equal)
    });
    segments
        .into_iter()
        .filter_map(|s| {
            if !s.start.is_finite() || !s.end.is_finite() {
                return None;
            }
            if s.end <= s.start + 0.04 {
                return None;
            }
            Some(crate::types::ClipSegment {
                start: s.start.max(0.0),
                end: s.end.max(0.0),
            })
        })
        .collect()
}

/// Validate a single cut keep-region. Returns the clamped `(start, end)` pair
/// when the range is finite, ordered, and longer than the FFmpeg minimum.
pub fn sanitize_cut_range(start: f64, end: f64) -> Option<(f64, f64)> {
    if !start.is_finite() || !end.is_finite() {
        return None;
    }
    let start = start.max(0.0);
    let end = end.max(0.0);
    if end <= start + 0.04 {
        return None;
    }
    Some((start, end))
}

/// Windows can briefly hold the source open; retry before giving up.
pub fn replace_with_temp(temp: &Path, target: &Path) -> Result<(), String> {
    let mut last_error = String::new();
    for _ in 0..10 {
        match fs::rename(temp, target) {
            Ok(()) => return Ok(()),
            Err(e) => {
                last_error = e.to_string();
                std::thread::sleep(Duration::from_millis(100));
            }
        }
    }
    Err(format!("Failed to replace original file: {last_error}"))
}

/// Produces `target` through a staged file, so a failed or interrupted write
/// never leaves a truncated file at the final path or destroys an existing one.
pub fn write_staged<T>(
    target: &Path,
    write: impl FnOnce(&Path) -> Result<T, String>,
) -> Result<T, String> {
    let parent = target
        .parent()
        .filter(|parent| !parent.as_os_str().is_empty())
        .unwrap_or_else(|| Path::new("."));
    let name = target.file_name().ok_or("Output path has no file name")?;
    // Stage inside a subdirectory so the folder watcher never sees a
    // media-extension temp file as a new sibling.
    let stage = parent.join(format!(".vyu-out-{}", uuid::Uuid::new_v4().simple()));
    fs::create_dir_all(&stage).map_err(|e| format!("Failed to create output folder: {e}"))?;
    let temp = stage.join(name);
    let result = write(&temp).and_then(|value| {
        if fs::metadata(&temp).map(|meta| meta.len()).unwrap_or(0) == 0 {
            return Err("The output file is empty".into());
        }
        replace_with_temp(&temp, target)?;
        Ok(value)
    });
    let _ = fs::remove_dir_all(&stage);
    result
}

pub fn unique_path(path: PathBuf) -> Result<PathBuf, String> {
    if !path.exists() {
        return Ok(path);
    }
    let stem = path
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("output")
        .to_string();
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_string();
    let parent = path
        .parent()
        .unwrap_or_else(|| Path::new("."))
        .to_path_buf();

    // Exponential probe (1, 2, 4, 8…) finds upper bound, then binary search narrows to first gap
    // Avoids O(n) scan when many numbered suffixes already exist
    let mut prev_existing = 0u64;
    let mut i = 1u64;
    let mut high: Option<u64> = None;
    loop {
        let name = if ext.is_empty() {
            format!("{stem}({i})")
        } else {
            format!("{stem}({i}).{ext}")
        };
        if !parent.join(&name).exists() {
            high = Some(i);
            break;
        }
        if i == 10000 {
            break;
        }
        prev_existing = i;
        i = (i << 1).min(10000);
    }

    let candidate = match high {
        Some(h) => {
            let mut lo = prev_existing + 1;
            let mut hi = h;
            while lo < hi {
                let mid = lo + (hi - lo) / 2;
                let name = if ext.is_empty() {
                    format!("{stem}({mid})")
                } else {
                    format!("{stem}({mid}).{ext}")
                };
                if parent.join(&name).exists() {
                    lo = mid + 1;
                } else {
                    hi = mid;
                }
            }
            let name = if ext.is_empty() {
                format!("{stem}({lo})")
            } else {
                format!("{stem}({lo}).{ext}")
            };
            parent.join(name)
        }
        None => {
            return Err(format!(
                "Could not find an available output name for {}",
                path.display()
            ))
        }
    };
    Ok(candidate)
}

static FFMPEG_PATH: OnceLock<&'static str> = OnceLock::new();
static FFPROBE_PATH: OnceLock<&'static str> = OnceLock::new();

fn ffmpeg_path() -> &'static str {
    FFMPEG_PATH.get_or_init(|| {
        bundled_ffmpeg_dir()
            .and_then(|dir| leak_path(dir.join("ffmpeg.exe")))
            .unwrap_or(if cfg!(debug_assertions) {
                "ffmpeg"
            } else {
                MISSING_FFMPEG_EXE
            })
    })
}

fn ffprobe_path() -> &'static str {
    FFPROBE_PATH.get_or_init(|| {
        bundled_ffmpeg_dir()
            .and_then(|dir| leak_path(dir.join("ffprobe.exe")))
            .unwrap_or(if cfg!(debug_assertions) {
                "ffprobe"
            } else {
                MISSING_FFPROBE_EXE
            })
    })
}

fn leak_path(path: PathBuf) -> Option<&'static str> {
    path.to_str()
        .map(|text| Box::leak(text.to_string().into_boxed_str()) as &'static str)
}

pub fn ffmpeg_command() -> Command {
    let mut cmd = Command::new(ffmpeg_path());
    #[cfg(target_os = "windows")]
    cmd.creation_flags(CREATE_NO_WINDOW);
    cmd
}

/// Spawn FFmpeg at below-normal OS priority so background thumbnail jobs never
/// throttle the user's PC or compete with foreground playback.
pub fn ffmpeg_command_low_priority() -> Command {
    let mut cmd = Command::new(ffmpeg_path());
    #[cfg(target_os = "windows")]
    cmd.creation_flags(CREATE_NO_WINDOW | BELOW_NORMAL_PRIORITY_CLASS);
    cmd
}

pub fn ffprobe_command() -> Command {
    let mut cmd = Command::new(ffprobe_path());
    #[cfg(target_os = "windows")]
    cmd.creation_flags(CREATE_NO_WINDOW | BELOW_NORMAL_PRIORITY_CLASS);
    cmd
}

pub fn ffmpeg_binary_path() -> &'static str {
    ffmpeg_path()
}

pub fn ffprobe_binary_path() -> &'static str {
    ffprobe_path()
}

static FFMPEG_VERSION: OnceLock<String> = OnceLock::new();
static FFPROBE_VERSION: OnceLock<String> = OnceLock::new();

pub fn ffmpeg_version() -> String {
    FFMPEG_VERSION
        .get_or_init(|| {
            ffmpeg_command()
                .args(["-hide_banner", "-version"])
                .output()
                .ok()
                .filter(|output| output.status.success())
                .and_then(|output| {
                    String::from_utf8(output.stdout)
                        .ok()
                        .and_then(|text| text.lines().next().map(str::to_string))
                })
                .unwrap_or_else(|| "Unavailable".to_string())
        })
        .clone()
}

pub fn ffprobe_version() -> String {
    FFPROBE_VERSION
        .get_or_init(|| {
            ffprobe_command()
                .args(["-hide_banner", "-version"])
                .output()
                .ok()
                .filter(|output| output.status.success())
                .and_then(|output| {
                    String::from_utf8(output.stdout)
                        .ok()
                        .and_then(|text| text.lines().next().map(str::to_string))
                })
                .unwrap_or_else(|| "Unavailable".to_string())
        })
        .clone()
}

static HARDWARE_H264_ENCODERS: OnceLock<Vec<&'static str>> = OnceLock::new();

pub fn hardware_h264_encoders() -> &'static [&'static str] {
    HARDWARE_H264_ENCODERS.get_or_init(|| {
        let Ok(output) = ffmpeg_command()
            .args(["-hide_banner", "-encoders"])
            .output()
        else {
            return Vec::new();
        };
        let text = String::from_utf8_lossy(&output.stdout);
        ["h264_nvenc", "h264_qsv", "h264_amf"]
            .into_iter()
            .filter(|encoder| text.lines().any(|line| line.contains(encoder)))
            .collect()
    })
}

pub fn preferred_hardware_h264_encoder() -> Option<&'static str> {
    hardware_h264_encoders().first().copied()
}

pub fn resolve_hardware_h264_encoder(requested: Option<&str>) -> Option<&'static str> {
    match requested {
        Some("auto") | None => preferred_hardware_h264_encoder(),
        Some(name) => hardware_h264_encoders()
            .iter()
            .copied()
            .find(|encoder| *encoder == name)
            .or_else(preferred_hardware_h264_encoder),
    }
}

/// Run ffmpeg with timeout
pub fn run_ffmpeg(
    args: &[&str],
    output_path: &Path,
    timeout: Duration,
) -> Result<Option<String>, String> {
    run_ffmpeg_with_cmd(ffmpeg_command(), args, output_path, timeout)
}

/// Run ffmpeg at below-normal OS priority with suppressed stdio so background
/// thumbnail fallbacks never throttle the user's PC.
pub fn run_ffmpeg_low_priority(
    args: &[&str],
    output_path: &Path,
    timeout: Duration,
) -> Result<Option<String>, String> {
    let mut cmd = ffmpeg_command_low_priority();
    cmd.stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null());
    run_ffmpeg_with_cmd(cmd, args, output_path, timeout)
}

fn run_ffmpeg_with_cmd(
    mut cmd: Command,
    args: &[&str],
    output_path: &Path,
    timeout: Duration,
) -> Result<Option<String>, String> {
    let mut child = cmd
        .args(args)
        .spawn()
        .map_err(|e| format!("Failed to spawn ffmpeg: {e}"))?;

    let start = Instant::now();
    let mut sleep_ms = 1u64;
    loop {
        match child.try_wait() {
            Ok(Some(exit_status)) => {
                if exit_status.success() {
                    return Ok(Some(output_path.to_string_lossy().to_string()));
                }
                let _ = fs::remove_file(output_path);
                return Ok(None);
            }
            Ok(None) => {
                let elapsed = start.elapsed();
                if elapsed > timeout {
                    let _ = child.kill();
                    let _ = child.wait();
                    let _ = fs::remove_file(output_path);
                    return Ok(None);
                }
                std::thread::sleep(Duration::from_millis(sleep_ms));
                // Adaptive sleep: 1ms for first 100ms, 10ms for next 1s, then 100ms
                if elapsed < Duration::from_millis(100) {
                    sleep_ms = 1;
                } else if elapsed < Duration::from_secs(1) {
                    sleep_ms = 10;
                } else {
                    sleep_ms = 100;
                }
            }
            Err(e) => {
                let _ = child.kill();
                let _ = child.wait();
                let _ = fs::remove_file(output_path);
                return Err(format!("ffmpeg error: {e}"));
            }
        }
    }
}

/// Find embedded JPEG preview stream index in RAW files
pub fn find_embedded_jpeg_stream(input: &str) -> Option<u32> {
    let output = ffprobe_command()
        .args([
            "-v",
            "error",
            "-select_streams",
            "v",
            "-show_entries",
            "stream=index,codec_name",
            "-of",
            "csv=p=0",
            input,
        ])
        .output()
        .ok()?;
    let stdout = String::from_utf8_lossy(&output.stdout);
    for line in stdout.lines() {
        let parts: Vec<&str> = line.split(',').collect();
        if parts.len() == 2 && (parts[1] == "mjpeg" || parts[1] == "jpeg") {
            if let Ok(idx) = parts[0].parse::<u32>() {
                return Some(idx);
            }
        }
    }
    None
}

pub fn format_data_url(bytes: &[u8]) -> String {
    if bytes.is_empty() {
        return String::new();
    }
    use base64::Engine as _;
    let b64 = base64::engine::general_purpose::STANDARD.encode(bytes);
    format!("data:image/jpeg;base64,{b64}")
}

pub fn cleanup_vyu_temp() {
    let temp_dir = std::env::temp_dir().join("Vyu-temp");
    let _ = std::fs::remove_dir_all(&temp_dir);
}

/// Check whether a file starts with the JPEG SOI + marker prefix (`FF D8 FF`).
pub(crate) fn is_jpeg_file(path: &Path) -> bool {
    use std::io::Read;
    let Ok(mut file) = fs::File::open(path) else {
        return false;
    };
    let mut magic = [0u8; 3];
    file.read_exact(&mut magic).is_ok() && is_jpeg_bytes(&magic)
}

pub(crate) fn is_jpeg_bytes(bytes: &[u8]) -> bool {
    bytes.starts_with(&[0xff, 0xd8, 0xff])
}

/// Extract video segment
pub fn ffmpeg_extract_segment(
    input: &Path,
    output: &Path,
    start: f64,
    end: f64,
) -> Result<(), String> {
    ensure_safe_ffmpeg_output(output)?;
    let fast_err = match ffmpeg_command()
        .args([
            "-y",
            "-hide_banner",
            "-loglevel",
            "error",
            "-ss",
            &format!("{start:.3}"),
            "-to",
            &format!("{end:.3}"),
            "-i",
            &input.to_string_lossy(),
            "-c",
            "copy",
            &output.to_string_lossy(),
        ])
        .output()
    {
        Ok(out) if out.status.success() => return Ok(()),
        Ok(out) => String::from_utf8_lossy(&out.stderr).trim().to_string(),
        Err(e) => format!("Failed to start ffmpeg: {e}"),
    };

    let fallback = ffmpeg_command()
        .args([
            "-y",
            "-hide_banner",
            "-loglevel",
            "error",
            "-ss",
            &format!("{start:.3}"),
            "-to",
            &format!("{end:.3}"),
            "-i",
            &input.to_string_lossy(),
            &output.to_string_lossy(),
        ])
        .output()
        .map_err(|e| format!("Failed to run ffmpeg fallback: {e}"))?;

    if fallback.status.success() {
        Ok(())
    } else {
        // Every caller passes a new or temporary path, so this is our partial file.
        let _ = fs::remove_file(output);
        let fallback_err = String::from_utf8_lossy(&fallback.stderr).trim().to_string();
        Err(format!(
            "Stream copy failed ({fast_err}); fallback re-encode also failed ({fallback_err})"
        ))
    }
}

/// Check cache freshness
pub fn check_cache(path: &Path, cache_dir: &Path, ext: &str) -> Option<PathBuf> {
    let hash = hash_path_xxh3(&path.to_string_lossy());
    let cached = cache_dir.join(format!("{hash}.{ext}"));
    if !cached.exists() {
        return None;
    }
    let (Ok(src_meta), Ok(cached_meta)) = (fs::metadata(path), fs::metadata(&cached)) else {
        return None;
    };
    let (Ok(src_time), Ok(cached_time)) = (src_meta.modified(), cached_meta.modified()) else {
        return None;
    };
    if cached_time >= src_time {
        Some(cached)
    } else {
        None
    }
}

/// FFmpeg parses arguments that start with `-` as options, so a user-chosen
/// output path must never be passed to it in that form.
pub fn ensure_safe_ffmpeg_output(path: &Path) -> Result<(), String> {
    if path.as_os_str().to_string_lossy().starts_with('-') {
        return Err("Output name cannot start with '-'".into());
    }
    Ok(())
}

/// Resolve output path
pub fn resolve_output_path(
    input: &Path,
    output_dir: &str,
    custom_output: Option<&str>,
    suffix: &str,
    ext: &str,
) -> PathBuf {
    match custom_output {
        Some(p) => {
            let pb = PathBuf::from(p);
            if let Some(parent) = pb.parent() {
                if !parent.exists() {
                    let _ = fs::create_dir_all(parent);
                }
            }
            pb
        }
        None => {
            let out_dir = PathBuf::from(output_dir);
            if !out_dir.exists() {
                let _ = fs::create_dir_all(&out_dir);
            }
            let base_name = input
                .file_stem()
                .and_then(|s| s.to_str())
                .unwrap_or("output")
                .to_string();
            let out_name = format!("{}{}.{}", base_name, suffix, ext);
            out_dir.join(&out_name)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn image_limits_are_bounded() {
        let limits = image_limits();
        assert_eq!(limits.max_image_width, Some(32_768));
        assert_eq!(limits.max_image_height, Some(32_768));
        assert_eq!(limits.max_alloc, Some(512 * 1024 * 1024));
    }

    #[test]
    fn empty_thumbnail_bytes_are_not_a_data_url() {
        assert_eq!(format_data_url(&[]), "");
        assert!(format_data_url(&[1, 2, 3]).starts_with("data:image/jpeg;base64,"));
    }

    #[test]
    fn flattens_alpha_onto_black() {
        let mut rgba = image::RgbaImage::new(4, 4);
        for y in 1..3 {
            for x in 1..3 {
                rgba.put_pixel(x, y, image::Rgba([200, 40, 20, 255]));
            }
        }
        let img = image::DynamicImage::ImageRgba8(rgba);
        let flat = flatten_alpha_over_black(&img).expect("alpha image");
        let rgb = flat.to_rgb8();
        assert_eq!(rgb.get_pixel(0, 0)[0], 0);
        assert_eq!(rgb.get_pixel(1, 1)[0], 200);
        assert_eq!(rgb.get_pixel(1, 1)[1], 40);
    }

    #[test]
    fn staged_write_keeps_existing_file_on_failure() {
        let dir = std::env::temp_dir().join(format!("vyu-staged-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        let target = dir.join("clip.mp4");
        fs::write(&target, b"original").unwrap();

        let failed = write_staged(&target, |temp| {
            fs::write(temp, b"partial").unwrap();
            Err::<(), _>("boom".to_string())
        });
        assert!(failed.is_err());
        assert_eq!(fs::read(&target).unwrap(), b"original");

        let empty = write_staged(&target, |temp| fs::write(temp, b"").map_err(|e| e.to_string()));
        assert!(empty.is_err());
        assert_eq!(fs::read(&target).unwrap(), b"original");

        write_staged(&target, |temp| fs::write(temp, b"new").map_err(|e| e.to_string())).unwrap();
        assert_eq!(fs::read(&target).unwrap(), b"new");
        assert_eq!(fs::read_dir(&dir).unwrap().count(), 1);
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn rejects_option_like_output_paths() {
        assert!(ensure_safe_ffmpeg_output(Path::new("-output.mp4")).is_err());
        assert!(ensure_safe_ffmpeg_output(Path::new("C:\\Media\\output.mp4")).is_ok());
        assert!(ensure_safe_ffmpeg_output(Path::new("output.mp4")).is_ok());
    }

    #[test]
    fn unique_path_picks_first_available_index() {
        let dir = std::env::temp_dir().join(format!("vyu-unique-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();

        let base = dir.join("clip.mp4");
        assert_eq!(unique_path(base.clone()).unwrap(), base);

        fs::write(base.clone(), b"").unwrap();
        assert_eq!(unique_path(base.clone()).unwrap(), dir.join("clip(1).mp4"));

        fs::write(dir.join("clip(1).mp4"), b"").unwrap();
        assert_eq!(unique_path(base.clone()).unwrap(), dir.join("clip(2).mp4"));

        fs::write(dir.join("clip(2).mp4"), b"").unwrap();
        assert_eq!(unique_path(base.clone()).unwrap(), dir.join("clip(3).mp4"));

        fs::write(dir.join("clip(3).mp4"), b"").unwrap();
        assert_eq!(unique_path(base).unwrap(), dir.join("clip(4).mp4"));

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn unique_path_reaches_indices_above_8192() {
        let dir = std::env::temp_dir().join(format!("vyu-unique-high-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();

        let base = dir.join("item.txt");
        fs::write(&base, b"").unwrap();
        for exp in 0..=13 {
            let idx = 1u64 << exp; // 1, 2, 4, ..., 8192
            fs::write(dir.join(format!("item({idx}).txt")), b"").unwrap();
        }
        // Binary search probes midpoint of [8193, 10000]; none exist so it lands on 8193.
        assert_eq!(unique_path(base).unwrap(), dir.join("item(8193).txt"));

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn test_hash_path_xxh3_deterministic() {
        let a = hash_path_xxh3("hello");
        let b = hash_path_xxh3("hello");
        assert_eq!(a, b);
    }

    #[test]
    fn test_hash_path_xxh3_different_inputs() {
        let a = hash_path_xxh3("foo");
        let b = hash_path_xxh3("bar");
        assert_ne!(a, b);
    }

    #[test]
    fn test_format_clip_tag_normal() {
        assert_eq!(format_clip_tag(0.0), "00-00");
        assert_eq!(format_clip_tag(59.0), "00-59");
        assert_eq!(format_clip_tag(3661.0), "01-01-01");
        assert_eq!(format_clip_tag(59.9), "00-59");
    }

    #[test]
    fn test_format_clip_tag_negative() {
        assert_eq!(format_clip_tag(-5.0), "00-00");
    }

    #[test]
    fn test_format_clip_tag_infinite() {
        assert_eq!(format_clip_tag(f64::INFINITY), "00-00");
        assert_eq!(format_clip_tag(f64::NEG_INFINITY), "00-00");
        assert_eq!(format_clip_tag(f64::NAN), "00-00");
    }

    #[test]
    fn test_sanitize_segments_empty() {
        let result = sanitize_segments(vec![]);
        assert!(result.is_empty());
    }

    #[test]
    fn test_sanitize_segments_sorts_and_filters() {
        use crate::types::ClipSegment;
        let input = vec![
            ClipSegment {
                start: 10.0,
                end: 20.0,
            },
            ClipSegment {
                start: 5.0,
                end: 15.0,
            },
            ClipSegment {
                start: 0.0,
                end: 0.03,
            },
            ClipSegment {
                start: f64::NAN,
                end: 10.0,
            },
        ];
        let result = sanitize_segments(input);
        assert_eq!(result.len(), 2);
        assert_eq!(result[0].start, 5.0);
        assert_eq!(result[1].start, 10.0);
    }

    #[test]
    fn test_sanitize_segments_clips_negative() {
        use crate::types::ClipSegment;
        let input = vec![ClipSegment {
            start: -5.0,
            end: 10.0,
        }];
        let result = sanitize_segments(input);
        assert_eq!(result.len(), 1);
        assert_eq!(result[0].start, 0.0);
    }

    #[test]
    fn test_sanitize_cut_range_valid() {
        assert_eq!(sanitize_cut_range(5.0, 10.0), Some((5.0, 10.0)));
        assert_eq!(sanitize_cut_range(-2.0, 10.0), Some((0.0, 10.0)));
    }

    #[test]
    fn test_sanitize_cut_range_rejects_invalid() {
        assert_eq!(sanitize_cut_range(10.0, 5.0), None);
        assert_eq!(sanitize_cut_range(5.0, 5.02), None);
        assert_eq!(sanitize_cut_range(f64::NAN, 10.0), None);
        assert_eq!(sanitize_cut_range(0.0, f64::INFINITY), None);
        assert_eq!(sanitize_cut_range(-10.0, -5.0), None);
    }
}
