import type {
  VideoMarker,
  ClipBoundary,
  CropBounds,
  SubtitleStyleSettings,
} from "$lib/shared/types";
import {
  LOOP_MODES,
  RESUME_MIN_SECONDS,
  SORT_MODES,
  type LoopMode,
  type SortMode,
} from "$lib/shared/constants";
import { replacePathPrefix } from "$lib/services/files";

const MAX_STALE_ENTRIES = 500;
const PER_FILE_PREFIXES = [
  "vyu-ts-",
  "vyu-clips-",
  "vyu-resume-",
  "vyu-eq-",
  "vyu-cd-color-",
] as const;

export function migrateFilePathStorage(oldPath: string, newPath: string): void {
  if (!oldPath || !newPath || oldPath === newPath) return;
  for (const prefix of PER_FILE_PREFIXES) {
    const oldKey = `${prefix}${oldPath}`;
    const value = localStorage.getItem(oldKey);
    if (value !== null) {
      localStorage.setItem(`${prefix}${newPath}`, value);
      localStorage.removeItem(oldKey);
    }
  }
}

export function migrateFolderPathStorage(
  oldFolder: string,
  newFolder: string,
): void {
  if (!oldFolder || !newFolder || oldFolder === newFolder) return;
  const keys: string[] = [];
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (key) keys.push(key);
  }
  for (const key of keys) {
    const prefix = PER_FILE_PREFIXES.find((p) => key.startsWith(p));
    if (!prefix) continue;
    const path = key.slice(prefix.length);
    const next = replacePathPrefix(path, oldFolder, newFolder);
    if (!next) continue;
    const value = localStorage.getItem(key);
    if (value === null) continue;
    localStorage.setItem(`${prefix}${next}`, value);
    localStorage.removeItem(key);
  }
}

export interface EqSettings {
  bands: number[];
  bypass: boolean;
  outputGain: number;
  activePreset: string;
}

export type EditExportQuality = "fast" | "balanced" | "quality" | "lossless";
export type EditImageFormat = "original" | "png" | "jpg" | "webp";
export type EditImageQualityKey = "original" | "jpg" | "webp";
export type EditVideoFormat = "original" | "mp4" | "webm" | "mkv";
export type ProcessQuality = "fast" | "balanced" | "quality" | "lossless";
export type CoverArtMode = "cover" | "waveform";
export type EditBackupMode = "off" | "ask" | "always";
export type EditMediaKind = "image" | "video";

export interface PersistedEditSnapshot {
  rotation: number;
  flipped: boolean;
  flippedVertical: boolean;
  brightness: number;
  contrast: number;
  saturation: number;
  hue: number;
  cropBounds: CropBounds;
  cropAspectRatio: number | null;
}

export function cleanupStaleStorageEntries(): void {
  const tsKeys: string[] = [];
  const clipKeys: string[] = [];
  const resumeKeys: string[] = [];
  const cdColorKeys: string[] = [];
  const eqKeys: string[] = [];
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (!key) continue;
    if (key.startsWith("vyu-ts-")) tsKeys.push(key);
    else if (key.startsWith("vyu-clips-")) clipKeys.push(key);
    else if (key.startsWith("vyu-resume-")) resumeKeys.push(key);
    else if (key.startsWith("vyu-cd-color-")) cdColorKeys.push(key);
    else if (key.startsWith("vyu-eq-")) eqKeys.push(key);
  }
  for (const keys of [tsKeys, clipKeys, resumeKeys, cdColorKeys, eqKeys]) {
    if (keys.length > MAX_STALE_ENTRIES) {
      const toRemove = keys.slice(0, keys.length - MAX_STALE_ENTRIES);
      for (const k of toRemove) localStorage.removeItem(k);
    }
  }
}

export function loadVolume(): number {
  const saved = localStorage.getItem("vyu-volume");
  if (saved !== null) {
    const v = parseFloat(saved);
    if (Number.isFinite(v)) return Math.max(0, Math.min(1, v));
  }
  return loadDefaultVolume();
}

export function saveVolume(volume: number): void {
  localStorage.setItem("vyu-volume", String(volume));
}

export function loadPlaybackSpeed(): number {
  const saved = localStorage.getItem("vyu-speed");
  if (saved !== null) {
    const v = parseFloat(saved);
    if (Number.isFinite(v)) return v;
  }
  return loadDefaultSpeed();
}

export function savePlaybackSpeed(speed: number): void {
  localStorage.setItem("vyu-speed", String(speed));
}

export function loadSkipDeleteConfirmation(): boolean {
  return localStorage.getItem("vyu-delete-no-ask") === "true";
}

export function saveSkipDeleteConfirmation(enabled = true): void {
  localStorage.setItem("vyu-delete-no-ask", String(enabled));
}

// ── Editor ──
export function loadSkipApplyConfirm(): boolean {
  return localStorage.getItem("vyu-edit-apply-no-warn") === "true";
}

export function saveSkipApplyConfirm(skip: boolean): void {
  localStorage.setItem("vyu-edit-apply-no-warn", String(skip));
}

export function loadEditExportQuality(): EditExportQuality {
  const value = localStorage.getItem("vyu-edit-export-quality");
  if (
    value === "fast" ||
    value === "balanced" ||
    value === "quality" ||
    value === "lossless"
  ) {
    return value;
  }
  return "balanced";
}

export function saveEditExportQuality(quality: EditExportQuality): void {
  localStorage.setItem("vyu-edit-export-quality", quality);
}

function editMediaKey(base: string, kind: EditMediaKind): string {
  return `vyu-edit-${kind}-${base}`;
}

export function loadEditOutputDir(kind: EditMediaKind): string {
  return (
    localStorage.getItem(editMediaKey("output-dir", kind)) ??
    localStorage.getItem("vyu-edit-output-dir") ??
    ""
  );
}

export function saveEditOutputDir(kind: EditMediaKind, dir: string): void {
  const key = editMediaKey("output-dir", kind);
  if (dir) localStorage.setItem(key, dir);
  else localStorage.removeItem(key);
}

export function loadEditImageFormat(): EditImageFormat {
  const value = localStorage.getItem("vyu-edit-image-format");
  if (value === "png" || value === "jpg" || value === "webp") return value;
  return "original";
}

export function saveEditImageFormat(format: EditImageFormat): void {
  localStorage.setItem("vyu-edit-image-format", format);
}

export function loadEditVideoFormat(): EditVideoFormat {
  const value = localStorage.getItem("vyu-edit-video-format");
  if (value === "mp4" || value === "webm" || value === "mkv") return value;
  return "original";
}

export function saveEditVideoFormat(format: EditVideoFormat): void {
  localStorage.setItem("vyu-edit-video-format", format);
}

function imageQualityMaxForStorage(format: EditImageQualityKey): number {
  return format === "jpg" ? 95 : 100;
}

function clampImageQuality(value: number, max: number): number {
  return Math.min(max, Math.max(60, Math.round(value)));
}

export function loadEditImageQuality(format: EditImageQualityKey): number {
  const max = imageQualityMaxForStorage(format);
  const stored = localStorage.getItem(`vyu-edit-image-quality-${format}`);
  if (stored !== null) {
    const value = Number(stored);
    return Number.isFinite(value) ? clampImageQuality(value, max) : max;
  }
  const legacy = localStorage.getItem("vyu-edit-image-quality");
  if (legacy !== null) {
    const value = Number(legacy);
    return Number.isFinite(value) ? clampImageQuality(value, max) : max;
  }
  return max;
}

export function saveEditImageQuality(
  format: EditImageQualityKey,
  quality: number,
): void {
  localStorage.setItem(
    `vyu-edit-image-quality-${format}`,
    String(clampImageQuality(quality, imageQualityMaxForStorage(format))),
  );
}

export function loadEditKeepDate(kind: EditMediaKind): boolean {
  const value = localStorage.getItem(editMediaKey("keep-date", kind));
  if (value !== null) return value !== "false";
  return localStorage.getItem("vyu-edit-keep-date") !== "false";
}

export function saveEditKeepDate(kind: EditMediaKind, enabled: boolean): void {
  localStorage.setItem(editMediaKey("keep-date", kind), String(enabled));
}

export function loadEditAutoOpenExport(kind: EditMediaKind): boolean {
  const value = localStorage.getItem(editMediaKey("auto-open-export", kind));
  if (value !== null) return value === "true";
  return localStorage.getItem("vyu-edit-auto-open-export") === "true";
}

export function saveEditAutoOpenExport(
  kind: EditMediaKind,
  enabled: boolean,
): void {
  localStorage.setItem(editMediaKey("auto-open-export", kind), String(enabled));
}

export function loadEditRememberSession(): boolean {
  const value = localStorage.getItem("vyu-edit-remember-session");
  if (value !== null) return value !== "false";
  const image = localStorage.getItem("vyu-edit-image-remember-session");
  const video = localStorage.getItem("vyu-edit-video-remember-session");
  const legacy = [image, video].filter((v): v is string => v !== null);
  if (legacy.length > 0) return legacy.some((v) => v !== "false");
  return true;
}

export function saveEditRememberSession(enabled: boolean): void {
  localStorage.setItem("vyu-edit-remember-session", String(enabled));
  localStorage.removeItem("vyu-edit-image-remember-session");
  localStorage.removeItem("vyu-edit-video-remember-session");
}

