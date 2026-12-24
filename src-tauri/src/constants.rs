use std::time::Duration;

// Mirrors the frontend shared/constants.ts lists.
// "svg" is intentionally absent: it is browser-native and never needs server-side processing.
pub const IMAGE_EXTS_RUST: &[&str] = &[
    "jpg", "jpeg", "jfif", "png", "gif", "webp", "bmp", "ico", "avif", "tiff", "tif", "psd",
    "jxl", "heic", "heif", "dng", "cr2", "cr3", "nef", "nrw", "arw", "srf", "sr2", "raf", "rw2",
    "orf", "pef", "3fr", "fff", "kdc", "x3f", "tga", "dds", "exr", "hdr", "qoi", "jp2", "pcx",
    "ppm", "pgm", "pbm",
];
pub const VIDEO_EXTS_RUST: &[&str] = &[
    "mp4", "webm", "mkv", "avi", "mov", "wmv", "mpeg", "mpg", "ts", "m2ts", "m4v", "vob", "mts",
    "flv", "3gp", "ogv", "mxf", "rm", "rmvb", "asf", "divx",
];
pub const AUDIO_EXTS_RUST: &[&str] = &[
    "mp3", "wav", "flac", "ogg", "aac", "wma", "m4a", "m4b", "opus", "aiff", "alac", "oga", "aif",
    "ape", "wv", "ac3", "dts", "amr", "caf", "au", "mpc", "tta", "dsf",
];
pub const DOCUMENT_EXTS_RUST: &[&str] = &["pdf"];
pub const COMIC_EXTS_RUST: &[&str] = &["cbz", "cbr"];

/// Image entries that can appear inside a CBZ/CBR archive. Unsupported page
/// formats are skipped rather than failing the whole archive.
pub const COMIC_PAGE_EXTS_RUST: &[&str] = &[
    "jpg", "jpeg", "jfif", "png", "gif", "webp", "bmp", "avif", "tiff", "tif",
];

/// FFmpeg image formats
pub const FFMPEG_IMAGE_EXTS_RUST: &[&str] = &[
    "gif", "psd", "jxl", "heic", "heif", "tga", "dds", "exr", "hdr", "qoi", "jp2", "pcx", "ppm",
    "pgm", "pbm",
];
pub const FFMPEG_THUMB_TIMEOUT: Duration = Duration::from_secs(4);

/// Non-native image formats
pub const BROWSER_UNSUPPORTED_IMAGE_EXTS_RUST: &[&str] = &[
    "tiff", "tif", "psd", "jxl", "heic", "heif", "dng", "cr2", "cr3", "nef", "nrw", "arw", "srf",
    "sr2", "raf", "rw2", "orf", "pef", "3fr", "fff", "kdc", "x3f", "tga", "dds", "exr", "hdr",
    "qoi", "jp2", "pcx", "ppm", "pgm", "pbm",
];

/// RAW camera formats
pub const RAW_IMAGE_EXTS_RUST: &[&str] = &[
    "dng", "cr2", "cr3", "nef", "nrw", "arw", "srf", "sr2", "raf", "rw2", "orf", "pef", "3fr",
    "fff", "kdc", "x3f",
];

/// Remux video formats
pub const REMUX_VIDEO_EXTS_RUST: &[&str] = &["ts", "m2ts", "mts"];

/// Containers/codecs WebView2 cannot decode directly. These are transcoded to a
/// cached H.264/AAC MP4 before playback.
pub const PLAYBACK_TRANSCODE_VIDEO_EXTS_RUST: &[&str] = &[
    "avi", "wmv", "mpeg", "mpg", "vob", "flv", "3gp", "ogv", "mxf", "rm", "rmvb", "asf", "divx",
];

/// Audio formats WebView2 cannot decode directly. These are transcoded to a
/// cached AAC M4A before playback.
pub const PLAYBACK_TRANSCODE_AUDIO_EXTS_RUST: &[&str] = &[
    "wma", "aiff", "alac", "aif", "ape", "wv", "ac3", "dts", "amr", "caf", "au", "mpc", "tta",
    "dsf",
];

/// Re-encode video formats
pub const BROWSER_UNSUPPORTED_VIDEO_EXTS_RUST: &[&str] = &[
    "mkv", "avi", "mov", "wmv", "mpeg", "mpg", "m4v", "vob", "flv", "3gp", "ogv", "mxf", "rm",
    "rmvb", "asf", "divx",
];

pub const THUMB_SHORT_SIDE: u32 = 120;
pub const THUMB_JPEG_QUALITY: u8 = 78;

pub const WINDOW_STATE_FILE: &str = "window-state.json";

/// Suppress console windows
#[cfg(target_os = "windows")]
pub const CREATE_NO_WINDOW: u32 = 0x08000000;

/// Run background FFmpeg thumbnail jobs below normal priority so the PC never throttles.
#[cfg(target_os = "windows")]
pub const BELOW_NORMAL_PRIORITY_CLASS: u32 = 0x00004000;
