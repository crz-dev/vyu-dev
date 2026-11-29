import { invoke } from "@tauri-apps/api/core";
import type { VideoMarker, ClipBoundary, CutMarkers } from "$lib/shared/types";
import type { EqSettings } from "./storage";

export interface FileMetadata {
  path: string;
  last_position: number | null;
  timestamp_data: string | null;
  clips_data: string | null;
  cut_data: string | null;
  eq_data: string | null;
  subtitle_data: string | null;
  cd_color: number | null;
  last_viewed: number | null;
  pdf_bookmarks: string | null;
  updated_at: number;
}

export interface FileMetadataLight {
  path: string;
  last_position: number | null;
  timestamp_data: string | null;
  clips_data: string | null;
  cut_data: string | null;
  updated_at: number;
}

export interface FileMetadataPosition {
  path: string;
  last_position: number | null;
}

interface BatchEntry {
  path: string;
  last_position: number | null;
  timestamp_data: string | null;
  clips_data: string | null;
  eq_data: string | null;
  subtitle_data: string | null;
  cd_color: number | null;
  last_viewed: number | null;
}

export interface SubtitlePosition {
  x: number;
  y: number;
}

const metaCache = new Map<string, FileMetadata>();
const META_CACHE_MAX = 200;

function touchMetaCache(path: string) {
  const val = metaCache.get(path);
  if (val !== undefined) {
    metaCache.delete(path);
    metaCache.set(path, val);
  }
}

function evictMetaCache() {
  const firstKey = metaCache.keys().next().value;
  if (firstKey !== undefined) metaCache.delete(firstKey);
}

function invalidateMetaCache(path: string) {
  metaCache.delete(path);
}

function setMetaCache(path: string, meta: FileMetadata) {
  if (metaCache.has(path)) {
    metaCache.delete(path);
  }
  metaCache.set(path, meta);
  if (metaCache.size > META_CACHE_MAX) evictMetaCache();
}

async function getMeta(path: string): Promise<FileMetadata | null> {
  if (!path) return null;
  const cached = metaCache.get(path);
  if (cached) {
    touchMetaCache(path);
    return cached;
  }
  try {
    const result = await invoke<FileMetadata | null>("db_get_file_metadata", {
      path,
    });
    if (result) setMetaCache(path, result);
    return result;
  } catch {
    return null;
  }
}

export async function getFileMetadata(
  path: string,
): Promise<FileMetadata | null> {
  return getMeta(path);
}

/// Light query — avoids loading eq_data and cd_color blobs
export async function getFileMetadataLight(
  path: string,
): Promise<FileMetadataLight | null> {
  if (!path) return null;
  try {
    return await invoke<FileMetadataLight | null>(
      "db_get_file_metadata_light",
      { path },
    );
  } catch {
    return null;
  }
}

/// Position-only query — for resume playback restore
const positionCache = new Map<string, FileMetadataPosition>();
const POSITION_CACHE_MAX = 200;

export async function getFileMetadataPosition(
  path: string,
): Promise<FileMetadataPosition | null> {
  if (!path) return null;
  const cached = positionCache.get(path);
  if (cached) return cached;
  try {
    const result = await invoke<FileMetadataPosition | null>(
      "db_get_file_metadata_position",
      { path },
    );
    if (result) {
      positionCache.set(path, result);
      if (positionCache.size > POSITION_CACHE_MAX) {
        const first = positionCache.keys().next().value;
        if (first !== undefined) positionCache.delete(first);
      }
    }
    return result;
  } catch {
    return null;
  }
}

async function saveMeta(
  path: string,
  fields: Partial<{
    last_position: number | null;
    timestamp_data: string | null;
    clips_data: string | null;
    cut_data: string | null;
    eq_data: string | null;
    subtitle_data: string | null;
    cd_color: number | null;
    last_viewed: number | null;
    pdf_bookmarks: string | null;
  }>,
): Promise<void> {
  if (!path) return;
  invalidateMetaCache(path);
  try {
    await invoke("db_save_file_metadata", {
      path,
      lastPosition:
        "last_position" in fields ? (fields.last_position ?? null) : null,
      timestampData:
        "timestamp_data" in fields ? (fields.timestamp_data ?? null) : null,
      clipsData: "clips_data" in fields ? (fields.clips_data ?? null) : null,
      cutData: "cut_data" in fields ? (fields.cut_data ?? null) : null,
      eqData: "eq_data" in fields ? (fields.eq_data ?? null) : null,
      subtitleData:
        "subtitle_data" in fields ? (fields.subtitle_data ?? null) : null,
      cdColor: "cd_color" in fields ? (fields.cd_color ?? null) : null,
      lastViewed: "last_viewed" in fields ? (fields.last_viewed ?? null) : null,
      pdfBookmarks:
        "pdf_bookmarks" in fields ? (fields.pdf_bookmarks ?? null) : null,
    });
  } catch (e) {
    console.error("Failed to save file metadata:", e);
  }
}

