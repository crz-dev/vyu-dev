use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use crate::types::{FixResult, MediaKind};
use crate::util::{
    ensure_safe_ffmpeg_output, ffmpeg_command, hash_path_xxh3, open_image_auto, replace_with_temp,
    unique_path,
};

fn fix_image(input: &Path, output: &Path) -> Result<(), String> {
    let img = open_image_auto(input).map_err(|e| format!("Failed to open image: {e}"))?;
    let ext = output
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    let result = if ext == "jfif" {
        img.save_with_format(output, image::ImageFormat::Jpeg)
    } else {
        img.save(output)
    };
    result.map_err(|e| format!("Failed to save fixed image: {e}"))
}

fn fix_video_audio(input: &Path, output: &Path) -> Result<(), String> {
    ensure_safe_ffmpeg_output(output)?;
    let remux = ffmpeg_command()
        .args([
            "-y",
            "-hide_banner",
            "-loglevel",
            "error",
            "-i",
            &input.to_string_lossy(),
            "-c",
            "copy",
            "-map",
            "0",
            &output.to_string_lossy(),
        ])
        .output()
        .map_err(|e| format!("Failed to start ffmpeg: {e}"))?;

    if remux.status.success() {
        return Ok(());
    }

    let reencode = ffmpeg_command()
        .args([
            "-y",
            "-hide_banner",
            "-loglevel",
            "error",
            "-err_detect",
            "ignore_err",
            "-i",
            &input.to_string_lossy(),
            &output.to_string_lossy(),
        ])
        .output()
        .map_err(|e| format!("Failed to start ffmpeg re-encode: {e}"))?;

    if reencode.status.success() {
        Ok(())
    } else {
        let stderr = String::from_utf8_lossy(&reencode.stderr).trim().to_string();
        Err(format!("Failed to fix media: {stderr}"))
    }
}

fn fix_document(input: &Path, output: &Path) -> Result<(), String> {
    let mut file = fs::File::open(input).map_err(|e| format!("Failed to read document: {e}"))?;
    let mut header = [0u8; 5];
    if file.read_exact(&mut header).is_err() || &header != b"%PDF-" {
        return Err("Not a valid PDF file (missing %PDF- header)".into());
    }
    fs::copy(input, output)
        .map(|_| ())
        .map_err(|e| format!("Failed to write fixed document: {e}"))
}

#[tauri::command]
pub async fn fix_media(path: String, mode: String) -> Result<FixResult, String> {
    tauri::async_runtime::spawn_blocking(move || fix_media_sync(path, mode))
        .await
        .map_err(|e| format!("Thread join error: {e}"))?
}

fn fix_media_sync(path: String, mode: String) -> Result<FixResult, String> {
    let input = PathBuf::from(&path);
    if !input.exists() {
        return Ok(FixResult {
            success: false,
            output_path: String::new(),
            error: "Source file does not exist".into(),
        });
    }

    let ext = input
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_lowercase();
    let kind = MediaKind::from_ext(&ext);

    let parent = input
        .parent()
        .unwrap_or_else(|| Path::new("."))
        .to_path_buf();
    let stem = input
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("fixed")
        .to_string();

    let output_path = if mode == "copy" {
        let fixed_name = format!("{stem}_fixed.{ext}");
        unique_path(parent.join(&fixed_name))?
    } else {
        let hash = hash_path_xxh3(&format!(
            "{}:{}",
            path,
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .map(|d| d.as_nanos())
                .unwrap_or(0)
        ));
        parent.join(format!(".vyu-fix-{hash}.{ext}"))
    };

    let fix_result: Result<(), String> = if kind.is_image && !kind.is_ffmpeg_image && !kind.is_raw {
        fix_image(&input, &output_path)
    } else if kind.is_video || kind.is_audio || kind.is_ffmpeg_image || kind.is_raw {
        fix_video_audio(&input, &output_path)
    } else if kind.is_document {
        fix_document(&input, &output_path)
    } else {
        Err(format!("Unsupported file type: .{ext}"))
    };

    match fix_result {
        Ok(()) => {
            if mode == "replace" {
                if let Err(e) = replace_with_temp(&output_path, &input) {
                    let _ = fs::remove_file(&output_path);
                    return Ok(FixResult {
                        success: false,
                        output_path: String::new(),
                        error: e,
                    });
                }
                Ok(FixResult {
                    success: true,
                    output_path: input.to_string_lossy().to_string(),
                    error: String::new(),
                })
            } else {
                Ok(FixResult {
                    success: true,
                    output_path: output_path.to_string_lossy().to_string(),
                    error: String::new(),
                })
            }
        }
        Err(e) => {
            let _ = fs::remove_file(&output_path);
            Ok(FixResult {
                success: false,
                output_path: String::new(),
                error: e,
            })
        }
    }
}
