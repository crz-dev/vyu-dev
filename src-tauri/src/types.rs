use std::collections::{HashMap, HashSet};
use std::path::PathBuf;
use std::sync::{mpsc, Arc, Mutex as StdMutex, RwLock};
use tokio::sync::{oneshot, Mutex, Semaphore};

use crate::constants::{
    AUDIO_EXTS_RUST, COMIC_EXTS_RUST, DOCUMENT_EXTS_RUST, FFMPEG_IMAGE_EXTS_RUST,
    IMAGE_EXTS_RUST, RAW_IMAGE_EXTS_RUST, VIDEO_EXTS_RUST,
};

#[derive(serde::Serialize)]
pub struct MediaProperties {
    pub container: Option<String>,
    pub video_codec: Option<String>,
    pub audio_codec: Option<String>,
    pub pixel_format: Option<String>,
    pub color_space: Option<String>,
    pub color_primaries: Option<String>,
    pub color_transfer: Option<String>,
    pub bit_depth: Option<String>,
    pub frame_rate: Option<String>,
    pub bit_rate: Option<String>,
    pub sample_rate: Option<String>,
    pub channels: Option<String>,
    pub channel_layout: Option<String>,
    pub exif: Option<ExifInfo>,
}

#[derive(serde::Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ExifInfo {
    pub camera: Option<String>,
    pub lens: Option<String>,
    pub iso: Option<String>,
    pub aperture: Option<String>,
    pub shutter: Option<String>,
    pub focal_length: Option<String>,
    pub date_taken: Option<String>,
    pub gps: Option<String>,
}

#[derive(serde::Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct AudioTagInfo {
    pub title: Option<String>,
    pub artist: Option<String>,
    pub album: Option<String>,
    pub year: Option<String>,
    pub genre: Option<String>,
    pub track: Option<String>,
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaTrack {
    pub index: usize,
    pub kind: String,
    pub codec: Option<String>,
    pub language: Option<String>,
    pub title: Option<String>,
    pub channels: Option<u64>,
    pub channel_layout: Option<String>,
    pub is_default: bool,
    pub bitmap: bool,
    pub supported: bool,
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaTrackCatalog {
    pub audio: Vec<MediaTrack>,
    pub subtitles: Vec<MediaTrack>,
    pub frame_rate: Option<String>,
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AudioLoudnessInfo {
    /// Gain in dB to apply for a -18 LUFS reference.
    pub gain_db: f64,
    /// Linear true-peak amplitude (1.0 = full scale), when known.
    pub peak: Option<f64>,
    pub source: String,
}

#[derive(serde::Serialize, serde::Deserialize, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct SubtitleTextRun {
    pub text: String,
    pub font: Option<String>,
    pub size: Option<f32>,
    pub color: Option<String>,
    pub outline_color: Option<String>,
    pub outline_width: Option<f32>,
    pub bold: bool,
    pub italic: bool,
    pub underline: bool,
}

#[derive(serde::Serialize, serde::Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct SubtitleCueImage {
    pub path: String,
    pub x: u32,
    pub y: u32,
    pub width: u32,
    pub height: u32,
}

#[derive(serde::Serialize, serde::Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct SubtitleAnchor {
    /// Numpad layout: 1 bottom-left, 2 bottom-center, ... 9 top-right.
    pub alignment: u8,
    /// Horizontal position as a percentage of the subtitle canvas.
    pub x: f32,
    /// Vertical position as a percentage of the subtitle canvas.
    pub y: f32,
    pub max_width: Option<f32>,
}

#[derive(serde::Serialize, serde::Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct SubtitleCue {
    pub start: f64,
    pub end: f64,
    #[serde(default)]
    pub lines: Vec<Vec<SubtitleTextRun>>,
    #[serde(default)]
    pub images: Vec<SubtitleCueImage>,
    #[serde(default)]
    pub anchor: Option<SubtitleAnchor>,
    #[serde(default)]
    pub background: Option<String>,
    #[serde(default)]
    pub font_size: Option<f32>,
}

#[derive(serde::Serialize, serde::Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct SubtitleDocument {
    /// "text" or "bitmap".
    pub kind: String,
    pub cues: Vec<SubtitleCue>,
    /// Cached bitmap images owned by this document; pinned while active.
    pub images: Vec<String>,
    pub canvas_width: u32,
    pub canvas_height: u32,
    pub play_res_x: u32,
    pub play_res_y: u32,
    /// On-disk text subtitle file for burn-in; absent for bitmap cues.
    #[serde(default)]
    pub source_path: Option<String>,
}

