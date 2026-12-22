use std::fs;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use crate::constants::REMUX_VIDEO_EXTS_RUST;
use crate::types::{ClipProcessResult, ClipSegment, CutResult};
use crate::util::{
    ffmpeg_command, ffmpeg_extract_segment, format_clip_tag, hash_path_xxh3, replace_with_temp,
    sanitize_cut_range, sanitize_segments, unique_path,
};

#[tauri::command]
pub async fn process_video_clips(
    path: String,
    output_dir: String,
    segments: Vec<ClipSegment>,
    mode: String,
    delete_original: bool,
) -> Result<ClipProcessResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let input = PathBuf::from(&path);
        if !input.exists() {
            return Err("Source video does not exist".into());
        }
        let clean_segments = sanitize_segments(segments);
        if clean_segments.is_empty() {
            return Err("No valid clip segments selected".into());
        }
        let out_dir = if output_dir.trim().is_empty() {
            input.parent().unwrap_or(Path::new(".")).to_path_buf()
        } else {
            PathBuf::from(&output_dir)
        };
        if !out_dir.exists() {
            fs::create_dir_all(&out_dir)
                .map_err(|e| format!("Failed to create output folder: {e}"))?;
        }
        let mut ext = input
            .extension()
            .and_then(|e| e.to_str())
            .unwrap_or("mp4")
            .to_ascii_lowercase();
        if REMUX_VIDEO_EXTS_RUST.contains(&ext.as_str()) {
            ext = "mp4".to_string();
        }
        let base_name = input
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or("video")
            .to_string();
        let mut outputs: Vec<String> = Vec::new();

        if mode == "separate" {
            for (idx, seg) in clean_segments.iter().enumerate() {
                let file_name = format!(
                    "{}_clip_{:02}_{}_to_{}.{}",
                    base_name,
                    idx + 1,
                    format_clip_tag(seg.start),
                    format_clip_tag(seg.end),
                    ext
                );
                let output_path = unique_path(out_dir.join(file_name))?;
                ffmpeg_extract_segment(&input, &output_path, seg.start, seg.end)?;
                outputs.push(output_path.to_string_lossy().to_string());
            }
        } else if mode == "merge" {
            if clean_segments.len() == 1 {
                let seg = &clean_segments[0];
                let file_name = format!(
                    "{}_clip_{:02}_{}_to_{}.{}",
                    base_name,
                    1,
                    format_clip_tag(seg.start),
                    format_clip_tag(seg.end),
                    ext
                );
                let output_path = unique_path(out_dir.join(file_name))?;
                ffmpeg_extract_segment(&input, &output_path, seg.start, seg.end)?;
                outputs.push(output_path.to_string_lossy().to_string());
            } else {
                let temp_dir = std::env::temp_dir().join(format!(
                    "vyu-clips-{}",
                    hash_path_xxh3(&format!(
                        "{}:{}",
                        path,
                        SystemTime::now()
                            .duration_since(UNIX_EPOCH)
                            .map(|d| d.as_nanos())
                            .unwrap_or(0)
                    ))
                ));
                fs::create_dir_all(&temp_dir)
                    .map_err(|e| format!("Failed creating temp dir: {e}"))?;
                // Keep the whole merge in a closure so the per-operation temp
                // folder is removed on every exit path, including FFmpeg errors.
                let merged = (|| -> Result<PathBuf, String> {
                    let mut temp_files: Vec<PathBuf> = Vec::new();
                    for (idx, seg) in clean_segments.iter().enumerate() {
                        let temp_file = temp_dir.join(format!("seg-{:03}.{}", idx + 1, ext));
                        ffmpeg_extract_segment(&input, &temp_file, seg.start, seg.end)?;
                        temp_files.push(temp_file);
                    }
                    let list_file = temp_dir.join("concat-list.txt");
                    let list_text = temp_files
                        .iter()
                        .map(|p| {
                            let escaped = p
                                .to_string_lossy()
                                .replace('\\', "/")
                                .replace('\'', "'\\''");
                            format!("file '{escaped}'")
                        })
                        .collect::<Vec<String>>()
                        .join("\n");
                    fs::write(&list_file, list_text)
                        .map_err(|e| format!("Failed writing concat list: {e}"))?;
                    let merged_name = format!("{}_clips_merged.{}", base_name, ext);
                    let merged_output = unique_path(out_dir.join(merged_name))?;
                    crate::util::ensure_safe_ffmpeg_output(&merged_output)?;
                    let merge_out = ffmpeg_command()
                        .args([
                            "-y",
                            "-hide_banner",
                            "-loglevel",
                            "error",
                            "-f",
                            "concat",
                            "-safe",
                            "0",
                            "-i",
                            &list_file.to_string_lossy(),
                            "-c",
                            "copy",
                            &merged_output.to_string_lossy(),
                        ])
                        .output()
                        .map_err(|e| {
                            let _ = fs::remove_file(&merged_output);
                            format!("Failed to run ffmpeg merge: {e}")
                        })?;
                    if !merge_out.status.success() {
                        let _ = fs::remove_file(&merged_output);
                        return Err(String::from_utf8_lossy(&merge_out.stderr)
                            .trim()
                            .to_string());
                    }
                    Ok(merged_output)
                })();
                let _ = fs::remove_dir_all(&temp_dir);
                let merged_output = merged?;
                outputs.push(merged_output.to_string_lossy().to_string());
            }
        } else {
            return Err("Invalid clip mode".into());
        }

        let mut deleted_original = false;
        if delete_original {
            let all_valid = !outputs.is_empty()
                && outputs.iter().all(|p| {
                    fs::metadata(p)
                        .map(|m| m.is_file() && m.len() > 0)
                        .unwrap_or(false)
                });
            if !all_valid {
                return Err(
                    "Refusing to delete original because an output clip is missing or empty".into(),
                );
            }
            fs::remove_file(&input)
                .map_err(|e| format!("Clips were created, but deleting original failed: {e}"))?;
            deleted_original = true;
        }

        Ok(ClipProcessResult {
            outputs,
            deleted_original,
            output_dir: out_dir.to_string_lossy().to_string(),
        })
    })
    .await
    .map_err(|e| format!("Thread join error: {e}"))?
}

