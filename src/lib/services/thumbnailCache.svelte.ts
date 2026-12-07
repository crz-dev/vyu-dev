import { untrack } from "svelte";
import { convertFileSrc } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { invokeGetThumbnails } from "$lib/features/media/api";
import {
  AUDIO_EXTS,
  COMIC_EXTS,
  DOCUMENT_EXTS,
  IMAGE_EXTS,
  VIDEO_EXTS,
} from "$lib/shared/constants";
import { isBrowserUnsupportedImage, isDiscPath } from "$lib/shared/mediaKind";
import { getFileExt } from "$lib/services/files";

// Single owner of thumbnail requests. Components ask for a path/size and read
// the reactive entry back; they never keep their own queues, in-flight sets or
// retry counters. Every queued key always reaches a terminal state (ready,
// locked or error), so a cell can never be left in the loading state by a
// dropped request.

export type ThumbEntry = {
  status: "ready" | "error" | "locked";
  dataUrl: string;
  /** Timestamp of the last state change, used to cool down failed requests. */
  at: number;
};

export type DocumentThumbnailResult =
  | { kind: "ready"; dataUrl: string }
  | { kind: "locked" }
  | { kind: "failed" };

export type DocumentThumbnailRenderer = (
  path: string,
  size: number,
) => Promise<DocumentThumbnailResult>;

const THUMB_EXTS: ReadonlySet<string> = new Set([
  ...IMAGE_EXTS,
  ...VIDEO_EXTS,
  ...AUDIO_EXTS,
  ...DOCUMENT_EXTS,
  ...COMIC_EXTS,
]);

const MAX_ENTRIES = 1200;
const BATCH_SIZE = 8;
// Video/audio/comic thumbnails share small backend lanes (2 slots) and can
// take seconds each. Batching them with images (or with each other) starves the
// lane and turns transient timeouts into permanent grey cells, so heavy kinds
// are requested one at a time.
const HEAVY_BATCH_SIZE = 1;
const MAX_CONCURRENT = 2;
const BATCH_TIMEOUT_MS = 20_000;
const HEAVY_BATCH_TIMEOUT_MS = 60_000;
const MAX_ATTEMPTS = 5;
const RETRY_BASE_MS = 1000;
const RETRY_MAX_MS = 30_000;
const ERROR_RETRY_COOLDOWN_MS = 30_000;

const entries = $state<Record<string, ThumbEntry>>({});
const lru = new Map<string, true>();
let cacheVersion = $state(0);

let queue: string[] = [];
const queued = new Set<string>();
const attempts = new Map<string, number>();
const retryTimers = new Map<string, ReturnType<typeof setTimeout>>();
const active = new Set<string>();
let inflight = 0;
let pending = $state(0);

let documentRenderer: DocumentThumbnailRenderer | null = null;

interface ThumbnailReadyPayload {
  path: string;
  size: number;
  dataUrl: string;
  retry: boolean;
}

let thumbnailListenerStarted = false;

function ensureThumbnailListener(): void {
  if (thumbnailListenerStarted) return;
  thumbnailListenerStarted = true;
  void listen<ThumbnailReadyPayload>("thumbnail-ready", (event) => {
    const { path, size, dataUrl } = event.payload;
    if (dataUrl) complete(keyFor(path, size), dataUrl);
  }).catch(() => {
    // The batch response still delivers results if event registration fails.
    thumbnailListenerStarted = false;
  });
}

function isHeavyThumbPath(path: string): boolean {
  const ext = getFileExt(path);
  return (
    VIDEO_EXTS.includes(ext) ||
    AUDIO_EXTS.includes(ext) ||
    COMIC_EXTS.includes(ext) ||
    // RAW/FFmpeg-decoded images share the small video lane in the backend.
    isBrowserUnsupportedImage(path)
  );
}

/** Register the frontend PDF renderer (the backend cannot decode PDFs). */
export function registerDocumentThumbnailRenderer(
  renderer: DocumentThumbnailRenderer,
): void {
  documentRenderer = renderer;
}

function keyFor(path: string, size: number): string {
  return `${path}\0${size}`;
}

/** Virtual disc entries have no thumbnail; mark them terminal immediately. */
function markUnsupported(path: string, size: number): void {
  const key = keyFor(path, size);
  if (entries[key]?.status === "ready") return;
  entries[key] = { status: "error", dataUrl: "", at: Date.now() };
}

/** Terminal failure: no retry, so the cell stops shimmering immediately. */
function failTerminal(key: string): void {
  if (entries[key]?.status === "ready") return;
  clearRetry(key);
  attempts.delete(key);
  entries[key] = { status: "error", dataUrl: "", at: Date.now() };
}

/** Password-protected documents get a lock badge and are never retried. */
function markLocked(key: string): void {
  clearRetry(key);
  attempts.delete(key);
  entries[key] = { status: "locked", dataUrl: "", at: Date.now() };
}

