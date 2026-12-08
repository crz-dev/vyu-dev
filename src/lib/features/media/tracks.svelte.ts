import { convertFileSrc } from "@tauri-apps/api/core";
import {
  invokeGetMediaTracks,
  invokePrepareAudioTrack,
  invokeReleaseAudioTrack,
  invokePrepareExternalSubtitle,
  invokePrepareSubtitleTrack,
  invokeReleaseBitmapSubtitle,
} from "$lib/features/media/api";
import { findSubtitleSidecars, getFileName } from "$lib/services/files";
import { loadSubtitleState, saveSubtitleState } from "$lib/services/database";
import { subtitlePrefs } from "$lib/features/media/subtitlePrefs.svelte";
import { playbackPrefs } from "$lib/features/media/playbackPrefs.svelte";
import {
  languageMatchesPreference,
  languageTokenMatches,
} from "$lib/shared/languages";
import { showToast } from "$lib/components/toast.svelte";
import type {
  MediaTrack,
  SubtitleBackground,
  SubtitleDocument,
  SubtitleOutline,
  SubtitlePreset,
  SubtitleSidecar,
  SubtitleSize,
  SubtitleStyleSettings,
} from "$lib/shared/types";
import { locale } from "$lib/features/i18n/locale.svelte";

interface PlaybackSnapshot {
  time: number;
  rate: number;
  volume: number;
  muted: boolean;
  loop: boolean;
  playing: boolean;
}

const AUDIO_VARIANT_NONCE = Date.now();

// Track inspection spawns ffprobe and reads the folder for sidecars. Catalog
// contents are stable for a path, so revisiting a file can reuse the result.
const TRACK_CATALOG_CACHE_MAX = 50;
const trackCatalogCache = new Map<string, TrackCatalogCacheEntry>();

interface TrackCatalogCacheEntry {
  audio: MediaTrack[];
  subtitles: MediaTrack[];
  sidecars: SubtitleSidecar[];
  frameRate: string | null;
}

function cacheTrackCatalog(path: string, entry: TrackCatalogCacheEntry): void {
  trackCatalogCache.delete(path);
  trackCatalogCache.set(path, entry);
  while (trackCatalogCache.size > TRACK_CATALOG_CACHE_MAX) {
    const first = trackCatalogCache.keys().next().value;
    if (first === undefined) break;
    trackCatalogCache.delete(first);
  }
}

export function forgetTrackCatalog(path: string): void {
  trackCatalogCache.delete(path);
}

export function clearTrackCatalog(): void {
  trackCatalogCache.clear();
}

