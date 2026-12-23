import { volumeToActual } from "$lib/features/media/playback.svelte";
import { convertFileSrc } from "@tauri-apps/api/core";
import { stat } from "@tauri-apps/plugin-fs";
import {
  getFileName,
  getParentFolder,
  clearFolderCache,
  samePath,
} from "$lib/services/files";
import {
  prepareDisplayPath,
  invokeGetMediaChapters,
  invokeRemoveThumbnail,
  allowMediaPathSafe,
} from "$lib/features/media/api";
import { getFileMetadataLight } from "$lib/services/database";
import {
  readTimestamps as lsReadTimestamps,
  readClipBoundaries as lsReadClipBoundaries,
  loadResumePoint as lsLoadResumePoint,
} from "$lib/services/storage";
import {
  isVideo as pathIsVideo,
  isAudio as pathIsAudio,
  isPdf as pathIsPdf,
  isComic as pathIsComic,
  isBrowserUnsupportedImage,
  isDiscPath,
  isUncPath,
  needsPlaybackPreparation,
} from "$lib/shared/mediaKind";
import { networkFileUrl, releaseNetworkFile } from "$lib/features/network/api";
import { resolveOpticalEntry } from "$lib/features/media/discApi";
import { showToast } from "$lib/components/toast.svelte";
import type {
  VideoMarker,
  ClipBoundary,
  CutMarkers,
  MediaChapter,
} from "$lib/shared/types";
import { formatMetaDate, getMetaValue } from "$lib/shared/fileMeta";
import { eqEngine } from "$lib/features/equalizer/equalizer-engine";
import { fxEngine } from "$lib/features/effects/effects-engine";
import { library } from "$lib/features/library/library.svelte";
import { playbackPrefs } from "$lib/features/media/playbackPrefs.svelte";
import {
  preloadImage,
  getPreloadedUrl,
  clearPreloadedImages,
  forgetPreloadedImage,
} from "$lib/services/imagePreload";
import {
  forgetWaveformPeaks,
  clearWaveformPeaks,
} from "$lib/features/media/waveformPeaks";
import { forgetTimelinePreviews } from "$lib/features/media/timelinePreview";
import {
  invalidatePath,
  requestThumbnail,
} from "$lib/services/thumbnailCache.svelte";
import { locale } from "$lib/features/i18n/locale.svelte";
import { formatBytes } from "$lib/shared/formatBytes";

export interface MediaState {
  filePath: string;
  fileSrc: string;
  fileName: string;
  isVideo: boolean;
  isAudio: boolean;
  isPdf: boolean;
  isComic: boolean;
  isRemote: boolean;
  fileList: string[];
  currentIndex: number;
  fileSize: string;
  fileSizeBytes: number;
  fileDimensions: string;
  fileCreated: string;
  fileModified: string;
  fileInfoLoading: boolean;
  isLoadingFile: boolean;
  loadingFadingOut: boolean;
  imageRotation: number;
  imageFlipped: boolean;
  imageNaturalWidth: number;
  imageNaturalHeight: number;
  rawCurrentSecs: number;
  rawDurationSecs: number;
  progress: number;
  playing: boolean;
  timestamps: VideoMarker[];
  clipBoundaries: ClipBoundary[];
  cutMarkers: CutMarkers;
  chapters: MediaChapter[];
  resumePoint: number | null;
}

interface PrefetchEntry {
  /** Versioned display URL, shared with the decoded-image preload. */
  src?: string;
  at?: number;
  meta?: {
    timestamps: VideoMarker[];
    clipBoundaries: ClipBoundary[];
    cutMarkers: CutMarkers;
    chapters: MediaChapter[];
    resumePoint: number | null;
  };
}

const prefetchCache = new Map<string, PrefetchEntry>();
const prefetchInflight = new Map<string, Promise<void>>();
const MAX_PREFETCH = 10;
// Prefetched URLs are reused for a short window; real content changes
// (edit apply, folder change) invalidate them explicitly.
const PREFETCH_TTL_MS = 5 * 60_000;
// Unique URL per load so WebView media caches can't serve a previous version of the file.
let srcNonce = Date.now();
// Loopback URLs are released as soon as playback moves on.
let activeNetworkFileUrl: string | null = null;

