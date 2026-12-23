// Comic archives (CBZ/CBR) are read-only page containers. Pages are listed in
// natural filename order and extracted lazily into the display cache so the
// frontend can render them with the same asset protocol as other media.

use std::cmp::Ordering;
use std::fs::{self, File};
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

use serde::{Deserialize, Serialize};
use windows::Graphics::Imaging::{BitmapPixelFormat, SoftwareBitmap};
use windows::Media::Ocr::OcrEngine;
use windows::Storage::Streams::DataWriter;
use windows::Win32::System::WinRT::{RoInitialize, RoUninitialize, RO_INIT_MULTITHREADED};

use crate::commands::display::{display_cache_dir, record_display_cache_write};
use crate::commands::raw_image::{decode_raw_to_jpeg, is_raw_path};
use crate::constants::{COMIC_EXTS_RUST, COMIC_PAGE_EXTS_RUST};
use crate::util::{
    canonicalize_path, decode_image_bytes, ffmpeg_command, hash_path_xxh3, open_image_auto,
};

const MAX_COMIC_ENTRIES: usize = 5000;
const MAX_COMIC_PAGES: usize = 2000;
const MAX_PAGE_BYTES: u64 = 64 * 1024 * 1024;
const MAX_TOTAL_PAGE_BYTES: u64 = 512 * 1024 * 1024;
const MAX_DISPLAY_DIMENSION: u32 = 4096;
const JPEG_QUALITY: u8 = 88;
const OCR_MAX_DIMENSION: u32 = 2400;
const OCR_UNAVAILABLE: &str = "OCR_UNAVAILABLE";

/// Stops an unpacker as soon as a page would exceed the size cap instead of
/// letting it allocate an unbounded buffer first.
struct LimitedWriter {
    bytes: Vec<u8>,
    limit: u64,
    exceeded: bool,
}

impl LimitedWriter {
    fn new(limit: u64) -> Self {
        Self {
            bytes: Vec::with_capacity(limit.min(1024 * 1024) as usize),
            limit,
            exceeded: false,
        }
    }

    fn into_inner(self) -> Vec<u8> {
        self.bytes
    }
}

impl Write for LimitedWriter {
    fn write(&mut self, buffer: &[u8]) -> io::Result<usize> {
        if buffer.is_empty() {
            return Ok(0);
        }
        let used = self.bytes.len() as u64;
        if buffer.len() as u64 > self.limit.saturating_sub(used) {
            self.exceeded = true;
            return Err(io::Error::new(
                io::ErrorKind::Other,
                "comic page exceeds the size limit",
            ));
        }
        self.bytes.extend_from_slice(buffer);
        Ok(buffer.len())
    }

    fn flush(&mut self) -> io::Result<()> {
        Ok(())
    }
}

/// Discards bytes while enforcing a size cap, so skipping already-cached solid
/// RAR entries cannot decompress an unbounded payload.
struct LimitedDiscard {
    written: u64,
    limit: u64,
    exceeded: bool,
}

impl LimitedDiscard {
    fn new(limit: u64) -> Self {
        Self {
            written: 0,
            limit,
            exceeded: false,
        }
    }
}

impl Write for LimitedDiscard {
    fn write(&mut self, buffer: &[u8]) -> io::Result<usize> {
        if buffer.len() as u64 > self.limit.saturating_sub(self.written) {
            self.exceeded = true;
            return Err(io::Error::new(
                io::ErrorKind::Other,
                "comic page exceeds the size limit",
            ));
        }
        self.written += buffer.len() as u64;
        Ok(buffer.len())
    }

    fn flush(&mut self) -> io::Result<()> {
        Ok(())
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum ArchiveKind {
    Zip,
    Rar,
}

#[derive(Clone, Debug)]
struct ComicEntry {
    archive_index: usize,
    name: String,
    size: u64,
}

#[derive(Clone, Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ComicPageInfo {
    pub index: u32,
    pub name: String,
}

#[derive(Clone, Debug, Default, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ComicMetadata {
    pub title: Option<String>,
    pub series: Option<String>,
    pub number: Option<String>,
    pub year: Option<String>,
    pub genre: Option<String>,
    pub writer: Option<String>,
}