/** SVG previews are browser-native; the asset URL is the thumbnail. */
function completeAsset(path: string, size: number): string {
  const key = keyFor(path, size);
  const existing = entries[key];
  if (existing?.status === "ready") {
    touch(key);
    return existing.dataUrl;
  }
  const dataUrl = convertFileSrc(path);
  complete(key, dataUrl);
  return dataUrl;
}

function splitKey(key: string): [string, number] {
  const sep = key.lastIndexOf("\0");
  return [key.slice(0, sep), Number(key.slice(sep + 1))];
}

function isDocumentPath(path: string): boolean {
  return DOCUMENT_EXTS.includes(getFileExt(path));
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<T>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error("Thumbnail request timed out")),
      ms,
    );
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

function touch(key: string): void {
  lru.delete(key);
  lru.set(key, true);
}

function trimCache(): void {
  let evicted = false;
  while (lru.size > MAX_ENTRIES) {
    const oldest = lru.keys().next().value;
    if (oldest === undefined) return;
    lru.delete(oldest);
    // A pending retry for an evicted key must not resurrect it later.
    clearRetry(oldest);
    attempts.delete(oldest);
    delete entries[oldest];
    evicted = true;
  }
  if (evicted) cacheVersion++;
}

function clearRetry(key: string): void {
  const timer = retryTimers.get(key);
  if (timer !== undefined) {
    clearTimeout(timer);
    retryTimers.delete(key);
  }
}

function complete(key: string, dataUrl: string): void {
  if (!dataUrl) return;
  clearRetry(key);
  attempts.delete(key);
  const existing = entries[key];
  if (existing?.status === "ready" && existing.dataUrl === dataUrl) {
    // The streaming event already delivered this result; avoid a duplicate
    // reactive write when the batch response arrives.
    touch(key);
    return;
  }
  entries[key] = { status: "ready", dataUrl, at: Date.now() };
  touch(key);
  trimCache();
}

function fail(key: string): void {
  if (entries[key]?.status === "ready") return;
  const count = (attempts.get(key) ?? 0) + 1;
  if (count >= MAX_ATTEMPTS) {
    // Terminal: the UI renders a static placeholder instead of a shimmer.
    attempts.delete(key);
    entries[key] = { status: "error", dataUrl: "", at: Date.now() };
    return;
  }
  attempts.set(key, count);
  const delay = Math.min(RETRY_MAX_MS, RETRY_BASE_MS * 2 ** (count - 1));
  const existing = retryTimers.get(key);
  if (existing !== undefined) clearTimeout(existing);
  const timer = setTimeout(() => {
    retryTimers.delete(key);
    enqueue(key);
  }, delay);
  retryTimers.set(key, timer);
}

function enqueue(key: string): void {
  if (queued.has(key) || active.has(key) || retryTimers.has(key)) return;
  ensureThumbnailListener();
  const entry = entries[key];
  if (
    entry?.status === "ready" ||
    entry?.status === "error" ||
    entry?.status === "locked"
  )
    return;
  queued.add(key);
  queue.push(key);
  pending++;
  pump();
}

function takeBatch(firstKey: string, size: number, heavy: boolean): string[] {
  const [firstPath] = splitKey(firstKey);
  const paths = [firstPath];
  const limit = heavy ? HEAVY_BATCH_SIZE : BATCH_SIZE;
  const rest: string[] = [];
  for (const key of queue) {
    if (paths.length < limit) {
      const [path, keySize] = splitKey(key);
      if (keySize === size && isHeavyThumbPath(path) === heavy) {
        queued.delete(key);
        paths.push(path);
        continue;
      }
    }
    rest.push(key);
  }
  queue = rest;
  return paths;
}

function pump(): void {
  while (inflight < MAX_CONCURRENT && queue.length > 0) {
    const key = queue.shift()!;
    queued.delete(key);
    const state = entries[key]?.status;
    if (state === "ready" || state === "error" || state === "locked") {
      pending = Math.max(0, pending - 1);
      continue;
    }
    const [firstPath, size] = splitKey(key);
    const heavy = isHeavyThumbPath(firstPath);
    const paths = takeBatch(key, size, heavy);
    for (const path of paths) active.add(keyFor(path, size));
    void runBatch(paths, size, heavy);
  }
}

async function runBatch(
  paths: string[],
  size: number,
  heavy: boolean,
): Promise<void> {
  inflight++;
  try {
    const backendPaths: string[] = [];
    const documentPaths: string[] = [];
    for (const path of paths) {
      if (isDocumentPath(path)) documentPaths.push(path);
      else backendPaths.push(path);
    }

    if (backendPaths.length > 0) {
      const results = await withTimeout(
        invokeGetThumbnails(backendPaths, size),
        heavy ? HEAVY_BATCH_TIMEOUT_MS : BATCH_TIMEOUT_MS,
      );
      for (const path of backendPaths) {
        const key = keyFor(path, size);
        const outcome = results[path];
        if (!outcome || outcome.retry) {
          // Transient (lock, timeout, busy decoder): retry with backoff rather
          // than painting a terminal grey cell.
          fail(key);
        } else if (outcome.dataUrl) {
          complete(key, outcome.dataUrl);
        } else {
          // The backend reports a genuinely missing thumbnail as empty. That is
          // terminal (unsupported/decoder failure/no cover art).
          failTerminal(key);
        }
      }
    }

    if (documentPaths.length > 0) {
      const renderer = documentRenderer;
      if (!renderer) {
        for (const path of documentPaths) failTerminal(keyFor(path, size));
      } else {
        await Promise.all(
          documentPaths.map(async (path) => {
            const key = keyFor(path, size);
            const result = await renderer(path, size);
            if (result.kind === "ready" && result.dataUrl) {
              complete(key, result.dataUrl);
            } else if (result.kind === "locked") {
              markLocked(key);
            } else {
              failTerminal(key);
            }
          }),
        );
      }
    }
  } catch {
    for (const path of paths) fail(keyFor(path, size));
  } finally {
    inflight--;
    for (const path of paths) {
      active.delete(keyFor(path, size));
      pending = Math.max(0, pending - 1);
    }
    pump();
  }
}

