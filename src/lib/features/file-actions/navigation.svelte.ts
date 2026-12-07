import { createMedia } from "$lib/features/media/media.svelte";
import { createFolderWatcher } from "$lib/features/navigation/folderWatcher.svelte";
import { editing } from "$lib/features/editing/editing.svelte";
import { library } from "$lib/features/library/library.svelte";
import { markup } from "$lib/features/markup/markup.svelte";
import { markerStore } from "$lib/features/markers/markers.svelte";
import { viewer } from "$lib/features/viewer/viewer.svelte";
import { slideshow } from "$lib/features/media/slideshow.svelte";
import { queue } from "$lib/features/media/queue.svelte";
import { shouldLoopNatively } from "$lib/features/media/loopMode.svelte";
import { menuStore } from "$lib/features/menus/menuVisibility.svelte";
import { systemPrefs } from "$lib/features/system/systemPrefs.svelte";
import {
  clearTrackCatalog,
  forgetTrackCatalog,
} from "$lib/features/media/tracks.svelte";
import { visualizerStore } from "$lib/features/visualizer/visualizer-store.svelte";

import { corruption } from "$lib/features/media/corruption.svelte";
import { openPlaylistFile } from "$lib/features/playlists/playlistActions";
import { isPlaylistPath } from "$lib/features/playlists/playlistFile";
import {
  clearFolderCache,
  getParentFolder,
  getFileExt,
  getFileName,
} from "$lib/services/files";
import {
  isAudio as pathIsAudio,
  isVideo as pathIsVideo,
  isDiscPath,
  classifyMediaUrl,
  isUncPath,
  normalizeNetworkAddress,
} from "$lib/shared/mediaKind";
import type { OpticalEntry } from "$lib/features/media/discApi";
import {
  resolveNetworkSource,
  stopNetworkStream,
} from "$lib/features/network/api";
import { invokeRemoveThumbnails } from "$lib/features/media/api";
import { backgroundAudio } from "$lib/features/media/backgroundAudio.svelte";
import { requestThumbnail } from "$lib/services/thumbnailCache.svelte";
import {
  invalidateFolder,
  invalidatePath,
  isHeavyThumbnailPath,
} from "$lib/services/thumbnailCache.svelte";
import { getPreloadedSize } from "$lib/services/imagePreload";
import {
  AUDIO_EXTS,
  RESUME_MIN_SECONDS,
  type LoopMode,
  type SortMode,
} from "$lib/shared/constants";
import { sort } from "$lib/features/navigation/sort.svelte";
import {
  createPlaybackUI,
  formatTime,
  volumeToActual,
} from "$lib/features/media/playback.svelte";
import { playbackPrefs } from "$lib/features/media/playbackPrefs.svelte";
import { showToast, dismissToast } from "$lib/components/toast.svelte";
import { locale } from "$lib/features/i18n/locale.svelte";
import { saveResumePoint, deleteResumePoint } from "$lib/services/storage";
import {
  saveResumePoint as dbSaveResumePoint,
  deleteResumePoint as dbDeleteResumePoint,
} from "$lib/services/database";
import {
  createSetMediaState,
  type SetMediaState,
  type SetMediaStateSetters,
} from "./setMediaState";
import type { PdfState } from "$lib/features/viewer/pdf.svelte";

const PREV_DOUBLE_CLICK_MS = 1200;
// Single skips load immediately so files keep sliding in. Only a sustained run
// of skips collapses the target list: after this many presses inside the
// window, files skipped past stop loading and neighbour warmups are dropped.
const SKIP_BURST_WINDOW_MS = 550;
const SKIP_BURST_THRESHOLD = 4;

// Visualizers are floating windows that must close when the file changes.
// closeAll() is a no-op when nothing is open.
function closeVisualizers() {
  visualizerStore.closeAll();
}

