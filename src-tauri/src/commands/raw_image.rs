//! Full-size rendering of camera RAW files.
//!
//! The bundled FFmpeg decodes very few RAW formats, so the camera's own JPEG
//! preview is used first, then the Windows RAW codecs, then FFmpeg.

use std::fs;
use std::path::{Path, PathBuf};
use std::time::Duration;

use image::metadata::Orientation;

use crate::commands::thumbnail_win::decode_image_wic_to_full_jpeg;
use crate::constants::RAW_IMAGE_EXTS_RUST;
use crate::util::{decode_image_bytes, is_jpeg_bytes, run_ffmpeg};

const MAX_RAW_BYTES: u64 = 1024 * 1024 * 1024;
/// Previews at least this wide are preferred over a slower, flatter RAW decode.
const FULL_PREVIEW_EDGE: u32 = 1600;
const JPEG_QUALITY: u8 = 92;

struct EmbeddedJpeg<'a> {
    bytes: &'a [u8],
    width: u32,
    height: u32,
    orientation: Option<u8>,
}

pub fn is_raw_path(path: &Path) -> bool {
    path.extension()
        .and_then(|ext| ext.to_str())
        .is_some_and(|ext| RAW_IMAGE_EXTS_RUST.contains(&ext.to_ascii_lowercase().as_str()))
}

/// Read the Orientation tag from the first IFD of a TIFF structure. The magic
/// number is not checked because ORF and RW2 use their own.
fn tiff_orientation(data: &[u8]) -> Option<u8> {
    let little = match data.get(..2)? {
        b"II" => true,
        b"MM" => false,
        _ => return None,
    };
    let u16_at = |at: usize| -> Option<u16> {
        let bytes = data.get(at..at.checked_add(2)?)?.try_into().ok()?;
        Some(if little {
            u16::from_le_bytes(bytes)
        } else {
            u16::from_be_bytes(bytes)
        })
    };
    let ifd_bytes = data.get(4..8)?.try_into().ok()?;
    let ifd = if little {
        u32::from_le_bytes(ifd_bytes)
    } else {
        u32::from_be_bytes(ifd_bytes)
    } as usize;
    for index in 0..u16_at(ifd)? as usize {
        let entry = ifd.checked_add(2 + index * 12)?;
        if u16_at(entry)? == 0x0112 {
            return u8::try_from(u16_at(entry + 8)?)
                .ok()
                .filter(|value| (1..=8).contains(value));
        }
    }
    None
}

fn container_orientation(data: &[u8]) -> Option<u8> {
    tiff_orientation(data).or_else(|| {
        // CR3 is an MP4 container that keeps its main TIFF block in `CMT1`.
        let head = &data[..data.len().min(1024 * 1024)];
        let at = head.windows(4).position(|window| window == b"CMT1")?;
        tiff_orientation(&data[at + 4..])
    })
}

/// Parse the JPEG starting at `start`. Lossless JPEG (the sensor data itself)
/// and anything that is not an 8-bit color image is rejected.
fn parse_jpeg(data: &[u8], start: usize) -> Option<EmbeddedJpeg<'_>> {
    let mut at = start + 2;
    let mut size = None;
    let mut orientation = None;
    loop {
        if *data.get(at)? != 0xFF {
            return None;
        }
        let marker = *data.get(at + 1)?;
        if marker == 0xFF {
            at += 1;
            continue;
        }
        let length = u16::from_be_bytes(data.get(at + 2..at + 4)?.try_into().ok()?) as usize;
        if length < 2 {
            return None;
        }
        let body = data.get(at + 4..at + 2 + length)?;
        match marker {
            0xC0..=0xC2 => {
                if *body.first()? != 8 || *body.get(5)? != 3 {
                    return None;
                }
                let height = u16::from_be_bytes([body[1], body[2]]) as u32;
                let width = u16::from_be_bytes([body[3], body[4]]) as u32;
                size = Some((width, height));
            }
            0xC3 | 0xC5..=0xC7 | 0xC9..=0xCB | 0xCD..=0xCF => return None,
            0xE1 if body.starts_with(b"Exif\0\0") => orientation = tiff_orientation(&body[6..]),
            0xDA => {
                at += 2 + length;
                break;
            }
            _ => {}
        }
        at += 2 + length;
    }
    let (width, height) = size.filter(|(w, h)| *w > 0 && *h > 0)?;
    // Inside the scan data 0xFF is always escaped, so the first EOI ends it.
    let end = at + data.get(at..)?.windows(2).position(|w| w == [0xFF, 0xD9])? + 2;
    Some(EmbeddedJpeg {
        bytes: &data[start..end],
        width,
        height,
        orientation,
    })
}