function isPersistedEditSnapshot(
  value: unknown,
): value is PersistedEditSnapshot {
  if (!value || typeof value !== "object") return false;
  const v = value as Record<string, unknown>;
  const bounds = v.cropBounds as Record<string, unknown> | null;
  return (
    typeof v.rotation === "number" &&
    Number.isFinite(v.rotation) &&
    typeof v.flipped === "boolean" &&
    typeof v.flippedVertical === "boolean" &&
    typeof v.brightness === "number" &&
    Number.isFinite(v.brightness) &&
    typeof v.contrast === "number" &&
    Number.isFinite(v.contrast) &&
    typeof v.saturation === "number" &&
    Number.isFinite(v.saturation) &&
    typeof v.hue === "number" &&
    Number.isFinite(v.hue) &&
    !!bounds &&
    typeof bounds.left === "number" &&
    Number.isFinite(bounds.left) &&
    typeof bounds.top === "number" &&
    Number.isFinite(bounds.top) &&
    typeof bounds.right === "number" &&
    Number.isFinite(bounds.right) &&
    typeof bounds.bottom === "number" &&
    Number.isFinite(bounds.bottom) &&
    (v.cropAspectRatio === null ||
      (typeof v.cropAspectRatio === "number" &&
        Number.isFinite(v.cropAspectRatio)))
  );
}

export function loadEditSession(): Record<string, PersistedEditSnapshot> {
  const raw = localStorage.getItem("vyu-edit-session");
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object") return {};
    const session: Record<string, PersistedEditSnapshot> = {};
    for (const [path, snapshot] of Object.entries(parsed)) {
      if (isPersistedEditSnapshot(snapshot)) session[path] = snapshot;
    }
    return session;
  } catch {
    return {};
  }
}

export function saveEditSession(
  session: Record<string, PersistedEditSnapshot>,
): void {
  try {
    localStorage.setItem("vyu-edit-session", JSON.stringify(session));
  } catch (e) {
    console.error("Failed to save edit session:", e);
  }
}

export function clearEditSession(): void {
  localStorage.removeItem("vyu-edit-session");
}

export function loadEditBackupMode(): EditBackupMode {
  const value = localStorage.getItem("vyu-edit-backup-mode");
  if (value === "off" || value === "ask" || value === "always") return value;
  return localStorage.getItem("vyu-edit-backups") === "true" ? "always" : "off";
}

export function saveEditBackupMode(mode: EditBackupMode): void {
  localStorage.setItem("vyu-edit-backup-mode", mode);
}

export function loadEditBackupDir(): string {
  return localStorage.getItem("vyu-edit-backup-dir") ?? "";
}

export function saveEditBackupDir(dir: string): void {
  if (dir) localStorage.setItem("vyu-edit-backup-dir", dir);
  else localStorage.removeItem("vyu-edit-backup-dir");
}

export function loadClipPreferences(): {
  deleteOriginal: boolean;
  mergeSegments: boolean;
  cutReplaceOriginal: boolean;
} {
  return {
    deleteOriginal: localStorage.getItem("vyu-clip-delete-original") === "true",
    mergeSegments: localStorage.getItem("vyu-clip-merge-segments") === "true",
    cutReplaceOriginal:
      localStorage.getItem("vyu-cut-replace-original") === "true",
  };
}

export function saveClipPreferences(prefs: {
  deleteOriginal?: boolean;
  mergeSegments?: boolean;
  cutReplaceOriginal?: boolean;
}): void {
  if (prefs.deleteOriginal !== undefined)
    localStorage.setItem(
      "vyu-clip-delete-original",
      String(prefs.deleteOriginal),
    );
  if (prefs.mergeSegments !== undefined)
    localStorage.setItem(
      "vyu-clip-merge-segments",
      String(prefs.mergeSegments),
    );
  if (prefs.cutReplaceOriginal !== undefined)
    localStorage.setItem(
      "vyu-cut-replace-original",
      String(prefs.cutReplaceOriginal),
    );
}