async function clearField(path: string, field: string): Promise<void> {
  if (!path) return;
  invalidateMetaCache(path);
  try {
    await invoke("db_clear_file_metadata_field", { path, field });
  } catch (e) {
    console.error(`Failed to clear field ${field}:`, e);
  }
}

// Timestamps

export async function readTimestamps(filePath: string): Promise<VideoMarker[]> {
  if (!filePath) return [];
  try {
    const meta = await getMeta(filePath);
    if (!meta?.timestamp_data) return [];
    const parsed = JSON.parse(meta.timestamp_data) as Array<
      Partial<VideoMarker>
    >;
    return parsed
      .filter((ts) => typeof ts?.time === "number")
      .map((ts) => ({
        id:
          ts.id || `ts-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        time: ts.time as number,
        title: typeof ts.title === "string" ? ts.title : "",
      }))
      .sort((a, b) => a.time - b.time);
  } catch {
    return [];
  }
}

export async function writeTimestamps(
  filePath: string,
  timestamps: VideoMarker[],
): Promise<void> {
  if (!filePath) return;
  await saveMeta(filePath, { timestamp_data: JSON.stringify(timestamps) });
}

export async function deleteTimestamps(filePath: string): Promise<void> {
  await clearField(filePath, "timestamp_data");
}

// Clip boundaries

export async function readClipBoundaries(
  filePath: string,
): Promise<ClipBoundary[]> {
  if (!filePath) return [];
  try {
    const meta = await getMeta(filePath);
    if (!meta?.clips_data) return [];
    const parsed = JSON.parse(meta.clips_data) as Array<Partial<ClipBoundary>>;
    return parsed
      .filter(
        (m) =>
          typeof m?.time === "number" &&
          (m.kind === "start" || m.kind === "end"),
      )
      .map((m) => ({
        id:
          m.id ||
          `${m.kind}-${m.time}-${Math.random().toString(36).slice(2, 8)}`,
        time: m.time as number,
        kind: m.kind as "start" | "end",
        title: typeof m.title === "string" ? m.title : "",
      }))
      .sort((a, b) => a.time - b.time);
  } catch {
    return [];
  }
}

export async function writeClipBoundaries(
  filePath: string,
  boundaries: ClipBoundary[],
): Promise<void> {
  if (!filePath) return;
  await saveMeta(filePath, { clips_data: JSON.stringify(boundaries) });
}

export async function deleteClipBoundaries(filePath: string): Promise<void> {
  await clearField(filePath, "clips_data");
}

// Cut markers

export async function readCutMarkers(filePath: string): Promise<CutMarkers> {
  if (!filePath) return { start: null, end: null };
  try {
    const meta = await getMeta(filePath);
    if (!meta?.cut_data) return { start: null, end: null };
    const parsed = JSON.parse(meta.cut_data) as Partial<CutMarkers>;
    const start =
      typeof parsed?.start === "number" && isFinite(parsed.start)
        ? parsed.start
        : null;
    const end =
      typeof parsed?.end === "number" && isFinite(parsed.end)
        ? parsed.end
        : null;
    return { start, end };
  } catch {
    return { start: null, end: null };
  }
}

export async function writeCutMarkers(
  filePath: string,
  markers: CutMarkers,
): Promise<void> {
  if (!filePath) return;
  if (markers.start === null && markers.end === null) {
    await clearField(filePath, "cut_data");
    return;
  }
  await saveMeta(filePath, { cut_data: JSON.stringify(markers) });
}

export async function deleteCutMarkers(filePath: string): Promise<void> {
  await clearField(filePath, "cut_data");
}

// Resume point

export async function loadResumePoint(
  filePath: string,
): Promise<number | null> {
  if (!filePath) return null;
  try {
    const meta = await getFileMetadataPosition(filePath);
    if (meta?.last_position == null) return null;
    return isFinite(meta.last_position) ? meta.last_position : null;
  } catch {
    return null;
  }
}

export async function saveResumePoint(
  filePath: string,
  time: number,
): Promise<void> {
  if (!filePath) return;
  await saveMeta(filePath, { last_position: time });
}

export async function deleteResumePoint(filePath: string): Promise<void> {
  await clearField(filePath, "last_position");
}

// PDF page bookmarks

export async function loadPdfBookmarks(
  filePath: string,
): Promise<string | null> {
  if (!filePath) return null;
  try {
    const meta = await getFileMetadata(filePath);
    return meta?.pdf_bookmarks ?? null;
  } catch {
    return null;
  }
}

export async function savePdfBookmarks(
  filePath: string,
  data: string,
): Promise<void> {
  if (!filePath) return;
  await saveMeta(filePath, { pdf_bookmarks: data });
}

export async function deletePdfBookmarks(filePath: string): Promise<void> {
  await clearField(filePath, "pdf_bookmarks");
}

// Subtitle position (percentage offset from the default block position)

export async function loadSubtitlePosition(
  filePath: string,
): Promise<SubtitlePosition | null> {
  if (!filePath) return null;
  try {
    const meta = await getMeta(filePath);
    if (!meta?.subtitle_data) return null;
    const parsed = JSON.parse(meta.subtitle_data) as Partial<SubtitlePosition>;
    if (
      typeof parsed.x !== "number" ||
      !Number.isFinite(parsed.x) ||
      typeof parsed.y !== "number" ||
      !Number.isFinite(parsed.y)
    ) {
      return null;
    }
    return {
      x: Math.min(50, Math.max(-50, parsed.x)),
      y: Math.min(50, Math.max(-50, parsed.y)),
    };
  } catch {
    return null;
  }
}

export async function saveSubtitlePosition(
  filePath: string,
  x: number,
  y: number,
): Promise<void> {
  if (!filePath) return;
  const position: SubtitlePosition = {
    x: Math.min(50, Math.max(-50, x)),
    y: Math.min(50, Math.max(-50, y)),
  };
  await saveMeta(filePath, { subtitle_data: JSON.stringify(position) });
}

export async function clearSubtitlePosition(filePath: string): Promise<void> {
  await clearField(filePath, "subtitle_data");
}

// Path migration after rename/move

export async function migrateFilePath(
  oldPath: string,
  newPath: string,
): Promise<number> {
  return invoke("db_migrate_file_path", { oldPath, newPath });
}

export async function migrateFolderPaths(
  oldFolder: string,
  newFolder: string,
): Promise<number> {
  return invoke("db_migrate_folder_paths", { oldFolder, newFolder });
}

// CD color

export async function loadCdColor(filePath: string): Promise<number> {
  if (!filePath) return -1;
  try {
    const meta = await getMeta(filePath);
    if (meta?.cd_color == null) return -1;
    return Number.isFinite(meta.cd_color) ? meta.cd_color : -1;
  } catch {
    return -1;
  }
}

export async function saveCdColor(
  filePath: string,
  index: number,
): Promise<void> {
  if (!filePath) return;
  await saveMeta(filePath, { cd_color: index });
}

// EQ settings

export async function loadEqSettings(
  filePath: string,
): Promise<EqSettings | null> {
  if (!filePath) return null;
  try {
    const meta = await getMeta(filePath);
    if (!meta?.eq_data) return null;
    const parsed = JSON.parse(meta.eq_data) as Partial<EqSettings>;
    if (
      Array.isArray(parsed.bands) &&
      parsed.bands.length === 10 &&
      typeof parsed.bypass === "boolean" &&
      typeof parsed.outputGain === "number" &&
      typeof parsed.activePreset === "string"
    ) {
      return parsed as EqSettings;
    }
    return null;
  } catch {
    return null;
  }
}

export async function saveEqSettings(
  filePath: string,
  settings: EqSettings,
): Promise<void> {
  if (!filePath) return;
  await saveMeta(filePath, { eq_data: JSON.stringify(settings) });
}

// Migration from localStorage

export async function migrateFromLocalStorage(): Promise<void> {
  const PREFIXES = [
    "vyu-ts-",
    "vyu-clips-",
    "vyu-resume-",
    "vyu-eq-",
    "vyu-cd-color-",
  ] as const;

  type PrefixType = (typeof PREFIXES)[number];

  interface LocalEntry {
    key: string;
    path: string;
    type: PrefixType;
    value: string;
  }

  const entries: LocalEntry[] = [];
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (!key) continue;

    const prefix = PREFIXES.find((p) => key.startsWith(p));
    if (!prefix) continue;

    const value = localStorage.getItem(key);
    if (value === null) continue;

    entries.push({ key, path: key.slice(prefix.length), type: prefix, value });
  }

  if (entries.length === 0) return;

  // Group by file path
  const byPath = new Map<string, LocalEntry[]>();
  for (const entry of entries) {
    const existing = byPath.get(entry.path) ?? [];
    existing.push(entry);
    byPath.set(entry.path, existing);
  }

  const batch: BatchEntry[] = [];

  for (const [path, fileEntries] of byPath) {
    const row: BatchEntry = {
      path,
      last_position: null,
      timestamp_data: null,
      clips_data: null,
      eq_data: null,
      subtitle_data: null,
      cd_color: null,
      last_viewed: null,
    };

    for (const e of fileEntries) {
      switch (e.type) {
        case "vyu-ts-":
          row.timestamp_data = e.value;
          break;
        case "vyu-clips-":
          row.clips_data = e.value;
          break;
        case "vyu-resume-": {
          const val = parseFloat(e.value);
          row.last_position = isFinite(val) ? val : null;
          break;
        }
        case "vyu-eq-":
          row.eq_data = e.value;
          break;
        case "vyu-cd-color-": {
          const val = parseInt(e.value, 10);
          row.cd_color = Number.isFinite(val) ? val : null;
          break;
        }
      }
    }

    batch.push(row);
  }

  try {
    await invoke("db_batch_upsert_file_metadata", { entries: batch });

    // Only remove localStorage keys after successful persistence
    for (const entry of entries) {
      localStorage.removeItem(entry.key);
    }
  } catch (e) {
    console.error("Failed to migrate localStorage entries to SQLite:", e);
  }
}