fn largest_embedded_jpeg(data: &[u8]) -> Option<EmbeddedJpeg<'_>> {
    let mut best: Option<EmbeddedJpeg> = None;
    let mut at = 0;
    while at + 3 <= data.len() {
        if data[at] != 0xFF || data[at + 1] != 0xD8 || data[at + 2] != 0xFF {
            at += 1;
            continue;
        }
        if let Some(found) = parse_jpeg(data, at) {
            at += found.bytes.len();
            let area = |jpeg: &EmbeddedJpeg| jpeg.width as u64 * jpeg.height as u64;
            if best.as_ref().is_none_or(|current| area(&found) > area(current)) {
                best = Some(found);
            }
        } else {
            at += 3;
        }
    }
    best
}

fn rotate_jpeg(bytes: &[u8], orientation: u8) -> Result<Vec<u8>, String> {
    let mut image = decode_image_bytes(bytes)?;
    if let Some(orientation) = Orientation::from_exif(orientation) {
        image.apply_orientation(orientation);
    }
    let mut out = Vec::new();
    image::codecs::jpeg::JpegEncoder::new_with_quality(&mut out, JPEG_QUALITY)
        .encode_image(&image.to_rgb8())
        .map_err(|e| format!("Failed to encode RAW preview: {e}"))?;
    Ok(out)
}

fn embedded_to_jpeg(jpeg: &EmbeddedJpeg, container: Option<u8>) -> Result<Vec<u8>, String> {
    match jpeg.orientation.or(container).unwrap_or(1) {
        1 => Ok(jpeg.bytes.to_vec()),
        orientation => rotate_jpeg(jpeg.bytes, orientation),
    }
}

/// Width of the longest edge of a JPEG buffer.
fn jpeg_edge(bytes: &[u8]) -> u32 {
    parse_jpeg(bytes, 0).map_or(0, |jpeg| jpeg.width.max(jpeg.height))
}

fn decode_with_ffmpeg(path: &Path) -> Option<Vec<u8>> {
    let temp = std::env::temp_dir().join(format!("vyu_raw_{}.jpg", uuid::Uuid::new_v4().simple()));
    let result = run_ffmpeg(
        &[
            "-y",
            "-hide_banner",
            "-loglevel",
            "error",
            "-i",
            path.to_str()?,
            "-frames:v",
            "1",
            "-c:v",
            "mjpeg",
            "-pix_fmt",
            "yuvj420p",
            "-q:v",
            "3",
            &temp.to_string_lossy(),
        ],
        &temp,
        Duration::from_secs(60),
    );
    let bytes = result.ok().flatten().and_then(|_| fs::read(&temp).ok());
    let _ = fs::remove_file(&temp);
    bytes.filter(|bytes| is_jpeg_bytes(bytes))
}

/// Render a RAW file as an upright JPEG at the best size available.
pub fn decode_raw_to_jpeg(path: &Path) -> Result<Vec<u8>, String> {
    let size = fs::metadata(path)
        .map_err(|e| format!("Failed to read RAW file: {e}"))?
        .len();
    if size > MAX_RAW_BYTES {
        return Err("RAW file is too large".into());
    }
    let data = fs::read(path).map_err(|e| format!("Failed to read RAW file: {e}"))?;
    let container = container_orientation(&data);
    let embedded = largest_embedded_jpeg(&data);
    let embedded_edge = embedded
        .as_ref()
        .map_or(0, |jpeg| jpeg.width.max(jpeg.height));

    if embedded_edge >= FULL_PREVIEW_EDGE {
        if let Some(Ok(bytes)) = embedded
            .as_ref()
            .map(|jpeg| embedded_to_jpeg(jpeg, container))
        {
            return Ok(bytes);
        }
    }

    let decoded = decode_image_wic_to_full_jpeg(path, JPEG_QUALITY)
        .ok()
        .filter(|bytes| jpeg_edge(bytes) > embedded_edge)
        .or_else(|| decode_with_ffmpeg(path).filter(|bytes| jpeg_edge(bytes) > embedded_edge));
    if let Some(bytes) = decoded {
        return match container {
            Some(orientation @ 2..=8) => rotate_jpeg(&bytes, orientation),
            _ => Ok(bytes),
        };
    }

    embedded
        .ok_or_else(|| "This RAW file has no readable image".to_string())
        .and_then(|jpeg| embedded_to_jpeg(&jpeg, container))
}