/** Ready thumbnail for this path/size, or undefined. Reactive. */
export function getCached(
  path: string,
  size: number = 120,
): string | undefined {
  const key = keyFor(path, size);
  const entry = entries[key];
  if (entry?.status !== "ready") return undefined;
  touch(key);
  return entry.dataUrl;
}

/** True once the request has failed for good; the cell is not loading. */
export function isThumbnailFailed(path: string, size: number = 120): boolean {
  return entries[keyFor(path, size)]?.status === "error";
}

/** True when the document needs a password; the cell shows a lock badge. */
export function isThumbnailLocked(path: string, size: number = 120): boolean {
  return entries[keyFor(path, size)]?.status === "locked";
}

/**
 * Drop every cached state for a path. Used when a protected document closes so
 * its rendered preview does not outlive the viewer session.
 */
export function invalidatePath(path: string): void {
  const prefix = `${path}\0`.toLowerCase();
  for (const key of Object.keys(entries)) {
    if (!key.toLowerCase().startsWith(prefix)) continue;
    dropKey(key);
  }
}

/** Drop cached thumbnails for every file directly inside a folder. */
export function invalidateFolder(folder: string): void {
  if (!folder) return;
  const trimmed = folder.replace(/[\\/]+$/, "");
  const prefix =
    `${trimmed}${folder.includes("\\") ? "\\" : "/"}`.toLowerCase();
  for (const key of Object.keys(entries)) {
    if (key.toLowerCase().startsWith(prefix)) dropKey(key);
  }
}

function dropKey(key: string): void {
  clearRetry(key);
  attempts.delete(key);
  queued.delete(key);
  const index = queue.indexOf(key);
  if (index >= 0) {
    queue.splice(index, 1);
    pending = Math.max(0, pending - 1);
  }
  lru.delete(key);
  delete entries[key];
  cacheVersion++;
}

/** Changes whenever an entry is evicted or invalidated so views can re-request. */
export function getThumbnailCacheVersion(): number {
  return cacheVersion;
}

/** True while any thumbnail work is queued or running. Reactive. */
export function isGenerating(): boolean {
  return pending > 0 || inflight > 0 || retryTimers.size > 0;
}

function requestPath(path: string, size: number): string {
  if (isDiscPath(path)) {
    markUnsupported(path, size);
    return "";
  }
  const ext = getFileExt(path);
  if (ext === "svg") {
    // The asset protocol does not cover UNC shares; leave those with the
    // normal static placeholder instead of a broken image.
    if (path.startsWith("\\\\") || path.startsWith("//")) {
      markUnsupported(path, size);
      return "";
    }
    return completeAsset(path, size);
  }
  if (!THUMB_EXTS.has(ext)) {
    markUnsupported(path, size);
    return "";
  }
  const key = keyFor(path, size);
  const entry = entries[key];
  if (entry?.status === "ready") {
    touch(key);
    return entry.dataUrl;
  }
  if (entry?.status === "locked") return "";
  if (entry?.status === "error") {
    // A later visit to the same cells may retry, but never in a tight loop.
    if (Date.now() - entry.at >= ERROR_RETRY_COOLDOWN_MS) {
      delete entries[key];
      attempts.delete(key);
      enqueue(key);
    }
    return "";
  }
  enqueue(key);
  return "";
}

/**
 * Ask for a thumbnail and return the data URL if it is already available.
 * Repeated calls are idempotent.
 */
export function requestThumbnail(path: string, size: number = 120): string {
  // Requests are imperative: never subscribe the calling effect to the cache,
  // or every completed thumbnail would re-trigger the whole folder prefetch.
  return untrack(() => requestPath(path, size));
}

/** Queue several paths at once (keeps the shared queue in request order). */
export function requestThumbnails(
  paths: readonly string[],
  size: number = 120,
): void {
  untrack(() => {
    for (const path of paths) requestPath(path, size);
  });
}

/** Store a thumbnail produced elsewhere (PDF.js render). */
export function setCached(path: string, size: number, dataUrl: string): void {
  if (!dataUrl) return;
  complete(keyFor(path, size), dataUrl);
}