export function readTimestamps(filePath: string): VideoMarker[] {
  if (!filePath) return [];
  try {
    const raw = localStorage.getItem(`vyu-ts-${filePath}`);
    const parsed = raw ? (JSON.parse(raw) as Array<Partial<VideoMarker>>) : [];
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

export function writeTimestamps(
  filePath: string,
  timestamps: VideoMarker[],
): void {
  if (!filePath) return;
  localStorage.setItem(`vyu-ts-${filePath}`, JSON.stringify(timestamps));
}

export function deleteTimestamps(filePath: string): void {
  if (filePath) localStorage.removeItem(`vyu-ts-${filePath}`);
}

export function readClipBoundaries(filePath: string): ClipBoundary[] {
  if (!filePath) return [];
  try {
    const raw = localStorage.getItem(`vyu-clips-${filePath}`);
    const parsed = raw ? (JSON.parse(raw) as Array<Partial<ClipBoundary>>) : [];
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

export function writeClipBoundaries(
  filePath: string,
  boundaries: ClipBoundary[],
): void {
  if (!filePath) return;
  localStorage.setItem(`vyu-clips-${filePath}`, JSON.stringify(boundaries));
}

export function deleteClipBoundaries(filePath: string): void {
  if (filePath) localStorage.removeItem(`vyu-clips-${filePath}`);
}

export function loadResumePoint(filePath: string): number | null {
  if (!filePath) return null;
  const raw = localStorage.getItem(`vyu-resume-${filePath}`);
  if (raw === null) return null;
  const val = parseFloat(raw);
  return isFinite(val) ? val : null;
}

export function loadAllResumePoints(): Record<string, number> {
  const points: Record<string, number> = {};
  const prefix = "vyu-resume-";
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (!key?.startsWith(prefix)) continue;
    const val = parseFloat(localStorage.getItem(key) ?? "");
    if (isFinite(val) && val > 0) {
      points[key.slice(prefix.length)] = val;
    }
  }
  return points;
}

export function saveResumePoint(filePath: string, time: number): void {
  if (!filePath) return;
  localStorage.setItem(`vyu-resume-${filePath}`, String(time));
}

export function deleteResumePoint(filePath: string): void {
  if (!filePath) return;
  localStorage.removeItem(`vyu-resume-${filePath}`);
}

export function loadSleepTimerCloseApp(): boolean {
  return localStorage.getItem("vyu-sleep-close-app") === "true";
}

export function saveSleepTimerCloseApp(value: boolean): void {
  localStorage.setItem("vyu-sleep-close-app", String(value));
}

export function loadLoopMode(): LoopMode {
  const value = localStorage.getItem("vyu-loop-mode");
  return LOOP_MODES.includes(value as LoopMode) ? (value as LoopMode) : "loop";
}

export function saveLoopMode(mode: LoopMode): void {
  localStorage.setItem("vyu-loop-mode", mode);
}

export function loadTheme(): "dark" | "light" | "system" {
  const v = localStorage.getItem("vyu-theme");
  if (v === "light" || v === "system") return v;
  return "dark";
}

export function saveTheme(t: "dark" | "light" | "system"): void {
  localStorage.setItem("vyu-theme", t);
}

export function loadSliderMode(): { volume?: boolean; speed?: boolean } {
  try {
    const raw = localStorage.getItem("vyu-slider-mode");
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as { volume?: boolean; speed?: boolean };
    }
    return {};
  } catch {
    return {};
  }
}

export function saveSliderMode(mode: {
  volume?: boolean;
  speed?: boolean;
}): void {
  localStorage.setItem("vyu-slider-mode", JSON.stringify(mode));
}

// Language is a per-profile preference, so it is intentionally not listed in
// PROFILE_SHARED_KEYS. "system" follows the webview/OS language at launch.
export function loadLanguage(): string {
  return localStorage.getItem("vyu-language") ?? "system";
}

export function saveLanguage(preference: string): void {
  localStorage.setItem("vyu-language", preference);
}

// ── Appearance ──
export type DisplayDensity = "comfortable" | "compact";
export type DarkVariant = "standard" | "oled";
export type ViewerBackground = "theme" | "black" | "gray";
export type FileTransition = "none" | "fade" | "slide";

const UI_SCALE_MIN = 0.8;
const UI_SCALE_MAX = 2.25;

export function loadUiScale(): number {
  const raw = localStorage.getItem("vyu-ui-scale");
  if (raw === null) return 1;
  const v = Number(raw);
  if (!Number.isFinite(v)) return 1;
  return Math.min(
    UI_SCALE_MAX,
    Math.max(UI_SCALE_MIN, Math.round(v * 100) / 100),
  );
}

export function saveUiScale(scale: number): void {
  localStorage.setItem("vyu-ui-scale", String(scale));
}

export function loadDensity(): DisplayDensity {
  return localStorage.getItem("vyu-density") === "compact"
    ? "compact"
    : "comfortable";
}

export function saveDensity(density: DisplayDensity): void {
  localStorage.setItem("vyu-density", density);
}

export function loadReducedMotion(): boolean {
  return localStorage.getItem("vyu-reduced-motion") === "true";
}

export function saveReducedMotion(enabled: boolean): void {
  localStorage.setItem("vyu-reduced-motion", enabled ? "true" : "false");
}

export function loadCheckerboard(): boolean {
  return localStorage.getItem("vyu-checkerboard") === "true";
}

export function saveCheckerboard(enabled: boolean): void {
  localStorage.setItem("vyu-checkerboard", enabled ? "true" : "false");
}

export function loadDarkVariant(): DarkVariant {
  return localStorage.getItem("vyu-dark-variant") === "oled"
    ? "oled"
    : "standard";
}

export function saveDarkVariant(variant: DarkVariant): void {
  localStorage.setItem("vyu-dark-variant", variant);
}

export function loadHighContrast(): boolean {
  return localStorage.getItem("vyu-high-contrast") === "true";
}

export function saveHighContrast(enabled: boolean): void {
  localStorage.setItem("vyu-high-contrast", String(enabled));
}

export function loadRememberLastTab(): boolean {
  return localStorage.getItem("vyu-remember-last-tab") !== "false";
}

export function saveRememberLastTab(enabled: boolean): void {
  localStorage.setItem("vyu-remember-last-tab", String(enabled));
}

export function loadHideDangerZone(): boolean {
  return localStorage.getItem("vyu-hide-danger-zone") === "true";
}

export function saveHideDangerZone(enabled: boolean): void {
  localStorage.setItem("vyu-hide-danger-zone", String(enabled));
}

export function loadViewerBackground(): ViewerBackground {
  const value = localStorage.getItem("vyu-viewer-background");
  if (value === "black" || value === "gray") return value;
  return "theme";
}

export function saveViewerBackground(background: ViewerBackground): void {
  localStorage.setItem("vyu-viewer-background", background);
}

export function loadFileTransition(): FileTransition {
  const value = localStorage.getItem("vyu-file-transition");
  return value === "none" || value === "fade" ? value : "slide";
}

export function saveFileTransition(transition: FileTransition): void {
  localStorage.setItem("vyu-file-transition", transition);
}

export function loadPdfNightMode(): boolean {
  return localStorage.getItem("vyu-pdf-night") === "true";
}

export function savePdfNightMode(enabled: boolean): void {
  localStorage.setItem("vyu-pdf-night", enabled ? "true" : "false");
}

// ── Playback ──
export type ResumeMode = "off" | "ask" | "always";

export function loadResumeMode(): ResumeMode {
  const v = localStorage.getItem("vyu-resume-mode");
  if (v === "ask" || v === "always") return v;
  return "off";
}

export function saveResumeMode(mode: ResumeMode): void {
  localStorage.setItem("vyu-resume-mode", mode);
}

export function loadResumeThreshold(): number {
  const raw = localStorage.getItem("vyu-resume-threshold");
  if (raw === null) return 30;
  const v = Number(raw);
  if (!Number.isFinite(v)) return 30;
  const snapped = Math.round(v / 30) * 30;
  return Math.min(900, Math.max(RESUME_MIN_SECONDS, snapped));
}

export function saveResumeThreshold(seconds: number): void {
  const clamped = Math.min(
    900,
    Math.max(RESUME_MIN_SECONDS, Math.round(seconds)),
  );
  localStorage.setItem("vyu-resume-threshold", String(clamped));
}

// ── Subtitles ──
const DEFAULT_SUBTITLE_STYLE: SubtitleStyleSettings = {
  preset: "fileStyles",
  useFileStyles: true,
  size: "default",
  fontFamily: "",
  textColor: "#ffffff",
  outline: "thin",
  background: "soft",
};

export function defaultSubtitleStyle(): SubtitleStyleSettings {
  return { ...DEFAULT_SUBTITLE_STYLE };
}

function normalizeSubtitleStyle(
  value: Partial<SubtitleStyleSettings>,
): SubtitleStyleSettings {
  const preset =
    value.preset === "fileStyles" ||
    value.preset === "default" ||
    value.preset === "highContrast" ||
    value.preset === "yellow" ||
    value.preset === "custom"
      ? value.preset
      : DEFAULT_SUBTITLE_STYLE.preset;
  const size =
    value.size === "small" || value.size === "large"
      ? value.size
      : DEFAULT_SUBTITLE_STYLE.size;
  const outline =
    value.outline === "none" || value.outline === "thick"
      ? value.outline
      : DEFAULT_SUBTITLE_STYLE.outline;
  const background =
    value.background === "none" || value.background === "solid"
      ? value.background
      : DEFAULT_SUBTITLE_STYLE.background;
  const fontFamily =
    typeof value.fontFamily === "string" ? value.fontFamily.slice(0, 80) : "";
  const textColor =
    typeof value.textColor === "string" &&
    /^#[0-9a-f]{6}$/i.test(value.textColor)
      ? value.textColor
      : DEFAULT_SUBTITLE_STYLE.textColor;
  return {
    preset,
    useFileStyles: preset === "fileStyles",
    size,
    fontFamily,
    textColor,
    outline,
    background,
  };
}

export function loadSubtitleStyle(): SubtitleStyleSettings {
  const raw = localStorage.getItem("vyu-subtitle-style");
  if (!raw) return defaultSubtitleStyle();
  try {
    const parsed = JSON.parse(raw) as Partial<SubtitleStyleSettings>;
    return normalizeSubtitleStyle(parsed);
  } catch {
    return defaultSubtitleStyle();
  }
}

export function saveSubtitleStyle(style: SubtitleStyleSettings): void {
  localStorage.setItem("vyu-subtitle-style", JSON.stringify(style));
}

const SUBTITLE_CUSTOM_COLOR_SLOTS = 1;

export function loadSubtitleCustomColors(): string[] {
  const empty = Array<string>(SUBTITLE_CUSTOM_COLOR_SLOTS).fill("");
  try {
    const raw = localStorage.getItem("vyu-subtitle-custom-colors");
    if (!raw) return empty;
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return empty.map((_, i) =>
        typeof parsed[i] === "string" && /^#[0-9a-f]{6}$/i.test(parsed[i])
          ? parsed[i]
          : "",
      );
    }
  } catch (e) {
    console.error("Failed to load subtitle custom colors:", e);
  }
  return empty;
}

export function saveSubtitleCustomColors(colors: string[]): void {
  localStorage.setItem("vyu-subtitle-custom-colors", JSON.stringify(colors));
}

export function loadAutoplay(): boolean {
  return localStorage.getItem("vyu-autoplay") !== "false";
}

export function saveAutoplay(enabled: boolean): void {
  localStorage.setItem("vyu-autoplay", enabled ? "true" : "false");
}

export function loadDefaultSpeed(): number {
  const raw = localStorage.getItem("vyu-default-speed");
  if (raw === null) return 1;
  const v = Number(raw);
  if (!Number.isFinite(v)) return 1;
  return Math.min(3, Math.max(0.1, Math.round(v / 0.05) * 0.05));
}

export function saveDefaultSpeed(speed: number): void {
  localStorage.setItem("vyu-default-speed", String(speed));
}

export function loadDefaultVolume(): number {
  const raw = localStorage.getItem("vyu-default-volume");
  if (raw === null) return 0.5;
  const v = Number(raw);
  if (!Number.isFinite(v)) return 0.5;
  return Math.min(1, Math.max(0, Math.round(v * 100) / 100));
}

export function saveDefaultVolume(volume: number): void {
  localStorage.setItem("vyu-default-volume", String(volume));
}

export function loadVolumeBoost(): boolean {
  return localStorage.getItem("vyu-volume-boost") === "true";
}

export function saveVolumeBoost(enabled: boolean): void {
  localStorage.setItem("vyu-volume-boost", enabled ? "true" : "false");
}

export function loadSeekStep(): number {
  const raw = localStorage.getItem("vyu-seek-step");
  if (raw === null) return 5;
  const v = Number(raw);
  if (!Number.isFinite(v)) return 5;
  return Math.min(60, Math.max(1, Math.round(v)));
}

export function saveSeekStep(seconds: number): void {
  localStorage.setItem("vyu-seek-step", String(seconds));
}

export function loadRelativeSeek(): boolean {
  return localStorage.getItem("vyu-relative-seek") === "true";
}

export function saveRelativeSeek(enabled: boolean): void {
  localStorage.setItem("vyu-relative-seek", String(enabled));
}

export function loadRelativeSeekStep(): number {
  const raw = localStorage.getItem("vyu-relative-seek-step");
  if (raw === null) return 5;
  const value = Number(raw);
  if (!Number.isFinite(value)) return 5;
  return Math.min(100, Math.max(1, Math.round(value)));
}

export function saveRelativeSeekStep(percent: number): void {
  localStorage.setItem("vyu-relative-seek-step", String(percent));
}

export function loadKeepAudio(): boolean {
  return localStorage.getItem("vyu-keep-audio") === "true";
}

export function saveKeepAudio(enabled: boolean): void {
  localStorage.setItem("vyu-keep-audio", enabled ? "true" : "false");
}

export type ReplayGainMode = "off" | "tags" | "normalize";

const REPLAYGAIN_MODES: readonly ReplayGainMode[] = [
  "off",
  "tags",
  "normalize",
];

export function loadReplayGainMode(): ReplayGainMode {
  const value = localStorage.getItem("vyu-replaygain-mode");
  return REPLAYGAIN_MODES.includes(value as ReplayGainMode)
    ? (value as ReplayGainMode)
    : "off";
}

export function saveReplayGainMode(mode: ReplayGainMode): void {
  localStorage.setItem("vyu-replaygain-mode", mode);
}

export type HdrLimit = "no-limit" | "constrained" | "standard";

const HDR_LIMITS: readonly HdrLimit[] = ["no-limit", "constrained", "standard"];

export function loadHdrLimit(): HdrLimit {
  const value = localStorage.getItem("vyu-hdr-limit");
  return HDR_LIMITS.includes(value as HdrLimit)
    ? (value as HdrLimit)
    : "no-limit";
}

export function saveHdrLimit(limit: HdrLimit): void {
  localStorage.setItem("vyu-hdr-limit", limit);
}

export function loadPreferredAudioLanguage(): string {
  return localStorage.getItem("vyu-preferred-audio-language") ?? "";
}

export function savePreferredAudioLanguage(code: string): void {
  if (code) localStorage.setItem("vyu-preferred-audio-language", code);
  else localStorage.removeItem("vyu-preferred-audio-language");
}

export function loadPreferredSubtitleLanguage(): string {
  return localStorage.getItem("vyu-preferred-subtitle-language") ?? "";
}

export function savePreferredSubtitleLanguage(code: string): void {
  if (code) localStorage.setItem("vyu-preferred-subtitle-language", code);
  else localStorage.removeItem("vyu-preferred-subtitle-language");
}

export function loadAudioDelayMs(): number {
  const raw = localStorage.getItem("vyu-audio-delay-ms");
  if (raw === null) return 0;
  const value = Number(raw);
  if (!Number.isFinite(value)) return 0;
  return Math.min(2000, Math.max(0, Math.round(value / 5) * 5));
}

export function saveAudioDelayMs(ms: number): void {
  localStorage.setItem("vyu-audio-delay-ms", String(ms));
}

// Device-level setting: the chosen output endpoint is shared across profiles.
export function loadAudioOutputDevice(): string {
  return localStorage.getItem("vyu-system-audio-output") ?? "";
}

export function saveAudioOutputDevice(deviceId: string): void {
  if (deviceId) {
    localStorage.setItem("vyu-system-audio-output", deviceId);
  } else {
    localStorage.removeItem("vyu-system-audio-output");
  }
}

export function loadAudioDevicesGranted(): boolean {
  return localStorage.getItem("vyu-system-audio-devices-granted") === "true";
}

export function saveAudioDevicesGranted(granted: boolean): void {
  if (granted) {
    localStorage.setItem("vyu-system-audio-devices-granted", "true");
  } else {
    localStorage.removeItem("vyu-system-audio-devices-granted");
  }
}

export function loadCdColor(filePath: string): number {
  if (!filePath) return -1;
  const raw = localStorage.getItem(`vyu-cd-color-${filePath}`);
  if (raw === null) return -1;
  const val = parseInt(raw, 10);
  return Number.isFinite(val) ? val : -1;
}

export function saveCdColor(filePath: string, index: number): void {
  if (!filePath) return;
  localStorage.setItem(`vyu-cd-color-${filePath}`, String(index));
}

const VALID_SORT_MODES = new Set<string>(SORT_MODES.map((mode) => mode.value));

export function loadSortMode(): SortMode {
  const v = localStorage.getItem("vyu-sort-mode");
  if (v && VALID_SORT_MODES.has(v)) {
    return v as SortMode;
  }
  return "name";
}

export function saveSortMode(mode: SortMode): void {
  localStorage.setItem("vyu-sort-mode", mode);
}

export function loadSortDesc(): boolean {
  return localStorage.getItem("vyu-sort-desc") === "true";
}

export function saveSortDesc(desc: boolean): void {
  localStorage.setItem("vyu-sort-desc", desc ? "true" : "false");
}

// ── Audio layout ──
export type AudioLayoutMode = "retro" | "modern";

export function loadAudioLayoutMode(): AudioLayoutMode {
  const v = localStorage.getItem("vyu-audio-layout-mode");
  if (v === "retro" || v === "modern") return v;
  return "retro";
}

export function saveAudioLayoutMode(mode: AudioLayoutMode): void {
  localStorage.setItem("vyu-audio-layout-mode", mode);
}

// ── Process / conversion ──
export function loadProcessQuality(): ProcessQuality {
  const value = localStorage.getItem("vyu-process-quality");
  if (
    value === "fast" ||
    value === "balanced" ||
    value === "quality" ||
    value === "lossless"
  ) {
    return value;
  }
  return "balanced";
}

export function saveProcessQuality(quality: ProcessQuality): void {
  localStorage.setItem("vyu-process-quality", quality);
}

export function loadProcessDeleteOriginal(): boolean {
  return localStorage.getItem("vyu-process-delete-original") === "true";
}

export function saveProcessDeleteOriginal(enabled: boolean): void {
  localStorage.setItem("vyu-process-delete-original", String(enabled));
}

export function loadProcessOutputDir(): string {
  return localStorage.getItem("vyu-process-output-dir") ?? "";
}

export function saveProcessOutputDir(dir: string): void {
  if (dir) localStorage.setItem("vyu-process-output-dir", dir);
  else localStorage.removeItem("vyu-process-output-dir");
}

export function loadProcessOpenOutputFolder(): boolean {
  return localStorage.getItem("vyu-process-open-output-folder") !== "false";
}

export function saveProcessOpenOutputFolder(enabled: boolean): void {
  localStorage.setItem("vyu-process-open-output-folder", String(enabled));
}

export function loadProcessKeepOriginalDate(): boolean {
  return localStorage.getItem("vyu-process-keep-original-date") !== "false";
}

export function saveProcessKeepOriginalDate(enabled: boolean): void {
  localStorage.setItem("vyu-process-keep-original-date", String(enabled));
}

export function loadProcessOverwrite(): boolean {
  return localStorage.getItem("vyu-process-overwrite") === "true";
}

export function saveProcessOverwrite(enabled: boolean): void {
  localStorage.setItem("vyu-process-overwrite", String(enabled));
}

export function loadProcessGpuEncoding(): boolean {
  return localStorage.getItem("vyu-process-gpu") === "true";
}

export function saveProcessGpuEncoding(enabled: boolean): void {
  localStorage.setItem("vyu-process-gpu", String(enabled));
}

export function loadProcessPreserveMetadata(): boolean {
  return localStorage.getItem("vyu-process-preserve-metadata") !== "false";
}

export function saveProcessPreserveMetadata(enabled: boolean): void {
  localStorage.setItem("vyu-process-preserve-metadata", String(enabled));
}

export function loadProcessScrubMetadata(): boolean {
  return localStorage.getItem("vyu-process-scrub-metadata") === "true";
}

export function saveProcessScrubMetadata(enabled: boolean): void {
  localStorage.setItem("vyu-process-scrub-metadata", String(enabled));
}

export function loadProcessCoverArtMode(): CoverArtMode {
  const value = localStorage.getItem("vyu-process-cover-art");
  return value === "waveform" ? "waveform" : "cover";
}

export function saveProcessCoverArtMode(mode: CoverArtMode): void {
  localStorage.setItem("vyu-process-cover-art", mode);
}

// ── Saved PDF signatures ──
export interface SavedSignature {
  id: string;
  createdAt: number;
  paths: { x: number; y: number }[][];
  thumb: string;
}

const SAVED_SIGNATURES_KEY = "vyu-pdf-signatures";
const MAX_SAVED_SIGNATURES = 8;

function isSavedSignaturePath(
  value: unknown,
): value is { x: number; y: number }[] {
  return (
    Array.isArray(value) &&
    value.length > 0 &&
    value.every((point) => {
      if (!point || typeof point !== "object") return false;
      const p = point as Record<string, unknown>;
      return (
        typeof p.x === "number" &&
        Number.isFinite(p.x) &&
        typeof p.y === "number" &&
        Number.isFinite(p.y)
      );
    })
  );
}

function isSavedSignature(value: unknown): value is SavedSignature {
  if (!value || typeof value !== "object") return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.id === "string" &&
    typeof v.createdAt === "number" &&
    typeof v.thumb === "string" &&
    v.thumb.startsWith("data:image/png") &&
    Array.isArray(v.paths) &&
    v.paths.length > 0 &&
    v.paths.every(isSavedSignaturePath)
  );
}

