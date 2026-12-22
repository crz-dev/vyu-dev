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

export interface ResumePosition {
  path: string;
  position: number;
}

export interface DatabaseStatus {
  ok: boolean;
  error: string | null;
}

export async function getDatabaseStatus(): Promise<DatabaseStatus> {
  return invoke("database_status");
}

export async function retryDatabaseInit(): Promise<DatabaseStatus> {
  return invoke("retry_database_init");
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

export interface SubtitleState {
  x: number;
  y: number;
  delayMs?: number;
  subtitleId?: string;
  audioTrackIndex?: number;
}

const metaCache = new Map<string, FileMetadata>();
const META_CACHE_MAX = 200;
const cacheEpoch = new Map<string, number>();

function getCacheEpoch(path: string): number {
  return cacheEpoch.get(path) ?? 0;
}

function bumpCacheEpoch(path: string): void {
  cacheEpoch.set(path, getCacheEpoch(path) + 1);
}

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

const lightMetaCache = new Map<string, FileMetadataLight | null>();

function invalidateMetaCache(path: string) {
  metaCache.delete(path);
  lightMetaCache.delete(path);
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
  const epoch = getCacheEpoch(path);
  try {
    const result = await invoke<FileMetadata | null>("db_get_file_metadata", {
      path,
    });
    if (result && getCacheEpoch(path) === epoch) setMetaCache(path, result);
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

/// Light query — avoids loading eq_data and cd_color blobs, cached in LRU.
export async function getFileMetadataLight(
  path: string,
): Promise<FileMetadataLight | null> {
  if (!path) return null;
  if (lightMetaCache.has(path)) {
    const cached = lightMetaCache.get(path) ?? null;
    lightMetaCache.delete(path);
    lightMetaCache.set(path, cached);
    return cached;
  }
  const epoch = getCacheEpoch(path);
  try {
    const result = await invoke<FileMetadataLight | null>(
      "db_get_file_metadata_light",
      { path },
    );
    if (getCacheEpoch(path) === epoch) {
      if (lightMetaCache.has(path)) lightMetaCache.delete(path);
      lightMetaCache.set(path, result);
      if (lightMetaCache.size > META_CACHE_MAX) {
        const oldest = lightMetaCache.keys().next().value;
        if (oldest !== undefined) lightMetaCache.delete(oldest);
      }
    }
    return result;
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
  const epoch = getCacheEpoch(path);
  try {
    const result = await invoke<FileMetadataPosition | null>(
      "db_get_file_metadata_position",
      { path },
    );
    if (result && getCacheEpoch(path) === epoch) {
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
  bumpCacheEpoch(path);
  invalidateMetaCache(path);
  positionCache.delete(path);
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
  } finally {
    bumpCacheEpoch(path);
    invalidateMetaCache(path);
    positionCache.delete(path);
  }
}

async function clearField(path: string, field: string): Promise<void> {
  if (!path) return;
  bumpCacheEpoch(path);
  invalidateMetaCache(path);
  positionCache.delete(path);
  try {
    await invoke("db_clear_file_metadata_field", { path, field });
  } catch (e) {
    console.error(`Failed to clear field ${field}:`, e);
  } finally {
    bumpCacheEpoch(path);
    invalidateMetaCache(path);
    positionCache.delete(path);
  }
}

// Timestamps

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

export async function loadResumePositions(): Promise<ResumePosition[]> {
  try {
    return await invoke<ResumePosition[]>("db_get_resume_positions");
  } catch {
    return [];
  }
}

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

// Subtitle position, delay, and selected tracks (stored as one JSON value)

function clampSubtitleOffset(value: number): number {
  return Math.min(50, Math.max(-50, value));
}

function clampSubtitleDelay(value: number): number {
  return Math.min(10_000, Math.max(-10_000, Math.round(value)));
}

export async function loadSubtitleState(
  filePath: string,
): Promise<SubtitleState | null> {
  if (!filePath) return null;
  try {
    const meta = await getMeta(filePath);
    if (!meta?.subtitle_data) return null;
    const parsed = JSON.parse(meta.subtitle_data) as Partial<SubtitleState>;
    return {
      x:
        typeof parsed.x === "number" && Number.isFinite(parsed.x)
          ? clampSubtitleOffset(parsed.x)
          : 0,
      y:
        typeof parsed.y === "number" && Number.isFinite(parsed.y)
          ? clampSubtitleOffset(parsed.y)
          : 0,
      delayMs:
        typeof parsed.delayMs === "number" && Number.isFinite(parsed.delayMs)
          ? clampSubtitleDelay(parsed.delayMs)
          : undefined,
      subtitleId:
        typeof parsed.subtitleId === "string" ? parsed.subtitleId : undefined,
      audioTrackIndex:
        typeof parsed.audioTrackIndex === "number" &&
        Number.isInteger(parsed.audioTrackIndex)
          ? parsed.audioTrackIndex
          : undefined,
    };
  } catch {
    return null;
  }
}

export async function saveSubtitleState(
  filePath: string,
  state: SubtitleState,
): Promise<void> {
  if (!filePath) return;
  const stored: SubtitleState = {
    x: clampSubtitleOffset(state.x),
    y: clampSubtitleOffset(state.y),
    delayMs: clampSubtitleDelay(state.delayMs ?? 0),
    subtitleId: state.subtitleId,
    audioTrackIndex: state.audioTrackIndex,
  };
  await saveMeta(filePath, { subtitle_data: JSON.stringify(stored) });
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

export async function migrateFromLocalStorage(): Promise<boolean> {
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

  if (entries.length === 0) return true;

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

    // Only remove localStorage keys after successful persistence and only if
    // the value has not been overwritten while the IPC was in flight.
    for (const entry of entries) {
      if (localStorage.getItem(entry.key) === entry.value) {
        localStorage.removeItem(entry.key);
      }
    }
    return true;
  } catch (e) {
    console.error("Failed to migrate localStorage entries to SQLite:", e);
    return false;
  }
}