interface DisplaySource {
  src: string;
  /** Loopback URL that must be released if this load becomes stale. */
  networkUrl: string | null;
}

// Local files go through the asset protocol. UNC paths are served by the
// backend's loopback file server so SMB shares get byte-range seeking without
// putting network paths into the webview's asset scope.
async function displaySrcFor(
  sourcePath: string,
  displayPath: string,
): Promise<DisplaySource> {
  if (isUncPath(sourcePath) && displayPath === sourcePath) {
    try {
      const url = await networkFileUrl(sourcePath);
      return { src: `${url}?v=${++srcNonce}`, networkUrl: url };
    } catch {
      // Fall through to the asset protocol; it may still handle the share.
    }
  }
  return {
    src: `${convertFileSrc(displayPath)}?v=${++srcNonce}`,
    networkUrl: null,
  };
}

function releaseStaleDisplaySource(source: DisplaySource): void {
  if (source.networkUrl) {
    void releaseNetworkFile(source.networkUrl).catch(() => {});
  }
}

export function createMedia(
  videoElRef: () => HTMLVideoElement | null,
  audioElRef: () => HTMLAudioElement | null,
  getVolume: () => number,
  getMuted: () => boolean,
  getLooping: () => boolean,
  onReset: (newPath?: string) => void,
  onBeforeSwitch: (nextPath: string) => void = () => {},
  onSourceReady: (path: string) => void = () => {},
) {
  let loadingTimer: ReturnType<typeof setTimeout> | undefined;
  let loadingFadeTimer: ReturnType<typeof setTimeout> | undefined;
  let finishLoadingCalled = false;
  let loadGen = 0;
  // Whether the file currently on screen is an image. Used to avoid blanking
  // the viewer when switching between two images.
  let previousWasImage = false;
  // Pixel preloads are held until the visible image has loaded, so background
  // decoding cannot compete with the image the user is waiting for.
  const pendingPixelPreloads: Array<{ path: string; src: string }> = [];
  let preloadFlushTimer: ReturnType<typeof setTimeout> | undefined;
  const STAT_CACHE_MAX = 500;
  const statCache = new Map<
    string,
    {
      size: number;
      birthtime?: unknown;
      mtime?: unknown;
      createdAt?: unknown;
      modifiedAt?: unknown;
      birthtimeMs?: unknown;
      mtimeMs?: unknown;
    }
  >();

  function evictStatCache() {
    if (statCache.size > STAT_CACHE_MAX) {
      const first = statCache.keys().next().value;
      if (first !== undefined) statCache.delete(first);
    }
  }

  function clearLoadingTimers(): void {
    clearTimeout(loadingTimer);
    clearTimeout(loadingFadeTimer);
    loadingTimer = undefined;
    loadingFadeTimer = undefined;
  }

  function finishLoading(set: (data: Partial<MediaState>) => void): void {
    if (finishLoadingCalled) return;
    finishLoadingCalled = true;
    clearLoadingTimers();
    loadingTimer = setTimeout(() => {
      loadingTimer = undefined;
      set({ loadingFadingOut: true });
      loadingFadeTimer = setTimeout(() => {
        loadingFadeTimer = undefined;
        set({ isLoadingFile: false, loadingFadingOut: false });
      }, 400);
    }, 400);
  }

  function releaseMediaResources() {
    if (activeNetworkFileUrl) {
      void releaseNetworkFile(activeNetworkFileUrl).catch(() => {});
      activeNetworkFileUrl = null;
    }
    const videoEl = videoElRef();
    if (videoEl) {
      videoEl.pause();
    }
    const audioEl = audioElRef();
    if (audioEl) {
      audioEl.pause();
    }
    fxEngine.disconnect();
    eqEngine.disconnect();
    if (videoEl) {
      videoEl.removeAttribute("src");
    }
    if (audioEl) {
      audioEl.removeAttribute("src");
    }
  }

  function parseTimestamps(data: string | null | undefined): VideoMarker[] {
    if (!data || data === "[]" || data === "null") return [];
    try {
      const raw = JSON.parse(data) as Array<Partial<VideoMarker>>;
      return raw
        .filter((ts) => typeof ts?.time === "number")
        .map((ts) => ({
          id:
            ts.id ||
            `ts-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          time: ts.time as number,
          title: typeof ts.title === "string" ? ts.title : "",
        }))
        .sort((a, b) => a.time - b.time);
    } catch {
      return [];
    }
  }

  function parseClipBoundaries(
    data: string | null | undefined,
  ): ClipBoundary[] {
    if (!data || data === "[]" || data === "null") return [];
    try {
      const raw = JSON.parse(data) as Array<Partial<ClipBoundary>>;
      return raw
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

  function parseCutMarkers(data: string | null | undefined): CutMarkers {
    const empty: CutMarkers = { start: null, end: null };
    if (!data || data === "null") return empty;
    try {
      const raw = JSON.parse(data) as Partial<CutMarkers>;
      const start =
        typeof raw?.start === "number" && isFinite(raw.start)
          ? Math.max(0, raw.start)
          : null;
      const end =
        typeof raw?.end === "number" && isFinite(raw.end)
          ? Math.max(0, raw.end)
          : null;
      return { start, end };
    } catch {
      return empty;
    }
  }

  function queuePixelPreload(path: string, src: string) {
    if (pendingPixelPreloads.some((p) => p.path === path)) return;
    pendingPixelPreloads.push({ path, src });
    if (pendingPixelPreloads.length > 6) pendingPixelPreloads.shift();
    clearTimeout(preloadFlushTimer);
    preloadFlushTimer = setTimeout(flushPixelPreloads, 350);
  }

  function flushPixelPreloads() {
    clearTimeout(preloadFlushTimer);
    preloadFlushTimer = undefined;
    if (pendingPixelPreloads.length === 0) return;
    const queued = pendingPixelPreloads.splice(0);
    for (const entry of queued) preloadImage(entry.path, entry.src);
  }

  function prefetchFile(path: string, preloadPixels = true): Promise<void> {
    if (prefetchCache.has(path)) return Promise.resolve();
    // Disc titles can trigger an FFmpeg preparation; only load them on demand.
    if (isDiscPath(path)) return Promise.resolve();
    // Rapid navigation can request the same neighbour twice; join the
    // in-flight prefetch instead of repeating DB, ffprobe and stat work.
    const existing = prefetchInflight.get(path);
    if (existing) return existing;
    const task = prefetchFileData(path, preloadPixels).finally(() => {
      prefetchInflight.delete(path);
    });
    prefetchInflight.set(path, task);
    return task;
  }

  async function prefetchFileData(path: string, preloadPixels = true) {
    try {
      const [displayPath, metaResult, chaptersResult] = await Promise.all([
        prepareDisplayPath(path).catch(() => undefined),
        getFileMetadataLight(path).catch(() => null),
        pathIsVideo(path) || pathIsAudio(path)
          ? invokeGetMediaChapters(path).catch(() => [] as MediaChapter[])
          : Promise.resolve([] as MediaChapter[]),
      ]);

      const entry: PrefetchEntry = { at: Date.now() };
      if (displayPath) {
        const preloaded = getPreloadedUrl(path);
        if (preloaded) {
          entry.src = preloaded;
        } else if (!isUncPath(path)) {
          entry.src = (await displaySrcFor(path, displayPath)).src;
        }
      }
      if (metaResult) {
        const timestamps: VideoMarker[] = [];
        const clipBoundaries: ClipBoundary[] = [];
        const chapters: MediaChapter[] = [...(chaptersResult ?? [])];
        let resumePoint: number | null = null;

        if (metaResult.timestamp_data) {
          timestamps.push(...parseTimestamps(metaResult.timestamp_data));
        }
        if (metaResult.clips_data) {
          clipBoundaries.push(...parseClipBoundaries(metaResult.clips_data));
        }
        if (
          metaResult.last_position != null &&
          isFinite(metaResult.last_position)
        ) {
          resumePoint = metaResult.last_position;
        }

        entry.meta = {
          timestamps,
          clipBoundaries,
          cutMarkers: parseCutMarkers(metaResult.cut_data),
          chapters,
          resumePoint,
        };
      } else if (pathIsVideo(path) || pathIsAudio(path)) {
        // Cache the "no row yet" case so displaying this file doesn't repeat
        // the query. Fall back exactly like displayFile does.
        entry.meta = {
          timestamps: lsReadTimestamps(path),
          clipBoundaries: lsReadClipBoundaries(path),
          cutMarkers: { start: null, end: null },
          chapters: chaptersResult ?? [],
          resumePoint: lsLoadResumePoint(path),
        };
      }

      if (prefetchCache.size >= MAX_PREFETCH) {
        const first = prefetchCache.keys().next().value;
        if (first) prefetchCache.delete(first);
      }
      prefetchCache.set(path, entry);

      // Fetch and decode image pixels now so the next navigation can paint
      // from the decoded-image cache instead of hitting disk. Only immediate
      // neighbours are worth the memory; ±2 is metadata-only.
      if (
        preloadPixels &&
        entry.src &&
        !pathIsVideo(path) &&
        !pathIsAudio(path) &&
        !pathIsPdf(path) &&
        !pathIsComic(path)
      ) {
        queuePixelPreload(path, entry.src);
      }

      // Pre-warm stat cache — displayFile checks this before IPC
      if (!statCache.has(path)) {
        try {
          const info = await stat(path);
          statCache.set(path, info);
          evictStatCache();
        } catch {
          // non-critical
        }
      }
    } catch {
      // Prefetch failures are non-critical
    }
  }

  let prefetchAdjacentTimer: ReturnType<typeof setTimeout> | null = null;

  function prefetchAdjacent(fileList: string[], currentIndex: number) {
    if (prefetchAdjacentTimer !== null) {
      clearTimeout(prefetchAdjacentTimer);
      prefetchAdjacentTimer = null;
    }
    const len = fileList.length;
    if (len <= 1) return;
    // Defer neighbor preloading briefly so rapid Left/Right skipping never
    // spawns wasted IPCs for intermediate files.
    prefetchAdjacentTimer = setTimeout(() => {
      prefetchAdjacentTimer = null;
      const offsets = [1, -1, 2, -2];
      const seen = new Set<number>([currentIndex]);
      for (const offset of offsets) {
        const idx = (((currentIndex + offset) % len) + len) % len;
        if (seen.has(idx)) continue;
        seen.add(idx);
        const p = fileList[idx];
        if (isDiscPath(p)) continue;
        // Skip heavy prefetch (±2) for formats that need conversion
        if (Math.abs(offset) >= 2) {
          if (isBrowserUnsupportedImage(p) || needsPlaybackPreparation(p))
            continue;
        }
        prefetchFile(p, Math.abs(offset) === 1);
      }
    }, 120);
  }

  async function displayFile(
    path: string,
    set: (data: Partial<MediaState>) => void,
    refresh = false,
  ): Promise<boolean> {
    const gen = ++loadGen;
    const isDisc = isDiscPath(path);
    if (!isDisc) {
      await allowMediaPathSafe(path);
      if (gen !== loadGen) return false;
    }
    // Resolve optical sources before touching the current playback. Preparing a
    // disc title can take a while, and a failure should leave the previous file
    // on screen instead of blanking the viewer.
    let discSrc: string | null = null;
    if (isDisc) {
      set({ isLoadingFile: true, loadingFadingOut: false });
      try {
        const source = await resolveOpticalEntry(path);
        if (gen !== loadGen) return false;
        if (source.kind === "url" && source.url) {
          const separator = source.url.includes("?") ? "&" : "?";
          discSrc = `${source.url}${separator}v=${++srcNonce}`;
        } else if (source.kind === "file" && source.path) {
          const sourceResult = await displaySrcFor(path, source.path);
          if (gen !== loadGen) {
            releaseStaleDisplaySource(sourceResult);
            return false;
          }
          discSrc = sourceResult.src;
        } else {
          throw new Error("The disc did not provide a playable source");
        }
      } catch (e) {
        console.error("Failed to open optical disc entry:", e);
        set({ isLoadingFile: false, loadingFadingOut: false });
        showToast({
          message: locale.t("media.disc.playFailed", { error: String(e) }),
          color: "red",
          duration: 8000,
        });
        return false;
      }
      if (gen !== loadGen) return false;
      if (!discSrc) return false;
    }

    const cached = prefetchCache.get(path);
    if (refresh) prefetchCache.delete(path);
    // Keep the source for instant Left/Right toggling, but use the metadata
    // once: markers and resume points change while the file is open.
    else if (cached?.meta)
      prefetchCache.set(path, { ...cached, meta: undefined });
    if (refresh) {
      // The file changed on disk; drop every cached representation of it.
      statCache.delete(path);
      forgetPreloadedImage(path);
      forgetWaveformPeaks(path);
      forgetTimelinePreviews(path);
      invalidatePath(path);
      // Edits can restore the original mtime, so remove the on-disk thumbnail
      // explicitly instead of trusting the cache key.
      void invokeRemoveThumbnail(path)
        .catch(() => {})
        .finally(() => {
          requestThumbnail(path, 120);
          requestThumbnail(path, library.thumbnailSize);
        });
      library.triggerRescan();
      const queuedIdx = pendingPixelPreloads.findIndex((p) => p.path === path);
      if (queuedIdx !== -1) pendingPixelPreloads.splice(queuedIdx, 1);
    }

    onBeforeSwitch(path);
    releaseMediaResources();

    const isVideo = pathIsVideo(path);
    const isAudio = pathIsAudio(path);
    const isPdf = pathIsPdf(path);
    const isComic = pathIsComic(path);
    const isImage = !isVideo && !isAudio && !isPdf && !isComic;
    if (isDisc) {
      finishLoadingCalled = false;
      clearLoadingTimers();
    }
    // Keep the previous image on screen until the next one is ready. Only
    // applies to image -> image switches; media kind changes still clear it.
    const keepPreviousImage = isImage && previousWasImage;

    const cachedSrc =
      !refresh &&
      cached?.src &&
      cached.at !== undefined &&
      Date.now() - cached.at < PREFETCH_TTL_MS
        ? cached.src
        : null;
    const preloadedSrc = refresh ? null : getPreloadedUrl(path);
    // Independent of metadata: start display prep and stat while the DB and
    // FFmpeg chapter queries are in flight.
    const displayPathPromise =
      !isDisc && !(cachedSrc ?? preloadedSrc) ? prepareDisplayPath(path) : null;
    const statPromise = !isDisc && !statCache.has(path) ? stat(path) : null;
    // Keep an early rejection from being reported as unhandled while metadata
    // resolves; the real error is handled where the promise is awaited.
    statPromise?.catch(() => {});
    displayPathPromise?.catch(() => {});

    // Batch metadata fetch — use cached immediately, or resolve asynchronously
    // off the critical path so `fileSrc` paints without waiting on SQLite/ffprobe.
    let timestamps: VideoMarker[] = [];
    let clipBoundaries: ClipBoundary[] = [];
    let cutMarkers: CutMarkers = { start: null, end: null };
    let chapters: MediaChapter[] = [];
    let resumePoint: number | null = null;
    let metadataReady: Promise<void> | null = null;
    const needsChapters =
      (isVideo || isAudio) &&
      !isDisc &&
      (!cached?.meta || refresh || (cached.meta.chapters?.length ?? 0) === 0);

    if (cached?.meta && !refresh) {
      timestamps = cached.meta.timestamps;
      clipBoundaries = cached.meta.clipBoundaries;
      cutMarkers = cached.meta.cutMarkers;
      chapters = cached.meta.chapters ?? [];
      resumePoint = cached.meta.resumePoint;
    } else if (isVideo || isAudio) {
      metadataReady = getFileMetadataLight(path)
        .then((meta) => {
          if (gen !== loadGen) return;
          let ts: VideoMarker[] = [];
          let cb: ClipBoundary[] = [];
          let cm: CutMarkers = { start: null, end: null };
          let rp: number | null = null;
          if (meta) {
            if (meta.timestamp_data) ts = parseTimestamps(meta.timestamp_data);
            if (meta.clips_data) cb = parseClipBoundaries(meta.clips_data);
            cm = parseCutMarkers(meta.cut_data);
            const lsPosition = lsLoadResumePoint(path);
            rp =
              meta.last_position != null && isFinite(meta.last_position)
                ? meta.last_position
                : lsPosition;
          } else {
            ts = lsReadTimestamps(path);
            cb = lsReadClipBoundaries(path);
            rp = lsLoadResumePoint(path);
          }
          set({
            timestamps: ts,
            clipBoundaries: cb,
            cutMarkers: cm,
            resumePoint:
              playbackPrefs.resumeMode === "off" ||
              (rp !== null && rp < playbackPrefs.resumeThreshold)
                ? null
                : rp,
          });
        })
        .catch(() => {
          if (gen !== loadGen) return;
          const rp = lsLoadResumePoint(path);
          set({
            timestamps: lsReadTimestamps(path),
            clipBoundaries: lsReadClipBoundaries(path),
            resumePoint:
              playbackPrefs.resumeMode === "off" ||
              (rp !== null && rp < playbackPrefs.resumeThreshold)
                ? null
                : rp,
          });
        });
    }

    if (needsChapters) {
      // Chapter probing spawns ffprobe; defer slightly so rapid skipping spawns
      // zero ffprobe processes for intermediate files.
      setTimeout(() => {
        if (gen !== loadGen) return;
        void invokeGetMediaChapters(path)
          .then((list) => {
            if (gen === loadGen) set({ chapters: list });
          })
          .catch(() => {});
      }, 150);
    }

    const nextState: Partial<MediaState> = {
      filePath: path,
      fileName: getFileName(path),
      isVideo,
      isAudio,
      isPdf,
      isComic,
      isRemote: isDisc,
      fileSize: "",
      fileSizeBytes: 0,
      fileDimensions: "",
      fileCreated: "",
      fileModified: "",
      fileInfoLoading: true,
      imageRotation: 0,
      imageFlipped: false,
      rawCurrentSecs: 0,
      rawDurationSecs: 0,
      progress: 0,
      playing: false,
      timestamps,
      clipBoundaries,
      cutMarkers,
      chapters,
      resumePoint:
        playbackPrefs.resumeMode === "off" ||
        (resumePoint !== null && resumePoint < playbackPrefs.resumeThreshold)
          ? null
          : resumePoint,
    };
    if (isDisc) {
      nextState.isLoadingFile = true;
      nextState.loadingFadingOut = false;
    }
    if (!keepPreviousImage) {
      nextState.fileSrc = "";
      nextState.imageNaturalWidth = 0;
      nextState.imageNaturalHeight = 0;
    }
    set(nextState);
    previousWasImage = isImage;

    onReset(path);

    // Audio and video elements must be torn down and recreated between files.
    // Run the 1-frame teardown concurrently with display-path preparation so
    // URL/remux resolution doesn't stall an extra frame; PDFs/comics skip rAF.
    const rafPromise =
      isVideo || isAudio
        ? new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
        : null;

    let src = isDisc ? discSrc : (cachedSrc ?? preloadedSrc);
    if (!isDisc && !src) {
      const [displayPath] = await Promise.all([
        displayPathPromise ?? prepareDisplayPath(path),
        rafPromise,
      ]);
      if (gen !== loadGen) return false;
      const sourceResult = await displaySrcFor(path, displayPath);
      if (gen !== loadGen) {
        releaseStaleDisplaySource(sourceResult);
        return false;
      }
      if (sourceResult.networkUrl) {
        activeNetworkFileUrl = sourceResult.networkUrl;
      }
      src = sourceResult.src;
    } else if (rafPromise) {
      await rafPromise;
    }
    // The element resumes on loadedmetadata, so the saved position must be known
    // before it gets a source.
    if (metadataReady) await metadataReady;
    if (gen !== loadGen) return false;
    if (!src) return false;
    set({
      fileSrc: src,
    });
    // Fit against the already-decoded dimensions so the first paint of a large
    // photo is not laid out at 1:1 scale.
    onSourceReady(path);

    if (!isDisc) {
      const applyStat = (info: {
        size: number;
        birthtime?: unknown;
        mtime?: unknown;
        createdAt?: unknown;
        modifiedAt?: unknown;
        birthtimeMs?: unknown;
        mtimeMs?: unknown;
      }) => {
        if (gen !== loadGen) return;
        set({
          fileSize: formatBytes(info.size),
          fileSizeBytes: info.size,
          fileCreated: formatMetaDate(
            getMetaValue(info, "birthtime") ??
              getMetaValue(info, "birthtimeMs") ??
              getMetaValue(info, "createdAt"),
          ),
          fileModified: formatMetaDate(
            getMetaValue(info, "mtime") ??
              getMetaValue(info, "mtimeMs") ??
              getMetaValue(info, "modifiedAt"),
          ),
        });
      };
      const cachedInfo = statCache.get(path);
      if (cachedInfo) {
        applyStat(cachedInfo);
      } else {
        // Resolve file stat off the critical path so rapid arrow-key navigation
        // and neighbor prefetching never stall waiting on stat().
        const pendingStat = statPromise ?? stat(path);
        void pendingStat
          .then((info) => {
            statCache.set(path, info);
            evictStatCache();
            applyStat(info);
          })
          .catch((e) => {
            console.error("stat() failed:", e);
          });
      }
    }
    return true;
  }

  // Remote sources (http/https, relayed streams, FTP files) bypass the local
  // pipeline: no stat, folder listing, recents, resume, or track inspection.
  // The URL itself is the src.
  async function displayRemote(
    url: string,
    set: (data: Partial<MediaState>) => void,
    remote: { mediaKind: "video" | "audio" | "image"; name: string },
  ): Promise<boolean> {
    const gen = ++loadGen;
    // Remote URLs have no filesystem path to scope; local paths still do.
    if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(url)) {
      await allowMediaPathSafe(url);
      if (gen !== loadGen) return false;
    }
    clearLoadingTimers();
    finishLoadingCalled = false;

    onBeforeSwitch("");
    releaseMediaResources();
    previousWasImage = remote.mediaKind === "image";

    set({
      filePath: "",
      fileSrc: "",
      fileName: remote.name,
      isVideo: remote.mediaKind === "video",
      isAudio: remote.mediaKind === "audio",
      isPdf: false,
      isComic: false,
      isRemote: true,
      fileList: [],
      currentIndex: 0,
      fileSize: "",
      fileSizeBytes: 0,
      fileDimensions: "",
      fileCreated: "",
      fileModified: "",
      fileInfoLoading: true,
      isLoadingFile: true,
      loadingFadingOut: false,
      imageRotation: 0,
      imageFlipped: false,
      imageNaturalWidth: 0,
      imageNaturalHeight: 0,
      rawCurrentSecs: 0,
      rawDurationSecs: 0,
      progress: 0,
      playing: false,
      timestamps: [],
      clipBoundaries: [],
      cutMarkers: { start: null, end: null },
      chapters: [],
      resumePoint: null,
    });
    onReset();

    // Media elements must be recreated between sources; commit the cleared
    // src before assigning the remote URL.
    await new Promise((resolve) => requestAnimationFrame(resolve));
    if (gen !== loadGen) return false;

    set({ fileSrc: url });
    return true;
  }

  async function loadFile(
    path: string,
    set: (data: Partial<MediaState>) => void,
    setFileList: (list: string[], index: number) => void,
    sortMode: "name" | "date-modified" | "size" | "type" = "name",
    sortDesc = false,
    refresh = false,
  ): Promise<void> {
    clearLoadingTimers();
    finishLoadingCalled = false;
    set({ isLoadingFile: true, loadingFadingOut: false });
    if (isDiscPath(path)) {
      const loaded = await displayFile(path, set, refresh);
      if (loaded) setFileList([path], 0);
      return;
    }
    const loaded = await displayFile(path, set, refresh);
    if (!loaded) return;
    library.addRecent(path);
    try {
      const { readMediaFilesInFolder } = await import("$lib/services/files");
      let list = await readMediaFilesInFolder(path, sortMode, sortDesc);
      let idx = list.findIndex((item) => samePath(item, path));
      if (idx === -1) {
        clearFolderCache(getParentFolder(path));
        list = await readMediaFilesInFolder(path, sortMode, sortDesc);
        idx = list.findIndex((item) => samePath(item, path));
      }
      setFileList(list, idx);
    } catch (e) {
      console.error("readMediaFilesInFolder failed:", e);
    }
  }

  async function navigate(
    direction: number,
    fileList: string[],
    currentIndex: number,
    set: (data: Partial<MediaState>) => void,
  ): Promise<number | null> {
    if (fileList.length === 0) return currentIndex;
    const next = (currentIndex + direction + fileList.length) % fileList.length;
    if (!(await displayFile(fileList[next], set))) return null;
    return next;
  }

  async function navigateToEdge(
    first: boolean,
    fileList: string[],
    set: (data: Partial<MediaState>) => void,
  ): Promise<number | null> {
    if (fileList.length === 0) return 0;
    const next = first ? 0 : fileList.length - 1;
    if (!(await displayFile(fileList[next], set))) return null;
    return next;
  }

  function closeFile(set: (data: Partial<MediaState>) => void): void {
    onBeforeSwitch("");
    loadGen++;
    clearLoadingTimers();
    finishLoadingCalled = false;
    previousWasImage = false;
    clearPreloadedImages();
    pendingPixelPreloads.length = 0;
    clearTimeout(preloadFlushTimer);
    preloadFlushTimer = undefined;
    releaseMediaResources();
    statCache.clear();
    onReset();
    set({
      filePath: "",
      fileSrc: "",
      fileName: locale.t("media.player.noFileOpen"),
      isVideo: false,
      isAudio: false,
      isPdf: false,
      isComic: false,
      isRemote: false,
      fileList: [],
      currentIndex: 0,
      playing: false,
      progress: 0,
      rawCurrentSecs: 0,
      rawDurationSecs: 0,
      fileSize: "",
      fileSizeBytes: 0,
      fileDimensions: "",
      fileCreated: "",
      fileModified: "",
      isLoadingFile: false,
      loadingFadingOut: false,
      imageRotation: 0,
      imageFlipped: false,
      imageNaturalWidth: 0,
      imageNaturalHeight: 0,
      timestamps: [],
      clipBoundaries: [],
      cutMarkers: { start: null, end: null },
      chapters: [],
      resumePoint: null,
    });
  }

  function onImageLoad(
    e: Event,
    isLoadingFile: boolean,
    set: (data: Partial<MediaState>) => void,
    finishLoadingCb: () => void,
  ): void {
    const img = e.target as HTMLImageElement;
    set({
      imageNaturalWidth: img.naturalWidth,
      imageNaturalHeight: img.naturalHeight,
      fileDimensions: `${img.naturalWidth} × ${img.naturalHeight}`,
      fileInfoLoading: false,
    });
    if (isLoadingFile) finishLoadingCb();
    // The visible image is ready; now warm the neighbours.
    flushPixelPreloads();
  }

  function onVideoLoad(
    isLoadingFile: boolean,
    set: (data: Partial<MediaState>) => void,
    finishLoadingCb: () => void,
  ): void {
    const videoEl = videoElRef();
    if (!videoEl) return;
    videoEl.volume = volumeToActual(getVolume());
    videoEl.muted = getMuted();
    videoEl.loop = getLooping();
    set({
      fileDimensions: `${videoEl.videoWidth} × ${videoEl.videoHeight}`,
      fileInfoLoading: false,
      rawCurrentSecs: 0,
      rawDurationSecs: Number.isFinite(videoEl.duration) ? videoEl.duration : 0,
      progress: 0,
      playing: !videoEl.paused,
    });
    if (isLoadingFile) finishLoadingCb();
  }

  function clearCaches() {
    prefetchInflight.clear();
    prefetchCache.clear();
    statCache.clear();
    clearPreloadedImages();
    clearWaveformPeaks();
    pendingPixelPreloads.length = 0;
    clearTimeout(preloadFlushTimer);
    preloadFlushTimer = undefined;
  }

  return {
    displayFile,
    displayRemote,
    loadFile,
    navigate,
    navigateToEdge,
    closeFile,
    onImageLoad,
    onVideoLoad,
    finishLoading,
    prefetchAdjacent,
    clearCaches,
  };
}