export function createTrackSelection(
  getVideoEl: () => HTMLVideoElement | null,
) {
  let filePath = $state("");
  let audioTracks = $state<MediaTrack[]>([]);
  let subtitleTracks = $state<MediaTrack[]>([]);
  let sidecars = $state<SubtitleSidecar[]>([]);
  let frameRate = $state<string | null>(null);
  let rescanningSidecars = $state(false);
  let selectedAudioTrackIndex = $state<number | null>(null);
  let originalAudioTrackIndex: number | null = null;
  let selectedSubtitleId = $state("off");
  let activeVideoSrc = $state("");
  let subtitleDocument = $state.raw<SubtitleDocument | null>(null);
  let subtitleOffsetX = $state(0);
  let subtitleOffsetY = $state(0);
  let subtitleDelayMs = $state(0);
  let loadingTracks = $state(false);
  let loadingAudioTrack = $state(false);
  let loadingSubtitle = $state(false);
  let trackError = $state("");
  let subtitleError = $state("");

  let loadGeneration = 0;
  let subtitleGeneration = 0;
  let urlNonce = AUDIO_VARIANT_NONCE;
  let pendingPlaybackRestore: PlaybackSnapshot | null = null;
  let activeAudioVariantPath: string | null = null;
  let pendingAudioVariantPath: string | null = null;
  let pendingAudioTrackIndex: number | null = null;
  let pendingAudioTrackRestore: number | null = null;
  let suppressPersist = false;
  let awaitingAudioSourceChange = false;
  let retiredAudioVariantPaths: string[] = [];
  let resolveAudioSourceChange: (() => void) | null = null;
  let bitmapImages: string[] = [];
  let positionSaveTimer: ReturnType<typeof setTimeout> | null = null;

  function releaseBitmapPaths(paths: string[]) {
    if (paths.length > 0) {
      void invokeReleaseBitmapSubtitle(paths).catch(() => {});
    }
  }

  function releaseBitmapImages() {
    const images = bitmapImages;
    bitmapImages = [];
    releaseBitmapPaths(images);
  }

  function releaseAudioVariant(path: string) {
    void invokeReleaseAudioTrack(path).catch(() => {});
  }

  function finishAudioSourceChange() {
    resolveAudioSourceChange?.();
    resolveAudioSourceChange = null;
  }

  function releaseRetiredAudioVariants() {
    const retired = retiredAudioVariantPaths;
    retiredAudioVariantPaths = [];
    for (const path of retired) {
      if (path !== activeAudioVariantPath) releaseAudioVariant(path);
    }
  }

  function reset(deferRelease = false) {
    finishAudioSourceChange();
    loadGeneration++;
    subtitleGeneration++;
    releaseBitmapImages();
    if (positionSaveTimer) {
      clearTimeout(positionSaveTimer);
      positionSaveTimer = null;
    }
    const pathsToRelease = [
      activeAudioVariantPath,
      pendingAudioVariantPath,
    ].filter((path): path is string => path !== null);
    if (deferRelease) retiredAudioVariantPaths.push(...pathsToRelease);
    else {
      for (const path of [...retiredAudioVariantPaths, ...pathsToRelease]) {
        releaseAudioVariant(path);
      }
      retiredAudioVariantPaths = [];
    }
    filePath = "";
    audioTracks = [];
    subtitleTracks = [];
    sidecars = [];
    frameRate = null;
    rescanningSidecars = false;
    selectedAudioTrackIndex = null;
    originalAudioTrackIndex = null;
    selectedSubtitleId = "off";
    activeVideoSrc = "";
    subtitleDocument = null;
    subtitleOffsetX = 0;
    subtitleOffsetY = 0;
    subtitleDelayMs = 0;
    loadingTracks = false;
    loadingAudioTrack = false;
    loadingSubtitle = false;
    trackError = "";
    subtitleError = "";
    pendingPlaybackRestore = null;
    activeAudioVariantPath = null;
    pendingAudioVariantPath = null;
    pendingAudioTrackIndex = null;
    pendingAudioTrackRestore = null;
    awaitingAudioSourceChange = false;
    suppressPersist = false;
  }

  function persistSubtitleState() {
    if (suppressPersist) return;
    const path = filePath;
    if (!path) return;
    if (positionSaveTimer) clearTimeout(positionSaveTimer);
    positionSaveTimer = setTimeout(() => {
      positionSaveTimer = null;
      void saveSubtitleState(path, {
        x: subtitleOffsetX,
        y: subtitleOffsetY,
        delayMs: subtitleDelayMs,
        subtitleId: selectedSubtitleId,
        audioTrackIndex: selectedAudioTrackIndex ?? undefined,
      });
    }, 250);
  }

  async function loadFile(path: string) {
    reset(true);
    if (!path) return;

    filePath = path;
    const generation = loadGeneration;
    loadingTracks = true;

    try {
      const cached = trackCatalogCache.get(path);
      let audio: MediaTrack[];
      let subtitles: MediaTrack[];
      let matches: SubtitleSidecar[];
      let fps: string | null;

      if (cached) {
        // Refresh LRU order.
        trackCatalogCache.delete(path);
        trackCatalogCache.set(path, cached);
        audio = cached.audio;
        subtitles = cached.subtitles;
        matches = cached.sidecars;
        fps = cached.frameRate;
      } else {
        const [catalog, found] = await Promise.all([
          invokeGetMediaTracks(path),
          findSubtitleSidecars(path).catch(() => [] as SubtitleSidecar[]),
        ]);
        if (generation !== loadGeneration) return;
        audio = catalog.audio;
        subtitles = catalog.subtitles;
        matches = found;
        fps = catalog.frameRate;
        cacheTrackCatalog(path, {
          audio,
          subtitles,
          sidecars: matches,
          frameRate: fps,
        });
      }

      audioTracks = audio;
      subtitleTracks = subtitles;
      sidecars = matches;
      frameRate = fps;
      const defaultAudioIndex =
        audioTracks.find((track) => track.isDefault)?.index ??
        audioTracks[0]?.index ??
        null;
      const languageAudioIndex =
        audioTracks.find((track) =>
          languageMatchesPreference(
            track.language,
            playbackPrefs.preferredAudioLanguage,
          ),
        )?.index ?? null;
      selectedAudioTrackIndex = defaultAudioIndex;
      originalAudioTrackIndex = defaultAudioIndex;
      loadingTracks = false;

      if (generation !== loadGeneration) return;
      const saved = await loadSubtitleState(path);
      if (generation !== loadGeneration) return;
      subtitleOffsetX = saved?.x ?? 0;
      subtitleOffsetY = saved?.y ?? 0;
      subtitleDelayMs = saved?.delayMs ?? 0;
      suppressPersist = true;

      const savedSubtitle = saved?.subtitleId;
      let restoredSubtitle = false;
      if (savedSubtitle === "off") {
        restoredSubtitle = true;
      } else if (savedSubtitle) {
        restoredSubtitle = await selectSubtitle(savedSubtitle, false);
      }

      if (!restoredSubtitle) {
        const preferredLanguage = playbackPrefs.preferredSubtitleLanguage;
        const preferredSubtitle =
          subtitleTracks.find(
            (track) =>
              track.supported &&
              !track.bitmap &&
              languageMatchesPreference(track.language, preferredLanguage),
          ) ??
          subtitleTracks.find(
            (track) =>
              track.supported &&
              languageMatchesPreference(track.language, preferredLanguage),
          ) ??
          subtitleTracks.find(
            (track) => track.isDefault && track.supported && !track.bitmap,
          ) ??
          subtitleTracks.find((track) => track.isDefault && track.supported);
        const mediaName = getFileName(path);
        const mediaStem = mediaName
          .slice(0, mediaName.lastIndexOf("."))
          .toLowerCase();
        const exactSidecar = sidecars.find((sidecar) => {
          const name = getFileName(sidecar.path);
          return (
            name.slice(0, name.lastIndexOf(".")).toLowerCase() === mediaStem
          );
        });
        const languageSidecar = preferredLanguage
          ? sidecars.find((sidecar) => {
              const name = getFileName(sidecar.path);
              const stem = name.slice(0, name.lastIndexOf(".")).toLowerCase();
              if (!stem.startsWith(mediaStem)) return false;
              const token = stem
                .slice(mediaStem.length)
                .replace(/^[._\-\s]+/, "");
              return languageTokenMatches(token, preferredLanguage);
            })
          : undefined;
        const preferredSidecar =
          languageSidecar ??
          exactSidecar ??
          (sidecars.length === 1 ? sidecars[0] : null);
        if (preferredSubtitle) {
          await selectSubtitle(`embedded:${preferredSubtitle.index}`, false);
        } else if (preferredSidecar) {
          await selectSubtitle(`sidecar:${preferredSidecar.path}`, false);
        }
      }

      subtitleDelayMs = saved?.delayMs ?? 0;
      const savedAudioIndex = saved?.audioTrackIndex;
      let restoreIndex: number | null = null;
      if (
        savedAudioIndex !== undefined &&
        audioTracks.some((track) => track.index === savedAudioIndex)
      ) {
        restoreIndex =
          savedAudioIndex === defaultAudioIndex ? null : savedAudioIndex;
      } else if (
        languageAudioIndex !== null &&
        languageAudioIndex !== defaultAudioIndex
      ) {
        restoreIndex = languageAudioIndex;
      }
      pendingAudioTrackRestore = restoreIndex;
      suppressPersist = false;
      if (restoreIndex !== null) {
        // Let the normal loadedmetadata handler run first when the element has
        // already loaded; otherwise it will pick up the pending restore.
        setTimeout(() => {
          if (pendingAudioTrackRestore === null || awaitingAudioSourceChange) {
            return;
          }
          const video = getVideoEl();
          if (video && video.readyState >= 1) {
            restorePlaybackAfterSourceLoad(video);
          }
        }, 0);
      }
    } catch {
      if (generation === loadGeneration) {
        trackError = locale.t("media.tracks.unavailable");
        loadingTracks = false;
      }
    }
  }

  function capturePlayback(): PlaybackSnapshot | null {
    const video = getVideoEl();
    if (!video) return null;
    return {
      time: Number.isFinite(video.currentTime) ? video.currentTime : 0,
      rate: video.playbackRate,
      volume: video.volume,
      muted: video.muted,
      loop: video.loop,
      playing: !video.paused,
    };
  }

  async function selectAudioTrack(index: number, notifyOnError = true) {
    if (
      index === selectedAudioTrackIndex ||
      loadingAudioTrack ||
      awaitingAudioSourceChange
    ) {
      return;
    }
    const track = audioTracks.find((item) => item.index === index);
    if (!track || !filePath) return;

    const generation = loadGeneration;
    loadingAudioTrack = true;
    trackError = "";
    let awaitingSource = false;
    try {
      const outputPath =
        index === originalAudioTrackIndex
          ? null
          : await invokePrepareAudioTrack(filePath, index);
      if (generation !== loadGeneration) {
        if (outputPath) releaseAudioVariant(outputPath);
        return;
      }

      // Keep the current source playing while FFmpeg prepares the replacement.
      pendingPlaybackRestore = capturePlayback();
      pendingAudioVariantPath = outputPath;
      pendingAudioTrackIndex = index;
      awaitingAudioSourceChange = true;
      awaitingSource = true;
      activeVideoSrc = outputPath
        ? `${convertFileSrc(outputPath)}?track=${++urlNonce}`
        : "";
      await new Promise<void>((resolve) => {
        resolveAudioSourceChange = resolve;
      });
    } catch (error) {
      if (generation === loadGeneration && notifyOnError) {
        showToast({
          message: locale.t("media.tracks.switchError", {
            error: String(error),
          }),
          color: "red",
        });
      }
    } finally {
      if (generation === loadGeneration && !awaitingSource) {
        loadingAudioTrack = false;
      }
    }
  }

  function cycleAudioTrack(direction = 1) {
    if (audioTracks.length === 0) return;
    const current = audioTracks.findIndex(
      (track) => track.index === selectedAudioTrackIndex,
    );
    const next =
      (current + direction + audioTracks.length) % audioTracks.length;
    void selectAudioTrack(audioTracks[next].index);
  }

  function cycleSubtitleTrack(direction = 1) {
    const ids = [
      "off",
      ...subtitleTracks
        .filter((track) => track.supported)
        .map((track) => `embedded:${track.index}`),
      ...sidecars.map((sidecar) => `sidecar:${sidecar.path}`),
    ];
    if (ids.length <= 1) return;
    const current = ids.indexOf(selectedSubtitleId);
    const next = (current + direction + ids.length) % ids.length;
    void selectSubtitle(ids[next]);
  }

  function restorePlaybackAfterSourceLoad(video: HTMLVideoElement | null) {
    if (!video) return;
    const snapshot = pendingPlaybackRestore;
    pendingPlaybackRestore = null;

    if (snapshot) {
      video.volume = snapshot.volume;
      video.muted = snapshot.muted;
      video.loop = snapshot.loop;
      video.playbackRate = snapshot.rate;
      if (Number.isFinite(video.duration)) {
        video.currentTime = Math.min(snapshot.time, video.duration);
      } else {
        video.currentTime = snapshot.time;
      }

      if (snapshot.playing) {
        video.play().catch(() => {});
      } else {
        video.pause();
      }
    }

    if (awaitingAudioSourceChange) {
      const previousPath = activeAudioVariantPath;
      activeAudioVariantPath = pendingAudioVariantPath;
      selectedAudioTrackIndex = pendingAudioTrackIndex;
      pendingAudioVariantPath = null;
      pendingAudioTrackIndex = null;
      awaitingAudioSourceChange = false;
      loadingAudioTrack = false;
      if (previousPath && previousPath !== activeAudioVariantPath) {
        releaseAudioVariant(previousPath);
      }
      finishAudioSourceChange();
      persistSubtitleState();
    }

    releaseRetiredAudioVariants();

    const restoreIndex = pendingAudioTrackRestore;
    pendingAudioTrackRestore = null;
    if (
      restoreIndex !== null &&
      restoreIndex !== selectedAudioTrackIndex &&
      audioTracks.some((track) => track.index === restoreIndex)
    ) {
      void selectAudioTrack(restoreIndex, false);
    }
  }

  function onVideoSourceError(): boolean {
    if (!awaitingAudioSourceChange) {
      releaseRetiredAudioVariants();
      return false;
    }
    if (pendingAudioVariantPath) releaseAudioVariant(pendingAudioVariantPath);
    pendingAudioVariantPath = null;
    pendingAudioTrackIndex = null;
    awaitingAudioSourceChange = false;
    loadingAudioTrack = false;
    activeVideoSrc = activeAudioVariantPath
      ? `${convertFileSrc(activeAudioVariantPath)}?track=${++urlNonce}`
      : "";
    loadingAudioTrack = false;
    showToast({
      message: locale.t("media.tracks.switchKeptPrevious"),
      color: "red",
    });
    finishAudioSourceChange();
    return true;
  }

  async function releaseAllAudioVariants() {
    finishAudioSourceChange();
    const paths = new Set(
      [
        activeAudioVariantPath,
        pendingAudioVariantPath,
        ...retiredAudioVariantPaths,
      ].filter((path): path is string => path !== null),
    );
    activeAudioVariantPath = null;
    pendingAudioVariantPath = null;
    retiredAudioVariantPaths = [];
    await Promise.all(
      [...paths].map((path) => invokeReleaseAudioTrack(path).catch(() => {})),
    );
  }

  async function selectSubtitle(
    id: string,
    notifyOnError = true,
  ): Promise<boolean> {
    if (id === "off") {
      subtitleGeneration++;
      releaseBitmapImages();
      selectedSubtitleId = "off";
      subtitleDocument = null;
      subtitleError = "";
      loadingSubtitle = false;
      persistSubtitleState();
      return true;
    }
    if (loadingSubtitle) return false;

    const generation = loadGeneration;
    const request = ++subtitleGeneration;
    loadingSubtitle = true;
    subtitleError = "";
    try {
      let document: SubtitleDocument;
      if (id.startsWith("embedded:")) {
        const index = Number(id.slice("embedded:".length));
        const track = subtitleTracks.find((item) => item.index === index);
        if (!track || !track.supported || !filePath) return false;
        document = await invokePrepareSubtitleTrack(filePath, index);
      } else if (id.startsWith("sidecar:")) {
        const path = id.slice("sidecar:".length);
        const sidecar = sidecars.find((item) => item.path === path);
        if (!sidecar) return false;
        document = await invokePrepareExternalSubtitle(path);
      } else {
        return false;
      }

      if (generation !== loadGeneration || request !== subtitleGeneration) {
        const current = new Set(bitmapImages);
        releaseBitmapPaths(
          document.images.filter((path) => !current.has(path)),
        );
        return false;
      }
      const nextImages = document.kind === "bitmap" ? [...document.images] : [];
      const keep = new Set(nextImages);
      const stale = bitmapImages.filter((path) => !keep.has(path));
      bitmapImages = nextImages;
      releaseBitmapPaths(stale);
      selectedSubtitleId = id;
      subtitleDocument = document;
      persistSubtitleState();
      return true;
    } catch (error) {
      if (generation === loadGeneration && request === subtitleGeneration) {
        subtitleError = String(error);
        if (notifyOnError) {
          showToast({
            message: locale.t("media.subtitles.loadError", {
              error: String(error),
            }),
            color: "red",
          });
        }
      }
      return false;
    } finally {
      if (generation === loadGeneration && request === subtitleGeneration) {
        loadingSubtitle = false;
      }
    }
  }

  async function loadExternalSubtitle(path: string) {
    if (!path) return;
    const name = path.slice(
      Math.max(path.lastIndexOf("\\"), path.lastIndexOf("/")) + 1,
    );
    const ext = name.slice(name.lastIndexOf(".") + 1).toLowerCase();
    const existing = sidecars.find(
      (item) => item.path.toLowerCase() === path.toLowerCase(),
    );
    if (!existing) {
      sidecars = [
        ...sidecars,
        { path, name, bitmap: ext === "sup" || ext === "idx" || ext === "sub" },
      ];
    }
    await selectSubtitle(`sidecar:${existing?.path ?? path}`);
  }

  function adjustSubtitleDelay(deltaMs: number) {
    subtitleDelayMs = Math.max(
      -10_000,
      Math.min(10_000, subtitleDelayMs + deltaMs),
    );
    persistSubtitleState();
  }

  function clampOffset(value: number): number {
    return Math.max(-50, Math.min(50, value));
  }

  function setSubtitleOffset(x: number, y: number) {
    subtitleOffsetX = clampOffset(x);
    subtitleOffsetY = clampOffset(y);
    persistSubtitleState();
  }

  function resetSubtitlePosition() {
    subtitleOffsetX = 0;
    subtitleOffsetY = 0;
    persistSubtitleState();
  }

  async function rescanSidecars() {
    if (!filePath || rescanningSidecars) return;
    const path = filePath;
    const generation = loadGeneration;
    rescanningSidecars = true;
    try {
      const matches = await findSubtitleSidecars(path).catch(
        () => [] as SubtitleSidecar[],
      );
      if (generation !== loadGeneration || path !== filePath) return;
      const byPath = new Map(
        sidecars.map((sidecar) => [sidecar.path, sidecar]),
      );
      for (const sidecar of matches) byPath.set(sidecar.path, sidecar);
      sidecars = [...byPath.values()];
    } finally {
      if (generation === loadGeneration) rescanningSidecars = false;
    }
  }

  function setSubtitlePreset(preset: SubtitlePreset) {
    if (preset === "custom") {
      subtitlePrefs.enableCustom();
      return;
    }
    subtitlePrefs.setPreset(preset);
  }

  function setSubtitleUseFileStyles(enabled: boolean) {
    subtitlePrefs.setUseFileStyles(enabled);
  }

  function setSubtitleCustomColor(index: number, color: string) {
    subtitlePrefs.setCustomColor(index, color);
  }

  function setSubtitleSize(size: SubtitleSize) {
    subtitlePrefs.setSize(size);
  }

  function setSubtitleFont(fontFamily: string) {
    subtitlePrefs.setFontFamily(fontFamily);
  }

  function setSubtitleColor(textColor: string) {
    subtitlePrefs.setTextColor(textColor);
  }

  function setSubtitleOutline(outline: SubtitleOutline) {
    subtitlePrefs.setOutline(outline);
  }

  function setSubtitleBackground(background: SubtitleBackground) {
    subtitlePrefs.setBackground(background);
  }

  function resetSubtitleStyle() {
    subtitlePrefs.resetCustomStyle();
  }

  return {
    get filePath() {
      return filePath;
    },
    get audioTracks() {
      return audioTracks;
    },
    get subtitleTracks() {
      return subtitleTracks;
    },
    get sidecars() {
      return sidecars;
    },
    get frameRate() {
      return frameRate;
    },
    get rescanningSidecars() {
      return rescanningSidecars;
    },
    get selectedAudioTrackIndex() {
      return selectedAudioTrackIndex;
    },
    get selectedSubtitleId() {
      return selectedSubtitleId;
    },
    get activeVideoSrc() {
      return activeVideoSrc;
    },
    get subtitleDocument() {
      return subtitleDocument;
    },
    get subtitleSourcePath() {
      return subtitleDocument?.kind === "text"
        ? (subtitleDocument.sourcePath ?? "")
        : "";
    },
    get subtitleOffsetX() {
      return subtitleOffsetX;
    },
    get subtitleOffsetY() {
      return subtitleOffsetY;
    },
    get subtitleDelayMs() {
      return subtitleDelayMs;
    },
    get subtitleStyle(): SubtitleStyleSettings {
      return subtitlePrefs.settings;
    },
    get subtitleCustomColors() {
      return subtitlePrefs.customColors;
    },
    get loadingTracks() {
      return loadingTracks;
    },
    get loadingAudioTrack() {
      return loadingAudioTrack;
    },
    get loadingSubtitle() {
      return loadingSubtitle;
    },
    get trackError() {
      return trackError;
    },
    get subtitleError() {
      return subtitleError;
    },
    loadFile,
    reset,
    selectAudioTrack,
    cycleAudioTrack,
    cycleSubtitleTrack,
    restorePlaybackAfterSourceLoad,
    onVideoSourceError,
    selectSubtitle,
    loadExternalSubtitle,
    adjustSubtitleDelay,
    setSubtitleOffset,
    resetSubtitlePosition,
    rescanSidecars,
    setSubtitlePreset,
    setSubtitleUseFileStyles,
    setSubtitleCustomColor,
    setSubtitleSize,
    setSubtitleFont,
    setSubtitleColor,
    setSubtitleOutline,
    setSubtitleBackground,
    resetSubtitleStyle,
    releaseAllAudioVariants,
  };
}

export type TrackSelectionStore = ReturnType<typeof createTrackSelection>;
