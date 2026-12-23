import { invoke } from "@tauri-apps/api/core";
import { readDir, watchImmediate } from "@tauri-apps/plugin-fs";
import {
  ALL_EXTS_SET,
  IMAGE_EXTS,
  VIDEO_EXTS,
  AUDIO_EXTS,
  DOCUMENT_EXTS,
  COMIC_EXTS,
} from "$lib/shared/constants";
import type { SortMode } from "$lib/shared/constants";
import type { BatchStatItem } from "$lib/shared/types";
import type { SubtitleSidecar } from "$lib/shared/types";

/** Extend the Tauri fs and asset scopes to a stored or recent path. Returns true when a directory was granted recursively. */
export async function allowMediaPath(path: string): Promise<boolean> {
  if (!path) return false;
  return invoke<boolean>("allow_media_path", { path });
}

let scopeWarningLogged = false;
const allowedScopePaths = new Set<string>();
const allowedScopeFolders = new Set<string>();
const pendingScopePaths = new Map<string, Promise<void>>();

function normalizePathKey(path: string): string {
  const unified = path.replace(/\//g, "\\");
  const trimmed = unified.replace(/\\+$/, "");
  if (/^[A-Za-z]:\\+$/.test(unified)) return `${trimmed.toLowerCase()}\\`;
  return trimmed.toLowerCase();
}

function isCoveredByAllowedFolder(normalizedPath: string): boolean {
  if (allowedScopeFolders.has(normalizedPath)) return true;
  let current = normalizedPath;
  while (true) {
    const sep = current.lastIndexOf("\\");
    if (sep <= 0) return false;
    let parent = current.slice(0, sep);
    if (/^[a-z]:$/.test(parent)) parent = `${parent}\\`;
    if (parent === current) return false;
    if (allowedScopeFolders.has(parent)) return true;
    current = parent;
  }
}

/** Scope failures only affect optional features; log once and continue. */
export async function allowMediaPathSafe(path: string): Promise<void> {
  if (!path) return;
  const key = normalizePathKey(path);
  if (allowedScopePaths.has(key) || isCoveredByAllowedFolder(key)) return;
  const inflight = pendingScopePaths.get(key);
  if (inflight) return inflight;

  const task = (async () => {
    try {
      const isDir = await allowMediaPath(path);
      allowedScopePaths.add(key);
      // Only directories are granted recursively by `allow_media_path`; files
      // only grant themselves and must never mark their parent folder allowed.
      if (isDir) allowedScopeFolders.add(key);
    } catch (e) {
      if (!scopeWarningLogged) {
        scopeWarningLogged = true;
        console.error("Failed to extend media scope:", e);
      }
    } finally {
      pendingScopePaths.delete(key);
    }
  })();
  pendingScopePaths.set(key, task);
  return task;
}

const FOLDER_CACHE_MAX = 50;
const folderCache = new Map<string, string[]>();
const folderCacheOrder: string[] = [];
const folderPrefixIndex = new Map<string, Set<string>>();
const folderGeneration = new Map<string, number>();
let globalFolderGeneration = 0;

function currentFolderGeneration(folder: string): string {
  return `${globalFolderGeneration}:${folderGeneration.get(folder) ?? 0}`;
}

function evictOldestFolder() {
  while (folderCacheOrder.length > FOLDER_CACHE_MAX) {
    const oldest = folderCacheOrder.shift();
    if (oldest) {
      folderCache.delete(oldest);
      for (const [, set] of folderPrefixIndex) {
        set.delete(oldest);
      }
    }
  }
}

function detectSep(path: string): string {
  return path.includes("\\") ? "\\" : "/";
}

function cacheKey(folder: string, mode: SortMode, desc: boolean): string {
  return `${folder}\0${mode}\0${desc ? "1" : "0"}`;
}

async function sortFileList(
  list: string[],
  mode: SortMode,
  desc: boolean,
): Promise<string[]> {
  if (mode === "name") {
    const sorted = [...list].sort((a, b) =>
      a.localeCompare(b, undefined, { sensitivity: "base" }),
    );
    return anchorCloneCopies(desc ? sorted.reverse() : sorted);
  }

  // Modes that need file stats — batch-query via single IPC call
  const folders = new Set(list.map((path) => getParentFolder(path)));
  await Promise.all([...folders].map(allowMediaPathSafe));
  const items: BatchStatItem[] = await invoke("batch_stat", { paths: list });
  const statMap = new Map<string, BatchStatItem>();
  for (const item of items) {
    statMap.set(item.path, item);
  }

  const entries = list.map((path) => ({
    path,
    stat: statMap.get(path) ?? null,
  }));

  entries.sort((a, b) => {
    let cmp = 0;
    switch (mode) {
      case "date-modified": {
        const aTime = a.stat?.mtime_ms ?? 0;
        const bTime = b.stat?.mtime_ms ?? 0;
        cmp = aTime - bTime;
        break;
      }
      case "size": {
        const aSize = a.stat?.size ?? 0;
        const bSize = b.stat?.size ?? 0;
        cmp = aSize - bSize;
        break;
      }
      case "type": {
        const aExt = getExt(a.path);
        const bExt = getExt(b.path);
        cmp =
          typeRank(aExt) - typeRank(bExt) ||
          aExt.localeCompare(bExt) ||
          getFileName(a.path).localeCompare(getFileName(b.path));
        break;
      }
    }
    return cmp;
  });

  const sorted = entries.map((e) => e.path);
  const ordered = desc ? sorted.reverse() : sorted;
  return mode === "size" || mode === "type"
    ? anchorCloneCopies(ordered)
    : ordered;
}

/**
 * Clone exports are named `<stem>_edited.<ext>` (or `<stem>_edited(N).<ext>`).
 * Keep each clone directly after the file it came from so it appears to the
 * right of its source in name, size, and type sorts.
 */
const CLONE_STEM_RE = /^(.*)_edited(?:\(\d+\))?$/;

function splitFileName(filePath: string): {
  folder: string;
  stem: string;
  ext: string;
} {
  const name = getFileName(filePath);
  const dot = name.lastIndexOf(".");
  return {
    folder: getParentFolder(filePath).toLowerCase(),
    stem: dot > 0 ? name.slice(0, dot) : name,
    ext: dot > 0 ? name.slice(dot + 1).toLowerCase() : "",
  };
}

export function anchorCloneCopies(list: string[]): string[] {
  if (list.length < 2) return list;

  const rootKeyByClone = new Map<string, string>();
  const cloneExtByPath = new Map<string, string>();
  const rootsByKey = new Map<string, string[]>();

  for (const path of list) {
    const { folder, stem, ext } = splitFileName(path);
    let rootStem = stem;
    let isClone = false;
    let match = rootStem.match(CLONE_STEM_RE);
    while (match) {
      isClone = true;
      rootStem = match[1];
      match = rootStem.match(CLONE_STEM_RE);
    }

    if (isClone) {
      rootKeyByClone.set(path, `${folder}\0${rootStem.toLowerCase()}`);
      cloneExtByPath.set(path, ext);
      continue;
    }

    const key = `${folder}\0${stem.toLowerCase()}`;
    const roots = rootsByKey.get(key) ?? [];
    roots.push(path);
    rootsByKey.set(key, roots);
  }

  const clonesByRoot = new Map<string, string[]>();
  const anchored = new Set<string>();
  for (const path of list) {
    const key = rootKeyByClone.get(path);
    if (!key) continue;
    const roots = rootsByKey.get(key);
    if (!roots || roots.length === 0) continue;

    const ext = cloneExtByPath.get(path);
    const root = roots.find((p) => getFileExt(p) === ext) ?? roots[0];
    const clones = clonesByRoot.get(root) ?? [];
    clones.push(path);
    clonesByRoot.set(root, clones);
    anchored.add(path);
  }

  if (anchored.size === 0) return list;

  const result: string[] = [];
  for (const path of list) {
    if (anchored.has(path)) continue;
    result.push(path);
    const clones = clonesByRoot.get(path);
    if (clones) result.push(...clones);
  }
  return result;
}

export function typeRank(ext: string): number {
  if (DOCUMENT_EXTS.includes(ext)) return 0;
  if (COMIC_EXTS.includes(ext)) return 0;
  if (ext === "gif") return 2;
  if (IMAGE_EXTS.includes(ext)) return 1;
  if (VIDEO_EXTS.includes(ext)) return 3;
  if (AUDIO_EXTS.includes(ext)) return 4;
  return 5;
}

function getExt(filePath: string): string {
  const name = getFileName(filePath);
  const lastDot = name.lastIndexOf(".");
  return lastDot > 0 ? name.substring(lastDot + 1).toLowerCase() : "";
}

export async function readMediaFilesInFolder(
  path: string,
  mode: SortMode = "name",
  desc = false,
): Promise<string[]> {
  const folder = getParentFolder(path);
  if (!folder) return [];
  const key = cacheKey(folder, mode, desc);
  const cached = folderCache.get(key);
  if (cached) return cached;
  const generation = currentFolderGeneration(folder);
  await allowMediaPathSafe(folder);
  const entries = await readDir(folder);
  const list = entries
    .filter((e) => !e.isDirectory && ALL_EXTS_SET.has(getFileExt(e.name ?? "")))
    .map((e) => joinPath(folder, e.name!));
  const sorted = await sortFileList(list, mode, desc);
  if (currentFolderGeneration(folder) === generation) {
    folderCache.set(key, sorted);
    folderCacheOrder.push(key);
    if (!folderPrefixIndex.has(folder))
      folderPrefixIndex.set(folder, new Set());
    folderPrefixIndex.get(folder)!.add(key);
    evictOldestFolder();
  }
  return sorted;
}

export async function findSubtitleSidecars(
  mediaPath: string,
): Promise<SubtitleSidecar[]> {
  const folder = getParentFolder(mediaPath);
  const fileName = getFileName(mediaPath);
  const lastDot = fileName.lastIndexOf(".");
  if (!folder || lastDot <= 0) return [];

  const mediaStem = fileName.slice(0, lastDot).toLowerCase();
  await allowMediaPathSafe(folder);
  const entries = await readDir(folder);
  const sep = detectSep(folder);
  const names = new Set(
    entries
      .filter((entry) => !entry.isDirectory && entry.name)
      .map((entry) => entry.name!.toLowerCase()),
  );
  return entries
    .flatMap((entry) => {
      const name = entry.name;
      if (!name || entry.isDirectory) return [];
      const ext = getFileExt(name);
      if (!["srt", "vtt", "ass", "ssa", "sup", "idx"].includes(ext)) return [];
      const subtitleStem = name.slice(0, name.lastIndexOf("."));
      const normalizedStem = subtitleStem.toLowerCase();
      if (
        normalizedStem !== mediaStem &&
        !normalizedStem.startsWith(`${mediaStem}.`)
      ) {
        return [];
      }
      if (ext === "idx" && !names.has(`${normalizedStem}.sub`)) return [];
      return [
        {
          path: `${folder}${sep}${name}`,
          name,
          bitmap: ext === "sup" || ext === "idx",
        },
      ];
    })
    .sort((a, b) =>
      a.name.localeCompare(b.name, undefined, { sensitivity: "base" }),
    );
}

// Bypass cache rescan
export async function rescanFolder(
  folderPath: string,
  mode: SortMode = "name",
  desc = false,
): Promise<string[]> {
  clearFolderCache(folderPath);
  await allowMediaPathSafe(folderPath);
  const entries = await readDir(folderPath);
  const list = entries
    .filter((e) => !e.isDirectory && ALL_EXTS_SET.has(getFileExt(e.name ?? "")))
    .map((e) => joinPath(folderPath, e.name!));
  return sortFileList(list, mode, desc);
}

/**
 * Watch a folder for entry changes and call `onChange` after `debounceMs`.
 * Non-recursive, matching the folder listing that callers refresh.
 * Returns a stop function. A failed watch is logged once and ignored.
 */
export function watchFolderChanges(
  folder: string,
  onChange: () => void,
  debounceMs = 300,
): () => void {
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let unwatch: (() => void) | null = null;

  function stop() {
    stopped = true;
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    unwatch?.();
    unwatch = null;
  }

  watchImmediate(
    folder,
    () => {
      if (stopped) return;
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        if (!stopped) onChange();
      }, debounceMs);
    },
    { recursive: false },
  )
    .then((fn) => {
      if (stopped) fn();
      else unwatch = fn;
    })
    .catch((e) => {
      if (stopped) return;
      console.error("Failed to watch folder:", e);
    });

  return stop;
}