/// Trim a media file to a single keep-region. Writes `{stem}_cut.{ext}` by
/// default, or replaces the source through a same-directory temp file.
#[tauri::command]
pub async fn cut_media(
    path: String,
    start: f64,
    end: f64,
    replace_original: bool,
) -> Result<CutResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let input = PathBuf::from(&path);
        if !input.exists() {
            return Err("Source media does not exist".into());
        }
        let (start, end) = sanitize_cut_range(start, end).ok_or("Invalid cut range")?;

        let ext = input
            .extension()
            .and_then(|e| e.to_str())
            .unwrap_or("mp4")
            .to_string();
        let base_name = input
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or("media")
            .to_string();

        if replace_original {
            let parent = input
                .parent()
                .filter(|p| !p.as_os_str().is_empty())
                .unwrap_or_else(|| Path::new("."));
            let nanos = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .map(|d| d.as_nanos())
                .unwrap_or(0);
            let tag = hash_path_xxh3(&format!("{}:{nanos}", input.display()));
            // Stage inside a subdirectory so the folder watcher never sees a
            // media-extension temp file as a new sibling.
            let temp_dir = parent.join(format!(".vyu-cut-{tag}"));
            fs::create_dir_all(&temp_dir)
                .map_err(|e| format!("Failed to create cut temp folder: {e}"))?;
            let temp = temp_dir.join(format!("output.{ext}"));
            if let Err(e) = ffmpeg_extract_segment(&input, &temp, start, end) {
                let _ = fs::remove_dir_all(&temp_dir);
                return Err(e);
            }
            if let Err(e) = replace_with_temp(&temp, &input) {
                let _ = fs::remove_dir_all(&temp_dir);
                return Err(e);
            }
            let _ = fs::remove_dir_all(&temp_dir);
            return Ok(CutResult {
                output_path: input.to_string_lossy().to_string(),
                replaced: true,
            });
        }

        let out_ext = if REMUX_VIDEO_EXTS_RUST.contains(&ext.to_ascii_lowercase().as_str()) {
            "mp4".to_string()
        } else {
            ext
        };
        let output_path = unique_path(input.with_file_name(format!("{base_name}_cut.{out_ext}")))?;
        ffmpeg_extract_segment(&input, &output_path, start, end)?;
        Ok(CutResult {
            output_path: output_path.to_string_lossy().to_string(),
            replaced: false,
        })
    })
    .await
    .map_err(|e| format!("Thread join error: {e}"))?
}
