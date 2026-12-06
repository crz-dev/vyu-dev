import { getFileExt } from "$lib/services/files";
import {
  IMAGE_EXTS,
  VIDEO_EXTS,
  AUDIO_EXTS,
  ALL_EXTS_SET,
  DOCUMENT_EXTS,
  COMIC_EXTS,
  BROWSER_UNSUPPORTED_IMAGE_EXTS,
  PLAYBACK_TRANSCODE_VIDEO_EXTS,
  PLAYBACK_TRANSCODE_AUDIO_EXTS,
  REMUX_VIDEO_EXTS,
} from "$lib/shared/constants";

export function isVideo(path: string): boolean {
  return VIDEO_EXTS.includes(getFileExt(path));
}

export function isAudio(path: string): boolean {
  return AUDIO_EXTS.includes(getFileExt(path));
}

export function isPdf(path: string): boolean {
  return DOCUMENT_EXTS.includes(getFileExt(path));
}

export function isComic(path: string): boolean {
  return COMIC_EXTS.includes(getFileExt(path));
}

/** Optical disc entries exposed by the backend as virtual media paths. */
export function isDiscPath(path: string): boolean {
  return path.startsWith("vyu-disc://");
}

export function isTimedMedia(path: string): boolean {
  return isVideo(path) || isAudio(path);
}

// MIME types whose subtype is not a usable extension. Clipboard blobs from
// browsers and media apps can report e.g. `audio/mpeg`, which would otherwise
// produce an `.mpeg` file and make an audio file load as a video.
const MIME_EXT_OVERRIDES: Readonly<Record<string, string>> = {
  "image/jpeg": "jpg",
  "image/svg+xml": "svg",
  "image/vnd.microsoft.icon": "ico",
  "image/x-icon": "ico",
  "audio/mpeg": "mp3",
  "audio/mp3": "mp3",
  "audio/mp4": "m4a",
  "audio/m4a": "m4a",
  "audio/x-m4a": "m4a",
  "audio/wav": "wav",
  "audio/wave": "wav",
  "audio/x-wav": "wav",
  "audio/flac": "flac",
  "audio/x-flac": "flac",
  "audio/ogg": "ogg",
  "application/ogg": "ogg",
  "audio/x-ms-wma": "wma",
  "audio/aiff": "aiff",
  "audio/x-aiff": "aiff",
  "video/quicktime": "mov",
  "video/x-msvideo": "avi",
  "video/x-matroska": "mkv",
  "video/x-ms-wmv": "wmv",
  "video/mp2t": "ts",
  "video/x-m4v": "m4v",
};

/**
 * Map a clipboard blob MIME type to an extension the backend accepts.
 * Returns null when the type does not describe a supported media file.
 */
export function extensionForMimeType(mime: string): string | null {
  const normalized = mime.split(";")[0]?.trim().toLowerCase() ?? "";
  const override = MIME_EXT_OVERRIDES[normalized];
  if (override) return override;

  const slash = normalized.indexOf("/");
  if (slash < 0) return null;
  const kind = normalized.slice(0, slash);
  const subtype = normalized
    .slice(slash + 1)
    .replace(/^x-/, "")
    .replace(/^vnd\./, "")
    .split("+")[0];

  if (kind === "image") {
    return IMAGE_EXTS.includes(subtype) ? subtype : "png";
  }
  if (kind === "video") {
    return VIDEO_EXTS.includes(subtype) ? subtype : "mp4";
  }
  if (kind === "audio") {
    return AUDIO_EXTS.includes(subtype) ? subtype : "mp3";
  }
  return null;
}

/** Pick an extension from a blob's MIME type or, when absent, its filename. */
export function extensionForClipboardFile(file: File): string {
  const fromType = extensionForMimeType(file.type);
  if (fromType) return fromType;
  const fromName = getFileExt(file.name);
  return ALL_EXTS_SET.has(fromName) ? fromName : "png";
}

export function isBrowserUnsupportedImage(path: string): boolean {
  return BROWSER_UNSUPPORTED_IMAGE_EXTS.has(getFileExt(path));
}

export function needsRemux(path: string): boolean {
  return REMUX_VIDEO_EXTS.has(getFileExt(path));
}

export function needsVideoTranscode(path: string): boolean {
  return PLAYBACK_TRANSCODE_VIDEO_EXTS.has(getFileExt(path));
}

export function needsAudioTranscode(path: string): boolean {
  return PLAYBACK_TRANSCODE_AUDIO_EXTS.has(getFileExt(path));
}