export function clearFolderCache(folder?: string): void {
  if (folder) {
    folderGeneration.set(folder, (folderGeneration.get(folder) ?? 0) + 1);
    const keys = folderPrefixIndex.get(folder);
    if (keys) {
      for (const key of keys) {
        folderCache.delete(key);
        const idx = folderCacheOrder.indexOf(key);
        if (idx !== -1) folderCacheOrder.splice(idx, 1);
      }
      folderPrefixIndex.delete(folder);
    }
  } else {
    globalFolderGeneration += 1;
    folderGeneration.clear();
    folderCache.clear();
    folderCacheOrder.length = 0;
    folderPrefixIndex.clear();
  }
}

export function getParentFolder(filePath: string): string {
  const last = Math.max(filePath.lastIndexOf("\\"), filePath.lastIndexOf("/"));
  if (last < 0) return "";
  const folder = filePath.substring(0, last);
  return /^[A-Za-z]:$/.test(folder) ? `${folder}\\` : folder;
}

export function joinPath(dir: string, name: string): string {
  if (!dir) return name;
  const sep = detectSep(dir);
  const trimmed = dir.replace(/[\\/]+$/, "");
  return `${trimmed}${sep}${name}`;
}

export function getFileExt(filePath: string): string {
  const name = getFileName(filePath);
  const lastDot = name.lastIndexOf(".");
  return lastDot > 0 ? name.substring(lastDot + 1).toLowerCase() : "";
}

export function samePath(a: string, b: string): boolean {
  return normalizePathKey(a) === normalizePathKey(b);
}

/// Replace a file or folder prefix while preserving the separator and suffix.
/// Returns null when value is not inside the prefix.
export function replacePathPrefix(
  value: string,
  oldPrefix: string,
  newPrefix: string,
): string | null {
  const trimmedOld = oldPrefix.replace(/[\\/]+$/, "");
  const trimmedNew = newPrefix.replace(/[\\/]+$/, "");
  if (!trimmedOld || !trimmedNew) return null;
  if (value.length < trimmedOld.length) return null;
  if (
    value.slice(0, trimmedOld.length).toLowerCase() !== trimmedOld.toLowerCase()
  ) {
    return null;
  }
  const suffix = value.slice(trimmedOld.length);
  if (suffix && suffix[0] !== "\\" && suffix[0] !== "/") return null;
  return `${trimmedNew}${suffix}`;
}

export function getFileName(filePath: string): string {
  const lastSep = Math.max(
    filePath.lastIndexOf("\\"),
    filePath.lastIndexOf("/"),
  );
  return lastSep >= 0 ? filePath.substring(lastSep + 1) : filePath;
}