#[derive(serde::Deserialize, Clone)]
pub struct ClipSegment {
    pub start: f64,
    pub end: f64,
}

#[derive(serde::Serialize)]
pub struct ClipProcessResult {
    pub outputs: Vec<String>,
    pub deleted_original: bool,
    pub output_dir: String,
}

#[derive(serde::Serialize)]
pub struct CutResult {
    pub output_path: String,
    pub replaced: bool,
}

#[derive(serde::Serialize, serde::Deserialize)]
pub struct SavedWindowState {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
    pub maximized: bool,
}

#[derive(serde::Serialize)]
pub struct FixResult {
    pub success: bool,
    pub output_path: String,
    pub error: String,
}

#[derive(serde::Serialize)]
pub struct BatchStatItem {
    pub path: String,
    pub size: u64,
    pub mtime_ms: f64,
    pub birthtime_ms: f64,
}

/// Bounded, below-normal-priority thread pool whose workers initialize COM STA
/// and WIC once at startup so thumbnail jobs never stall the UI or throttle the PC.
pub struct ThumbWorkerPool {
    sender: mpsc::Sender<Box<dyn FnOnce() + Send + 'static>>,
}

impl ThumbWorkerPool {
    pub fn new(name_prefix: &'static str, threads: usize) -> Self {
        let (tx, rx) = mpsc::channel::<Box<dyn FnOnce() + Send + 'static>>();
        let rx = Arc::new(StdMutex::new(rx));
        for i in 0..threads.max(1) {
            let rx_c = Arc::clone(&rx);
            let _ = std::thread::Builder::new()
                .name(format!("{name_prefix}-{i}"))
                .spawn(move || {
                    crate::commands::thumbnail_win::set_below_normal_thread_priority();
                    crate::commands::thumbnail_win::ensure_thread_com();
                    loop {
                        let job = {
                            let guard = match rx_c.lock() {
                                Ok(g) => g,
                                Err(_) => break,
                            };
                            guard.recv()
                        };
                        match job {
                            Ok(task) => task(),
                            Err(_) => break,
                        }
                    }
                });
        }
        Self { sender: tx }
    }

    pub async fn run<F, R>(&self, f: F) -> Result<R, String>
    where
        F: FnOnce() -> R + Send + 'static,
        R: Send + 'static,
    {
        let (tx, rx) = oneshot::channel();
        self.sender
            .send(Box::new(move || {
                let _ = tx.send(f());
            }))
            .map_err(|_| "Thumbnail worker pool closed".to_string())?;
        rx.await
            .map_err(|_| "Thumbnail worker dropped before completing".to_string())
    }
}

/// Thumbnail manager state
pub struct ThumbState {
    pub image_sem: Semaphore,
    pub video_sem: Semaphore,
    pub audio_sem: Semaphore,
    pub fast_pool: ThumbWorkerPool,
    pub slow_pool: ThumbWorkerPool,
    pub preview_sem: Semaphore,
    pub inflight: InFlightRegistry,
    pub preview_inflight: PreviewInFlightRegistry,
    pub dir_canon_cache: RwLock<HashMap<PathBuf, PathBuf>>,
    pub negative_cache: RwLock<HashSet<String>>,
}

impl ThumbState {
    pub fn new() -> Self {
        // Keep background thumbnail generation quiet and non-throttling:
        // 2 fast below-normal threads (images/audio/RAW) + 1 slow below-normal
        // thread (videos/comics/FFmpeg) keeps CPU under ~20% while streaming
        // 120-200 thumbnails/s.
        Self {
            image_sem: Semaphore::new(4),
            video_sem: Semaphore::new(2),
            audio_sem: Semaphore::new(2),
            fast_pool: ThumbWorkerPool::new("vyu-thumb-fast", 2),
            slow_pool: ThumbWorkerPool::new("vyu-thumb-slow", 1),
            preview_sem: Semaphore::new(1),
            inflight: InFlightRegistry::new(),
            preview_inflight: PreviewInFlightRegistry::new(),
            dir_canon_cache: RwLock::new(HashMap::new()),
            negative_cache: RwLock::new(HashSet::new()),
        }
    }

    pub fn pool_for_kind(&self, kind: &MediaKind) -> &ThumbWorkerPool {
        if kind.is_video || kind.is_comic || kind.is_ffmpeg_image {
            &self.slow_pool
        } else {
            &self.fast_pool
        }
    }
}

/// In-flight dedup for cached thumbnail paths
pub struct InFlightRegistry {
    map: Mutex<HashMap<String, Vec<oneshot::Sender<Result<String, String>>>>>,
}