#[derive(Clone, Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ComicInfo {
    pub pages: Vec<ComicPageInfo>,
    pub page_count: u32,
    pub metadata: ComicMetadata,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ComicOcrWord {
    pub line: u32,
    pub text: String,
    pub left: f32,
    pub top: f32,
    pub width: f32,
    pub height: f32,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ComicOcrPage {
    pub words: Vec<ComicOcrWord>,
}

fn comic_kind(path: &str) -> Option<ArchiveKind> {
    let ext = path.rsplit('.').next().unwrap_or("").to_lowercase();
    if !COMIC_EXTS_RUST.contains(&ext.as_str()) {
        return None;
    }
    Some(if ext == "cbz" {
        ArchiveKind::Zip
    } else {
        ArchiveKind::Rar
    })
}

fn is_junk_component(component: &str) -> bool {
    let lower = component.to_lowercase();
    component.starts_with('.')
        || lower == "__macosx"
        || lower == "thumbs.db"
        || lower == "desktop.ini"
}

fn is_page_name(name: &str) -> bool {
    let normalized = name.replace('\\', "/");
    let components: Vec<&str> = normalized
        .split('/')
        .filter(|part| !part.is_empty())
        .collect();
    if components.is_empty() {
        return false;
    }
    if components.iter().any(|part| is_junk_component(part)) {
        return false;
    }
    let file_name = components.last().copied().unwrap_or("");
    let ext = file_name.rsplit('.').next().unwrap_or("").to_lowercase();
    file_name.contains('.') && COMIC_PAGE_EXTS_RUST.contains(&ext.as_str())
}

/// Natural, case-insensitive ordering: `page2` comes before `page10`.
fn natural_cmp(a: &str, b: &str) -> Ordering {
    let mut left = a.chars().peekable();
    let mut right = b.chars().peekable();

    loop {
        match (left.peek().copied(), right.peek().copied()) {
            (None, None) => return Ordering::Equal,
            (None, Some(_)) => return Ordering::Less,
            (Some(_), None) => return Ordering::Greater,
            (Some(lc), Some(rc)) if lc.is_ascii_digit() && rc.is_ascii_digit() => {
                let mut lnum = String::new();
                while let Some(c) = left.peek().copied() {
                    if !c.is_ascii_digit() {
                        break;
                    }
                    lnum.push(c);
                    left.next();
                }
                let mut rnum = String::new();
                while let Some(c) = right.peek().copied() {
                    if !c.is_ascii_digit() {
                        break;
                    }
                    rnum.push(c);
                    right.next();
                }
                let ltrim = lnum.trim_start_matches('0');
                let rtrim = rnum.trim_start_matches('0');
                let lcmp = ltrim.len().cmp(&rtrim.len()).then_with(|| ltrim.cmp(rtrim));
                if lcmp != Ordering::Equal {
                    return lcmp;
                }
                let lfull = lnum.len().cmp(&rnum.len());
                if lfull != Ordering::Equal {
                    return lfull;
                }
            }
            (Some(lc), Some(rc)) => {
                let lc = lc.to_ascii_lowercase();
                let rc = rc.to_ascii_lowercase();
                let cmp = lc.cmp(&rc);
                if cmp != Ordering::Equal {
                    return cmp;
                }
                left.next();
                right.next();
            }
        }
    }
}

fn list_zip_entries(path: &str) -> Result<Vec<ComicEntry>, String> {
    let file = File::open(path).map_err(|e| format!("Failed to open CBZ: {e}"))?;
    let mut archive = zip::ZipArchive::new(file).map_err(|e| format!("Failed to read CBZ: {e}"))?;
    let mut entries = Vec::new();
    let mut total_bytes = 0u64;

    for index in 0..archive.len() {
        if index >= MAX_COMIC_ENTRIES {
            break;
        }
        let entry = archive
            .by_index(index)
            .map_err(|e| format!("Failed to read CBZ entry: {e}"))?;
        if entry.is_dir() {
            continue;
        }
        let Ok(name) = entry.name() else {
            continue;
        };
        let name = name.to_string();
        let size = entry.size();
        if !is_page_name(&name) || size > MAX_PAGE_BYTES {
            continue;
        }
        total_bytes = total_bytes.saturating_add(size);
        if total_bytes > MAX_TOTAL_PAGE_BYTES {
            return Err("Comic archive is too large to open safely".into());
        }
        entries.push(ComicEntry {
            archive_index: index,
            name,
            size,
        });
    }

    Ok(entries)
}

fn list_rar_entries(path: &str) -> Result<Vec<ComicEntry>, String> {
    let archive = rar_reader::Archive::open_path(path, rar_reader::Limits::default())
        .map_err(|e| format!("Failed to read CBR: {e}"))?;
    let mut entries = Vec::new();
    let mut total_bytes = 0u64;

    for (index, entry) in archive.entries().iter().enumerate() {
        if index >= MAX_COMIC_ENTRIES {
            break;
        }
        if !entry.is_file() {
            continue;
        }
        let name = entry.name.clone();
        let size = entry.size;
        if !is_page_name(&name) || size > MAX_PAGE_BYTES {
            continue;
        }
        total_bytes = total_bytes.saturating_add(size);
        if total_bytes > MAX_TOTAL_PAGE_BYTES {
            return Err("Comic archive is too large to open safely".into());
        }
        entries.push(ComicEntry {
            archive_index: index,
            name,
            size,
        });
    }

    Ok(entries)
}

fn list_entries(path: &str) -> Result<(ArchiveKind, Vec<ComicEntry>), String> {
    let kind = comic_kind(path).ok_or("Unsupported comic archive type")?;
    let mut entries = match kind {
        ArchiveKind::Zip => list_zip_entries(path)?,
        ArchiveKind::Rar => list_rar_entries(path)?,
    };
    entries.sort_by(|a, b| natural_cmp(&a.name, &b.name));
    entries.truncate(MAX_COMIC_PAGES);
    Ok((kind, entries))
}

fn read_zip_entry(path: &str, entry: &ComicEntry) -> Result<Vec<u8>, String> {
    let file = File::open(path).map_err(|e| format!("Failed to open CBZ: {e}"))?;
    let mut archive = zip::ZipArchive::new(file).map_err(|e| format!("Failed to read CBZ: {e}"))?;
    let mut file = archive
        .by_index(entry.archive_index)
        .map_err(|e| format!("Failed to read CBZ entry: {e}"))?;
    let mut bytes = Vec::with_capacity(entry.size.min(MAX_PAGE_BYTES) as usize);
    file.by_ref()
        .take(MAX_PAGE_BYTES + 1)
        .read_to_end(&mut bytes)
        .map_err(|e| format!("Failed to extract CBZ page: {e}"))?;
    if bytes.len() as u64 > MAX_PAGE_BYTES {
        return Err("Comic page is too large".into());
    }
    Ok(bytes)
}

fn read_rar_entry(path: &str, entry: &ComicEntry) -> Result<Vec<u8>, String> {
    let mut archive = rar_reader::Archive::open_path(path, rar_reader::Limits::default())
        .map_err(|e| format!("Failed to read CBR: {e}"))?;
    let mut writer = LimitedWriter::new(MAX_PAGE_BYTES);
    if let Err(error) = archive.extract(entry.archive_index, &mut writer) {
        return Err(if writer.exceeded {
            "Comic page is too large".into()
        } else {
            format!("Failed to extract CBR page: {error}")
        });
    }
    if writer.exceeded {
        return Err("Comic page is too large".into());
    }
    Ok(writer.into_inner())
}

fn read_entry_bytes(path: &str, kind: ArchiveKind, entry: &ComicEntry) -> Result<Vec<u8>, String> {
    match kind {
        ArchiveKind::Zip => read_zip_entry(path, entry),
        ArchiveKind::Rar => read_rar_entry(path, entry),
    }
}

const MAX_COMIC_INFO_BYTES: u64 = 1024 * 1024;

fn is_comic_info_name(name: &str) -> bool {
    name.rsplit(['/', '\\'])
        .next()
        .is_some_and(|name| name.eq_ignore_ascii_case("ComicInfo.xml"))
}

fn read_comic_info_xml(path: &str) -> Option<String> {
    let kind = comic_kind(path)?;
    match kind {
        ArchiveKind::Zip => {
            let file = File::open(path).ok()?;
            let mut archive = zip::ZipArchive::new(file).ok()?;
            let index = (0..archive.len()).find(|index| {
                archive
                    .by_index(*index)
                    .ok()
                    .and_then(|entry| entry.name().ok().map(|name| name.to_string()))
                    .is_some_and(|name| is_comic_info_name(&name))
            })?;
            let entry = archive.by_index(index).ok()?;
            let mut bytes = Vec::new();
            entry
                .take(MAX_COMIC_INFO_BYTES)
                .read_to_end(&mut bytes)
                .ok()?;
            Some(String::from_utf8_lossy(&bytes).to_string())
        }
        ArchiveKind::Rar => {
            let mut archive =
                rar_reader::Archive::open_path(path, rar_reader::Limits::default()).ok()?;
            let index = archive
                .entries()
                .iter()
                .position(|entry| entry.is_file() && is_comic_info_name(&entry.name))?;
            let mut writer = LimitedWriter::new(MAX_COMIC_INFO_BYTES);
            archive.extract(index, &mut writer).ok()?;
            if writer.exceeded {
                return None;
            }
            Some(String::from_utf8_lossy(&writer.into_inner()).to_string())
        }
    }
}

fn comic_xml_field(xml: &str, tag: &str) -> Option<String> {
    let lower = xml.to_ascii_lowercase();
    let open = format!("<{}>", tag.to_ascii_lowercase());
    let close = format!("</{}>", tag.to_ascii_lowercase());
    let start = lower.find(&open)? + open.len();
    let end = lower[start..].find(&close)? + start;
    let value = xml[start..end].trim();
    if value.is_empty() {
        return None;
    }
    Some(
        value
            .replace("&lt;", "<")
            .replace("&gt;", ">")
            .replace("&quot;", "\"")
            .replace("&apos;", "'")
            .replace("&amp;", "&"),
    )
}

fn read_comic_metadata(path: &str) -> ComicMetadata {
    let Some(xml) = read_comic_info_xml(path) else {
        return ComicMetadata::default();
    };
    ComicMetadata {
        title: comic_xml_field(&xml, "Title"),
        series: comic_xml_field(&xml, "Series"),
        number: comic_xml_field(&xml, "Number"),
        year: comic_xml_field(&xml, "Year"),
        genre: comic_xml_field(&xml, "Genre"),
        writer: comic_xml_field(&xml, "Writer"),
    }
}

/// RAR solid streams must be consumed front to back, and reopening the archive
/// for every page would decode earlier entries repeatedly. Extract every page
/// once in archive order; later page requests are cache hits.
fn extract_rar_pages(
    app: &tauri::AppHandle,
    path: &str,
    entries: &[ComicEntry],
) -> Result<(), String> {
    let mut archive = rar_reader::Archive::open_path(path, rar_reader::Limits::default())
        .map_err(|e| format!("Failed to read CBR: {e}"))?;

    let mut order = entries
        .iter()
        .enumerate()
        .map(|(page_index, entry)| (entry.archive_index, page_index))
        .collect::<Vec<_>>();
    order.sort_by_key(|(archive_index, _)| *archive_index);

    let mut total_bytes = 0u64;
    for (archive_index, page_index) in order {
        let remaining = MAX_TOTAL_PAGE_BYTES.saturating_sub(total_bytes);
        if remaining == 0 {
            return Err("Comic archive is too large to open safely".into());
        }
        let page_limit = MAX_PAGE_BYTES.min(remaining);
        let cached = comic_page_cache_path(app, path, page_index as u32, None);
        if cached.exists() {
            // Keep the solid decoder aligned even when a page is already cached.
            let mut sink = LimitedDiscard::new(page_limit);
            if let Err(error) = archive.extract(archive_index, &mut sink) {
                return Err(if sink.exceeded {
                    "Comic archive is too large to open safely".into()
                } else {
                    format!("Failed to extract CBR page: {error}")
                });
            }
            if sink.exceeded {
                return Err("Comic archive is too large to open safely".into());
            }
            total_bytes = total_bytes.saturating_add(sink.written);
            continue;
        }

        let mut writer = LimitedWriter::new(page_limit);
        if let Err(error) = archive.extract(archive_index, &mut writer) {
            return Err(if writer.exceeded {
                "Comic page is too large".into()
            } else {
                format!("Failed to extract CBR page: {error}")
            });
        }
        if writer.exceeded {
            return Err("Comic page is too large".into());
        }
        let bytes = writer.into_inner();
        total_bytes = total_bytes.saturating_add(bytes.len() as u64);
        let jpeg = match normalize_page(&bytes, MAX_DISPLAY_DIMENSION) {
            Ok(jpeg) => jpeg,
            // One damaged page must not make the pages after it unreadable.
            Err(error) => {
                eprintln!("Skipping CBR page {}: {error}", page_index + 1);
                continue;
            }
        };
        fs::write(&cached, &jpeg).map_err(|e| format!("Failed to cache comic page: {e}"))?;
        record_display_cache_write(jpeg.len() as u64, &display_cache_dir(app));
    }
    Ok(())
}

fn decode_page(bytes: &[u8]) -> Result<image::DynamicImage, String> {
    decode_image_bytes(bytes).map_err(|e| format!("Failed to decode comic page: {e}"))
}

fn fit_page(img: image::DynamicImage, max_dimension: u32) -> image::DynamicImage {
    let (width, height) = (img.width(), img.height());
    if width <= max_dimension && height <= max_dimension {
        return img;
    }
    img.resize(
        max_dimension,
        max_dimension,
        image::imageops::FilterType::Triangle,
    )
}

fn encode_jpeg(img: &image::DynamicImage, quality: u8) -> Result<Vec<u8>, String> {
    let rgb = img.to_rgb8();
    let mut bytes = Vec::new();
    let mut encoder = image::codecs::jpeg::JpegEncoder::new_with_quality(&mut bytes, quality);
    encoder
        .encode(
            rgb.as_raw(),
            rgb.width(),
            rgb.height(),
            image::ExtendedColorType::Rgb8,
        )
        .map_err(|e| format!("Failed to encode comic page: {e}"))?;
    Ok(bytes)
}

/// Decode a page and normalize it to a browser-safe JPEG.
fn normalize_page(bytes: &[u8], max_dimension: u32) -> Result<Vec<u8>, String> {
    let img = fit_page(decode_page(bytes)?, max_dimension);
    encode_jpeg(&img, JPEG_QUALITY)
}

fn source_mtime(path: &str) -> u64 {
    fs::metadata(path)
        .and_then(|meta| meta.modified())
        .ok()
        .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
        .map(|duration| duration.as_secs())
        .unwrap_or(0)
}

fn comic_page_cache_path(
    app: &tauri::AppHandle,
    path: &str,
    index: u32,
    size: Option<u32>,
) -> PathBuf {
    let dir = display_cache_dir(app);
    let canonical = canonicalize_path(path).unwrap_or_else(|_| PathBuf::from(path));
    let canonical_str = canonical.to_string_lossy();
    let hash = hash_path_xxh3(&canonical_str);
    let mtime = source_mtime(&canonical_str);
    let suffix = size.map(|s| format!("_t{s}")).unwrap_or_default();
    dir.join(format!("{hash}_{mtime}_comic_{index}{suffix}.jpg"))
}

fn comic_ocr_cache_path(app: &tauri::AppHandle, path: &str, index: u32) -> PathBuf {
    let dir = display_cache_dir(app);
    let canonical = canonicalize_path(path).unwrap_or_else(|_| PathBuf::from(path));
    let canonical_str = canonical.to_string_lossy();
    let hash = hash_path_xxh3(&canonical_str);
    let mtime = source_mtime(&canonical_str);
    dir.join(format!("{hash}_{mtime}_comic_{index}.ocr.json"))
}

/// OCR boxes arrive in page pixels. Store them as fractions so highlighting
/// survives zoom, rotation and window resizing.
fn normalized_rect(
    x: f32,
    y: f32,
    width: f32,
    height: f32,
    page_width: u32,
    page_height: u32,
) -> (f32, f32, f32, f32) {
    let page_width = page_width.max(1) as f32;
    let page_height = page_height.max(1) as f32;
    let left = (x / page_width).clamp(0.0, 1.0);
    let top = (y / page_height).clamp(0.0, 1.0);
    let width = (width / page_width).clamp(0.0, 1.0 - left);
    let height = (height / page_height).clamp(0.0, 1.0 - top);
    (left, top, width, height)
}

fn create_ocr_engine() -> Result<OcrEngine, String> {
    if let Ok(engine) = OcrEngine::TryCreateFromUserProfileLanguages() {
        return Ok(engine);
    }
    let languages =
        OcrEngine::AvailableRecognizerLanguages().map_err(|_| OCR_UNAVAILABLE.to_string())?;
    let count = languages.Size().map_err(|_| OCR_UNAVAILABLE.to_string())?;
    for index in 0..count {
        let Ok(language) = languages.GetAt(index) else {
            continue;
        };
        if let Ok(engine) = OcrEngine::TryCreateFromLanguage(&language) {
            return Ok(engine);
        }
    }
    Err(OCR_UNAVAILABLE.to_string())
}

fn recognize_page(img: &image::DynamicImage) -> Result<ComicOcrPage, String> {
    let rgba = img.to_rgba8();
    let (image_width, image_height) = rgba.dimensions();
    if image_width == 0 || image_height == 0 {
        return Ok(ComicOcrPage { words: Vec::new() });
    }

    // Windows OCR expects BGRA8. Flatten transparency onto white and force
    // alpha to 255 so clear PNG backgrounds do not read as black.
    let raw = rgba.as_raw();
    let mut bgra = Vec::with_capacity(raw.len());
    for pixel in raw.chunks_exact(4) {
        let alpha = pixel[3] as u32;
        let blend =
            |channel: u8| -> u8 { ((channel as u32 * alpha + 255 * (255 - alpha)) / 255) as u8 };
        bgra.extend_from_slice(&[blend(pixel[2]), blend(pixel[1]), blend(pixel[0]), 255]);
    }

    let writer = DataWriter::new().map_err(|e| format!("OCR buffer unavailable: {e}"))?;
    writer
        .WriteBytes(&bgra)
        .map_err(|e| format!("OCR buffer unavailable: {e}"))?;
    let buffer = writer
        .DetachBuffer()
        .map_err(|e| format!("OCR buffer unavailable: {e}"))?;
    let bitmap = SoftwareBitmap::CreateCopyFromBuffer(
        &buffer,
        BitmapPixelFormat::Bgra8,
        image_width as i32,
        image_height as i32,
    )
    .map_err(|e| format!("OCR bitmap failed: {e}"))?;

    let engine = create_ocr_engine()?;
    let operation = engine
        .RecognizeAsync(&bitmap)
        .map_err(|e| format!("OCR failed: {e}"))?;
    let result = operation.join().map_err(|e| format!("OCR failed: {e}"))?;

    let lines = result
        .Lines()
        .map_err(|e| format!("OCR lines failed: {e}"))?;
    let line_count = lines.Size().map_err(|e| format!("OCR lines failed: {e}"))?;
    let mut words = Vec::new();
    for line_index in 0..line_count {
        let line = lines
            .GetAt(line_index)
            .map_err(|e| format!("OCR lines failed: {e}"))?;
        let line_words = line.Words().map_err(|e| format!("OCR words failed: {e}"))?;
        let word_count = line_words
            .Size()
            .map_err(|e| format!("OCR words failed: {e}"))?;
        for word_index in 0..word_count {
            let word = line_words
                .GetAt(word_index)
                .map_err(|e| format!("OCR words failed: {e}"))?;
            let text = word
                .Text()
                .map_err(|e| format!("OCR words failed: {e}"))?
                .to_string_lossy()
                .trim()
                .to_string();
            if text.is_empty() {
                continue;
            }
            let rect = word
                .BoundingRect()
                .map_err(|e| format!("OCR words failed: {e}"))?;
            let (left, top, width, height) = normalized_rect(
                rect.X,
                rect.Y,
                rect.Width,
                rect.Height,
                image_width,
                image_height,
            );
            if width < 0.0005 || height < 0.0005 {
                continue;
            }
            words.push(ComicOcrWord {
                line: line_index,
                text,
                left,
                top,
                width,
                height,
            });
        }
    }

    Ok(ComicOcrPage { words })
}

fn page_entries(path: &str) -> Result<(ArchiveKind, Vec<ComicEntry>), String> {
    list_entries(path)
}

#[tauri::command]
pub async fn list_comic_pages(path: String) -> Result<ComicInfo, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let (_kind, entries) = page_entries(&path)?;
        let pages = entries
            .iter()
            .enumerate()
            .map(|(index, entry)| ComicPageInfo {
                index: index as u32,
                name: entry.name.clone(),
            })
            .collect::<Vec<_>>();
        Ok(ComicInfo {
            page_count: pages.len() as u32,
            pages,
            metadata: read_comic_metadata(&path),
        })
    })
    .await
    .map_err(|e| format!("Thread join error: {e}"))?
}