export interface NavigationDeps extends SetMediaStateSetters {
  getFilePath: () => string;
  getFileList: () => string[];
  getCurrentIndex: () => number;
  getIsLoadingFile: () => boolean;
  getVolume: () => number;
  getMuted: () => boolean;
  getLoopMode: () => LoopMode;
  getVideoEl: () => HTMLVideoElement | null;
  getAudioEl: () => HTMLAudioElement | null;
  getFsPillEl: () => HTMLButtonElement | null;
  cancelPendingPlay: () => void;
  getCropContainerEl: () => HTMLElement | null;
  getSortMode: () => SortMode;
  getSortDesc: () => boolean;
  getIsRemote: () => boolean;
  getPlaybackUI: () => ReturnType<typeof createPlaybackUI>;
  getViewerEl: () => HTMLElement | null;
  getViewerContentSize: () => { width: number; height: number };
  getLastPrevClickTime: () => number;
  getThumbnailBarVisible: () => boolean;
  getResetZoom: () => () => void;
  setLastPrevClickTime: (v: number) => void;
  setThumbnailBarVisible: (v: boolean) => void;
  setHoverZone: (v: string) => void;
  pdf: { state: PdfState; cleanup: () => void };
}

export function createNavigation(deps: NavigationDeps) {
  const setMediaState: SetMediaState = createSetMediaState(deps);

  const media = createMedia(
    deps.getVideoEl,
    deps.getAudioEl,
    deps.getVolume,
    deps.getMuted,
    () =>
      shouldLoopNatively(deps.getLoopMode(), queue.length, slideshow.active),
    (newPath?: string) => {
      markerStore.tsTooltip = { ...markerStore.tsTooltip, visible: false };
      markerStore.tsEditMenu = { ...markerStore.tsEditMenu, visible: false };
      markerStore.loopStart = null;
      markerStore.loopEnd = null;
      deps.getResetZoom()();
      if (!viewer.state.zoomLocked) viewer.state.baseZoomLevel = 100;
      if (newPath) {
        editing.switchFile(newPath);
        markup.switchFile(newPath);
      } else {
        editing.cleanup();
        markup.cleanup();
      }
      menuStore.editMenuVisible = false;
    },
    handleBeforeSwitch,
    (path: string) => {
      const size = getPreloadedSize(path);
      if (!size) return;
      const { width, height } = deps.getViewerContentSize();
      viewer.fitToScreen(width, height, size.width, size.height);
    },
  );

  function handleBeforeSwitch(_nextPath: string) {
    deps.cancelPendingPlay();
    saveCurrentPosition();
    if (resumeToast && resumeToast.path !== _nextPath) {
      dismissToast(resumeToast.id);
      resumeToast = undefined;
    }
    switching = true;
    if (switchTimer) clearTimeout(switchTimer);
    switchTimer = setTimeout(() => {
      switching = false;
      switchTimer = undefined;
    }, 400);
    backgroundAudio.stop();
    backgroundAudio.clearPendingSeek();
  }

  let resumeAppliedPath = "";
  let resumeToast: { id: number; path: string } | undefined;
  let switching = false;
  let switchTimer: ReturnType<typeof setTimeout> | undefined;
  let thumbnailWarmGen = 0;
  // Times of recent skip presses; see SKIP_BURST_THRESHOLD.
  let skipTimes: number[] = [];
  let burstInFlight = false;
  let burstSteps = 0;
  let remoteErrorHandled = false;
  // Relay session owned by the currently displayed network stream. Killed when
  // the file changes or the viewer closes so FFmpeg never lingers.
  let activeNetworkSessionId: string | null = null;
  // Discards a network open that was superseded while it was probing/starting.
  let networkOpenGen = 0;
  // Friendly names for optical disc entries. The virtual paths themselves stay
  // stable so queue, resume, and media-session keys do not change with locale.
  const discNames = new Map<string, string>();

  function discNameFor(path: string): string {
    const named = discNames.get(path);
    if (named) return named;
    const track = /^vyu-disc:\/\/[A-Za-z]\/cd\/(\d+)\.wav$/.exec(path);
    if (track) {
      return locale.t("media.disc.trackN", { n: Number(track[1]) });
    }
    const title = /^vyu-disc:\/\/[A-Za-z]\/dvd\/(\d+)\.m2ts$/.exec(path);
    if (title) {
      return locale.t("media.disc.titleN", { n: Number(title[1]) });
    }
    return getFileName(path);
  }

  async function stopActiveNetworkSession() {
    const sessionId = activeNetworkSessionId;
    activeNetworkSessionId = null;
    if (!sessionId) return;
    try {
      await stopNetworkStream(sessionId);
    } catch {
      // The relay may already have exited; nothing to clean up.
    }
  }

  // Thumbnail generation is a full decode in Rust per file. Run it when the
  // app is idle so it cannot compete with the first image decode.
  function warmThumbnails(files: string[], center: number) {
    const gen = ++thumbnailWarmGen;
    const run = () => {
      if (gen !== thumbnailWarmGen) return;
      if (library.thumbnailsPaused) return;
      const count = Math.min(24, files.length);
      const order: number[] = [center];
      let l = center - 1;
      let r = center + 1;
      while (order.length < count && (l >= 0 || r < files.length)) {
        if (l >= 0) order.push(l--);
        if (r < files.length) order.push(r++);
      }
      // Images are cheap enough to prefetch a screenful. Video/audio/comic
      // thumbnails spawn FFmpeg, so warm only a few or navigation saturates
      // the CPU while the user moves through a folder.
      let imageWarmed = 0;
      let heavyWarmed = 0;
      for (const idx of order) {
        if (idx < 0 || idx >= files.length) continue;
        const path = files[idx];
        if (isHeavyThumbnailPath(path)) {
          if (heavyWarmed >= 4) continue;
          heavyWarmed++;
        } else {
          if (imageWarmed >= 16) continue;
          imageWarmed++;
        }
        requestThumbnail(path, 120);
      }
      // Warm library-sized thumbnails (fewer — first screen only). Heavy
      // formats would spawn a second FFmpeg decode for the same file.
      const libCount = Math.min(4, order.length);
      for (let i = 0; i < libCount; i++) {
        const path = files[order[i]];
        if (isHeavyThumbnailPath(path)) continue;
        requestThumbnail(path, library.thumbnailSize);
      }
    };
    if (typeof requestIdleCallback === "function") {
      requestIdleCallback(run, { timeout: 2000 });
    } else {
      setTimeout(run, 200);
    }
  }

  function clearSavedResume(path: string) {
    deleteResumePoint(path);
    void dbDeleteResumePoint(path);
    markerStore.resumePoint = null;
  }

  function saveCurrentPosition() {
    resumeAppliedPath = "";
    if (switching) return;
    if (playbackPrefs.resumeMode === "off") return;
    const path = deps.getFilePath();
    if (!path) return;
    if (!pathIsAudio(path) && !pathIsVideo(path)) return;
    const el = pathIsVideo(path) ? deps.getVideoEl() : deps.getAudioEl();
    if (!el) return;
    const cur = el.currentTime;
    const dur = Number.isFinite(el.duration) ? el.duration : 0;
    if (!Number.isFinite(cur) || cur <= 0) return;
    if (dur > 0 && cur >= dur - 1.5) {
      clearSavedResume(path);
      return;
    }
    if (cur < RESUME_MIN_SECONDS) return;
    saveResumePoint(path, cur);
    void dbSaveResumePoint(path, cur);
  }

  function maybeResume(el: HTMLMediaElement) {
    const path = deps.getFilePath();
    const point = markerStore.resumePoint;
    if (!path || point === null || point <= 0) return;
    if (resumeAppliedPath === path) return;
    if (slideshow.active) return;
    const dur = Number.isFinite(el.duration) ? el.duration : 0;
    if (dur > 0 && point >= dur - 10) {
      clearSavedResume(path);
      return;
    }
    if (point < playbackPrefs.resumeThreshold) return;
    resumeAppliedPath = path;

    if (playbackPrefs.resumeMode === "always") {
      el.currentTime = point;
      const id = showToast({
        message: locale.t("shell.files.resumeToast", {
          time: formatTime(point),
        }),
        color: "grey",
        duration: 4500,
        actions: [
          {
            label: locale.t("shell.files.startOver"),
            variant: "default",
            onClick: () => {
              if (deps.getFilePath() !== path) return;
              clearSavedResume(path);
              el.currentTime = 0;
            },
          },
        ],
      });
      resumeToast = { id, path };
      return;
    }

    const id = showToast({
      message: locale.t("shell.files.resumePrompt", {
        time: formatTime(point),
      }),
      color: "grey",
      duration: 12000,
      actions: [
        {
          label: locale.t("shell.files.resume"),
          variant: "green",
          onClick: () => {
            if (deps.getFilePath() !== path) return;
            el.currentTime = point;
            el.play().catch(() => {});
            dismissToast(id);
          },
        },
        {
          label: locale.t("shell.files.startOver"),
          variant: "default",
          onClick: () => {
            if (deps.getFilePath() !== path) return;
            clearSavedResume(path);
            el.currentTime = 0;
            dismissToast(id);
          },
        },
      ],
    });
    resumeToast = { id, path };
  }

  const folderWatcher = createFolderWatcher({
    getFilePath: deps.getFilePath,
    getFileList: deps.getFileList,
    getCurrentIndex: deps.getCurrentIndex,
    getSortMode: deps.getSortMode,
    getSortDesc: deps.getSortDesc,
    setFileList: deps.setFileList,
    setCurrentIndex: deps.setCurrentIndex,
    loadFile: (path: string) => loadFile(path),
    closeFile: () => closeFile(),
    onExternalChange: (changedPaths) => {
      media.clearCaches();
      clearTrackCatalog();
      // Keep the library and its thumbnails in step with the folder. A file
      // edited in place can keep its old mtime, so drop its cache entry
      // explicitly instead of trusting the timestamp.
      const paths =
        changedPaths.length > 0
          ? changedPaths
          : [getParentFolder(deps.getFilePath())].filter(Boolean);
      for (const path of paths) {
        invalidatePath(path);
        invalidateFolder(path);
      }
      if (paths.length > 0) {
        void invokeRemoveThumbnails(paths).catch(() => {});
      }
      library.triggerRescan();
    },
  });

  async function loadFile(
    path: string,
    refresh = false,
    opts?: { preservePlayback?: boolean },
  ) {
    const openGen = ++networkOpenGen;
    remoteErrorHandled = false;
    menuStore.networkOpen = false;
    await stopActiveNetworkSession();
    if (openGen !== networkOpenGen) return;
    if (isDiscPath(path)) {
      const existing = deps.getFileList();
      const index = existing.indexOf(path);
      await openDiscPaths(
        index >= 0 ? existing : [path],
        index >= 0 ? index : 0,
      );
      return;
    }
    if (isPlaylistPath(path)) {
      await openPlaylistFile(path);
      return;
    }
    if (!opts?.preservePlayback) slideshow.stop();
    editing.exitCropMode();
    skipTimes = [];
    if (refresh) forgetTrackCatalog(path);
    let loadedIndex = -1;
    await media.loadFile(
      path,
      setMediaState,
      (list, index) => {
        if (openGen !== networkOpenGen) return;
        loadedIndex = index >= 0 ? index : 0;
        deps.setFileList(list);
        deps.setCurrentIndex(loadedIndex);
      },
      (deps.getSortMode() === "date-opened"
        ? "date-modified"
        : deps.getSortMode()) as "name" | "date-modified" | "size" | "type",
      deps.getSortDesc(),
      refresh,
    );
    // A newer open superseded this one while it was resolving; it owns the
    // folder watch, last-file value, and preloads now.
    if (openGen !== networkOpenGen) return;
    if (!isUncPath(path) && deps.getFilePath() === path)
      systemPrefs.setLastFile(path);
    const folder = getParentFolder(path);
    if (folder && !isUncPath(folder)) folderWatcher.startWatching(folder);
    if (loadedIndex >= 0) {
      const files = [...deps.getFileList()];
      media.prefetchAdjacent(files, loadedIndex);
      warmThumbnails(files, loadedIndex);
    }
  }

  /** Display a disc entry while keeping the disc's own title/track list. */
  async function openDiscPaths(
    paths: string[],
    index: number,
  ): Promise<boolean> {
    if (paths.length === 0) return false;
    const safeIndex = Math.max(0, Math.min(index, paths.length - 1));
    const path = paths[safeIndex];
    if (!path) return false;

    if (!isDiscPath(path)) {
      // Data-disc files are regular local files; let loadFile own the list.
      await loadFile(path);
      return true;
    }

    deps.setFileName(discNameFor(path));
    menuStore.libraryOpen = false;
    prepareDiscSource();
    const loaded = await media.displayFile(path, setMediaState);
    if (!loaded) return false;
    deps.setFileList(paths);
    deps.setCurrentIndex(safeIndex);
    // displayFile sets the virtual file name; replace it with the disc title.
    deps.setFileName(discNameFor(path));
    return true;
  }

  /** Open the whole disc so previous/next can move between titles or tracks. */
  async function openDiscEntries(
    entries: OpticalEntry[],
    index = 0,
  ): Promise<boolean> {
    if (entries.length === 0) return false;
    // Audio CDs behave like an album: queue the rest of the selected track list
    // so playback continues when the current track ends.
    const selected = entries[Math.max(0, Math.min(index, entries.length - 1))];
    if (selected?.mediaKind === "audio" && isDiscPath(selected.path)) {
      const remaining = entries
        .slice(Math.max(0, Math.min(index, entries.length - 1)) + 1)
        .filter((entry) => isDiscPath(entry.path))
        .map((entry) => entry.path);
      queue.clear();
      if (remaining.length > 0) queue.enqueue(remaining);
    }
    // Disc content is read-only and has no sidecar metadata; drop any cover art
    // or properties left over from the previous local file.
    deps.setMediaProps(null);
    deps.setMediaPropsLoading(false);
    deps.setCoverArtSrc("");
    deps.setCdColor("var(--green)");
    deps.setCdColorIndex(0);
    discNames.clear();
    for (const entry of entries) {
      const name = isDiscPath(entry.path)
        ? entry.mediaKind === "audio"
          ? locale.t("media.disc.trackN", { n: entry.number })
          : locale.t("media.disc.titleN", { n: entry.number })
        : getFileName(entry.path);
      discNames.set(entry.path, name);
    }
    return openDiscPaths(
      entries.map((entry) => entry.path),
      index,
    );
  }

  function prepareForNewSource() {
    slideshow.stop();
    editing.exitCropMode();
    if (!menuStore.effectsMenuVisible) closeVisualizers();
    folderWatcher.stopWatching();
    skipTimes = [];
    remoteErrorHandled = false;
    deps.setMediaProps(null);
    deps.setMediaPropsLoading(false);
    deps.setCoverArtSrc("");
    deps.setCdColor("var(--green)");
    deps.setCdColorIndex(0);
    corruption.reset();
  }

  /** Disc operations do not need to reset per-file presentation on every entry. */
  function prepareDiscSource() {
    slideshow.stop();
    editing.exitCropMode();
    if (!menuStore.effectsMenuVisible) closeVisualizers();
    folderWatcher.stopWatching();
    skipTimes = [];
    remoteErrorHandled = false;
    corruption.reset();
  }

  async function openUrl(raw: string): Promise<boolean> {
    const trimmed = normalizeNetworkAddress(raw);
    if (/^[A-Za-z]:[\\/]/.test(trimmed)) {
      await loadFile(trimmed);
      return true;
    }
    const result = classifyMediaUrl(trimmed);
    if (result.kind === "site") {
      showToast({
        message: locale.t("shell.online.siteUnsupported"),
        color: "grey",
        duration: 6500,
      });
      return false;
    }
    if (result.kind === "unsupported") {
      showToast({
        message: locale.t("shell.online.notMedia"),
        color: "grey",
        duration: 5000,
      });
      return false;
    }

    if (result.kind === "network") {
      // Resolve before touching the current playback: a pasted folder only
      // opens the browser and should leave whatever is playing alone.
      const openGen = ++networkOpenGen;
      let resolved;
      try {
        resolved = await resolveNetworkSource(trimmed);
      } catch (e) {
        console.error("Failed to open network source:", e);
        showToast({
          message: locale.t("shell.online.loadFailed"),
          color: "red",
          duration: 6000,
        });
        return false;
      }
      if (openGen !== networkOpenGen) {
        if (resolved.sessionId) {
          void stopNetworkStream(resolved.sessionId).catch(() => {});
        }
        return false;
      }
      if (resolved.kind === "directory") {
        menuStore.networkRequest = trimmed;
        menuStore.networkOpen = true;
        return true;
      }

      menuStore.networkOpen = false;
      prepareForNewSource();
      await stopActiveNetworkSession();
      if (openGen !== networkOpenGen) {
        if (resolved.sessionId) {
          void stopNetworkStream(resolved.sessionId).catch(() => {});
        }
        return false;
      }

      if (resolved.kind === "path" && resolved.path) {
        await loadFile(resolved.path);
        return true;
      }
      if (resolved.kind === "url" && resolved.url) {
        const mediaKind =
          resolved.mediaKind === "audio"
            ? "audio"
            : resolved.mediaKind === "image"
              ? "image"
              : "video";
        const loaded = await media.displayRemote(resolved.url, setMediaState, {
          mediaKind,
          name: resolved.name,
        });
        if (openGen !== networkOpenGen || !loaded) {
          if (resolved.sessionId) {
            void stopNetworkStream(resolved.sessionId).catch(() => {});
          }
          return false;
        }
        activeNetworkSessionId = resolved.sessionId;
        deps.setFileList([]);
        deps.setCurrentIndex(0);
        return true;
      }
      return false;
    }

    prepareForNewSource();
    const openGen = ++networkOpenGen;
    menuStore.networkOpen = false;
    await stopActiveNetworkSession();
    const loaded = await media.displayRemote(trimmed, setMediaState, {
      mediaKind: result.kind,
      name: result.name,
    });
    if (!loaded) return false;

    deps.setFileList([]);
    deps.setCurrentIndex(0);
    return true;
  }

  async function handleRemoteError() {
    if (remoteErrorHandled) return;
    if (isDiscPath(deps.getFilePath())) {
      remoteErrorHandled = true;
      showToast({
        message: locale.t("media.disc.readFailed"),
        color: "red",
        duration: 7000,
      });
      closeFile();
      return;
    }
    if (!deps.getIsRemote() && !isUncPath(deps.getFilePath())) return;
    remoteErrorHandled = true;
    showToast({
      message: locale.t("shell.online.loadFailed"),
      color: "red",
      duration: 6000,
    });
    closeFile();
  }

  // True once the user is skipping faster than files can settle: from then on
  // intermediate targets are folded into a single jump.
  function isSkipBurst(): boolean {
    const now = Date.now();
    skipTimes = skipTimes.filter((t) => now - t < SKIP_BURST_WINDOW_MS);
    skipTimes.push(now);
    return skipTimes.length >= SKIP_BURST_THRESHOLD;
  }

  async function navigateStep(
    direction: number,
    warmNeighbours: boolean,
  ): Promise<boolean> {
    if (!menuStore.effectsMenuVisible) {
      closeVisualizers();
    }
    slideshow.stop();
    editing.exitCropMode();
    const fileList = deps.getFileList();
    if (fileList.length === 0) return false;
    // Advance the index before awaiting so a second fast press targets the
    // following file instead of recomputing the same target. Restore it only
    // when the failed load still owns the index, so a newer press wins.
    const previous = deps.getCurrentIndex();
    const next = (previous + direction + fileList.length) % fileList.length;
    const nextPath = fileList[next];
    deps.setCurrentIndex(next);
    try {
      if (!(await media.displayFile(nextPath, setMediaState))) {
        if (deps.getCurrentIndex() === next) deps.setCurrentIndex(previous);
        return false;
      }
      if (isDiscPath(nextPath)) deps.setFileName(discNameFor(nextPath));
      else library.addRecent(nextPath);
      if (warmNeighbours) {
        media.prefetchAdjacent(fileList, next);
      }
      return true;
    } catch (e) {
      if (deps.getCurrentIndex() === next) deps.setCurrentIndex(previous);
      console.error("Navigation failed:", e);
      return false;
    }
  }

  async function navigate(direction: number) {
    if (direction > 0 && queue.length > 0) {
      if (await queue.playNext({ preservePlayback: slideshow.active })) return;
    }
    if (deps.getFileList().length === 0) return;
    if (!isSkipBurst()) {
      // Normal skip: load right away (concurrent with any older load, which
      // media.svelte.ts supersedes) so the next file appears instantly.
      await navigateStep(direction, true);
      return;
    }
    // Burst: a load is already running, so only remember how far to jump.
    if (burstInFlight) {
      burstSteps += direction;
      return;
    }
    burstInFlight = true;
    let step = direction;
    try {
      while (step !== 0) {
        const fileList = deps.getFileList();
        const len = fileList.length;
        if (len === 0) return;
        // Wrap accumulated steps so a held key cannot produce an index outside
        // the list, and so a full loop back to the current file is a no-op.
        const delta = ((step % len) + len) % len;
        if (delta === 0) return;
        burstSteps = 0;
        if (!(await navigateStep(delta, false))) return;
        step = burstSteps;
      }
    } finally {
      burstInFlight = false;
      burstSteps = 0;
    }
    // The burst has settled on a file; warm the neighbours now so the next
    // single skip is instant again.
    const index = deps.getCurrentIndex();
    if (index >= 0) media.prefetchAdjacent(deps.getFileList(), index);
  }

  async function navigateToIndex(index: number) {
    const fileList = deps.getFileList();
    if (fileList.length === 0 || index === deps.getCurrentIndex()) return;
    if (!menuStore.effectsMenuVisible) {
      closeVisualizers();
    }
    slideshow.stop();
    editing.exitCropMode();
    const previous = deps.getCurrentIndex();
    deps.setCurrentIndex(index);
    const loaded = await media.displayFile(fileList[index], setMediaState);
    if (!loaded) {
      if (deps.getCurrentIndex() === index) deps.setCurrentIndex(previous);
      return;
    }
    if (isDiscPath(fileList[index]))
      deps.setFileName(discNameFor(fileList[index]));
    else library.addRecent(fileList[index]);
    media.prefetchAdjacent(fileList, index);
  }

  async function navigateToEdge(first: boolean) {
    if (deps.getFileList().length === 0) return;
    if (!menuStore.effectsMenuVisible) {
      closeVisualizers();
    }
    slideshow.stop();
    editing.exitCropMode();
    const next = await media.navigateToEdge(
      first,
      deps.getFileList(),
      setMediaState,
    );
    if (next === null) return;
    deps.setCurrentIndex(next);
    const nextPath = deps.getFileList()[next];
    if (isDiscPath(nextPath)) deps.setFileName(discNameFor(nextPath));
    else library.addRecent(nextPath);
    media.prefetchAdjacent(deps.getFileList(), next);
  }

  async function navigateToAudioFile(direction: number) {
    const fileList = deps.getFileList();
    if (fileList.length === 0) return;
    let idx =
      (deps.getCurrentIndex() + direction + fileList.length) % fileList.length;
    const startIdx = idx;
    do {
      const ext = getFileExt(fileList[idx]);
      if (AUDIO_EXTS.includes(ext)) {
        if (!menuStore.effectsMenuVisible) {
          closeVisualizers();
        }
        slideshow.stop();
        editing.exitCropMode();
        deps.setCurrentIndex(idx);
        await media.displayFile(fileList[idx], setMediaState);
        if (isDiscPath(fileList[idx]))
          deps.setFileName(discNameFor(fileList[idx]));
        media.prefetchAdjacent(fileList, idx);
        return;
      }
      idx = (idx + direction + fileList.length) % fileList.length;
    } while (idx !== startIdx);
  }

  function handlePrevClick() {
    const now = Date.now();
    if (now - deps.getLastPrevClickTime() < PREV_DOUBLE_CLICK_MS) {
      // Double-click: navigate to previous audio file
      navigateToAudioFile(-1);
    } else {
      // Single click: restart current audio from beginning
      const audioEl = deps.getAudioEl();
      if (audioEl && audioEl.duration) {
        audioEl.currentTime = 0;
        audioEl.play().catch(() => {});
        deps.setPlaying(true);
      }
    }
    deps.setLastPrevClickTime(now);
  }

  async function handleNextClick() {
    if (queue.length > 0) {
      if (await queue.playNext({ preservePlayback: slideshow.active })) return;
    }
    navigateToAudioFile(1);
  }

  function toggleThumbnailBar() {
    deps.setThumbnailBarVisible(!deps.getThumbnailBarVisible());
  }

  function closeFile() {
    networkOpenGen++;
    slideshow.stop();
    folderWatcher.stopWatching();
    void stopActiveNetworkSession();
    deps.cancelPendingPlay();
    markerStore.resumeTooltipVisible = false;
    editing.cleanup();
    markup.cleanup();
    viewer.state.zoomLevel = 100;
    viewer.state.baseZoomLevel = 100;
    viewer.state.translateX = 0;
    viewer.state.translateY = 0;
    media.closeFile(setMediaState);
    deps.pdf.cleanup();
    deps.setMediaProps(null);
    deps.setMediaPropsLoading(false);
    systemPrefs.clearLastFile();
    clearFolderCache();
    corruption.reset();
  }

  function onImageLoad(e: Event) {
    media.onImageLoad(e, deps.getIsLoadingFile(), setMediaState, () =>
      media.finishLoading(setMediaState),
    );
    const img = e.target as HTMLImageElement;
    const viewerEl = deps.getViewerEl();
    if (viewerEl && img.naturalWidth > 0 && img.naturalHeight > 0) {
      const { width, height } = deps.getViewerContentSize();
      viewer.fitToScreen(width, height, img.naturalWidth, img.naturalHeight);
    }
    if (slideshow.active) slideshow.onMediaLoaded();
  }

  function onVideoLoad() {
    media.onVideoLoad(deps.getIsLoadingFile(), setMediaState, () =>
      media.finishLoading(setMediaState),
    );
    const video = deps.getVideoEl();
    if (video) {
      const speed = deps.getPlaybackUI().playbackSpeed;
      video.playbackRate = speed;
      maybeResume(video);
    }
    if (
      viewer.state.zoomLocked ||
      !video ||
      video.videoWidth <= 0 ||
      video.videoHeight <= 0 ||
      !deps.getViewerEl()
    ) {
      viewer.resetZoom();
      if (!viewer.state.zoomLocked) viewer.state.baseZoomLevel = 100;
    } else {
      const { width, height } = deps.getViewerContentSize();
      viewer.fitToScreen(width, height, video.videoWidth, video.videoHeight);
    }
    if (slideshow.active) slideshow.onMediaLoaded();
    // Reset hover state after metadata load if mouse moved off video
    const cropContainerEl = deps.getCropContainerEl();
    if (cropContainerEl && !cropContainerEl.matches(":hover")) {
      deps.setHoverZone("none");
    }
  }

  function onAudioLoad() {
    const audioEl = deps.getAudioEl();
    if (!audioEl) return;
    audioEl.volume = volumeToActual(deps.getVolume());
    audioEl.playbackRate = deps.getPlaybackUI().playbackSpeed;
    audioEl.muted = deps.getMuted();
    audioEl.loop = shouldLoopNatively(
      deps.getLoopMode(),
      queue.length,
      slideshow.active,
    );
    deps.getPlaybackUI().initSliderMode(true, true);
    const pendingSeek = backgroundAudio.consumePendingSeek(deps.getFilePath());
    if (pendingSeek !== null) {
      audioEl.currentTime = pendingSeek;
    } else {
      maybeResume(audioEl);
    }
    const autoplay = playbackPrefs.autoplay || deps.getIsRemote();
    if (autoplay) {
      audioEl.play().catch(() => {});
    }
    setMediaState({
      fileDimensions: "",
      fileInfoLoading: false,
      rawCurrentSecs: 0,
      rawDurationSecs: Number.isFinite(audioEl.duration) ? audioEl.duration : 0,
      progress: 0,
      playing: autoplay && !audioEl.paused,
    });
    if (deps.getIsLoadingFile()) media.finishLoading(setMediaState);
    if (slideshow.active) slideshow.onMediaLoaded();
    // Reset hover state after metadata load if mouse moved off audio
    if (audioEl?.parentElement && !audioEl.parentElement.matches(":hover")) {
      deps.setHoverZone("none");
    }
  }

  function onSortChange(mode: SortMode, desc: boolean) {
    sort.change(mode, desc);
    const filePath = deps.getFilePath();
    if (filePath) {
      const folder = getParentFolder(filePath);
      if (folder) folderWatcher.onFolderChanged(folder, true);
    }
  }

  function handleFsPillContext(e: MouseEvent) {
    e.preventDefault();
    e.stopPropagation();
    if (deps.getFileList().length === 0) return;
    const fsPillEl = deps.getFsPillEl();
    if (fsPillEl) {
      const rect = fsPillEl.getBoundingClientRect();
      sort.toggleAt(rect.left + rect.width / 2, rect.top);
    } else {
      sort.toggle();
    }
  }

  async function advanceSlide() {
    const played = await queue.playNext({ preservePlayback: true });
    if (!played) slideshow.stop();
  }

  return {
    loadFile,
    openDiscEntries,
    openUrl,
    handleRemoteError,
    navigate,
    navigateToIndex,
    navigateToEdge,
    navigateToAudioFile,
    handlePrevClick,
    handleNextClick,
    toggleThumbnailBar,
    closeFile,
    onImageLoad,
    onVideoLoad,
    onAudioLoad,
    onSortChange,
    handleFsPillContext,
    advanceSlide,
    saveCurrentPosition,
    setMediaState,
    folderWatcher,
    media,
  };
}
