import { getFileExt } from "$lib/services/files";
import {
  VIDEO_EXTS,
  AUDIO_EXTS,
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

export function isPagedDocument(path: string): boolean {
  return isPdf(path) || isComic(path);
}

/** Optical disc entries exposed by the backend as virtual media paths. */
export function isDiscPath(path: string): boolean {
  return path.startsWith("vyu-disc://");
}

export function isTimedMedia(path: string): boolean {
  return isVideo(path) || isAudio(path);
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

export function isLiveStreamUrl(value: string): boolean {
  const scheme = value.trim().split("://")[0]?.toLowerCase();
  return (
    scheme === "rtsp" ||
    scheme === "rtsps" ||
    scheme === "rtmp" ||
    scheme === "rtmps" ||
    scheme === "udp" ||
    scheme === "rtp"
  );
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