/// Temporary upright JPEG of a RAW file, for tools that need a decodable input.
pub struct RawTempJpeg(PathBuf);

impl RawTempJpeg {
    pub fn create(path: &Path) -> Result<Self, String> {
        let bytes = decode_raw_to_jpeg(path)?;
        let temp =
            std::env::temp_dir().join(format!("vyu_raw_{}.jpg", uuid::Uuid::new_v4().simple()));
        fs::write(&temp, bytes).map_err(|e| format!("Failed to write RAW preview: {e}"))?;
        Ok(Self(temp))
    }

    pub fn path(&self) -> &Path {
        &self.0
    }
}

impl Drop for RawTempJpeg {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.0);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn jpeg(width: u32, height: u32) -> Vec<u8> {
        let mut out = Vec::new();
        image::codecs::jpeg::JpegEncoder::new(&mut out)
            .encode_image(&image::RgbImage::new(width, height))
            .unwrap();
        out
    }

    fn tiff_header(orientation: u16) -> Vec<u8> {
        let mut data = b"II\x2a\0\x08\0\0\0\x01\0".to_vec();
        data.extend([0x12, 0x01, 3, 0, 1, 0, 0, 0]);
        data.extend(orientation.to_le_bytes());
        data.extend([0; 6]);
        data
    }

    #[test]
    fn picks_largest_preview_and_applies_container_rotation() {
        let mut raw = tiff_header(6);
        raw.extend(jpeg(160, 120));
        raw.extend([0xFF, 0xD8, 0xFF, 0xC3, 0, 1]);
        raw.extend(jpeg(2000, 1000));
        raw.extend([0u8; 64]);

        let best = largest_embedded_jpeg(&raw).unwrap();
        assert_eq!((best.width, best.height), (2000, 1000));
        assert_eq!(container_orientation(&raw), Some(6));

        let path = std::env::temp_dir().join(format!("vyu-raw-{}.nef", uuid::Uuid::new_v4()));
        fs::write(&path, &raw).unwrap();
        let out = decode_raw_to_jpeg(&path).unwrap();
        fs::remove_file(&path).unwrap();
        let shown = parse_jpeg(&out, 0).unwrap();
        assert_eq!((shown.width, shown.height), (1000, 2000));
    }

    #[test]
    fn malformed_raw_data_is_rejected_without_panicking() {
        for data in [
            &b"II"[..],
            b"II\x2a\0\xff\xff\xff\xff",
            b"MM\0\x2a\0\0\0\x08\xff\xff",
            b"\xff\xd8\xff",
            b"\xff\xd8\xff\xe1\0\x01",
            b"xxCMT1",
        ] {
            assert!(container_orientation(data).is_none());
            assert!(largest_embedded_jpeg(data).is_none());
        }
    }

    /// Set `VYU_RAW_SAMPLES` to a folder of camera files; previews are written next to it.
    #[test]
    #[ignore]
    fn renders_camera_samples() {
        let dir = PathBuf::from(std::env::var("VYU_RAW_SAMPLES").unwrap());
        crate::util::init_ffmpeg_path(&Path::new(env!("CARGO_MANIFEST_DIR")).join("resources"));
        let out = dir.with_extension("out");
        fs::create_dir_all(&out).unwrap();
        for entry in fs::read_dir(&dir).unwrap().flatten() {
            let path = entry.path();
            let started = std::time::Instant::now();
            let name = entry.file_name().to_string_lossy().to_string();
            let data = fs::read(&path).unwrap();
            let embedded = largest_embedded_jpeg(&data).map(|j| (j.width, j.height, j.orientation));
            match decode_raw_to_jpeg(&path) {
                Ok(bytes) => {
                    let shown = parse_jpeg(&bytes, 0).map(|j| (j.width, j.height));
                    println!(
                        "{name}: shown {shown:?} embedded {embedded:?} container {:?} in {:?}",
                        container_orientation(&data),
                        started.elapsed()
                    );
                    fs::write(out.join(format!("{name}.jpg")), bytes).unwrap();
                }
                Err(e) => println!("{name}: FAILED {e} embedded {embedded:?}"),
            }
        }
    }
}