export function loadSavedSignatures(): SavedSignature[] {
  const raw = localStorage.getItem(SAVED_SIGNATURES_KEY);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(isSavedSignature).slice(0, MAX_SAVED_SIGNATURES);
  } catch (e) {
    console.error("Failed to load saved signatures:", e);
    return [];
  }
}

export function saveSavedSignatures(signatures: SavedSignature[]): void {
  try {
    localStorage.setItem(
      SAVED_SIGNATURES_KEY,
      JSON.stringify(signatures.slice(0, MAX_SAVED_SIGNATURES)),
    );
  } catch (e) {
    console.error("Failed to save signatures:", e);
  }
}

// ── Markup custom colors ──
export function loadMarkupCustomColors(): string[] {
  try {
    const raw = localStorage.getItem("vyu-markup-custom-colors");
    if (!raw) return ["", "", ""];
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.length === 3) {
      return parsed.map((c) => (typeof c === "string" ? c : ""));
    }
  } catch (e) {
    console.error("Failed to load markup custom colors:", e);
  }
  return ["", "", ""];
}

export function saveMarkupCustomColors(colors: string[]): void {
  localStorage.setItem("vyu-markup-custom-colors", JSON.stringify(colors));
}

// ── Highlight custom colors ──
export function loadHighlightCustomColors(): string[] {
  try {
    const raw = localStorage.getItem("vyu-highlight-custom-colors");
    if (!raw) return ["", "", "", "", "", ""];
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.length >= 6) {
      return parsed.map((c) => (typeof c === "string" ? c : ""));
    }
  } catch (e) {
    console.error("Failed to load highlight custom colors:", e);
  }
  return ["", "", "", "", "", ""];
}

export function saveHighlightCustomColors(colors: string[]): void {
  localStorage.setItem("vyu-highlight-custom-colors", JSON.stringify(colors));
}

// ── Text custom colors ──
export function loadTextCustomColors(): string[] {
  try {
    const raw = localStorage.getItem("vyu-text-custom-colors");
    if (!raw) return [""];
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.length >= 1) {
      return parsed.map((c) => (typeof c === "string" ? c : ""));
    }
  } catch (e) {
    console.error("Failed to load text custom colors:", e);
  }
  return [""];
}

export function saveTextCustomColors(colors: string[]): void {
  localStorage.setItem("vyu-text-custom-colors", JSON.stringify(colors));
}