#[tauri::command]
pub async fn extract_comic_page(
    app: tauri::AppHandle,
    path: String,
    index: u32,
    size: Option<u32>,
) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let (kind, entries) = page_entries(&path)?;
        let entry = entries
            .get(index as usize)
            .ok_or("Comic page does not exist")?
            .clone();
        let max_dimension = size
            .map(|s| s.clamp(64, MAX_DISPLAY_DIMENSION))
            .unwrap_or(MAX_DISPLAY_DIMENSION);

        let cached = comic_page_cache_path(&app, &path, index, size);
        if kind == ArchiveKind::Rar {
            let full = comic_page_cache_path(&app, &path, index, None);
            if !full.exists() {
                extract_rar_pages(&app, &path, &entries)?;
            }
            if size.is_none() {
                return Ok(full.to_string_lossy().to_string());
            }
            if cached.exists() {
                return Ok(cached.to_string_lossy().to_string());
            }
            let bytes =
                fs::read(&full).map_err(|e| format!("Failed to read cached CBR page: {e}"))?;
            let jpeg = normalize_page(&bytes, max_dimension)?;
            fs::write(&cached, &jpeg).map_err(|e| format!("Failed to cache comic page: {e}"))?;
            record_display_cache_write(jpeg.len() as u64, &display_cache_dir(&app));
            return Ok(cached.to_string_lossy().to_string());
        }

        if cached.exists() {
            return Ok(cached.to_string_lossy().to_string());
        }

        let bytes = read_entry_bytes(&path, kind, &entry)?;
        let jpeg = normalize_page(&bytes, max_dimension)?;
        fs::write(&cached, &jpeg).map_err(|e| format!("Failed to cache comic page: {e}"))?;
        record_display_cache_write(jpeg.len() as u64, &display_cache_dir(&app));
        Ok(cached.to_string_lossy().to_string())
    })
    .await
    .map_err(|e| format!("Thread join error: {e}"))?
}