impl InFlightRegistry {
    pub fn new() -> Self {
        Self {
            map: Mutex::new(HashMap::new()),
        }
    }

    /// Register or await in-flight
    pub async fn register(&self, key: &str) -> Option<oneshot::Receiver<Result<String, String>>> {
        let mut map = self.map.lock().await;
        if let Some(senders) = map.get_mut(key) {
            let (tx, rx) = oneshot::channel();
            senders.push(tx);
            Some(rx)
        } else {
            map.insert(key.to_string(), Vec::new());
            None
        }
    }

    /// Signal waiters
    pub async fn complete(&self, key: &str, result: Result<String, String>) {
        let mut map = self.map.lock().await;
        if let Some(senders) = map.remove(key) {
            for sender in senders {
                let _ = sender.send(result.clone());
            }
        }
    }

    /// Remove without signalling (failure path)
    pub async fn cancel(&self, key: &str) {
        self.map.lock().await.remove(key);
    }
}

/// In-flight dedup for hover video preview frames (raw JPEG bytes)
pub struct PreviewInFlightRegistry {
    map: Mutex<HashMap<String, Vec<oneshot::Sender<Result<Arc<Vec<u8>>, String>>>>>,
}

impl PreviewInFlightRegistry {
    pub fn new() -> Self {
        Self {
            map: Mutex::new(HashMap::new()),
        }
    }

    pub async fn register(
        &self,
        key: &str,
    ) -> Option<oneshot::Receiver<Result<Arc<Vec<u8>>, String>>> {
        let mut map = self.map.lock().await;
        if let Some(senders) = map.get_mut(key) {
            let (tx, rx) = oneshot::channel();
            senders.push(tx);
            Some(rx)
        } else {
            map.insert(key.to_string(), Vec::new());
            None
        }
    }

    pub async fn complete(&self, key: &str, result: Result<Vec<u8>, String>) {
        let shared = result.map(Arc::new);
        let mut map = self.map.lock().await;
        if let Some(senders) = map.remove(key) {
            for sender in senders {
                let _ = sender.send(shared.clone());
            }
        }
    }

    pub async fn cancel(&self, key: &str) {
        self.map.lock().await.remove(key);
    }
}

/// Media kind boolean helpers
#[derive(Clone)]
pub struct MediaKind {
    pub is_image: bool,
    pub is_video: bool,
    pub is_audio: bool,
    pub is_document: bool,
    pub is_comic: bool,
    pub is_ffmpeg_image: bool,
    pub is_raw: bool,
}

impl MediaKind {
    pub fn from_ext(ext: &str) -> Self {
        let mut kind = Self {
            is_image: false,
            is_video: false,
            is_audio: false,
            is_document: false,
            is_comic: false,
            is_ffmpeg_image: false,
            is_raw: false,
        };

        if RAW_IMAGE_EXTS_RUST.contains(&ext) {
            kind.is_image = true;
            kind.is_raw = true;
        } else if FFMPEG_IMAGE_EXTS_RUST.contains(&ext) {
            kind.is_image = true;
            kind.is_ffmpeg_image = true;
        } else if IMAGE_EXTS_RUST.contains(&ext) {
            kind.is_image = true;
        } else if VIDEO_EXTS_RUST.contains(&ext) {
            kind.is_video = true;
        } else if AUDIO_EXTS_RUST.contains(&ext) {
            kind.is_audio = true;
        } else if DOCUMENT_EXTS_RUST.contains(&ext) {
            kind.is_document = true;
        } else if COMIC_EXTS_RUST.contains(&ext) {
            kind.is_comic = true;
        }

        kind
    }
}