export function loadEqSettings(filePath: string): EqSettings | null {
  if (!filePath) return null;
  try {
    const raw = localStorage.getItem(`vyu-eq-${filePath}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<EqSettings>;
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

export function saveEqSettings(filePath: string, settings: EqSettings): void {
  if (!filePath) return;
  localStorage.setItem(`vyu-eq-${filePath}`, JSON.stringify(settings));
}

export function loadLastDialogSection(dialog: string): string {
  return localStorage.getItem(`vyu-${dialog}-last-section`) ?? "";
}

export function saveLastDialogSection(dialog: string, section: string): void {
  localStorage.setItem(`vyu-${dialog}-last-section`, section);
}

export function loadViewDensity(): number {
  const raw = localStorage.getItem("vyu-view-density");
  if (raw !== null) {
    const v = parseFloat(raw);
    if (Number.isFinite(v)) return Math.max(0, Math.min(1, v));
  }
  return 0.5;
}

export function saveViewDensity(v: number): void {
  localStorage.setItem("vyu-view-density", String(Math.max(0, Math.min(1, v))));
}

export function loadViewMode(): "grid" | "list" | "river" | "filmstrip" {
  const raw = localStorage.getItem("vyu-view-mode");
  if (
    raw === "grid" ||
    raw === "list" ||
    raw === "river" ||
    raw === "filmstrip"
  )
    return raw;
  return "grid";
}

export function saveViewMode(v: string): void {
  localStorage.setItem("vyu-view-mode", v);
}

export interface RecentFileItem {
  path: string;
  openedAt: number;
}

export function loadRecentFiles(limit = 20): RecentFileItem[] {
  const raw = localStorage.getItem("vyu-recent-files");
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      // Migrate from string[] to RecentFileItem[]
      if (parsed.length > 0 && typeof parsed[0] === "string") {
        const now = Date.now();
        const migrated: RecentFileItem[] = parsed.map(
          (p: string, i: number) => ({
            path: p,
            openedAt: now - i * 1000,
          }),
        );
        saveRecentFiles(migrated, limit);
        return migrated.slice(0, limit);
      }
      return parsed
        .filter(
          (item: unknown): item is RecentFileItem =>
            typeof item === "object" &&
            item !== null &&
            !Array.isArray(item) &&
            typeof (item as Record<string, unknown>).path === "string" &&
            typeof (item as Record<string, unknown>).openedAt === "number" &&
            Number.isFinite((item as Record<string, unknown>).openedAt),
        )
        .slice(0, limit);
    }
  } catch {
    // corrupted — clear
  }
  return [];
}

export function saveRecentFiles(items: RecentFileItem[], limit = 20): void {
  localStorage.setItem(
    "vyu-recent-files",
    JSON.stringify(items.slice(0, limit)),
  );
}

export function loadRecentFilesLimit(): number {
  const raw = localStorage.getItem("vyu-recent-files-limit");
  if (raw !== null) {
    const v = parseInt(raw, 10);
    if (v === 10 || v === 25 || v === 50 || v === 100) return v;
  }
  return 25;
}

export function saveRecentFilesLimit(limit: number): void {
  localStorage.setItem("vyu-recent-files-limit", String(limit));
}

// ── Up Next queue ──

export function loadQueue(): string[] {
  const raw = localStorage.getItem("vyu-queue");
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const seen = new Set<string>();
    const paths: string[] = [];
    for (const value of parsed) {
      if (typeof value !== "string" || !value) continue;
      const key = value.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      paths.push(value);
    }
    return paths;
  } catch {
    return [];
  }
}

export function saveQueue(paths: string[]): void {
  try {
    localStorage.setItem("vyu-queue", JSON.stringify(paths));
  } catch (e) {
    console.error("Failed to save queue:", e);
  }
}

export function loadRecentsDisabled(): boolean {
  return localStorage.getItem("vyu-recents-disabled") === "true";
}

export function saveRecentsDisabled(disabled: boolean): void {
  localStorage.setItem("vyu-recents-disabled", String(disabled));
}

export function loadShowFolders(): boolean {
  const v = localStorage.getItem("vyu-show-folders");
  if (v === null) return true;
  return v === "true";
}

export function loadDividersOn(): boolean {
  return localStorage.getItem("vyu-dividers-on") === "true";
}

export function saveDividersOn(enabled: boolean): void {
  localStorage.setItem("vyu-dividers-on", String(enabled));
}

export function loadNamesOn(): boolean {
  return localStorage.getItem("vyu-names-on") === "true";
}

export function saveNamesOn(enabled: boolean): void {
  localStorage.setItem("vyu-names-on", String(enabled));
}

export function saveShowFolders(enabled: boolean): void {
  localStorage.setItem("vyu-show-folders", String(enabled));
}

// ── Library display ──

export interface LibraryFileFilters {
  images: boolean;
  videos: boolean;
  audio: boolean;
  documents: boolean;
}

const DEFAULT_LIBRARY_FILE_FILTERS: LibraryFileFilters = {
  images: true,
  videos: true,
  audio: true,
  documents: true,
};

export function loadLibraryFileFilters(): LibraryFileFilters {
  const raw = localStorage.getItem("vyu-library-file-filters");
  if (!raw) return { ...DEFAULT_LIBRARY_FILE_FILTERS };
  try {
    const parsed = JSON.parse(raw) as Partial<
      Record<keyof LibraryFileFilters, unknown>
    >;
    if (!parsed || typeof parsed !== "object") {
      return { ...DEFAULT_LIBRARY_FILE_FILTERS };
    }
    const filters: LibraryFileFilters = {
      images: parsed.images !== false,
      videos: parsed.videos !== false,
      audio: parsed.audio !== false,
      documents: parsed.documents !== false,
    };
    if (
      !filters.images &&
      !filters.videos &&
      !filters.audio &&
      !filters.documents
    ) {
      return { ...DEFAULT_LIBRARY_FILE_FILTERS };
    }
    return filters;
  } catch {
    return { ...DEFAULT_LIBRARY_FILE_FILTERS };
  }
}

export function saveLibraryFileFilters(filters: LibraryFileFilters): void {
  localStorage.setItem("vyu-library-file-filters", JSON.stringify(filters));
}

export function loadRecentRetentionDays(): number {
  const raw = localStorage.getItem("vyu-recent-retention-days");
  if (raw === "7" || raw === "30" || raw === "90") return Number(raw);
  return 0;
}

export function saveRecentRetentionDays(days: number): void {
  localStorage.setItem("vyu-recent-retention-days", String(days));
}

export function loadLibraryThumbnailSize(): number {
  const raw = localStorage.getItem("vyu-library-thumbnail-size");
  // 256 was the old "normal" preset; map it to the sharper 384 default.
  if (raw === "128" || raw === "512") return Number(raw);
  return 384;
}

export function saveLibraryThumbnailSize(size: number): void {
  localStorage.setItem("vyu-library-thumbnail-size", String(size));
}

// ── Collections ──

export interface CollectionItem {
  name: string;
  path: string;
  type?: "linked" | "custom";
  createdAt?: number;
  thumbnailPath?: string;
}

export function loadCollections(): CollectionItem[] {
  const raw = localStorage.getItem("vyu-collections");
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const filtered = parsed.filter(
      (c: unknown): c is CollectionItem =>
        typeof c === "object" &&
        c !== null &&
        typeof (c as Record<string, unknown>).name === "string" &&
        typeof (c as Record<string, unknown>).path === "string",
    );
    return filtered.map((c, i) => ({
      name: c.name,
      path: c.path,
      type: c.type ?? ("linked" as const),
      createdAt: c.createdAt ?? Date.now() - (filtered.length - 1 - i) * 1000,
      thumbnailPath: c.thumbnailPath,
    }));
  } catch {
    return [];
  }
}

export function saveCollections(items: CollectionItem[]): void {
  localStorage.setItem("vyu-collections", JSON.stringify(items));
}

// ── Favorites ──

export interface FavoriteItem {
  path: string;
  favoritedAt: number;
}

export function loadFavorites(): FavoriteItem[] {
  const raw = localStorage.getItem("vyu-favorites");
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    // Migrate from string[] to FavoriteItem[]
    if (parsed.length > 0 && typeof parsed[0] === "string") {
      const now = Date.now();
      return parsed.map((p: string, i: number) => ({
        path: p,
        favoritedAt: now - i * 1000,
      }));
    }
    return parsed.filter(
      (f: unknown): f is FavoriteItem =>
        typeof f === "object" &&
        f !== null &&
        typeof (f as Record<string, unknown>).path === "string" &&
        typeof (f as Record<string, unknown>).favoritedAt === "number",
    );
  } catch {
    return [];
  }
}

export function saveFavorites(items: FavoriteItem[]): void {
  localStorage.setItem("vyu-favorites", JSON.stringify(items));
}

// ── Privacy Mode ──

export function loadPrivacyMode(): boolean {
  return localStorage.getItem("vyu-privacy-mode") === "true";
}

export function savePrivacyMode(enabled: boolean): void {
  localStorage.setItem("vyu-privacy-mode", String(enabled));
}

export function loadPrivacyBlur(): number {
  const raw = localStorage.getItem("vyu-privacy-blur");
  if (raw !== null) {
    const v = Number(raw);
    if (Number.isFinite(v)) return Math.max(4, Math.min(32, v));
  }
  return 12;
}

export function savePrivacyBlur(px: number): void {
  localStorage.setItem("vyu-privacy-blur", String(px));
}

export function loadPrivacyHideNames(): boolean {
  const value = localStorage.getItem("vyu-privacy-hide-names");
  if (value === null) return true;
  return value === "true";
}

export function savePrivacyHideNames(enabled: boolean): void {
  localStorage.setItem("vyu-privacy-hide-names", String(enabled));
}

export function loadPrivacyHidePaths(): boolean {
  const value = localStorage.getItem("vyu-privacy-hide-paths");
  if (value === null) return true;
  return value === "true";
}

export function savePrivacyHidePaths(enabled: boolean): void {
  localStorage.setItem("vyu-privacy-hide-paths", String(enabled));
}

export function loadPrivacyHideMetadata(): boolean {
  const value = localStorage.getItem("vyu-privacy-hide-metadata");
  if (value === null) return true;
  return value === "true";
}

export function savePrivacyHideMetadata(enabled: boolean): void {
  localStorage.setItem("vyu-privacy-hide-metadata", String(enabled));
}

export function loadPrivacyRevealHover(): boolean {
  const value = localStorage.getItem("vyu-privacy-reveal-hover");
  if (value === null) return false;
  return value === "true";
}

export function savePrivacyRevealHover(enabled: boolean): void {
  localStorage.setItem("vyu-privacy-reveal-hover", String(enabled));
}

// ── Color Blind Mode ──

export type ColorBlindMode =
  | "none"
  | "protanopia"
  | "deuteranopia"
  | "tritanopia";

export function loadColorBlindMode(): ColorBlindMode {
  const raw = localStorage.getItem("vyu-colorblind-mode");
  if (raw === "protanopia" || raw === "deuteranopia" || raw === "tritanopia") {
    return raw;
  }
  return "none";
}

export function saveColorBlindMode(mode: ColorBlindMode): void {
  localStorage.setItem("vyu-colorblind-mode", mode);
}

// ── System preferences ──

const SYSTEM_PREFIX = "vyu-system-";

export type StartupView = "last-file" | "library" | "empty";

function loadSystemBoolean(key: string, fallback: boolean): boolean {
  const value = localStorage.getItem(`${SYSTEM_PREFIX}${key}`);
  if (value === null) return fallback;
  return value === "true";
}

function saveSystemBoolean(key: string, value: boolean): void {
  localStorage.setItem(`${SYSTEM_PREFIX}${key}`, String(value));
}

export function loadStartupView(): StartupView {
  const value = localStorage.getItem(`${SYSTEM_PREFIX}startup-view`);
  if (value === "last-file" || value === "library" || value === "empty") {
    return value;
  }
  return loadReopenLastFile() ? "last-file" : "empty";
}

export function saveStartupView(view: StartupView): void {
  localStorage.setItem(`${SYSTEM_PREFIX}startup-view`, view);
}

export function loadCheckUpdatesOnLaunch(): boolean {
  return loadSystemBoolean("check-updates-on-launch", false);
}

export function saveCheckUpdatesOnLaunch(enabled: boolean): void {
  saveSystemBoolean("check-updates-on-launch", enabled);
}

export function loadReopenLastFile(): boolean {
  return loadSystemBoolean("reopen-last-file", false);
}

export function loadAlwaysOnTop(): boolean {
  return loadSystemBoolean("always-on-top", false);
}

export function saveAlwaysOnTop(enabled: boolean): void {
  saveSystemBoolean("always-on-top", enabled);
}

export function loadBatterySaverThumbnails(): boolean {
  return loadSystemBoolean("battery-saver-thumbnails", false);
}

export function saveBatterySaverThumbnails(enabled: boolean): void {
  saveSystemBoolean("battery-saver-thumbnails", enabled);
}

export function loadLastFile(): string {
  return localStorage.getItem("vyu-system-last-file") ?? "";
}

export function saveLastFile(path: string): void {
  if (path) localStorage.setItem("vyu-system-last-file", path);
  else localStorage.removeItem("vyu-system-last-file");
}

export function clearLastFile(): void {
  localStorage.removeItem("vyu-system-last-file");
}

export type ExternalAppKind = "vlc" | "spotify" | "paint";

export interface ExternalAppPaths {
  vlc: string;
  spotify: string;
  paint: string;
}

export function loadExternalAppPaths(): ExternalAppPaths {
  return {
    vlc: localStorage.getItem("vyu-system-vlc-path") ?? "",
    spotify: localStorage.getItem("vyu-system-spotify-path") ?? "",
    paint: localStorage.getItem("vyu-system-paint-path") ?? "",
  };
}

export function saveExternalAppPath(kind: ExternalAppKind, path: string): void {
  const key = `vyu-system-${kind}-path`;
  if (path) localStorage.setItem(key, path);
  else localStorage.removeItem(key);
}

export interface CustomExportApp {
  path: string;
  name: string;
  isVyu?: boolean;
}

const CUSTOM_EXPORT_APPS_KEY = "vyu-export-custom-apps";

export function loadCustomExportApps(): Record<string, CustomExportApp> {
  try {
    const raw = localStorage.getItem(CUSTOM_EXPORT_APPS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, CustomExportApp>;
    const apps: Record<string, CustomExportApp> = {};
    for (const [key, value] of Object.entries(parsed)) {
      if (
        value &&
        typeof value.path === "string" &&
        typeof value.name === "string"
      ) {
        apps[key] = {
          path: value.path,
          name: value.name,
          ...(value.isVyu === true ? { isVyu: true } : {}),
        };
      }
    }
    return apps;
  } catch {
    return {};
  }
}

export function saveCustomExportApp(
  kind: string,
  slot: "primary" | "secondary",
  app: CustomExportApp,
): void {
  const apps = loadCustomExportApps();
  apps[`${kind}:${slot}`] = {
    path: app.path,
    name: app.name,
    ...(app.isVyu === true ? { isVyu: true } : {}),
  };
  localStorage.setItem(CUSTOM_EXPORT_APPS_KEY, JSON.stringify(apps));
}

export function clearCustomExportApps(): void {
  localStorage.removeItem(CUSTOM_EXPORT_APPS_KEY);
}

// ── Keybinds ──

export function loadKeybinds(): unknown {
  const raw = localStorage.getItem("vyu-keybinds");
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

export function saveKeybinds(config: unknown): void {
  localStorage.setItem("vyu-keybinds", JSON.stringify(config));
}

// ── Command palette ──

export function loadPaletteFavorites(): string[] {
  const raw = localStorage.getItem("vyu-palette-favorites");
  if (!raw) return [];
  try {
    const value = JSON.parse(raw);
    return Array.isArray(value)
      ? value.filter((entry): entry is string => typeof entry === "string")
      : [];
  } catch {
    return [];
  }
}

export function savePaletteFavorites(ids: string[]): void {
  localStorage.setItem("vyu-palette-favorites", JSON.stringify(ids));
}

// ── Quick hide ──

export type QuickHideMode =
  | "blackout"
  | "wallpaper"
  | "workspace"
  | "cat"
  | "custom";

export function loadQuickHideMode(): QuickHideMode {
  const value = localStorage.getItem("vyu-quick-hide-mode");
  return value === "wallpaper" ||
    value === "workspace" ||
    value === "cat" ||
    value === "custom"
    ? value
    : "blackout";
}

export function saveQuickHideMode(mode: QuickHideMode): void {
  localStorage.setItem("vyu-quick-hide-mode", mode);
}

export function loadQuickHideImage(): string {
  return localStorage.getItem("vyu-quick-hide-image") ?? "";
}

export function saveQuickHideImage(path: string): void {
  if (path) localStorage.setItem("vyu-quick-hide-image", path);
  else localStorage.removeItem("vyu-quick-hide-image");
}

export interface QuickHideCatPosition {
  x: number;
  y: number;
}

function clampPercent(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.max(0, Math.min(100, value))
    : fallback;
}

export function loadQuickHideCatPosition(): QuickHideCatPosition {
  const raw = localStorage.getItem("vyu-quick-hide-cat-position");
  if (!raw) return { x: 50, y: 42 };
  try {
    const value = JSON.parse(raw) as { x?: unknown; y?: unknown } | null;
    return {
      x: clampPercent(value?.x, 50),
      y: clampPercent(value?.y, 42),
    };
  } catch {
    return { x: 50, y: 42 };
  }
}

export function saveQuickHideCatPosition(position: QuickHideCatPosition): void {
  localStorage.setItem(
    "vyu-quick-hide-cat-position",
    JSON.stringify({
      x: clampPercent(position.x, 50),
      y: clampPercent(position.y, 42),
    }),
  );
}

// ── Debug ──

export function loadDebugOverlay(): boolean {
  return localStorage.getItem("vyu-debug-overlay") === "true";
}

export function saveDebugOverlay(enabled: boolean): void {
  localStorage.setItem("vyu-debug-overlay", String(enabled));
}

// ── Accessibility ──

function loadA11yBoolean(key: string, fallback = false): boolean {
  const value = localStorage.getItem(`vyu-a11y-${key}`);
  if (value === null) return fallback;
  return value === "true";
}

function saveA11yBoolean(key: string, value: boolean): void {
  localStorage.setItem(`vyu-a11y-${key}`, String(value));
}

export function loadA11yFocusRings(): boolean {
  return loadA11yBoolean("focus-rings") || loadA11yBoolean("focus-highlight");
}

export function saveA11yFocusRings(enabled: boolean): void {
  saveA11yBoolean("focus-rings", enabled);
  localStorage.removeItem("vyu-a11y-focus-highlight");
}

export function loadA11yBoldText(): boolean {
  return loadA11yBoolean("bold-text");
}

export function saveA11yBoldText(enabled: boolean): void {
  saveA11yBoolean("bold-text", enabled);
}

export function loadA11yTextSpacing(): boolean {
  return loadA11yBoolean("text-spacing");
}

export function saveA11yTextSpacing(enabled: boolean): void {
  saveA11yBoolean("text-spacing", enabled);
}

export function loadA11yReduceTransparency(): boolean {
  return loadA11yBoolean("reduce-transparency");
}

export function saveA11yReduceTransparency(enabled: boolean): void {
  saveA11yBoolean("reduce-transparency", enabled);
}

export function loadA11yLargeControls(): boolean {
  return loadA11yBoolean("large-controls");
}

export function saveA11yLargeControls(enabled: boolean): void {
  saveA11yBoolean("large-controls", enabled);
}

export function loadA11yLargeTargets(): boolean {
  return loadA11yBoolean("large-targets");
}

export function saveA11yLargeTargets(enabled: boolean): void {
  saveA11yBoolean("large-targets", enabled);
}

export function loadA11yLargeTimeline(): boolean {
  return loadA11yBoolean("large-timeline");
}

export function saveA11yLargeTimeline(enabled: boolean): void {
  saveA11yBoolean("large-timeline", enabled);
}

export function loadA11yLargeScrollbars(): boolean {
  return loadA11yBoolean("large-scrollbars");
}

export function saveA11yLargeScrollbars(enabled: boolean): void {
  saveA11yBoolean("large-scrollbars", enabled);
}

export function loadA11yAlwaysShowControls(): boolean {
  return loadA11yBoolean("always-show-controls");
}

export function saveA11yAlwaysShowControls(enabled: boolean): void {
  saveA11yBoolean("always-show-controls", enabled);
}

export function loadA11yReducePanSensitivity(): boolean {
  return loadA11yBoolean("reduce-pan-sensitivity");
}

export function saveA11yReducePanSensitivity(enabled: boolean): void {
  saveA11yBoolean("reduce-pan-sensitivity", enabled);
}

export function loadA11yMonoAudio(): boolean {
  return loadA11yBoolean("mono-audio");
}

export function saveA11yMonoAudio(enabled: boolean): void {
  saveA11yBoolean("mono-audio", enabled);
}

export function loadA11yLimitPeaks(): boolean {
  return loadA11yBoolean("limit-peaks");
}

export function saveA11yLimitPeaks(enabled: boolean): void {
  saveA11yBoolean("limit-peaks", enabled);
}

export function loadA11yBoostDialogue(): boolean {
  return loadA11yBoolean("boost-dialogue");
}

export function saveA11yBoostDialogue(enabled: boolean): void {
  saveA11yBoolean("boost-dialogue", enabled);
}

export function loadA11yVisualAlerts(): boolean {
  return loadA11yBoolean("visual-alerts");
}

export function saveA11yVisualAlerts(enabled: boolean): void {
  saveA11yBoolean("visual-alerts", enabled);
}

export function loadA11yAudioCues(): boolean {
  return loadA11yBoolean("audio-cues");
}

export function saveA11yAudioCues(enabled: boolean): void {
  saveA11yBoolean("audio-cues", enabled);
}

export function loadA11yReduceUi(): boolean {
  const value = localStorage.getItem("vyu-a11y-reduce-ui");
  if (value !== null) return value === "true";
  return (
    loadA11yBoolean("reduce-distractions") ||
    loadA11yBoolean("focus-mode") ||
    loadA11yBoolean("hide-media-details")
  );
}

export function saveA11yReduceUi(enabled: boolean): void {
  saveA11yBoolean("reduce-ui", enabled);
  localStorage.removeItem("vyu-a11y-reduce-distractions");
  localStorage.removeItem("vyu-a11y-focus-mode");
  localStorage.removeItem("vyu-a11y-hide-media-details");
}

export function loadA11yGrayscale(): boolean {
  return loadA11yBoolean("grayscale");
}

export function saveA11yGrayscale(enabled: boolean): void {
  saveA11yBoolean("grayscale", enabled);
}

export function loadA11yInheritWindows(): boolean {
  return loadA11yBoolean("inherit-windows");
}

export function saveA11yInheritWindows(enabled: boolean): void {
  saveA11yBoolean("inherit-windows", enabled);
}

const A11Y_VOLUME_LIMIT_MIN = 0.2;
const A11Y_VOLUME_LIMIT_MAX = 1;

export function loadA11yVolumeLimit(): number {
  const raw = localStorage.getItem("vyu-a11y-volume-limit");
  if (raw === null) return A11Y_VOLUME_LIMIT_MAX;
  const value = Number(raw);
  if (!Number.isFinite(value)) return A11Y_VOLUME_LIMIT_MAX;
  const snapped = Math.round(value * 20) / 20;
  return Math.min(
    A11Y_VOLUME_LIMIT_MAX,
    Math.max(A11Y_VOLUME_LIMIT_MIN, snapped),
  );
}

export function saveA11yVolumeLimit(limit: number): void {
  const snapped = Math.round(limit * 20) / 20;
  localStorage.setItem(
    "vyu-a11y-volume-limit",
    String(
      Math.min(A11Y_VOLUME_LIMIT_MAX, Math.max(A11Y_VOLUME_LIMIT_MIN, snapped)),
    ),
  );
}

export function loadA11yBalance(): number {
  const raw = localStorage.getItem("vyu-a11y-balance");
  if (raw === null) return 0;
  const value = Number(raw);
  if (!Number.isFinite(value)) return 0;
  const snapped = Math.round(value * 20) / 20;
  return Math.min(1, Math.max(-1, snapped));
}

export function saveA11yBalance(balance: number): void {
  const snapped = Math.round(balance * 20) / 20;
  localStorage.setItem(
    "vyu-a11y-balance",
    String(Math.min(1, Math.max(-1, snapped))),
  );
}

// ── Profiles ──

export type ProfileIcon =
  | "user"
  | "star"
  | "heart"
  | "briefcase"
  | "book"
  | "music"
  | "film";

export interface ProfileRecord {
  id: string;
  name: string;
  color: string;
  icon: ProfileIcon;
  createdAt: number;
  updatedAt: number;
  settings: Record<string, string>;
}

export interface ProfilePreferences {
  libraryIsolation: boolean;
  universalAccessibility: boolean;
  rememberLast: boolean;
  startupProfileId: string | null;
  confirmSwitch: boolean;
}

export interface ProfileRegistry {
  version: 2;
  activeId: string;
  profiles: ProfileRecord[];
  preferences: ProfilePreferences;
}

export const PROFILE_REGISTRY_KEY = "vyu-profiles-registry-v1";
export const DEFAULT_PROFILE_ID = "default";

export const PROFILE_COLORS = [
  "#a855f7",
  "#3b82f6",
  "#22c55e",
  "#eab308",
  "#f97316",
  "#ef4444",
  "#ec4899",
  "#94a3b8",
] as const;

export const PROFILE_ICONS: readonly ProfileIcon[] = [
  "user",
  "star",
  "heart",
  "briefcase",
  "book",
  "music",
  "film",
];

// Device- and window-level settings stay shared so profiles do not move
// windows, overwrite external app paths, or change GPU behavior.
const PROFILE_SHARED_KEYS = new Set([
  "vyu-system-always-on-top",
  "vyu-system-check-updates-on-launch",
  "vyu-system-battery-saver-thumbnails",
  "vyu-system-audio-output",
  "vyu-system-audio-devices-granted",
  "vyu-system-vlc-path",
  "vyu-system-spotify-path",
  "vyu-system-paint-path",
  // Executable paths: an imported profile must never choose what gets launched.
  "vyu-export-custom-apps",
  "vyu-process-gpu",
  "vyu-debug-overlay",
]);

// Library content and layout can be shared across profiles when
// profile-specific libraries are disabled.
const PROFILE_LIBRARY_PREFIXES = ["vyu-library-", "vyu-recent-"];
const PROFILE_LIBRARY_KEYS = new Set([
  "vyu-collections",
  "vyu-favorites",
  "vyu-collection-covers",
  "vyu-view-mode",
  "vyu-view-density",
  "vyu-sort-mode",
  "vyu-sort-desc",
  "vyu-show-folders",
  "vyu-dividers-on",
  "vyu-names-on",
  "vyu-privacy-mode",
  "vyu-privacy-blur",
  "vyu-privacy-hide-names",
  "vyu-privacy-hide-paths",
  "vyu-privacy-hide-metadata",
  "vyu-privacy-reveal-hover",
  "vyu-system-last-file",
]);

function isLibrarySettingsKey(key: string): boolean {
  return (
    PROFILE_LIBRARY_KEYS.has(key) ||
    PROFILE_LIBRARY_PREFIXES.some((prefix) => key.startsWith(prefix))
  );
}

const PROFILE_ACCESSIBILITY_PREFIXES = ["vyu-a11y-"];
const PROFILE_ACCESSIBILITY_KEYS = new Set([
  "vyu-colorblind-mode",
  "vyu-high-contrast",
  "vyu-reduced-motion",
  "vyu-ui-scale",
  "vyu-viewer-background",
  "vyu-privacy-mode",
  "vyu-privacy-blur",
  "vyu-privacy-hide-names",
  "vyu-privacy-hide-paths",
  "vyu-privacy-hide-metadata",
  "vyu-privacy-reveal-hover",
  "vyu-recents-disabled",
  "vyu-seek-step",
  "vyu-relative-seek",
  "vyu-relative-seek-step",
  "vyu-delete-no-ask",
]);

function isAccessibilitySettingsKey(key: string): boolean {
  return (
    PROFILE_ACCESSIBILITY_KEYS.has(key) ||
    PROFILE_ACCESSIBILITY_PREFIXES.some((prefix) => key.startsWith(prefix))
  );
}

function isProfileSettingsKey(
  key: string,
  libraryIsolation: boolean,
  universalAccessibility = false,
): boolean {
  if (!key.startsWith("vyu-")) return false;
  if (key.startsWith("vyu-profiles-")) return false;
  if (PER_FILE_PREFIXES.some((prefix) => key.startsWith(prefix))) return false;
  if (key === "vyu-edit-session") return false;
  if (PROFILE_SHARED_KEYS.has(key)) return false;
  if (universalAccessibility && isAccessibilitySettingsKey(key)) return false;
  if (!libraryIsolation && isLibrarySettingsKey(key)) return false;
  return true;
}

function createDefaultProfile(): ProfileRecord {
  const now = Date.now();
  return {
    id: DEFAULT_PROFILE_ID,
    name: "Default",
    color: PROFILE_COLORS[0],
    icon: "user",
    createdAt: now,
    updatedAt: now,
    settings: {},
  };
}

function createDefaultPreferences(): ProfilePreferences {
  return {
    libraryIsolation: false,
    universalAccessibility: false,
    rememberLast: true,
    startupProfileId: null,
    confirmSwitch: false,
  };
}

function createDefaultRegistry(): ProfileRegistry {
  return {
    version: 2,
    activeId: DEFAULT_PROFILE_ID,
    profiles: [createDefaultProfile()],
    preferences: createDefaultPreferences(),
  };
}

function normalizeProfileSettings(raw: unknown): Record<string, string> {
  const settings: Record<string, string> = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return settings;
  for (const [key, value] of Object.entries(raw)) {
    if (typeof value === "string" && isProfileSettingsKey(key, true)) {
      settings[key] = value;
    }
  }
  return settings;
}

function profileName(value: unknown, fallback: string): string {
  if (typeof value !== "string") return fallback;
  const trimmed = value.trim();
  return trimmed ? trimmed.slice(0, 32) : fallback;
}

function profileColor(value: unknown, fallback: string): string {
  return typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value)
    ? value
    : fallback;
}

function profileIcon(value: unknown): ProfileIcon {
  return typeof value === "string" &&
    PROFILE_ICONS.includes(value as ProfileIcon)
    ? (value as ProfileIcon)
    : "user";
}

export function loadProfileRegistry(): ProfileRegistry {
  const raw = localStorage.getItem(PROFILE_REGISTRY_KEY);
  if (!raw) return createDefaultRegistry();

  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return createDefaultRegistry();
    }

    const seen = new Set<string>();
    const profiles: ProfileRecord[] = [];
    const rawProfiles = Array.isArray(parsed.profiles) ? parsed.profiles : [];

    for (const item of rawProfiles) {
      if (!item || typeof item !== "object" || Array.isArray(item)) continue;
      const record = item as Record<string, unknown>;
      if (typeof record.id !== "string" || !record.id || seen.has(record.id)) {
        continue;
      }
      seen.add(record.id);
      const now = Date.now();
      profiles.push({
        id: record.id,
        name: profileName(record.name, "Profile"),
        color: profileColor(
          record.color,
          PROFILE_COLORS[profiles.length % PROFILE_COLORS.length],
        ),
        icon: profileIcon(record.icon),
        createdAt:
          typeof record.createdAt === "number" ? record.createdAt : now,
        updatedAt:
          typeof record.updatedAt === "number" ? record.updatedAt : now,
        settings: normalizeProfileSettings(record.settings),
      });
    }

    if (profiles.length === 0) profiles.push(createDefaultProfile());

    const activeId =
      typeof parsed.activeId === "string" &&
      profiles.some((profile) => profile.id === parsed.activeId)
        ? parsed.activeId
        : profiles[0].id;

    const rawPreferences =
      parsed.preferences &&
      typeof parsed.preferences === "object" &&
      !Array.isArray(parsed.preferences)
        ? (parsed.preferences as Record<string, unknown>)
        : {};

    const version = typeof parsed.version === "number" ? parsed.version : 1;

    const startupProfileId =
      typeof rawPreferences.startupProfileId === "string" &&
      profiles.some((profile) => profile.id === rawPreferences.startupProfileId)
        ? rawPreferences.startupProfileId
        : null;

    return {
      version: 2,
      activeId,
      profiles,
      preferences: {
        libraryIsolation:
          version < 2
            ? false
            : typeof rawPreferences.libraryIsolation === "boolean"
              ? rawPreferences.libraryIsolation
              : false,
        universalAccessibility:
          typeof rawPreferences.universalAccessibility === "boolean"
            ? rawPreferences.universalAccessibility
            : false,
        rememberLast:
          typeof rawPreferences.rememberLast === "boolean"
            ? rawPreferences.rememberLast
            : true,
        startupProfileId,
        confirmSwitch: rawPreferences.confirmSwitch === true,
      },
    };
  } catch {
    return createDefaultRegistry();
  }
}

export function saveProfileRegistry(registry: ProfileRegistry): boolean {
  try {
    localStorage.setItem(PROFILE_REGISTRY_KEY, JSON.stringify(registry));
    return true;
  } catch (error) {
    console.error("Failed to save profiles:", error);
    return false;
  }
}

export function collectProfileSettings(
  libraryIsolation: boolean,
  universalAccessibility = false,
): Record<string, string> {
  const settings: Record<string, string> = {};
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (
      !key ||
      !isProfileSettingsKey(key, libraryIsolation, universalAccessibility)
    ) {
      continue;
    }
    const value = localStorage.getItem(key);
    if (value !== null) settings[key] = value;
  }
  return settings;
}

export function collectLibrarySettings(): Record<string, string> {
  const settings: Record<string, string> = {};
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (!key || !isLibrarySettingsKey(key)) continue;
    const value = localStorage.getItem(key);
    if (value !== null) settings[key] = value;
  }
  return settings;
}

export function collectAccessibilitySettings(): Record<string, string> {
  const settings: Record<string, string> = {};
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (!key || !isAccessibilitySettingsKey(key)) continue;
    const value = localStorage.getItem(key);
    if (value !== null) settings[key] = value;
  }
  return settings;
}

export function replaceProfileSettings(
  settings: Record<string, string>,
  libraryIsolation: boolean,
  universalAccessibility = false,
): boolean {
  const snapshot = new Map<string, string>();
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (
      key &&
      isProfileSettingsKey(key, libraryIsolation, universalAccessibility)
    ) {
      const value = localStorage.getItem(key);
      if (value !== null) snapshot.set(key, value);
    }
  }
  try {
    for (const key of snapshot.keys()) localStorage.removeItem(key);
    for (const [key, value] of Object.entries(settings)) {
      if (isProfileSettingsKey(key, libraryIsolation, universalAccessibility)) {
        localStorage.setItem(key, value);
      }
    }
    return true;
  } catch (error) {
    console.error("Failed to replace profile settings:", error);
    // Clear keys written before the failure first so restoring the snapshot
    // has the freed quota available.
    const toRemove: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (
        key &&
        isProfileSettingsKey(key, libraryIsolation, universalAccessibility)
      ) {
        toRemove.push(key);
      }
    }
    for (const key of toRemove) {
      try {
        localStorage.removeItem(key);
      } catch {
        // Best-effort rollback.
      }
    }
    for (const [key, value] of snapshot) {
      try {
        localStorage.setItem(key, value);
      } catch {
        // Best-effort rollback.
      }
    }
    return false;
  }
}

export function sanitizeProfileSettings(raw: unknown): Record<string, string> {
  return normalizeProfileSettings(raw);
}

const PROFILE_SWITCH_RELOAD_KEY = "vyu-profile-switch-reload";

/** Call before reloading for an explicit profile change. */
export function markProfileSwitchReload(): void {
  sessionStorage.setItem(PROFILE_SWITCH_RELOAD_KEY, "1");
}

export function applyStartupProfilePreference(): ProfileRegistry {
  const registry = loadProfileRegistry();
  // The startup profile applies to launches, not to the reload that follows a
  // manual switch, which would undo it.
  if (sessionStorage.getItem(PROFILE_SWITCH_RELOAD_KEY) !== null) {
    sessionStorage.removeItem(PROFILE_SWITCH_RELOAD_KEY);
    return registry;
  }
  if (registry.preferences.rememberLast) return registry;

  const targetId = registry.preferences.startupProfileId;
  if (!targetId || targetId === registry.activeId) return registry;

  const target = registry.profiles.find((profile) => profile.id === targetId);
  if (!target) return registry;

  const active = registry.profiles.find(
    (profile) => profile.id === registry.activeId,
  );
  const previousActiveId = registry.activeId;
  const previousSettings = active ? { ...active.settings } : undefined;
  const previousUpdatedAt = active?.updatedAt;
  if (active) {
    active.settings = collectProfileSettings(
      registry.preferences.libraryIsolation,
      registry.preferences.universalAccessibility,
    );
    active.updatedAt = Date.now();
  }

  const restoreRegistry = () => {
    registry.activeId = previousActiveId;
    if (
      active &&
      previousSettings !== undefined &&
      previousUpdatedAt !== undefined
    ) {
      active.settings = previousSettings;
      active.updatedAt = previousUpdatedAt;
    }
  };

  registry.activeId = target.id;
  if (!saveProfileRegistry(registry)) {
    restoreRegistry();
    return registry;
  }

  if (
    !replaceProfileSettings(
      target.settings,
      registry.preferences.libraryIsolation,
      registry.preferences.universalAccessibility,
    )
  ) {
    restoreRegistry();
    saveProfileRegistry(registry);
  }
  return registry;
}