fn escape_html(text: &str) -> String {
    text.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
}

/// Exports every page as a JPEG in a temp folder and writes an HTML gallery so
/// the comic can be read in the browser.
#[tauri::command]
pub async fn export_comic_for_browser(
    app: tauri::AppHandle,
    path: String,
) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || export_comic_for_browser_sync(&app, &path))
        .await
        .map_err(|e| format!("Thread join error: {e}"))?
}

fn export_comic_for_browser_sync(app: &tauri::AppHandle, path: &str) -> Result<String, String> {
    let (kind, entries) = page_entries(path)?;
    if kind == ArchiveKind::Rar {
        extract_rar_pages(app, path, &entries)?;
    }

    let stamp = std::time::SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_millis())
        .unwrap_or(0);
    let dir = std::env::temp_dir()
        .join("Vyu-temp")
        .join("comic-browser")
        .join(format!("{}_{}", hash_path_xxh3(path), stamp));
    fs::create_dir_all(&dir)
        .map_err(|e| format!("Failed to create comic browser folder: {e}"))?;

    let mut figures = String::new();
    let mut total_bytes = 0u64;
    for (index, entry) in entries.iter().enumerate() {
        let cached = comic_page_cache_path(app, path, index as u32, None);
        let bytes = if cached.exists() {
            fs::read(&cached).map_err(|e| format!("Failed to read cached comic page: {e}"))?
        } else {
            let raw = read_entry_bytes(path, kind, entry)?;
            normalize_page(&raw, MAX_DISPLAY_DIMENSION)?
        };
        total_bytes = total_bytes.saturating_add(bytes.len() as u64);
        if total_bytes > MAX_TOTAL_PAGE_BYTES {
            let _ = fs::remove_dir_all(&dir);
            return Err("Comic archive is too large to export safely".into());
        }
        let file_name = format!("page-{:04}.jpg", index + 1);
        fs::write(dir.join(&file_name), bytes)
            .map_err(|e| format!("Failed to write comic page: {e}"))?;
        figures.push_str(&format!(
            "<figure><img src=\"{file_name}\" alt=\"\"><figcaption>{page}</figcaption></figure>\n",
            page = index + 1
        ));
    }

    let title = Path::new(path)
        .file_name()
        .and_then(|name| name.to_str())
        .unwrap_or("Comic");
    let title = escape_html(title);
    let html = format!(
        r#"<!doctype html>
<html>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{title}</title>
<style>
  :root {{ color-scheme: dark; }}
  * {{ box-sizing: border-box; }}
  body {{ margin: 0; background: #111; color: #ddd; font-family: system-ui, -apple-system, "Segoe UI", sans-serif; }}
  header {{ position: sticky; top: 0; z-index: 1; padding: 12px 20px; background: rgba(17, 17, 17, 0.92); backdrop-filter: blur(8px); border-bottom: 1px solid #2a2a2a; font-size: 14px; }}
  main {{ display: flex; flex-direction: column; align-items: center; gap: 14px; padding: 14px; }}
  figure {{ margin: 0; width: min(100%, 1200px); }}
  img {{ display: block; width: 100%; height: auto; background: #fff; box-shadow: 0 8px 30px rgba(0, 0, 0, 0.5); border-radius: 4px; }}
  figcaption {{ padding: 6px 0 0; text-align: center; font-size: 12px; color: #888; }}
</style>
</head>
<body>
<header>{title}</header>
<main>
{figures}</main>
</body>
</html>
"#,
        title = title,
        figures = figures
    );
    let html_path = dir.join("index.html");
    fs::write(&html_path, html).map_err(|e| format!("Failed to write comic browser view: {e}"))?;
    Ok(html_path.to_string_lossy().to_string())
}

#[tauri::command]
pub async fn ocr_comic_page(
    app: tauri::AppHandle,
    path: String,
    index: u32,
) -> Result<ComicOcrPage, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let cache = comic_ocr_cache_path(&app, &path, index);
        if let Ok(json) = fs::read_to_string(&cache) {
            if let Ok(page) = serde_json::from_str::<ComicOcrPage>(&json) {
                return Ok(page);
            }
        }

        let (kind, entries) = page_entries(&path)?;
        let entry = entries
            .get(index as usize)
            .ok_or("Comic page does not exist")?
            .clone();
        let full = comic_page_cache_path(&app, &path, index, None);
        let bytes = if full.exists() {
            fs::read(&full).map_err(|e| format!("Failed to read cached comic page: {e}"))?
        } else if kind == ArchiveKind::Rar {
            extract_rar_pages(&app, &path, &entries)?;
            fs::read(&full).map_err(|e| format!("Failed to read cached CBR page: {e}"))?
        } else {
            read_entry_bytes(&path, kind, &entry)?
        };

        let img = fit_page(decode_page(&bytes)?, OCR_MAX_DIMENSION);
        let initialized = unsafe { RoInitialize(RO_INIT_MULTITHREADED) }.is_ok();
        let result = recognize_page(&img);
        if initialized {
            unsafe { RoUninitialize() };
        }
        let page = result?;

        // Caching is an optimization; a failed write must not fail the search.
        if let Ok(json) = serde_json::to_string(&page) {
            if fs::write(&cache, &json).is_ok() {
                record_display_cache_write(json.len() as u64, &display_cache_dir(&app));
            }
        }
        Ok(page)
    })
    .await
    .map_err(|e| format!("Thread join error: {e}"))?
}

fn decode_image_for_ocr(path: &str) -> Result<image::DynamicImage, String> {
    if is_raw_path(Path::new(path)) {
        return decode_image_bytes(&decode_raw_to_jpeg(Path::new(path))?);
    }
    if let Ok(img) = open_image_auto(Path::new(path)) {
        return Ok(img);
    }
    // Formats the image crate cannot decode (HEIC, PSD, JXL) already
    // render through FFmpeg in the display pipeline, so reuse it here.
    let output = ffmpeg_command()
        .args([
            "-y",
            "-hide_banner",
            "-loglevel",
            "error",
            "-i",
            path,
            "-frames:v",
            "1",
            "-f",
            "image2pipe",
            "-vcodec",
            "png",
            "-",
        ])
        .output()
        .map_err(|e| format!("Failed to run ffmpeg for OCR: {e}"))?;
    if !output.status.success() || output.stdout.is_empty() {
        return Err("Could not decode image for OCR".into());
    }
    image::load_from_memory(&output.stdout)
        .map_err(|e| format!("Failed to decode image for OCR: {e}"))
}

fn recognize_image_path(path: &str) -> Result<ComicOcrPage, String> {
    let img = decode_image_for_ocr(path)?;
    let img = fit_page(img, OCR_MAX_DIMENSION);
    let initialized = unsafe { RoInitialize(RO_INIT_MULTITHREADED) }.is_ok();
    let result = recognize_page(&img);
    if initialized {
        unsafe { RoUninitialize() };
    }
    result
}

/// OCR a standalone image (screenshots, scans and extracted video frames).
#[tauri::command]
pub async fn ocr_image(path: String) -> Result<ComicOcrPage, String> {
    tauri::async_runtime::spawn_blocking(move || recognize_image_path(&path))
        .await
        .map_err(|e| format!("Thread join error: {e}"))?
}

/// First page decoded for the shared thumbnail pipeline.
pub(crate) fn comic_first_page_image(path: &str) -> Result<image::DynamicImage, String> {
    let (kind, entries) = page_entries(path)?;
    let entry = entries
        .first()
        .ok_or("Comic archive has no readable pages")?
        .clone();
    let bytes = read_entry_bytes(path, kind, &entry)?;
    decode_page(&bytes)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn natural_order_sorts_numbers() {
        let mut names = vec![
            "page10.png".to_string(),
            "page2.png".to_string(),
            "page1.png".to_string(),
        ];
        names.sort_by(|a, b| natural_cmp(a, b));
        assert_eq!(names, ["page1.png", "page2.png", "page10.png"]);
    }

    #[test]
    fn natural_order_is_case_insensitive() {
        assert_eq!(natural_cmp("Page2.PNG", "page2.png"), Ordering::Equal);
    }

    #[test]
    fn junk_and_non_images_are_skipped() {
        assert!(is_page_name("pages/001.jpg"));
        assert!(is_page_name("Cover.PNG"));
        assert!(!is_page_name("__MACOSX/pages/001.jpg"));
        assert!(!is_page_name(".hidden/001.jpg"));
        assert!(!is_page_name("pages/readme.txt"));
        assert!(!is_page_name("pages/Thumbs.db"));
    }

    #[test]
    fn unsupported_page_formats_are_skipped() {
        assert!(!is_page_name("pages/page01.jxl"));
        assert!(!is_page_name("pages/page01.heic"));
    }

    #[test]
    fn reads_cbz_pages_in_natural_order() {
        use std::io::{Cursor, Write};

        use image::ImageEncoder;
        use zip::write::SimpleFileOptions;

        let mut png = Vec::new();
        let image = image::RgbImage::from_pixel(2, 2, image::Rgb([180, 40, 40]));
        image::codecs::png::PngEncoder::new(&mut png)
            .write_image(image.as_raw(), 2, 2, image::ExtendedColorType::Rgb8)
            .unwrap();

        let cursor = Cursor::new(Vec::new());
        let mut zip = zip::ZipWriter::new(cursor);
        let options = SimpleFileOptions::default();
        for name in ["page10.png", "page2.png", "page1.png"] {
            zip.start_file(name, options).unwrap();
            zip.write_all(&png).unwrap();
        }
        zip.start_file("notes.txt", options).unwrap();
        zip.write_all(b"not a page").unwrap();
        zip.start_file("meta/ComicInfo.xml", options).unwrap();
        zip.write_all(
            b"<ComicInfo><Title>Sample &amp; Test</Title><Series>Series A</Series>\
              <Number>3</Number><Year>2024</Year><Genre>Adventure</Genre>\
              <Writer>Jane Doe</Writer></ComicInfo>",
        )
        .unwrap();
        let bytes = zip.finish().unwrap().into_inner();

        let dir = std::env::temp_dir().join(format!("vyu-comic-test-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let path = dir.join("sample.cbz");
        fs::write(&path, bytes).unwrap();

        let path_str = path.to_string_lossy().to_string();
        let (kind, entries) = list_entries(&path_str).unwrap();
        let names = entries
            .iter()
            .map(|entry| entry.name.as_str())
            .collect::<Vec<_>>();
        assert_eq!(names, ["page1.png", "page2.png", "page10.png"]);

        let bytes = read_entry_bytes(&path_str, kind, &entries[0]).unwrap();
        assert!(image::load_from_memory(&bytes).is_ok());

        let metadata = read_comic_metadata(&path_str);
        assert_eq!(metadata.title.as_deref(), Some("Sample & Test"));
        assert_eq!(metadata.series.as_deref(), Some("Series A"));
        assert_eq!(metadata.number.as_deref(), Some("3"));
        assert_eq!(metadata.year.as_deref(), Some("2024"));
        assert_eq!(metadata.genre.as_deref(), Some("Adventure"));
        assert_eq!(metadata.writer.as_deref(), Some("Jane Doe"));

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn limited_writer_stops_before_exceeding_the_cap() {
        use std::io::Write;

        let mut writer = LimitedWriter::new(4);
        assert!(writer.write_all(b"1234").is_ok());
        assert!(writer.write_all(b"5").is_err());
        assert!(writer.exceeded);
        assert_eq!(writer.into_inner(), b"1234");
    }

    #[test]
    fn limited_discard_stops_before_exceeding_the_cap() {
        use std::io::Write;

        let mut sink = LimitedDiscard::new(4);
        assert!(sink.write_all(b"1234").is_ok());
        assert_eq!(sink.written, 4);
        assert!(sink.write_all(b"5").is_err());
        assert!(sink.exceeded);
    }

    #[test]
    fn normalized_ocr_rect_clamps_to_page() {
        let (left, top, width, height) = normalized_rect(100.0, 50.0, 50.0, 25.0, 200, 100);
        assert!((left - 0.5).abs() < f32::EPSILON);
        assert!((top - 0.5).abs() < f32::EPSILON);
        assert!((width - 0.25).abs() < f32::EPSILON);
        assert!((height - 0.25).abs() < f32::EPSILON);

        let (left, top, width, height) = normalized_rect(-10.0, -10.0, 400.0, 400.0, 200, 100);
        assert_eq!((left, top, width, height), (0.0, 0.0, 1.0, 1.0));
    }

    /// Manual OCR smoke test: set `VYU_OCR_TEST_IMAGE` to a rendered PNG with
    /// the word HELLO, then run this test. Skipped when the variable is unset so
    /// CI does not depend on an installed Windows OCR language.
    #[test]
    fn ocr_reads_text_from_env_image() {
        let Ok(path) = std::env::var("VYU_OCR_TEST_IMAGE") else {
            return;
        };
        let page = recognize_image_path(&path).expect("OCR failed");
        let text = page
            .words
            .iter()
            .map(|word| word.text.as_str())
            .collect::<Vec<_>>()
            .join(" ")
            .to_uppercase();
        assert!(text.contains("HELLO"), "OCR text was: {text}");
    }
}
