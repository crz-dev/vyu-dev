// ── Links ──

export const SUPPORT_URL = "https://bycrz.dev";

// ── File extensions ──

export const IMAGE_EXTS = [
  "jpg",
  "jpeg",
  "jfif",
  "png",
  "gif",
  "webp",
  "bmp",
  "ico",
  "svg", // intentionally absent from IMAGE_EXTS_RUST — browser-native, never needs server-side processing
  "avif",
  "tiff",
  "tif",
  "psd",
  "jxl",
  "heic",
  "heif",
  "dng",
  "cr2",
  "cr3",
  "nef",
  "nrw",
  "arw",
  "srf",
  "sr2",
  "raf",
  "rw2",
  "orf",
  "pef",
  "3fr",
  "fff",
  "kdc",
  "x3f",
  "tga",
  "dds",
  "exr",
  "hdr",
  "qoi",
  "jp2",
  "pcx",
  "ppm",
  "pgm",
  "pbm",
];

export const VIDEO_EXTS = [
  "mp4",
  "webm",
  "mkv",
  "avi",
  "mov",
  "wmv",
  "mpeg",
  "mpg",
  "ts",
  "m2ts",
  "m4v",
  "vob",
  "mts",
  "flv",
  "3gp",
  "ogv",
  "mxf",
  "rm",
  "rmvb",
  "asf",
  "divx",
];

export const AUDIO_EXTS = [
  "mp3",
  "wav",
  "flac",
  "ogg",
  "aac",
  "wma",
  "m4a",
  "m4b",
  "opus",
  "aiff",
  "alac",
  "oga",
  "aif",
  "ape",
  "wv",
  "ac3",
  "dts",
  "amr",
  "caf",
  "au",
  "mpc",
  "tta",
  "dsf",
];

export const DOCUMENT_EXTS = ["pdf"];

// Comic archives are page-based documents, but they are not PDFs. Keep them
// separate from DOCUMENT_EXTS so PDF.js and PDF mutation paths never see them.
export const COMIC_EXTS = ["cbz", "cbr"];

// Playlists are opened into the queue; they are not library media, so they stay
// out of ALL_EXTS/ALL_EXTS_SET.
export const PLAYLIST_EXTS = ["m3u", "m3u8", "pls"];

export const ALL_EXTS = [
  ...IMAGE_EXTS,
  ...VIDEO_EXTS,
  ...AUDIO_EXTS,
  ...DOCUMENT_EXTS,
  ...COMIC_EXTS,
];
export const ALL_EXTS_SET: ReadonlySet<string> = new Set(ALL_EXTS);

// ── CD colors ──

export const CD_COLORS = [
  "var(--red)",
  "var(--orange)",
  "var(--yellow)",
  "var(--green)",
  "var(--cyan)",
  "var(--blue)",
  "var(--purple)",
  "var(--pink)",
  "var(--text-muted)",
  "var(--text-primary)",
];

// ── Conversion limits ──

// GIF exports stop after this many seconds; the backend trims at the same value.
export const GIF_MAX_DURATION_SECONDS = 30;

// ── Browser-unsupported formats ──

export const BROWSER_UNSUPPORTED_IMAGE_EXTS = new Set([
  "tiff",
  "tif",
  "psd",
  "jxl",
  "heic",
  "heif",
  "dng",
  "cr2",
  "cr3",
  "nef",
  "nrw",
  "arw",
  "srf",
  "sr2",
  "raf",
  "rw2",
  "orf",
  "pef",
  "3fr",
  "fff",
  "kdc",
  "x3f",
  "tga",
  "dds",
  "exr",
  "hdr",
  "qoi",
  "jp2",
  "pcx",
  "ppm",
  "pgm",
  "pbm",
]);

export const BROWSER_UNSUPPORTED_VIDEO_EXTS = new Set([
  "mkv",
  "avi",
  "mov",
  "wmv",
  "mpeg",
  "mpg",
  "m4v",
  "vob",
  "flv",
  "3gp",
  "ogv",
  "mxf",
  "rm",
  "rmvb",
  "asf",
  "divx",
]);

// ── Playback preparation ──

// Containers/codecs WebView2 cannot decode directly. These are transcoded to a
// cached MP4/M4A rendition before playback instead of showing an error.
export const PLAYBACK_TRANSCODE_VIDEO_EXTS = new Set([
  "avi",
  "wmv",
  "mpeg",
  "mpg",
  "vob",
  "flv",
  "3gp",
  "ogv",
  "mxf",
  "rm",
  "rmvb",
  "asf",
  "divx",
]);
export const PLAYBACK_TRANSCODE_AUDIO_EXTS = new Set([
  "wma",
  "aiff",
  "alac",
  "aif",
  "ape",
  "wv",
  "ac3",
  "dts",
  "amr",
  "caf",
  "au",
  "mpc",
  "tta",
  "dsf",
]);

// ── Remux formats ──

export const REMUX_VIDEO_EXTS = new Set(["ts", "m2ts", "mts"]);

// ── Playback and viewer ──

export const VOLUME_SEGMENTS = 8;
export const VOLUME_STEP = 1 / VOLUME_SEGMENTS;
/** Never save, show, or apply a resume point below this position. */
export const RESUME_MIN_SECONDS = 5;
export const ZOOM_MIN = 10;
export const LOOP_MODES = [
  "loop",
  "stop",
  "next",
  "shuffle",
  "shuffle-songs",
] as const;
export type LoopMode = (typeof LOOP_MODES)[number];

// ── Sort ──

export const SORT_MODES = [
  { value: "name", label: "Name" },
  { value: "date-modified", label: "Date modified" },
  { value: "size", label: "Size" },
  { value: "type", label: "Type" },
] as const;
export type SortMode =
  | (typeof SORT_MODES)[number]["value"]
  | "date-opened"
  | "date-created"
  | "date-favorited";