export function needsPlaybackPreparation(path: string): boolean {
  return (
    needsRemux(path) || needsVideoTranscode(path) || needsAudioTranscode(path)
  );
}

// ── Remote media URLs ──

// Sites that require extraction (yt-dlp style) rather than a direct media link.
// Kept here so the paste handler can reject them before any request is made.
const REMOTE_SITE_HOSTS = [
  "youtube.com",
  "youtu.be",
  "vimeo.com",
  "dailymotion.com",
  "twitch.tv",
  "netflix.com",
  "hulu.com",
  "disneyplus.com",
  "primevideo.com",
  "crunchyroll.com",
  "spotify.com",
  "soundcloud.com",
  "music.apple.com",
  "facebook.com",
  "fb.watch",
  "instagram.com",
  "tiktok.com",
  "twitter.com",
  "x.com",
  "rumble.com",
  "bilibili.com",
  "nicovideo.jp",
];

export type MediaUrlClassification =
  | { kind: "video"; hls: boolean; name: string }
  | { kind: "audio"; hls: false; name: string }
  | { kind: "network"; name: string }
  | { kind: "site" }
  | { kind: "unsupported" };

// Protocols that the backend resolves: SMB/FTP NAS paths and live streams.
export const NETWORK_URL_SCHEMES = [
  "smb",
  "ftp",
  "ftps",
  "sftp",
  "rtsp",
  "rtsps",
  "rtmp",
  "rtmps",
  "udp",
  "rtp",
] as const;

const NETWORK_SCHEME_SET = new Set<string>(NETWORK_URL_SCHEMES);

export function isNetworkUrl(value: string): boolean {
  const scheme = value.trim().split("://")[0]?.toLowerCase();
  return scheme !== undefined && NETWORK_SCHEME_SET.has(scheme);
}

/** Windows SMB shares are opened through their native UNC path. */
export function isUncPath(value: string): boolean {
  return value.startsWith("\\\\") || value.startsWith("//");
}

/** Turn an Explorer-style UNC path into the SMB URL used by the backend. */
export function normalizeNetworkAddress(value: string): string {
  const trimmed = value.trim();
  if (!isUncPath(trimmed)) return trimmed;
  const rest = trimmed.replace(/^[\\/]+/, "").replace(/\\/g, "/");
  return `smb://${rest}`;
}

export function isRemoteUrl(value: string): boolean {
  return /^https?:\/\//i.test(value.trim()) || isNetworkUrl(value);
}

function parseAnyUrl(raw: string): URL | null {
  try {
    return new URL(raw.trim());
  } catch {
    return null;
  }
}

function parseRemoteUrl(raw: string): URL | null {
  const url = parseAnyUrl(raw);
  return url && (url.protocol === "http:" || url.protocol === "https:")
    ? url
    : null;
}

function isKnownSite(host: string): boolean {
  const hostname = host.toLowerCase();
  return REMOTE_SITE_HOSTS.some(
    (site) => hostname === site || hostname.endsWith(`.${site}`),
  );
}

export function remoteDisplayName(raw: string): string {
  const url = parseAnyUrl(raw);
  if (!url) return raw.trim();
  const segment = url.pathname.split("/").filter(Boolean).pop();
  if (!segment) return url.hostname || raw.trim();
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

export function classifyMediaUrl(raw: string): MediaUrlClassification {
  if (isNetworkUrl(raw)) {
    return { kind: "network", name: remoteDisplayName(raw) };
  }

  const url = parseRemoteUrl(raw);
  if (!url) return { kind: "unsupported" };

  const segment = url.pathname.split("/").filter(Boolean).pop() ?? "";
  const lastDot = segment.lastIndexOf(".");
  const ext = lastDot > 0 ? segment.substring(lastDot + 1).toLowerCase() : "";

  if (ext === "m3u8") {
    return { kind: "video", hls: true, name: remoteDisplayName(raw) };
  }
  if (VIDEO_EXTS.includes(ext)) {
    return { kind: "video", hls: false, name: remoteDisplayName(raw) };
  }
  if (AUDIO_EXTS.includes(ext)) {
    return { kind: "audio", hls: false, name: remoteDisplayName(raw) };
  }
  if (isKnownSite(url.hostname)) return { kind: "site" };
  return { kind: "unsupported" };
}

export function isHlsUrl(value: string): boolean {
  const url = parseRemoteUrl(value);
  return url?.pathname.toLowerCase().endsWith(".m3u8") ?? false;
}