// ── PDF Annotation types ──

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
pub struct DrawPoint {
    pub x: f64,
    pub y: f64,
}

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FreehandStrokeData {
    pub points: Vec<DrawPoint>,
    pub color: String,
    pub thickness: f64,
    pub opacity: f64,
}

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ShapeStrokeData {
    pub shape: String,
    pub cx: f64,
    pub cy: f64,
    pub width: f64,
    pub height: f64,
    pub rotation: f64,
    pub fill: bool,
    pub color: String,
    pub thickness: f64,
    pub opacity: f64,
}

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LineStrokeData {
    pub x1: f64,
    pub y1: f64,
    pub x2: f64,
    pub y2: f64,
    pub is_path: bool,
    pub points: Vec<DrawPoint>,
    pub line_type: String,
    pub color: String,
    pub thickness: f64,
    pub opacity: f64,
}

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HighlightStrokeData {
    pub mode: String,
    pub points: Vec<DrawPoint>,
    pub x1: Option<f64>,
    pub y1: Option<f64>,
    pub x2: Option<f64>,
    pub y2: Option<f64>,
    pub color: String,
    pub thickness: f64,
    pub opacity: f64,
}

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TextStrokeData {
    pub x: f64,
    pub y: f64,
    pub text: String,
    pub color: String,
    pub font_family: String,
    pub font_size: f64,
    pub rotation: f64,
    pub box_extra_width: f64,
    pub bold: bool,
    pub italic: bool,
    pub underline: bool,
    pub strikethrough: bool,
    pub align: String,
    pub bg_color: String,
    pub bg_enabled: bool,
}

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
#[serde(tag = "type")]
pub enum MarkupStrokeData {
    #[serde(rename = "freehand")]
    Freehand(FreehandStrokeData),
    #[serde(rename = "shape")]
    Shape(ShapeStrokeData),
    #[serde(rename = "line")]
    Line(LineStrokeData),
    #[serde(rename = "highlight")]
    Highlight(HighlightStrokeData),
    #[serde(rename = "text")]
    Text(TextStrokeData),
}

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PdfPageAnnotations {
    pub page_num: u32,
    pub width: f64,
    pub height: f64,
    pub strokes: Vec<MarkupStrokeData>,
}

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ApplyMarkupRequest {
    pub file_path: String,
    pub view_rotation: i32,
    pub pages: Vec<PdfPageAnnotations>,
}

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RedactedPageImage {
    pub page_num: u32,
    pub data_base64: String,
    pub width: u32,
    pub height: u32,
    pub width_pt: f64,
    pub height_pt: f64,
}

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RedactPdfRequest {
    pub file_path: String,
    pub clear_metadata: bool,
    pub pages: Vec<RedactedPageImage>,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_media_kind_image() {
        let kind = MediaKind::from_ext("jpg");
        assert!(kind.is_image);
        assert!(!kind.is_video);
        assert!(!kind.is_audio);
        assert!(!kind.is_document);
        assert!(!kind.is_ffmpeg_image);
        assert!(!kind.is_raw);
    }

    #[test]
    fn test_media_kind_video() {
        let kind = MediaKind::from_ext("mp4");
        assert!(!kind.is_image);
        assert!(kind.is_video);
        assert!(!kind.is_audio);
        assert!(!kind.is_document);
    }

    #[test]
    fn test_media_kind_audio() {
        let kind = MediaKind::from_ext("mp3");
        assert!(!kind.is_image);
        assert!(!kind.is_video);
        assert!(kind.is_audio);
        assert!(!kind.is_document);
    }

    #[test]
    fn test_media_kind_document() {
        let kind = MediaKind::from_ext("pdf");
        assert!(!kind.is_image);
        assert!(!kind.is_video);
        assert!(!kind.is_audio);
        assert!(kind.is_document);
        assert!(!kind.is_comic);
    }

    #[test]
    fn test_media_kind_comic() {
        for ext in ["cbz", "cbr"] {
            let kind = MediaKind::from_ext(ext);
            assert!(kind.is_comic);
            assert!(!kind.is_document);
            assert!(!kind.is_image);
        }
    }

    #[test]
    fn test_media_kind_added_aliases() {
        assert!(MediaKind::from_ext("jfif").is_image);
        assert!(MediaKind::from_ext("ico").is_image);
        assert!(MediaKind::from_ext("m4b").is_audio);
        assert!(MediaKind::from_ext("tga").is_ffmpeg_image);
        assert!(MediaKind::from_ext("rmvb").is_video);
        assert!(MediaKind::from_ext("ape").is_audio);
    }

    #[test]
    fn test_media_kind_ffmpeg_image() {
        let kind = MediaKind::from_ext("psd");
        assert!(kind.is_image);
        assert!(kind.is_ffmpeg_image);
        assert!(!kind.is_raw);
    }

    #[test]
    fn test_media_kind_raw() {
        let kind = MediaKind::from_ext("dng");
        assert!(kind.is_image);
        assert!(!kind.is_ffmpeg_image);
        assert!(kind.is_raw);
    }

    #[test]
    fn test_media_kind_unknown() {
        let kind = MediaKind::from_ext("xyz");
        assert!(!kind.is_image);
        assert!(!kind.is_video);
        assert!(!kind.is_audio);
        assert!(!kind.is_document);
        assert!(!kind.is_ffmpeg_image);
        assert!(!kind.is_raw);
    }

    #[test]
    fn test_media_kind_case_sensitive() {
        let kind = MediaKind::from_ext("JPG");
        assert!(!kind.is_image);
    }
}
