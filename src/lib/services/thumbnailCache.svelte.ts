import { untrack } from "svelte";
import { convertFileSrc } from "@tauri-apps/api/core";
import { invokeStreamThumbnails } from "$lib/features/media/api";
import {
  AUDIO_EXTS,
  COMIC_EXTS,
  DOCUMENT_EXTS,
  IMAGE_EXTS,
  VIDEO_EXTS,
} from "$lib/shared/constants";
import { isDiscPath } from "$lib/shared/mediaKind";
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

const SLOW_EXTS: ReadonlySet<string> = new Set([
  ...VIDEO_EXTS,
  ...COMIC_EXTS,
  ...DOCUMENT_EXTS,
  "psd",
  "jxl",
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

export type ThumbPriority = "high" | "low";

// Entries hold lightweight ~60-byte vyuthumb:// URLs instead of ~30KB base64
// strings, so 4,000 entries use <0.4 MB of JS heap and avoid scroll eviction.
const MAX_ENTRIES = 4000;
const FAST_BATCH_SIZE = 32;
const SLOW_BATCH_SIZE = 8;
const MAX_FAST_CONCURRENT = 3;
const MAX_SLOW_CONCURRENT = 2;
const BATCH_TIMEOUT_MS = 25_000;
const MAX_ATTEMPTS = 5;
const RETRY_BASE_MS = 1000;
const RETRY_MAX_MS = 30_000;
const ERROR_RETRY_COOLDOWN_MS = 30_000;

const entries = $state<Record<string, ThumbEntry>>({});
const lru = new Map<string, true>();

let fastQueue: string[] = [];
let slowQueue: string[] = [];
const queued = new Set<string>();
const attempts = new Map<string, number>();
const retryTimers = new Map<string, ReturnType<typeof setTimeout>>();
const active = new Set<string>();
const pathEpochs = new Map<string, number>();
let fastInflight = 0;
let slowInflight = 0;
let pending = $state(0);

function isSlowPath(path: string): boolean {
  return SLOW_EXTS.has(getFileExt(path));
}

function resolveBackendThumbUrl(raw: string, path: string): string {
  if (!raw) return "";
  if (
    raw.startsWith("data:") ||
    raw.startsWith("http://") ||
    raw.startsWith("https://") ||
    raw.startsWith("asset:") ||
    raw.startsWith("vyuthumb:")
  ) {
    return raw;
  }
  // Flat cache filenames (e.g. `abc_123_v3_384.jpg`) are served by our
  // off-UI-thread `vyuthumb` protocol with `Cache-Control: immutable`.
  if (!raw.includes("\\") && !raw.includes("/")) {
    const url = convertFileSrc(raw, "vyuthumb");
    // Edits keep the original date by default, so a regenerated thumbnail can
    // have the same file name as the image the webview already cached.
    const epoch = getPathEpoch(path);
    return epoch > 0 ? `${url}?v=${epoch}` : url;
  }
  return convertFileSrc(raw);
}

function getPathEpoch(path: string): number {
  return pathEpochs.get(path) ?? 0;
}

let documentRenderer: DocumentThumbnailRenderer | null = null;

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
  touch(key);
  trimCache();
}

/** Terminal failure: no retry, so the cell stops shimmering immediately. */
function failTerminal(key: string): void {
  if (entries[key]?.status === "ready") return;
  clearRetry(key);
  attempts.delete(key);
  entries[key] = { status: "error", dataUrl: "", at: Date.now() };
  touch(key);
  trimCache();
}

/** Password-protected documents get a lock badge and are never retried. */
function markLocked(key: string): void {
  clearRetry(key);
  attempts.delete(key);
  entries[key] = { status: "locked", dataUrl: "", at: Date.now() };
  touch(key);
  trimCache();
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
  while (lru.size > MAX_ENTRIES) {
    const oldest = lru.keys().next().value;
    if (oldest === undefined) return;
    lru.delete(oldest);
    delete entries[oldest];
  }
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
  entries[key] = { status: "ready", dataUrl, at: Date.now() };
  touch(key);
  trimCache();
}

function fail(key: string): void {
  const status = entries[key]?.status;
  if (status === "ready" || status === "error" || status === "locked") return;
  const count = (attempts.get(key) ?? 0) + 1;
  if (count >= MAX_ATTEMPTS) {
    // Terminal: the UI renders a static placeholder instead of a shimmer.
    attempts.delete(key);
    entries[key] = { status: "error", dataUrl: "", at: Date.now() };
    touch(key);
    trimCache();
    return;
  }
  attempts.set(key, count);
  const delay = Math.min(RETRY_MAX_MS, RETRY_BASE_MS * 2 ** (count - 1));
  const existing = retryTimers.get(key);
  if (existing !== undefined) clearTimeout(existing);
  const timer = setTimeout(() => {
    retryTimers.delete(key);
    enqueue(key, "low");
  }, delay);
  retryTimers.set(key, timer);
}

function enqueue(
  key: string,
  priority: ThumbPriority = "high",
  deferPump = false,
): void {
  if (active.has(key) || retryTimers.has(key)) return;
  const entry = entries[key];
  if (
    entry?.status === "ready" ||
    entry?.status === "error" ||
    entry?.status === "locked"
  )
    return;

  if (queued.has(key)) return;

  const [path] = splitKey(key);
  const slow = isSlowPath(path);
  const targetQueue = slow ? slowQueue : fastQueue;

  queued.add(key);
  if (priority === "high") {
    targetQueue.unshift(key);
  } else {
    targetQueue.push(key);
  }
  pending++;
  if (!deferPump) pump();
}

function takeBatch(
  sourceQueue: string[],
  firstKey: string,
  size: number,
  maxBatch: number,
): [string[], string[]] {
  const [firstPath] = splitKey(firstKey);
  const paths = [firstPath];
  const rest: string[] = [];
  for (const key of sourceQueue) {
    if (paths.length < maxBatch) {
      const [path, keySize] = splitKey(key);
      if (keySize === size) {
        queued.delete(key);
        paths.push(path);
        continue;
      }
    }
    rest.push(key);
  }
  return [paths, rest];
}

function pump(): void {
  while (fastInflight < MAX_FAST_CONCURRENT && fastQueue.length > 0) {
    const key = fastQueue.shift()!;
    queued.delete(key);
    const state = entries[key]?.status;
    if (state === "ready" || state === "error" || state === "locked") {
      pending = Math.max(0, pending - 1);
      continue;
    }
    const [, size] = splitKey(key);
    const [paths, rest] = takeBatch(fastQueue, key, size, FAST_BATCH_SIZE);
    fastQueue = rest;
    for (const path of paths) active.add(keyFor(path, size));
    void runBatch(paths, size, false);
  }

  while (slowInflight < MAX_SLOW_CONCURRENT && slowQueue.length > 0) {
    const key = slowQueue.shift()!;
    queued.delete(key);
    const state = entries[key]?.status;
    if (state === "ready" || state === "error" || state === "locked") {
      pending = Math.max(0, pending - 1);
      continue;
    }
    const [, size] = splitKey(key);
    const [paths, rest] = takeBatch(slowQueue, key, size, SLOW_BATCH_SIZE);
    slowQueue = rest;
    for (const path of paths) active.add(keyFor(path, size));
    void runBatch(paths, size, true);
  }
}

async function runBatch(
  paths: string[],
  size: number,
  slow: boolean,
): Promise<void> {
  const batchEpochs = new Map<string, number>();
  for (const path of paths) batchEpochs.set(path, getPathEpoch(path));
  if (slow) slowInflight++;
  else fastInflight++;
  try {
    const backendPaths: string[] = [];
    const documentPaths: string[] = [];
    for (const path of paths) {
      if (isDocumentPath(path)) documentPaths.push(path);
      else backendPaths.push(path);
    }

    if (backendPaths.length > 0) {
      const settled = new Set<string>();
      await withTimeout(
        invokeStreamThumbnails(backendPaths, size, ({ path, thumb }) => {
          settled.add(path);
          if (getPathEpoch(path) !== batchEpochs.get(path)) return;
          const key = keyFor(path, size);
          const url = resolveBackendThumbUrl(thumb, path);
          // The backend reports a missing thumbnail as an empty string. That is
          // terminal (unsupported/decoder failure/no cover art), not a reason to
          // shimmer through five retries.
          if (url) complete(key, url);
          else failTerminal(key);
        }),
        BATCH_TIMEOUT_MS,
      );
      for (const path of backendPaths) {
        if (settled.has(path)) continue;
        if (getPathEpoch(path) !== batchEpochs.get(path)) continue;
        failTerminal(keyFor(path, size));
      }
    }

    if (documentPaths.length > 0) {
      const renderer = documentRenderer;
      if (!renderer) {
        for (const path of documentPaths) {
          if (getPathEpoch(path) === batchEpochs.get(path)) {
            failTerminal(keyFor(path, size));
          }
        }
      } else {
        await Promise.all(
          documentPaths.map(async (path) => {
            const key = keyFor(path, size);
            const epoch = batchEpochs.get(path);
            try {
              const result = await renderer(path, size);
              if (getPathEpoch(path) !== epoch) return;
              if (result.kind === "ready" && result.dataUrl) {
                complete(key, result.dataUrl);
              } else if (result.kind === "locked") {
                markLocked(key);
              } else {
                failTerminal(key);
              }
            } catch {
              if (getPathEpoch(path) === epoch) failTerminal(key);
            }
          }),
        );
      }
    }
  } catch {
    for (const path of paths) {
      if (getPathEpoch(path) === batchEpochs.get(path)) {
        fail(keyFor(path, size));
      }
    }
  } finally {
    if (slow) slowInflight--;
    else fastInflight--;
    for (const path of paths) {
      if (getPathEpoch(path) === batchEpochs.get(path)) {
        active.delete(keyFor(path, size));
      }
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
  const entry = entries[keyFor(path, size)];
  if (entry?.status !== "ready") return undefined;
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
  const prefix = `${path}\0`;
  pathEpochs.set(path, getPathEpoch(path) + 1);
  for (const key of Object.keys(entries)) {
    if (!key.startsWith(prefix)) continue;
    lru.delete(key);
    delete entries[key];
  }
  for (const key of [...retryTimers.keys()]) {
    if (!key.startsWith(prefix)) continue;
    clearRetry(key);
  }
  for (const key of [...attempts.keys()]) {
    if (!key.startsWith(prefix)) continue;
    attempts.delete(key);
  }
  for (const key of [...queued]) {
    if (!key.startsWith(prefix)) continue;
    queued.delete(key);
  }
  for (const targetQueue of [fastQueue, slowQueue]) {
    for (let i = targetQueue.length - 1; i >= 0; i--) {
      if (!targetQueue[i].startsWith(prefix)) continue;
      targetQueue.splice(i, 1);
      pending = Math.max(0, pending - 1);
    }
  }
  for (const key of [...active]) {
    if (!key.startsWith(prefix)) continue;
    active.delete(key);
  }
}

/** True while any thumbnail work is queued or running. Reactive. */
export function isGenerating(): boolean {
  return pending > 0 || fastInflight > 0 || slowInflight > 0;
}

function requestPath(
  path: string,
  size: number,
  priority: ThumbPriority = "high",
  deferPump = false,
): string {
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
      lru.delete(key);
      delete entries[key];
      attempts.delete(key);
      enqueue(key, priority, deferPump);
    }
    return "";
  }
  enqueue(key, priority, deferPump);
  return "";
}

/**
 * Ask for a thumbnail and return the URL if it is already available.
 * Repeated calls are idempotent.
 */
export function requestThumbnail(
  path: string,
  size: number = 120,
  priority: ThumbPriority = "high",
): string {
  // Requests are imperative: never subscribe the calling effect to the cache,
  // or every completed thumbnail would re-trigger the whole folder prefetch.
  return untrack(() => requestPath(path, size, priority, false));
}

/** Queue several paths at once, pumping once so full batches are dispatched. */
export function requestThumbnails(
  paths: readonly string[],
  size: number = 120,
  priority: ThumbPriority = "high",
): void {
  untrack(() => {
    if (priority === "high") {
      // Iterate in reverse when unshifting so paths[0] lands at the very front.
      for (let i = paths.length - 1; i >= 0; i--) {
        requestPath(paths[i], size, "high", true);
      }
    } else {
      for (const path of paths) requestPath(path, size, "low", true);
    }
    pump();
  });
}

/** Read the current invalidation epoch for a path. */
export function getThumbnailEpoch(path: string): number {
  return getPathEpoch(path);
}

/** Store a thumbnail produced elsewhere (PDF.js render). */
export function setCached(
  path: string,
  size: number,
  dataUrl: string,
  expectedEpoch?: number,
): void {
  if (!dataUrl) return;
  if (expectedEpoch !== undefined && getPathEpoch(path) !== expectedEpoch) {
    return;
  }
  complete(keyFor(path, size), dataUrl);
}

/**
 * Resolve ready thumbnails for a batch through the shared queue. Failed and
 * locked entries are terminal too, so a caller cannot wait forever on a file
 * that cannot produce a preview.
 */
export function awaitThumbnails(
  paths: readonly string[],
  size = 320,
  onProgress?: (ready: number, total: number) => void,
  timeoutMs = 120_000,
): Promise<Record<string, string>> {
  const unique = [...new Set(paths)];
  return new Promise((resolve) => {
    if (unique.length === 0) {
      resolve({});
      return;
    }
    const results: Record<string, string> = {};
    const pending = new Set(unique);
    const started = Date.now();
    requestThumbnails(unique, size);

    const tick = () => {
      for (const path of [...pending]) {
        const dataUrl = getCached(path, size);
        if (dataUrl) {
          results[path] = dataUrl;
          pending.delete(path);
        } else if (
          isThumbnailFailed(path, size) ||
          isThumbnailLocked(path, size)
        ) {
          pending.delete(path);
        }
      }
      onProgress?.(unique.length - pending.size, unique.length);
      if (pending.size === 0 || Date.now() - started >= timeoutMs) {
        resolve(results);
        return;
      }
      setTimeout(tick, 100);
    };
    tick();
  });
}
