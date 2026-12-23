<script lang="ts">
  import { untrack } from "svelte";
  import { open, save } from "@tauri-apps/plugin-dialog";
  import { openUrl as openExternalUrl } from "@tauri-apps/plugin-opener";
  import {
    createPlaybackUI,
    formatTime,
  } from "$lib/features/media/playback.svelte";
  import { createClips } from "$lib/features/media/clips.svelte";
  import {
    createScrubbingActions,
    discScrubStore,
  } from "$lib/features/media/scrubbing.svelte";
  import {
    loopModeStore,
    shouldLoopNatively,
  } from "$lib/features/media/loopMode.svelte";
  import { playbackPrefs } from "$lib/features/media/playbackPrefs.svelte";
  import { sleepTimer } from "$lib/features/media/sleepTimer.svelte";
  import { backgroundAudio } from "$lib/features/media/backgroundAudio.svelte";
  import { keybindStore } from "$lib/features/keybinds/keybindStore.svelte";
  import { isTypingTarget } from "$lib/features/keybinds/keybindUtils";
  import { commandPalette } from "$lib/features/command-palette/palette.svelte";
  import {
    ANY_FILE_KINDS,
    DOCUMENT_KINDS,
    EDITABLE_KINDS,
    PDF_KINDS,
    TIMED_KINDS,
    VISUAL_KINDS,
    type FileKind,
    type PaletteCommand,
  } from "$lib/features/command-palette/paletteData";
  import { panic } from "$lib/features/panic/panic.svelte";
  import CommandPalette from "$lib/features/command-palette/CommandPalette.svelte";
  import QuickHideOverlay from "$lib/features/panic/QuickHideOverlay.svelte";
  import { systemPrefs } from "$lib/features/system/systemPrefs.svelte";
  import { invokeSetKeepAwake } from "$lib/features/system/api";
  import {
    createOnMediaEnded,
    createFrameStep,
  } from "$lib/features/media/playbackHelpers";
  import { timerStore } from "$lib/features/media/timer.svelte";
  import { createPlaybackBridge } from "$lib/features/media/playbackBridge";
  import { createMediaSession } from "$lib/features/media/mediaSession.svelte";
  import { audioTags } from "$lib/features/media/audioTags.svelte";
  import { trayPrefs } from "$lib/features/system/tray.svelte";
  import { createPlaybackPoller } from "$lib/features/media/playbackPoller.svelte";
  import {
    markerStore,
    createMarkerActions,
  } from "$lib/features/markers/markers.svelte";
  import { remapMarkersForCut } from "$lib/features/markers/timeline";
  import { createKeybindHandler } from "$lib/shared/keybinds";
  import {
    VOLUME_SEGMENTS,
    VOLUME_STEP,
    type LoopMode,
  } from "$lib/shared/constants";
  import type { AudioLoudnessInfo, MediaProperties } from "$lib/shared/types";
  import {
    saveLoopMode,
    saveVolume,
    loadAudioLayoutMode,
    loadPlaybackSpeed,
    savePlaybackSpeed,
    migrateFilePathStorage,
    migrateFolderPathStorage,
    loadResumePoint as lsLoadResumePoint,
    saveResumePoint as lsSaveResumePoint,
    deleteResumePoint as lsDeleteResumePoint,
  } from "$lib/services/storage";
  import { loadMediaProperties } from "$lib/features/media/ffmpeg";
  import { installSliderAnimations } from "$lib/services/sliderAnimation";
  import {
    invokeOpenDirectory,
    invokeCleanupTempFolder,
    invokeCopyFile,
    invokeGetAudioLoudness,
    invokeWriteFileAtomic,
    renderMarkupOnCanvas,
  } from "$lib/features/media/api";
  import { stringToBase64 } from "$lib/shared/base64";
  import {
    showFilenameTooltip,
    hideFilenameTooltip,
  } from "$lib/services/filenameTooltip";
  import { maskFileName, maskLabel } from "$lib/shared/privacy";
  import { library } from "$lib/features/library/library.svelte";
  import type { LibraryToolMode } from "$lib/features/library/libraryTools";
  import { showValue } from "$lib/services/clipboard";
  import { isDiscPath } from "$lib/shared/mediaKind";
  import {
    getParentFolder,
    getFileExt,
    clearFolderCache,
    replacePathPrefix,
    samePath,
  } from "$lib/services/files";
  import { viewer } from "$lib/features/viewer/viewer.svelte";
  import { editing } from "$lib/features/editing/editing.svelte";
  import { slideshow } from "$lib/features/media/slideshow.svelte";
  import { queue } from "$lib/features/media/queue.svelte";
  import { markup } from "$lib/features/markup/markup.svelte";

  import { showToast } from "$lib/components/toast.svelte";
  import { locale } from "$lib/features/i18n/locale.svelte";
  import { createTrackSelection } from "$lib/features/media/tracks.svelte";
  import Shell from "$lib/components/Shell.svelte";
  import NowPlayingPill from "$lib/components/NowPlayingPill.svelte";
  import { createContextActionFns } from "$lib/features/actions/contextActionWrappers";
  import { createPropertiesActions } from "$lib/features/actions/propertiesActions";
  import { contextMenuStore } from "$lib/features/menus/contextMenu.svelte";
  import { createGlobalMouseHandler } from "$lib/features/actions/globalMouseHandler";
  import ApplyEditDialog from "$lib/features/dialogs/ApplyEditDialog.svelte";
  import SubtitleSearchConfirmDialog from "$lib/features/dialogs/SubtitleSearchConfirmDialog.svelte";
  import TransparencyConfirmDialog from "$lib/features/dialogs/TransparencyConfirmDialog.svelte";
  import NetworkDialog from "$lib/features/network/NetworkDialog.svelte";
  import type { OpticalDisc, OpticalEntry } from "$lib/features/media/discApi";
  import { stopAllNetworkStreams } from "$lib/features/network/api";
  import { setupInit } from "$lib/services/init";
  import { createPdf } from "$lib/features/viewer/pdf.svelte";
  import { createPdfActions } from "$lib/features/viewer/pdfActions";
  import { createComic } from "$lib/features/viewer/comic.svelte";
  import { corruption } from "$lib/features/media/corruption.svelte";
  import { sort } from "$lib/features/navigation/sort.svelte";
  import {
    minimizeWindow,
    maximizeWindow,
    closeWindow,
    toggleWindowVisibility,
  } from "$lib/features/menus/windowControls";
  import { globalShortcuts } from "$lib/features/keybinds/globalShortcuts.svelte";
  import { createFileOpenActions } from "$lib/features/file-actions/fileOpen";
  import { createNavigation } from "$lib/features/file-actions/navigation.svelte";
  import { createPanDrag } from "$lib/features/viewer/panDrag";
  import { createViewerEffects } from "$lib/features/viewer/viewerEffects.svelte";
  import { createViewerStyle } from "$lib/features/viewer/viewerStyle.svelte";
  import ViewerArea from "$lib/features/viewer/ViewerArea.svelte";
  import { pip, type PipMedia } from "$lib/features/viewer/pip.svelte";
  import {
    createDeleteActions,
    performMultiDelete,
    deleteStore,
  } from "$lib/features/file-actions/deleteFile.svelte";
  import {
    menuStore,
    createMenuActions,
    createMenuBindings,
    areDialogsOpen,
  } from "$lib/features/menus/menuVisibility.svelte";
  import {
    editDialogStore,
    createEditActions,
  } from "$lib/features/editing/editActions.svelte";
  import { eqStore } from "$lib/features/equalizer/equalizer-store.svelte";
  import { eqEngine } from "$lib/features/equalizer/equalizer-engine";
  import { audioOutput } from "$lib/features/media/audioOutput.svelte";
  import { accessibility } from "$lib/features/menus/accessibility.svelte";
  import {
    playAudioCue,
    setAudioCueSink,
  } from "$lib/features/accessibility/audioCues";
  import { resetAccessibilitySettings } from "$lib/features/accessibility/accessibilityTransfer";
  import { effectsStore } from "$lib/features/effects/effects-store.svelte";
  import { fxEngine } from "$lib/features/effects/effects-engine";
  import {
    migrateFilePath as dbMigrateFilePath,
    migrateFolderPaths as dbMigrateFolderPaths,
    loadResumePoint as dbLoadResumePoint,
    saveResumePoint as dbSaveResumePoint,
    deleteResumePoint as dbDeleteResumePoint,
    writeTimestamps,
    writeClipBoundaries,
    deleteCutMarkers,
  } from "$lib/services/database";
  import {
    buildTimelineProps,
    buildAudioMarkerProps,
    buildPlaybackProps,
  } from "$lib/shared/pageProps";

  const t = locale.t;

  const panicKeyLabel = $derived(keybindStore.label("panic"));
  const panicHint = $derived(
    panicKeyLabel
      ? t("shell.panic.hint", { key: panicKeyLabel })
      : t("shell.panic.hintUnbound"),
  );

  // Prime the audio graph with the saved endpoint and delay before the first
  // media element creates the AudioContext.
  eqEngine.setAudioDelay(playbackPrefs.audioDelayMs / 1000);
  void eqEngine.setSinkId(audioOutput.effectiveDeviceId).catch(() => {});

  let filePath = $state("");
  let fileSrc = $state("");
  let fileName = $state(t("shell.noFileOpen"));

  // Keep the empty-state filename in the current language when no file is open.
  $effect(() => {
    if (!filePath && !isRemote) fileName = t("shell.noFileOpen");
  });
  // Delegated click animation for native and custom sliders.
  $effect(() => installSliderAnimations());
  let isVideo = $state(false);
  let isAudio = $state(false);
  let isPdf = $state(false);
  let isComic = $state(false);
  let isRemote = $state(false);
  let cdColor = $state("var(--green)");
  let cdColorIndex = $state(0);
  let showCdColorPicker = $state(false);
  let coverArtSrc = $state("");
  let fileList: string[] = $state([]);
  let currentIndex = $state(0);
  let fileSize = $state("");
  let fileSizeBytes = $state(0);
  let fileDimensions = $state("");
  let fileCreated = $state("");
  let fileModified = $state("");
  let fileInfoLoading = $state(false);
  let isLoadingFile = $state(false);
  let loadingFadingOut = $state(false);
  let videoEl = $state<HTMLVideoElement | null>(null);
  let audioEl = $state<HTMLAudioElement | null>(null);
  let cropContainerEl = $state<HTMLElement | null>(null);
  let imageEl = $state<HTMLImageElement | null>(null);
  let viewerEl = $state<HTMLElement | null>(null);
  let pdfContainerEl = $state<HTMLElement | null>(null);
  let pdfRightClickedCanvas = $state<HTMLCanvasElement | null>(null);
  let playing = $state(false);
  let muted = $state(false);
  let progress = $state(0);
  let rawCurrentSecs = $state(0);
  let rawDurationSecs = $state(0);
  let imageNaturalWidth = $state(0);
  let imageNaturalHeight = $state(0);
  let videoNaturalWidth = $state(0);
  let videoNaturalHeight = $state(0);
  let volume = $state(1);
  let hoverZone = $state("none");
  let dragDropActive = $state(false);
  let dragStart = $state({ x: 0, y: 0, tx: 0, ty: 0 });
  let lastLeftClickTime = 0;
  let isScrubbing = $state(false);
  let propertiesOpen = $state(false);
  let libraryPropertiesOpen = $state(false);
  let libraryPropertiesMode = $state<LibraryToolMode>("properties");
  let shareOpen = $state(false);
  let jumpToTimeOpen = $state(false);
  let jumpToTimeRequest = $state(0);
  let audioLayoutMode: "retro" | "modern" = $state(loadAudioLayoutMode());
  let cassetteFilenameOverflow = $state(false);
  let cassetteInfoRowEl = $state<HTMLElement | null>(null);
  let lastPrevClickTime = $state(0);
  let volumeTrackEl: HTMLDivElement | null = $state(null);
  let speedTrackEl: HTMLDivElement | null = $state(null);
  let bgAudioEl: HTMLAudioElement | null = $state(null);
  let thumbnailBarVisible = $state(false);
  let fsPillEl: HTMLButtonElement | null = $state(null);
  let volumeSliderMode = $state(false);
  let speedSliderMode = $state(false);
  let mediaProps = $state<MediaProperties | null>(null);
  let mediaPropsLoading = $state(false);

  $effect(() => {
    if (!isVideo && jumpToTimeOpen) jumpToTimeOpen = false;
  });

  const menuActions = createMenuActions({
    closeContextMenu,
    getFilePath: () => filePath,
    setEditingFilePath: (path) => editing.setFilePath(path),
  });
  const {
    openEditMenu,
    closeEditMenu,
    openMarkupMenu,
    closeMarkupMenu,
    openEffectsMenu,
    closeEffectsMenu,
    openEqualizerMenu,
    closeEqualizerMenu,
    toggleQueueMenu,
    closeQueueMenu,
    toggleSleepTimerMenu,
    closeSleepTimerMenu,
  } = menuActions;
  const menuBindings = createMenuBindings();
  const runLoadMediaProperties = () =>
    loadMediaProperties({
      filePath,
      setMediaProps: (v) => (mediaProps = v),
      setMediaPropsLoading: (v) => (mediaPropsLoading = v),
    });

  const style = createViewerStyle();
  const pdf = createPdf();
  const comic = createComic();
  const isGifVideo = $derived(isVideo && getFileExt(filePath) === "gif");
  const paletteFileKind = $derived<FileKind>(
    !filePath
      ? "none"
      : isPdf
        ? "pdf"
        : isComic
          ? "comic"
          : isAudio
            ? "audio"
            : isVideo
              ? "video"
              : "image",
  );
  const trackSelection = createTrackSelection(() => videoEl);
  const subtitleBurnPath = $derived(
    isVideo && !isRemote ? trackSelection.subtitleSourcePath : "",
  );
  let previousTrackPath = "";

  let trackLoadTimer: ReturnType<typeof setTimeout> | null = null;

  $effect(() => {
    const path = isVideo && !isGifVideo && !isRemote ? filePath : "";
    if (path === previousTrackPath) return;
    previousTrackPath = path;
    menuStore.audioTrackMenuOpen = false;
    menuStore.subtitleMenuOpen = false;
    if (trackLoadTimer !== null) {
      clearTimeout(trackLoadTimer);
      trackLoadTimer = null;
    }
    if (path) {
      // Defer ffprobe track inspection slightly so rapid video skipping spawns
      // zero ffprobe processes for intermediate files.
      trackLoadTimer = setTimeout(() => {
        trackLoadTimer = null;
        if (previousTrackPath === path) void trackSelection.loadFile(path);
      }, 150);
    } else {
      trackSelection.reset();
    }
  });

  let subtitleSearchConfirmOpen = $state(false);
  let subtitleSearchName = $state("");

  function searchSubtitlesOnline() {
    if (!isVideo || !filePath || isRemote) return;
    subtitleSearchName = fileName.replace(/\.[^.]+$/, "");
    subtitleSearchConfirmOpen = true;
  }

  async function openSubtitleSearch() {
    subtitleSearchConfirmOpen = false;
    const query = encodeURIComponent(subtitleSearchName);
    try {
      await openExternalUrl(
        `https://www.opensubtitles.com/en/search?q=${query}`,
      );
    } catch (error) {
      console.error("Failed to open the subtitle search:", error);
      showToast({
        message: t("media.subtitles.searchOnlineFailed"),
        color: "red",
      });
    }
  }

  async function pickSubtitleFile() {
    try {
      const path = await open({
        multiple: false,
        filters: [
          {
            name: t("shell.subtitles.filter"),
            extensions: ["srt", "vtt", "ass", "ssa", "sup", "idx", "sub"],
          },
        ],
      });
      if (typeof path === "string")
        await trackSelection.loadExternalSubtitle(path);
    } catch (error) {
      showToast({
        message: t("shell.subtitles.openFailed", {
          error: String(error),
        }),
        color: "red",
      });
    }
  }

  const clips = createClips({
    getFilePath: () => filePath,
    getRawDurationSecs: () => rawDurationSecs,
    getIsVideo: () => isVideo,
    getVideoEl: () => videoEl,
    getAudioEl: () => audioEl,
    getFileParentFolder: () => getParentFolder(filePath),
  });
  const durationDisplay = $derived(formatTime(rawDurationSecs));
  const anyMenuOpen = $derived(
    areDialogsOpen({
      contextMenuStore,
      menuStore,
      markerStore,
      deleteStore,
      propertiesOpen,
      libraryPropertiesOpen,
      shareOpen,
      clips,
      editDialogStore,
      sort,
    }),
  );

  const viewerFx = createViewerEffects({
    getVideoEl: () => videoEl,
    getViewerEl: () => viewerEl,
    getFileSrc: () => fileSrc,
    getIsVideo: () => isVideo,
    getIsPdf: () => isPdf,
    getImageNaturalWidth: () => imageNaturalWidth,
    getImageNaturalHeight: () => imageNaturalHeight,
    getPdfPageDimensions: () =>
      pdf.state.pages.map((page) => ({
        width: page.width,
        height: page.height,
      })),
    getPdfAutoFit: () => pdf.state.autoFit,
    setPdfScale: pdf.setScale,
    fitPdfToScreen: (width, height) => pdf.fitToScreen(width, height),
    getThumbnailBarVisible: () => thumbnailBarVisible,
    getIsFullscreen: () => viewer.state.isFullscreen,
    getPipActive: () => pip.state.active,
    getPipPhase: () => pip.state.phase,
  });
  $effect(viewerFx.setVideoElEffect);
  $effect(viewerFx.resizeObserverEffect);
  $effect(viewerFx.refitOnChangeEffect);
  $effect(() => {
    const poller = createPlaybackPoller({
      getIsVideo: () => isVideo,
      getIsAudio: () => isAudio,
      getVideoEl: () => videoEl,
      getAudioEl: () => audioEl,
      getIsScrubbing: () => isScrubbing,
      setRawCurrentSecs: (v) => (rawCurrentSecs = v),
      setProgress: (v) => (progress = v),
      setPlaying: (v) => (playing = v),
    });
    try {
      return poller();
    } catch (e) {
      console.error("Playback poller effect failed:", e);
    }
  });
  const {
    getViewerContentSize,
    resetZoom,
    handleToggleZoomLock,
    handleViewerScroll,
    toggleFullscreen,
  } = viewerFx;

  const pipAvailable = $derived(
    !!fileSrc &&
      !editing.cropMode &&
      !markup.drawActive &&
      !markup.highlightActive &&
      !markup.textActive &&
      !markup.selectActive &&
      !markup.removeActive,
  );

  let pipZoomSnapshot: {
    zoomLevel: number;
    baseZoomLevel: number;
    translateX: number;
    translateY: number;
    zoomLocked: boolean;
  } | null = null;

  function pipMediaSnapshot(): PipMedia {
    let kind: PipMedia["kind"] = "image";
    let width = imageNaturalWidth;
    let height = imageNaturalHeight;
    if (isVideo) {
      kind = "video";
      width = videoNaturalWidth;
      height = videoNaturalHeight;
    } else if (isAudio) {
      kind = "audio";
      width = 0;
      height = 0;
    } else if (isPdf) {
      kind = "pdf";
      const page = pdf.state.pages[0];
      width = page?.width ?? 0;
      height = page?.height ?? 0;
    }
    return {
      kind,
      width,
      height,
      rotation: editing.snapshot.rotation,
    };
  }

  function captureViewerZoomForPip() {
    pipZoomSnapshot = {
      zoomLevel: viewer.state.zoomLevel,
      baseZoomLevel: viewer.state.baseZoomLevel,
      translateX: viewer.state.translateX,
      translateY: viewer.state.translateY,
      zoomLocked: viewer.state.zoomLocked,
    };
    viewer.state.zoomLocked = false;
    viewer.state.zoomLevel = viewer.state.baseZoomLevel;
    viewer.state.translateX = 0;
    viewer.state.translateY = 0;
  }

  function restoreViewerZoomAfterPip() {
    if (!pipZoomSnapshot) return;
    const saved = pipZoomSnapshot;
    pipZoomSnapshot = null;
    viewer.state.zoomLocked = saved.zoomLocked;
    viewer.state.zoomLevel = saved.zoomLevel;
    viewer.state.baseZoomLevel = saved.baseZoomLevel;
    viewer.state.translateX = saved.translateX;
    viewer.state.translateY = saved.translateY;
  }

  let pipToggleInFlight = false;

  async function handleTogglePip() {
    if (pipToggleInFlight || pip.busy) return;
    pipToggleInFlight = true;
    try {
      if (pip.state.active) {
        await pip.exit();
        return;
      }
      if (!pipAvailable) return;
      // Menus are anchored to the full window; close them before the window
      // collapses into PiP.
      contextMenuStore.close();
      menuStore.closeAll();
      menuStore.loopMenuOpen = false;
      menuStore.audioTrackMenuOpen = false;
      menuStore.subtitleMenuOpen = false;
      if (viewer.state.isFullscreen) toggleFullscreen();
      const entered = await pip.enter(
        pipMediaSnapshot(),
        captureViewerZoomForPip,
      );
      if (!entered && !pip.state.active) {
        restoreViewerZoomAfterPip();
        showToast({ message: t("shell.pip.failed"), color: "red" });
      } else if (entered && !filePath) {
        await pip.exit();
      }
    } finally {
      pipToggleInFlight = false;
    }
  }

  function handleToggleFullscreen() {
    if (pip.state.active) {
      void pip
        .exit()
        .then(() => {
          if (!pip.state.active) toggleFullscreen();
        })
        .catch(() => {});
      return;
    }
    toggleFullscreen();
  }

  $effect(() => {
    // Do not carry a previous video's aspect into a new file.
    filePath;
    untrack(() => {
      videoNaturalWidth = 0;
      videoNaturalHeight = 0;
    });
  });

  $effect(() => {
    if (!pip.state.active) {
      restoreViewerZoomAfterPip();
      return;
    }
    const media = pipMediaSnapshot();
    void pip.fitTo(media);
  });

  $effect(() => {
    // Navigation briefly clears fileSrc while audio/video elements are torn
    // down. Only close PiP when there is genuinely no file open.
    if (pip.state.active && !filePath) void pip.exit();
  });

  $effect(() => {
    if (pip.state.active && anyMenuOpen) void pip.exit();
  });

  $effect(() => {
    if (
      pip.state.active &&
      (editing.cropMode ||
        markup.drawActive ||
        markup.highlightActive ||
        markup.textActive ||
        markup.selectActive ||
        markup.removeActive)
    ) {
      void pip.exit();
    }
  });

  const getMediaEl = () => (isVideo ? videoEl : isAudio ? audioEl : null);

  function hasPlayback() {
    return playing || backgroundAudio.playing;
  }

  function pausePlayback() {
    getMediaEl()?.pause();
    backgroundAudio.pause();
  }
  const playbackUI = createPlaybackUI(
    getMediaEl,
    () => volume,
    (v) => {
      volume = v;
      saveVolume(v);
    },
    (speed) => {
      savePlaybackSpeed(speed);
    },
    loadPlaybackSpeed(),
  );
  effectsStore.setPlaybackSpeedFn((speed) =>
    playbackUI.setPlaybackSpeed(speed),
  );
  effectsStore.setBackgroundPlaybackSpeedFn((speed) =>
    playbackUI.setPlaybackRateDirect(speed),
  );
  const scrubbing = createScrubbingActions({
    getIsVideo: () => isVideo,
    getAudioEl: () => audioEl,
    getVideoEl: () => videoEl,
    setRawCurrentSecs: (v) => (rawCurrentSecs = v),
    setProgress: (v) => (progress = v),
    setIsScrubbing: (v) => (isScrubbing = v),
  });
  const { startScrubbing, startDiscScrubbing } = scrubbing;
  const playbackBridge = createPlaybackBridge({
    getMediaEl,
    getPlaying: () => playing,
    setPlaying: (v) => (playing = v),
    getMuted: () => muted,
    setMuted: (v) => (muted = v),
    setVolume: (v) => (volume = v),
    getVolumeSliderMode: () => volumeSliderMode,
    setVolumeSliderMode: (v) => (volumeSliderMode = v),
    getSpeedSliderMode: () => speedSliderMode,
    setSpeedSliderMode: (v) => (speedSliderMode = v),
    playbackUI,
  });
  const {
    togglePlay,
    toggleMute,
    setVolume,
    toggleVolumeSliderMode,
    toggleSpeedSliderMode,
  } = playbackBridge;
  function setLoopMode(mode: LoopMode) {
    loopModeStore.setLoopMode(
      mode,
      () => videoEl,
      () => audioEl,
    );
  }
  function toggleTimer() {
    timerStore.toggleTimer();
  }
  function currentTimeDisplay(): string {
    return timerStore.currentTimeDisplay(
      () => rawCurrentSecs,
      () => rawDurationSecs,
    );
  }
  const audioBitrateDisplay = $derived(
    timerStore.audioBitrateDisplay(
      () => fileSizeBytes,
      () => rawDurationSecs,
      () => isAudio,
    ),
  );
  const timerTooltip = $derived(timerStore.timerTooltip());
  const markerActions = createMarkerActions({
    getFilePath: () => filePath,
    getRawDurationSecs: () => rawDurationSecs,
    getLoopMode: () => loopModeStore.loopMode,
    getMediaEl: () => (isVideo ? videoEl : isAudio ? audioEl : null),
    formatTime,
    clips,
    onClipMenuReopen: () => clips.bumpMenuResetKey(),
    setRawCurrentSecs: (v: number) => (rawCurrentSecs = v),
    setProgress: (v: number) => (progress = v),
  });
  const {
    addTimestamp,
    addTimestampAndEdit,
    removeTimestamp,
    clearAllTimestamps,
    getTimestampPct,
    clearABLoop,
    addLoopStart,
    addLoopEnd,
    clearLoopMarkers,
    startLoopMarkerDrag,
    startTimestampDrag,
    startClipMarkerDrag,
    seekToTimestamp,
    previousChapter,
    nextChapter,
    removeResumePoint,
    seekToResumePoint,
    showResumeTooltip,
    hideResumeTooltip,
    showTimestampTooltip,
    showLoopMarkerTooltip,
    showClipBoundaryTooltip,
    showCutMarkerTooltip,
    removeCutMarker,
    startCutMarkerDrag,
    hideTsTooltip,
    openTimestampEditor,
    openSegmentEditor,
    closeTimestampEditor,
    getActiveEditorTimestamp,
    getActiveEditorSegment,
    getEditorTitle,
    updateEditorTitle,
    onEditorScissor,
    onEditorDeleteTimestamp,
    onEditorDeleteSegment,
    getTitleEditorWidthCh,
    removeClipBoundary,
    getDropOffset,
  } = markerActions;

  const previewAspectRatio = $derived.by(() => {
    // fileDimensions is formatted like "1920 × 1080" (multiplication sign).
    const match = /^(\d+)\s*[x×*]\s*(\d+)$/i.exec(fileDimensions.trim());
    if (!match) return 16 / 9;
    const width = Number(match[1]);
    const height = Number(match[2]);
    return width > 0 && height > 0 ? width / height : 16 / 9;
  });

  const timelineProps = $derived(
    buildTimelineProps({
      progress,
      currentTimeSecs: rawCurrentSecs,
      isGifVideo,
      previewPath:
        isVideo && !isGifVideo && !isDiscPath(filePath) ? filePath : "",
      previewAspectRatio,
      clipPairs: clips.clipPairs,
      clipBoundaries: clips.clipBoundaries,
      cutMarkers: clips.cutMarkers,
      timestamps: markerStore.timestamps,
      chapters: markerStore.chapters,
      abLoopRegion: markerStore.abLoopRegion,
      loopStart: markerStore.loopStart,
      loopEnd: markerStore.loopEnd,
      resumePoint: markerStore.resumePoint,
      durationSecs: rawDurationSecs,
      clipMarkerJustDragged: clips.clipMarkerJustDragged,
      tsEditMenuVisible: markerStore.tsEditMenu.visible,
      startScrubbing,
      getTimestampPct,
      startClipMarkerDrag,
      removeClipBoundary,
      showClipBoundaryTooltip,
      hideTsTooltip,
      seekToTimestamp,
      openSegmentEditor,
      startTimestampDrag,
      timestampDragJustEnded: markerStore.timestampDragJustEnded,
      removeTimestamp,
      showTimestampTooltip,
      openTimestampEditor,
      showResumeTooltip,
      hideResumeTooltip,
      seekToResumePoint,
      removeResumePoint,
      clearABLoop,
      formatTime,
      startLoopMarkerDrag,
      loopMarkerJustDragged: markerStore.loopMarkerJustDragged,
      showLoopMarkerTooltip,
      startCutMarkerDrag,
      cutMarkerJustDragged: clips.cutMarkerJustDragged,
      showCutMarkerTooltip,
      removeCutMarker,
    }),
  );
  const audioMarkerProps = $derived(
    buildAudioMarkerProps({
      clipPairs: clips.clipPairs,
      cutMarkers: clips.cutMarkers,
      abLoopRegion: markerStore.abLoopRegion,
      clipMarkerJustDragged: clips.clipMarkerJustDragged,
      timestampDragJustEnded: markerStore.timestampDragJustEnded,
      loopMarkerJustDragged: markerStore.loopMarkerJustDragged,
      getTimestampPct,
      startClipMarkerDrag,
      removeClipBoundary,
      showClipBoundaryTooltip,
      hideTsTooltip,
      seekToTimestamp,
      openSegmentEditor,
      startTimestampDrag,
      removeTimestamp,
      showTimestampTooltip,
      openTimestampEditor,
      showResumeTooltip,
      hideResumeTooltip,
      seekToResumePoint,
      removeResumePoint,
      clearABLoop,
      formatTime,
      startLoopMarkerDrag,
      showLoopMarkerTooltip,
      startCutMarkerDrag,
      cutMarkerJustDragged: clips.cutMarkerJustDragged,
      showCutMarkerTooltip,
      removeCutMarker,
    }),
  );
  const playbackProps = $derived(
    buildPlaybackProps({
      isGifVideo,
      isAudio,
      playing,
      looping: loopModeStore.loopMode,
      muted,
      volume,
      volumeHovered: playbackUI.volumeHovered,
      volumeSegments: VOLUME_SEGMENTS,
      togglePlay,
      setLoopMode,
      toggleMute,
      showVolumeOverlay: playbackUI.showVolumeOverlay,
      handleVolumeAreaLeave: playbackUI.handleVolumeAreaLeave,
      handleVolumeScroll: playbackUI.handleVolumeScroll,
      startVolumeDrag: playbackUI.startVolumeDrag,
      handleVolumeDiamondHover: playbackUI.handleVolumeDiamondHover,
      setVolume,
      playbackSpeed: playbackUI.playbackSpeed,
      speedHovered: playbackUI.speedHovered,
      setPlaybackSpeed: playbackUI.setPlaybackSpeed,
      showSpeedOverlay: playbackUI.showSpeedOverlay,
      handleSpeedAreaLeave: playbackUI.handleSpeedAreaLeave,
      handleSpeedScroll: playbackUI.handleSpeedScroll,
      handleSpeedDiamondHover: playbackUI.handleSpeedDiamondHover,
      startSpeedDrag: playbackUI.startSpeedDrag,
      addTimestamp,
      addTimestampAndEdit,
      addClipStart: (offset = 0) =>
        clips.addClipBoundaryFromMedia("start", offset),
      addClipEnd: (offset = 0) => clips.addClipBoundaryFromMedia("end", offset),
      addCutStart: (offset = 0) =>
        clips.addCutBoundaryFromMedia("start", offset),
      addCutEnd: (offset = 0) => clips.addCutBoundaryFromMedia("end", offset),
      addLoopStart,
      addLoopEnd,
      getDropOffset,
      canCut: !isRemote,
      durationSecs: rawDurationSecs,
      seekToTime: seekToTimestamp,
      jumpOpen: jumpToTimeOpen,
      jumpRequest: jumpToTimeRequest,
      fullscreenActive: viewer.state.isFullscreen,
      onJumpClose: () => (jumpToTimeOpen = false),
      toggleTimer,
      currentTimeDisplay,
      durationDisplay,
      timerTooltip,
      toggleFullscreen,
      onTsMenuChange: (v: boolean) => (menuStore.tsMenuOpen = v),
      tracks: trackSelection,
      onLoadSubtitle: pickSubtitleFile,
      onSearchOnline: searchSubtitlesOnline,
      volumeSliderMode: playbackUI.volumeSliderMode || volumeSliderMode,
      speedSliderMode: playbackUI.speedSliderMode || speedSliderMode,
      volumeSliderValue: playbackUI.volumeSliderValue,
      speedSliderValue: playbackUI.speedSliderValue,
      toggleVolumeSliderMode,
      toggleSpeedSliderMode,
      startVolumeSliderDrag: playbackUI.startVolumeSliderDrag,
      startSpeedSliderDrag: playbackUI.startSpeedSliderDrag,
      handleVolumeSliderChange: playbackUI.handleVolumeSliderChange,
      handleSpeedSliderChange: playbackUI.handleSpeedSliderChange,
      showVolumeSliderTooltip: playbackUI.showVolumeSliderTooltip,
      hideVolumeSliderTooltip: playbackUI.hideVolumeSliderTooltip,
      showSpeedSliderTooltip: playbackUI.showSpeedSliderTooltip,
      hideSpeedSliderTooltip: playbackUI.hideSpeedSliderTooltip,
      volumeDragging: playbackUI.volumeDragging,
      speedDragging: playbackUI.speedDragging,
    }),
  );

  let cutPreviewRaf: number | null = null;
  function stopCutPreview() {
    if (cutPreviewRaf !== null) {
      cancelAnimationFrame(cutPreviewRaf);
      cutPreviewRaf = null;
    }
  }
  $effect(() => stopCutPreview);

  function previewCut() {
    const el = isVideo ? videoEl : isAudio ? audioEl : null;
    const region = clips.cutRegion;
    if (!el || !region) return;
    stopCutPreview();
    const duration = Number.isFinite(el.duration) ? el.duration : region.end;
    const end = Math.min(region.end, duration);
    try {
      el.currentTime = Math.max(0, region.start);
    } catch {
      return;
    }
    void el.play().catch(() => {});
    const tick = () => {
      if (el.paused || el.ended) {
        stopCutPreview();
        return;
      }
      if (el.currentTime >= end - 0.015) {
        el.pause();
        stopCutPreview();
        return;
      }
      cutPreviewRaf = requestAnimationFrame(tick);
    };
    cutPreviewRaf = requestAnimationFrame(tick);
  }

  async function handleCut() {
    stopCutPreview();
    const sourcePath = filePath;
    if (
      !sourcePath ||
      isRemote ||
      clips.cutJobRunning ||
      clips.clipJobRunning ||
      !clips.cutRegion
    )
      return;
    const sourceTimestamps = [...markerStore.timestamps];
    const sourceBoundaries = [...clips.clipBoundaries];
    clips.loadPrefs();

    const mediaEl = isVideo ? videoEl : isAudio ? audioEl : null;
    const restoreTime = mediaEl?.currentTime ?? 0;
    const restorePlaying = !!mediaEl && !mediaEl.paused;
    if (clips.cutReplaceOriginal) {
      mediaEl?.pause();
      if (mediaEl) {
        try {
          mediaEl.currentTime = 0;
        } catch {
          // A stale source can reject a seek; the reload below replaces it.
        }
      }
      rawCurrentSecs = 0;
      progress = 0;
    }

    const outcome = await clips.triggerCut();
    if (!outcome) {
      if (filePath === sourcePath && clips.cutReplaceOriginal && mediaEl) {
        try {
          mediaEl.currentTime = restoreTime;
        } catch {
          // Ignore a restore seek on a stale source.
        }
        if (restorePlaying) void mediaEl.play().catch(() => {});
        rawCurrentSecs = restoreTime;
        progress =
          rawDurationSecs > 0 ? (restoreTime / rawDurationSecs) * 100 : 0;
      }
      return;
    }
    const { result, start, end } = outcome;
    const target = result.replaced ? sourcePath : result.output_path;
    const remapped = remapMarkersForCut(
      sourceTimestamps,
      sourceBoundaries,
      start,
      end,
    );

    await writeTimestamps(target, remapped.timestamps);
    await writeClipBoundaries(target, remapped.boundaries);
    await deleteCutMarkers(target);

    if (result.replaced) {
      void dbDeleteResumePoint(sourcePath);
      lsDeleteResumePoint(sourcePath);
    }

    // The user may have navigated away while FFmpeg was running. Metadata is
    // written for the cut target, but never touch the now-current file.
    if (filePath !== sourcePath) return;
    clips.clearCutMarkers();

    if (result.replaced) {
      clearLoopMarkers();
      markerStore.resumePoint = null;
      await loadFile(sourcePath, true);
      if (filePath === sourcePath && isVideo && !isGifVideo && !isRemote) {
        void trackSelection.loadFile(sourcePath);
      }
      showToast({ message: t("media.cut.replaced"), color: "green" });
    } else {
      showToast({ message: t("media.cut.saved"), color: "green" });
      await invokeOpenDirectory(getParentFolder(target)).catch(() => {
        // revealing the output is best-effort
      });
    }
  }

  const { startPan, startDrag, cancelPendingPlay } = createPanDrag({
    getIsVideo: () => isVideo,
    getPipActive: () => pip.state.active,
    exitPip: () => void pip.exit(),
    toggleFullscreen,
    togglePlay,
  });

  const navigation = createNavigation({
    setFilePath: (v) => (filePath = v),
    setFileSrc: (v) => (fileSrc = v),
    setFileName: (v) => (fileName = v),
    setIsVideo: (v) => (isVideo = v),
    setIsAudio: (v) => (isAudio = v),
    setIsPdf: (v) => (isPdf = v),
    setIsComic: (v) => (isComic = v),
    setIsRemote: (v) => (isRemote = v),
    setFileList: (v) => (fileList = v),
    setCurrentIndex: (v) => (currentIndex = v),
    setFileSize: (v) => (fileSize = v),
    setFileSizeBytes: (v) => (fileSizeBytes = v),
    setFileDimensions: (v) => (fileDimensions = v),
    setFileCreated: (v) => (fileCreated = v),
    setFileModified: (v) => (fileModified = v),
    setFileInfoLoading: (v) => (fileInfoLoading = v),
    setIsLoadingFile: (v) => (isLoadingFile = v),
    setLoadingFadingOut: (v) => (loadingFadingOut = v),
    setImageNaturalWidth: (v) => (imageNaturalWidth = v),
    setImageNaturalHeight: (v) => (imageNaturalHeight = v),
    setRawCurrentSecs: (v) => (rawCurrentSecs = v),
    setRawDurationSecs: (v) => (rawDurationSecs = v),
    setProgress: (v) => (progress = v),
    setPlaying: (v) => (playing = v),
    setRotation: (v) => editing.setRotation(v),
    setFlipped: (v) => (editing.snapshot.flipped = v),
    setCdColor: (v) => (cdColor = v),
    setCdColorIndex: (v) => (cdColorIndex = v),
    setCoverArtSrc: (v) => (coverArtSrc = v),
    setMediaProps: (v) => (mediaProps = v),
    setMediaPropsLoading: (v) => (mediaPropsLoading = v),
    setBoundaries: (v) => clips.setBoundaries(v),
    setCutMarkers: (v) => clips.setCutMarkers(v),
    getFilePath: () => filePath,
    getFileList: () => fileList,
    getCurrentIndex: () => currentIndex,
    getIsLoadingFile: () => isLoadingFile,
    getVolume: () => volume,
    getMuted: () => muted,
    getLoopMode: () => loopModeStore.loopMode,
    getVideoEl: () => videoEl,
    getAudioEl: () => audioEl,
    getFsPillEl: () => fsPillEl,
    cancelPendingPlay,
    getCropContainerEl: () => cropContainerEl,
    getSortMode: () => sort.mode,
    getSortDesc: () => sort.desc,
    getIsRemote: () => isRemote,
    getPlaybackUI: () => playbackUI,
    getViewerEl: () => viewerEl,
    getViewerContentSize,
    getLastPrevClickTime: () => lastPrevClickTime,
    getThumbnailBarVisible: () => thumbnailBarVisible,
    getResetZoom: () => resetZoom,
    setLastPrevClickTime: (v) => (lastPrevClickTime = v),
    setThumbnailBarVisible: (v) => (thumbnailBarVisible = v),
    setHoverZone: (v) => (hoverZone = v),
    pdf,
  });
  const {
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
  } = navigation;

  const pdfActions = createPdfActions({
    getFilePath: () => filePath,
    getPdf: () => pdf,
    loadFile,
    folderWatcher,
  });

  function handleVideoLoad() {
    onVideoLoad();
    if (videoEl) {
      videoNaturalWidth = videoEl.videoWidth;
      videoNaturalHeight = videoEl.videoHeight;
    }
    trackSelection.restorePlaybackAfterSourceLoad(videoEl);
  }

  queue.configure(
    (path, opts) => loadFile(path, false, opts),
    () => filePath,
  );

  slideshow.bind(
    () => filePath,
    advanceSlide,
    () => (isVideo ? videoEl : isAudio ? audioEl : null),
  );
  const onMediaEnded = createOnMediaEnded({
    slideshow,
    loopModeStore,
    setPlaying: (v) => (playing = v),
    playNextQueued: () => queue.playNext(),
    navigate,
    getFileList: () => fileList,
    getCurrentIndex: () => currentIndex,
    setCurrentIndex: (v) => (currentIndex = v),
    media,
    setMediaState,
  });
  const mediaTransport = {
    play: () => {
      if (panic.active) return;
      if (backgroundAudio.active) {
        if (!backgroundAudio.playing) backgroundAudio.toggle();
        return;
      }
      const el = getMediaEl();
      if (el?.paused) togglePlay();
    },
    pause: () => {
      if (panic.active) return;
      if (backgroundAudio.active) {
        if (backgroundAudio.playing) backgroundAudio.toggle();
        return;
      }
      const el = getMediaEl();
      if (el && !el.paused) togglePlay();
    },
    toggle: () => {
      if (panic.active) return;
      if (backgroundAudio.active) {
        backgroundAudio.toggle();
        return;
      }
      if (getMediaEl()) togglePlay();
    },
    next: () => {
      if (panic.active) return;
      void navigate(1);
    },
    previous: () => {
      if (panic.active) return;
      if (queue.canGoPrevious) {
        void queue.playPrevious({ preservePlayback: slideshow.active });
      } else {
        void navigate(-1);
      }
    },
    seek: (seconds: number) => {
      if (panic.active) return;
      if (backgroundAudio.active) {
        backgroundAudio.seek(seconds);
        return;
      }
      const el = getMediaEl();
      if (!el || !Number.isFinite(seconds)) return;
      const max = Number.isFinite(el.duration) ? el.duration : seconds;
      el.currentTime = Math.max(0, Math.min(seconds, max));
    },
  };
  const mediaSession = createMediaSession({
    getSnapshot: () => {
      const background = backgroundAudio.active;
      const mediaEl = background ? null : getMediaEl();
      const hasMedia = background || isVideo || isAudio;
      const hideMetadata = library.privacyMode && library.privacyHideMetadata;
      const hideNames = library.privacyMode && library.privacyHideNames;
      const useTags = !background && isAudio && !hideMetadata;
      const rawTitle = background
        ? backgroundAudio.name
        : useTags && audioTags.title
          ? audioTags.title
          : fileName;
      return {
        hasMedia,
        path: background ? backgroundAudio.path : filePath,
        title: hideNames
          ? useTags
            ? maskLabel(rawTitle)
            : maskFileName(rawTitle)
          : rawTitle,
        artist: useTags ? (audioTags.artist ?? "") : "",
        album: useTags ? (audioTags.album ?? "") : "",
        hideThumbnail: hideMetadata,
        mediaType: background || !isVideo ? "audio" : "video",
        playing: background
          ? backgroundAudio.playing
          : mediaEl
            ? !mediaEl.paused
            : playing,
        position: background
          ? backgroundAudio.currentTime
          : (mediaEl?.currentTime ?? rawCurrentSecs),
        duration: background
          ? Number.isFinite(bgAudioEl?.duration ?? NaN)
            ? (bgAudioEl?.duration ?? 0)
            : 0
          : mediaEl && Number.isFinite(mediaEl.duration)
            ? mediaEl.duration
            : rawDurationSecs,
        playbackRate: background
          ? (bgAudioEl?.playbackRate ?? 1)
          : (mediaEl?.playbackRate ?? 1),
        canNext:
          (isDiscPath(filePath) || !isRemote) &&
          (queue.length > 0 || currentIndex < fileList.length - 1),
        canPrevious:
          (isDiscPath(filePath) || !isRemote) &&
          (queue.canGoPrevious || currentIndex > 0),
      };
    },
    ...mediaTransport,
  });
  globalShortcuts.configure({
    "global-play-pause": mediaTransport.toggle,
    "global-next": mediaTransport.next,
    "global-previous": mediaTransport.previous,
    "global-toggle-window": () => {
      void toggleWindowVisibility();
    },
  });
  $effect(() => {
    mediaSession.start();
    return () => mediaSession.stop();
  });
  $effect(() => {
    globalShortcuts.start();
    return () => globalShortcuts.stop();
  });
  $effect(() => {
    void keybindStore.bindings;
    void locale.current;
    void globalShortcuts.sync();
  });
  $effect(() => {
    // Status and track identity changes should reach the OS immediately;
    // the bridge throttles position updates internally.
    void filePath;
    void fileName;
    void isVideo;
    void isAudio;
    void isRemote;
    void audioTags.title;
    void audioTags.artist;
    void audioTags.album;
    void playing;
    void backgroundAudio.active;
    void backgroundAudio.playing;
    void backgroundAudio.path;
    void library.privacyMode;
    void library.privacyHideNames;
    void library.privacyHideMetadata;
    void queue.length;
    void queue.canGoPrevious;
    void currentIndex;
    void fileList.length;
    mediaSession.notify();
  });
  $effect(() => {
    void locale.current;
    void trayPrefs.syncMenuLabels();
  });
  // A pending queue is an explicit "play next" request. Stop native looping
  // while items remain so the ended event can advance the queue.
  $effect(() => {
    const shouldLoop = shouldLoopNatively(
      loopModeStore.loopMode,
      queue.length,
      slideshow.active,
    );
    if (videoEl) videoEl.loop = shouldLoop;
    if (audioEl) audioEl.loop = shouldLoop;
  });

  let pdfResumeRequest = 0;
  $effect(() => {
    try {
      // `fileSrc` carries a cache-busting nonce, so reloading the same path
      // after a form or redaction write re-opens the PDF document too.
      const src = fileSrc;
      pdfResumeRequest++;
      if (filePath && isPdf && pdfContainerEl) {
        if (!src) return;
        void pdf.loadFile(filePath).catch((e) => {
          console.error("Failed to load PDF:", e);
        });
        pdf.setContainer(pdfContainerEl);
      } else {
        pdf.cleanup();
      }
    } catch (e) {
      console.error("PDF effect failed:", e);
    }
  });
  let prevPdfLoading = false;
  $effect(() => {
    if (prevPdfLoading && !pdf.state.loading && pdf.state.pageCount > 0) {
      markup.initPages(pdf.state.pageCount);
      media.finishLoading(setMediaState);
      void applyPdfResume();
    }
    prevPdfLoading = pdf.state.loading;
  });

  $effect(() => {
    try {
      const src = fileSrc;
      if (filePath && isComic) {
        if (!src) return;
        void comic.loadFile(filePath);
      } else {
        comic.cleanup();
      }
    } catch (e) {
      console.error("Comic effect failed:", e);
    }
  });
  let prevComicLoading = false;
  $effect(() => {
    if (isComic && prevComicLoading && !comic.state.loading) {
      media.finishLoading(setMediaState);
    }
    prevComicLoading = comic.state.loading;
  });

  function clearPdfResume(path = filePath) {
    if (!path) return;
    void dbDeleteResumePoint(path);
    lsDeleteResumePoint(path);
    if (filePath === path) pdf.state.resumePage = null;
  }

  async function applyPdfResume() {
    const path = filePath;
    const request = ++pdfResumeRequest;
    if (!path || !isPdf) return;
    if (playbackPrefs.resumeMode === "off") {
      pdf.state.resumePage = null;
      return;
    }
    const [dbPage, lsPage] = await Promise.all([
      dbLoadResumePoint(path),
      Promise.resolve(lsLoadResumePoint(path)),
    ]);
    const page = dbPage ?? lsPage;
    if (request !== pdfResumeRequest || filePath !== path) return;
    if (
      page === null ||
      !Number.isFinite(page) ||
      page <= 1 ||
      page > pdf.state.pageCount
    ) {
      pdf.state.resumePage = null;
      return;
    }
    const target = Math.round(page);
    pdf.state.resumePage = target;
    pdf.goToPage(target);
    showToast({
      message: t("shell.viewer.pdf.resumed", { page: target }),
      color: "grey",
      duration: 4500,
      actions: [
        {
          label: t("shell.files.startOver"),
          variant: "default",
          onClick: () => {
            if (filePath !== path) return;
            clearPdfResume(path);
            pdf.goToPage(1);
          },
        },
      ],
    });
  }

  let pdfResumeTimer: ReturnType<typeof setTimeout> | null = null;
  $effect(() => {
    const path = filePath;
    const page = pdf.state.currentPage;
    if (!isPdf || !path || pdf.state.pageCount <= 0 || pdf.state.loading)
      return;
    if (playbackPrefs.resumeMode === "off") {
      pdf.state.resumePage = null;
      return;
    }
    if (page <= 1) return;
    if (pdfResumeTimer) clearTimeout(pdfResumeTimer);
    pdfResumeTimer = setTimeout(() => {
      pdfResumeTimer = null;
      if (!isPdf || filePath !== path) return;
      void dbSaveResumePoint(path, page);
      lsSaveResumePoint(path, page);
    }, 800);
    return () => {
      if (pdfResumeTimer) {
        clearTimeout(pdfResumeTimer);
        pdfResumeTimer = null;
      }
    };
  });

  // Page dimensions are set after state.loading = false (in pdf.svelte.ts loadFile),
  // so we update the markup store reactively when they become available
  let prevPageDims = "";
  $effect(() => {
    if (
      pdf.state.pageCount > 0 &&
      pdf.state.pages.length > 0 &&
      pdf.state.pages[0].width > 0
    ) {
      const dims = pdf.state.pages.map((p) => ({
        width: p.width,
        height: p.height,
      }));
      const key = dims.map((d) => `${d.width}x${d.height}`).join(",");
      if (key !== prevPageDims) {
        prevPageDims = key;
        markup.updatePageDimensions(dims);
      }
    }
  });
  const { openFileDialog, pickAudioFile, openConvertedFile } =
    createFileOpenActions({
      loadFile,
      enqueue: (paths) => queue.enqueue(paths),
    });

  async function handleDiscPlay(disc: OpticalDisc, entry: OpticalEntry) {
    const index = disc.entries.findIndex(
      (candidate) => candidate.path === entry.path,
    );
    if (entry.mediaKind === "video" && isDiscPath(entry.path)) {
      showToast({
        message: t("media.disc.preparing"),
        color: "grey",
        duration: 8000,
      });
    }
    await openDiscEntries(disc.entries, Math.max(0, index));
  }
  const frameStep = createFrameStep({
    getVideoEl: () => videoEl,
    getFrameRate: () => trackSelection.frameRate,
  });

  function isTimedMedia(): boolean {
    return (isVideo || isAudio) && !isGifVideo;
  }

  function shouldSeekMedia(): boolean {
    return (
      isTimedMedia() &&
      (isAudio ||
        hoverZone === "video" ||
        viewer.state.isFullscreen ||
        pip.state.active)
    );
  }

  function compareAvailable(): boolean {
    return (
      !editing.cropMode &&
      (editing.getHasEdits() || editing.getCropBounds() !== null)
    );
  }

  function keybindContext(): "pdf" | "library" | "viewer" {
    return isPdf || isComic
      ? "pdf"
      : menuStore.libraryOpen
        ? "library"
        : "viewer";
  }

  let panicSnapshot: {
    mediaPlaying: boolean;
    backgroundPlaying: boolean;
    slideshowRunning: boolean;
    muted: boolean;
  } | null = null;

  function togglePanic() {
    const mediaEl = getMediaEl();

    if (panic.active) {
      const snapshot = panicSnapshot;
      panicSnapshot = null;
      panic.deactivate();
      if (mediaEl) mediaEl.muted = snapshot?.muted ?? muted;
      backgroundAudio.setMuted(snapshot?.muted ?? muted);
      muted = snapshot?.muted ?? muted;
      if (snapshot?.mediaPlaying && mediaEl) {
        void mediaEl.play().catch(() => {});
      }
      if (snapshot?.backgroundPlaying && backgroundAudio.active) {
        backgroundAudio.toggle();
      }
      if (snapshot?.slideshowRunning) slideshow.resume();
      return;
    }

    panicSnapshot = {
      mediaPlaying: !!mediaEl && !mediaEl.paused,
      backgroundPlaying: backgroundAudio.playing,
      slideshowRunning: slideshow.active && !slideshow.paused,
      muted,
    };
    commandPalette.close();
    pausePlayback();
    if (mediaEl) mediaEl.muted = true;
    backgroundAudio.setMuted(true);
    muted = true;
    if (panicSnapshot.slideshowRunning) slideshow.pause();
    panic.activate();
    if (pip.state.active) void pip.exit();
  }

  const configuredKeybind = createKeybindHandler({
    getContext: keybindContext,
    areDialogsOpen: () =>
      areDialogsOpen({
        contextMenuStore,
        menuStore,
        markerStore,
        deleteStore,
        propertiesOpen,
        libraryPropertiesOpen,
        shareOpen,
        clips,
        editDialogStore,
        sort,
      }),
    closeDialogs: () => {
      contextMenuStore.close();
      menuStore.closeAll();
      deleteStore.deleteConfirm = false;
      deleteStore.multiDeleteConfirm = false;
      deleteStore.multiDeletePaths = [];
      propertiesOpen = false;
      libraryPropertiesOpen = false;
      shareOpen = false;
      markerStore.tsEditMenu.visible = false;
      clips.clipDeleteConfirm.visible = false;
      editDialogStore.closeAll();
      corruption.hide();
      markup.drawActive = false;
      markup.highlightActive = false;
      markup.textActive = false;
    },
    isFullscreen: () => viewer.state.isFullscreen,
    exitFullscreen: toggleFullscreen,
    isPip: () => pip.state.active,
    exitPip: () => void pip.exit(),
    actions: {
      "open-file": openFileDialog,
      "close-file": closeFile,
      "toggle-library": () => (menuStore.libraryOpen = !menuStore.libraryOpen),
      "show-shortcuts": () => keybindStore.toggleCheatSheet(),
      "toggle-pip": () => void handleTogglePip(),
      "library-search": () => {
        if (!menuStore.libraryOpen) return;
        library.requestSearchFocus();
      },
      panic: togglePanic,
      "reset-accessibility": () => {
        resetAccessibilitySettings();
        showToast({
          message: t("shell.accessibility.reset"),
          color: "green",
        });
      },
      "play-pause": () => {
        if (!isTimedMedia()) return;
        const wasPlaying = playing;
        togglePlay();
        playAudioCue(wasPlaying ? "pause" : "play");
      },
      fullscreen: handleToggleFullscreen,
      "next-file": () => {
        void navigate(1);
        playAudioCue("navigate");
      },
      "previous-file": () => {
        void navigate(-1);
        playAudioCue("navigate");
      },
      "first-file": () => {
        void navigateToEdge(true);
        playAudioCue("navigate");
      },
      "last-file": () => {
        void navigateToEdge(false);
        playAudioCue("navigate");
      },
      "seek-forward": () => {
        const el = getMediaEl();
        if (el && shouldSeekMedia()) {
          const duration = Number.isFinite(el.duration)
            ? el.duration
            : Number.POSITIVE_INFINITY;
          el.currentTime = Math.min(
            el.currentTime + playbackPrefs.seekDistance(el.duration),
            duration,
          );
          playAudioCue("seek");
        } else {
          void navigate(1);
          playAudioCue("navigate");
        }
      },
      "seek-backward": () => {
        const el = getMediaEl();
        if (el && shouldSeekMedia()) {
          el.currentTime = Math.max(
            el.currentTime - playbackPrefs.seekDistance(el.duration),
            0,
          );
          playAudioCue("seek");
        } else {
          void navigate(-1);
          playAudioCue("navigate");
        }
      },
      "volume-up": () => setVolume(volume + VOLUME_STEP),
      "volume-down": () => setVolume(volume - VOLUME_STEP),
      mute: toggleMute,
      "speed-up": () => {
        if (isTimedMedia()) playbackUI.stepPlaybackSpeed(1);
      },
      "speed-down": () => {
        if (isTimedMedia()) playbackUI.stepPlaybackSpeed(-1);
      },
      "next-audio-track": () => {
        if (isTimedMedia()) trackSelection.cycleAudioTrack(1);
      },
      "next-subtitle-track": () => {
        if (isTimedMedia()) trackSelection.cycleSubtitleTrack(1);
      },
      "subtitle-delay-earlier": () => {
        if (isTimedMedia()) trackSelection.adjustSubtitleDelay(-250);
      },
      "subtitle-delay-later": () => {
        if (isTimedMedia()) trackSelection.adjustSubtitleDelay(250);
      },
      "save-frame": () => {
        if (isVideo) ctxCopyFrameFn();
      },
      "zoom-in": () => {
        if (!isPdf && !isComic && !isAudio) viewer.adjustZoom(10);
      },
      "zoom-out": () => {
        if (!isPdf && !isComic && !isAudio) viewer.adjustZoom(-10);
      },
      "zoom-reset": () => {
        if (!isComic) viewerFx.resetZoom();
      },
      "rotate-media": () => {
        if (!isPdf && !isComic && !isAudio && !isRemote && fileSrc) {
          editing.rotate(90);
        }
      },
      "frame-back": () => {
        if (isVideo) frameStep(-1);
      },
      "frame-forward": () => {
        if (isVideo) frameStep(1);
      },
      "previous-chapter": () => {
        if (isTimedMedia()) previousChapter();
      },
      "next-chapter": () => {
        if (isTimedMedia()) nextChapter();
      },
      "jump-to-time": () => {
        if (!isVideo) return;
        jumpToTimeOpen = true;
        jumpToTimeRequest += 1;
      },
      "add-marker": () => {
        if (isTimedMedia()) addTimestamp();
      },
      undo: () => handleUndo(),
      "loop-start": () => {
        if (isTimedMedia()) addLoopStart();
      },
      "loop-end": () => {
        if (isTimedMedia()) addLoopEnd();
      },
      "clip-start": () => {
        if (isTimedMedia() && !isRemote) {
          clips.addClipBoundaryFromMedia("start");
        }
      },
      "clip-end": () => {
        if (isTimedMedia() && !isRemote) {
          clips.addClipBoundaryFromMedia("end");
        }
      },
      "cut-start": () => {
        if (isTimedMedia() && !isRemote) {
          clips.addCutBoundaryFromMedia("start");
        }
      },
      "cut-end": () => {
        if (isTimedMedia() && !isRemote) {
          clips.addCutBoundaryFromMedia("end");
        }
      },
      "delete-file": () => {
        if (!isRemote) void performDelete();
      },
      "copy-path": () => void propsCopyPath(),
      "export-edits": () => {
        if (!isRemote) void handleExportEdits();
      },
      "toggle-slideshow": () => {
        if (slideshow.active) {
          slideshow.stop();
          return;
        }
        if (queue.length === 0) {
          if (fileList.length === 0) {
            menuStore.queueMenuVisible = true;
            return;
          }
          const start = Math.max(
            0,
            Math.min(currentIndex, fileList.length - 1),
          );
          const ordered =
            start > 0
              ? [...fileList.slice(start), ...fileList.slice(0, start)]
              : fileList;
          queue.enqueue(ordered);
        }
        void queue.startPlayback();
      },
      "toggle-sleep-timer": toggleSleepTimerMenu,
    },
    holdActions: {
      compare: {
        start: () => {
          if (compareAvailable()) editing.setCompareOriginal(true);
        },
        end: () => editing.setCompareOriginal(false),
      },
    },
  });
  function handleKeydown(e: KeyboardEvent) {
    configuredKeybind.handleKeydown(e);
  }
  function handleKeyup(e: KeyboardEvent) {
    configuredKeybind.handleKeyup(e);
  }
  $effect(() => {
    const release = () => configuredKeybind.releaseHolds();
    window.addEventListener("blur", release);
    return () => window.removeEventListener("blur", release);
  });

  // Intercept Ctrl+F before WebView2's built-in find, and route the find
  // binding to whichever surface is visible: library search over PDF find.
  $effect(() => {
    function captureFind(e: KeyboardEvent) {
      if (
        keybindStore.isRecording ||
        keybindStore.cheatSheetOpen ||
        panic.active
      )
        return;

      const isCtrlF = e.ctrlKey && (e.key === "f" || e.key === "F");
      const libraryOpen = menuStore.libraryOpen;
      const target = e.target as Element | null;

      // Library tab cycling. This lives at the page level so it still works
      // when focus is on the top or bottom bar.
      if (
        libraryOpen &&
        e.key === "Tab" &&
        !e.ctrlKey &&
        !e.altKey &&
        !e.metaKey &&
        !isTypingTarget(e.target) &&
        !libraryPropertiesOpen &&
        document.querySelector(
          ".delete-overlay, .library-dialog-overlay, [role='dialog']",
        ) === null
      ) {
        e.preventDefault();
        e.stopPropagation();
        library.cycleActiveTab(e.shiftKey ? -1 : 1);
        return;
      }

      // WebView2 owns Ctrl+F; suppress its find bar before anything else.
      if (isCtrlF) {
        e.preventDefault();
        e.stopPropagation();
      }

      const overlayOpen = libraryOpen
        ? menuStore.isAnyOpenExceptLibrary
        : menuStore.isAnyOpen;
      if (overlayOpen) return;

      const inLibrarySearch = !!target?.closest?.("[data-library-search]");
      const chord = e.ctrlKey || e.altKey || e.metaKey;
      if (
        libraryOpen &&
        keybindStore.matches("library-search", e) &&
        (inLibrarySearch ? chord : !isTypingTarget(e.target))
      ) {
        e.preventDefault();
        e.stopPropagation();
        library.requestSearchFocus();
        return;
      }

      if (isCtrlF) {
        if (isTypingTarget(e.target)) return;
        if (isPdf && keybindStore.matches("pdf-find", e)) {
          pdf.toggleFind();
        } else if (isComic && keybindStore.matches("pdf-find", e)) {
          comic.toggleFind();
        }
        return;
      }

      if (menuStore.isAnyOpen || isTypingTarget(e.target)) return;
      if (isPdf && keybindStore.matches("pdf-find", e)) {
        e.preventDefault();
        e.stopPropagation();
        pdf.toggleFind();
      } else if (isComic && keybindStore.matches("pdf-find", e)) {
        e.preventDefault();
        e.stopPropagation();
        comic.toggleFind();
      }
    }
    window.addEventListener("keydown", captureFind, { capture: true });
    return () =>
      window.removeEventListener("keydown", captureFind, { capture: true });
  });
  function openContextMenu(e: MouseEvent) {
    e.preventDefault();
    e.stopPropagation();
    const target = e.target as HTMLElement;
    if (pip.state.active) {
      if (
        target.closest(
          "button, .context-menu, .pip-progress, .pip-audio-progress, .pip-volume, .pip-nav",
        )
      ) {
        return;
      }
      pip.openMenu(e.clientX, e.clientY);
      return;
    }
    if (target.closest("button, .progress-bar, .fs-progress")) return;
    if (!fileSrc) return;
    pdfRightClickedCanvas = target.closest(
      ".pdf-canvas",
    ) as HTMLCanvasElement | null;
    const menuW = 200;
    const menuH = isVideo || isAudio ? 300 : 260;
    contextMenuStore.open(e, menuW, menuH);
  }
  function closeContextMenu() {
    if (document.querySelector(".context-menu.pinned")) return;
    contextMenuStore.close();
  }

  function forceCloseContextMenu() {
    contextMenuStore.close();
  }

  const editActions = createEditActions({
    getFilePath: () => filePath,
    getFileName: () => fileName,
    getIsVideo: () => isVideo,
    getVideoEl: () => videoEl,
    loadFile,
    handleMarkupApply: (keepBackup) => handleMarkupApply(keepBackup),
    handleMarkupExport: () => handleMarkupExport(),
    handleClearMarkup: () => markup.clearAllStrokes(),
  });
  const {
    handleApplyEdits,
    handleExportEdits,
    handleTransparencyChoice,
    handleApplyConfirm,
    handleApplyExportInstead,
    closeEditApplyConfirm,
    closeEditTransparencyConfirm,
    handleUndo,
    handleReset,
    handleUpdateApplyNoAsk,
  } = editActions;
  let _markupActions: {
    handleMarkupApply: (keepBackup?: boolean) => Promise<void>;
    handleMarkupExport: (canvasDataUrl?: string) => Promise<void>;
  } | null = null;
  async function ensureMarkupActions() {
    if (!_markupActions) {
      const { createMarkupActions } =
        await import("$lib/features/markup/markupActions");
      _markupActions = createMarkupActions({
        getFilePath: () => filePath,
        getFileName: () => fileName,
        loadFile,
        folderWatcher,
        getPdfPageCanvas: () => {
          const idx = pdf.state.currentPage - 1;
          return idx >= 0 && idx < pdf.state.pages.length
            ? pdf.state.pages[idx].canvasRef
            : null;
        },
        getPdfRotation: () => pdf.state.rotation,
        getIsComic: () => isComic,
        getComicPagePath: () => {
          const idx = comic.state.currentPage - 1;
          return idx >= 0 && idx < comic.state.pages.length
            ? comic.state.pages[idx].cachedPath
            : "";
        },
      });
    }
    return _markupActions;
  }
  async function handleMarkupApply(keepBackup?: boolean) {
    if (isPdf && pdf.state.encrypted) {
      showToast({
        message: t("shell.viewer.pdf.passwordRequired"),
        color: "red",
      });
      return;
    }
    const a = await ensureMarkupActions();
    return a.handleMarkupApply(keepBackup);
  }
  async function handleMarkupExport(canvasDataUrl?: string) {
    const a = await ensureMarkupActions();
    return a.handleMarkupExport(canvasDataUrl);
  }

  async function handlePdfSaveAs(
    format: "pdf" | "png" | "jpg" | "webp" | "txt",
    outputPathOverride?: string,
  ) {
    if (!isPdf || !filePath) return;
    const stem = fileName.replace(/\.[^.]+$/, "");
    const page = pdf.state.currentPage;
    const defaults = {
      pdf: `${stem}_copy.pdf`,
      png: `${stem}_p${page}.png`,
      jpg: `${stem}_p${page}.jpg`,
      webp: `${stem}_p${page}.webp`,
      txt: `${stem}.txt`,
    } as const;
    const filterNames = {
      pdf: "PDF",
      png: "PNG",
      jpg: "JPG",
      webp: "WebP",
      txt: "TXT",
    } as const;
    try {
      const outputPath =
        outputPathOverride ??
        (await save({
          defaultPath: defaults[format],
          filters: [{ name: filterNames[format], extensions: [format] }],
        }));
      if (!outputPath) return;
      if (format === "pdf") {
        await invokeCopyFile(filePath, outputPath);
      } else if (format === "txt") {
        const parts: string[] = [];
        for (let i = 1; i <= pdf.state.pageCount; i++) {
          const text = await pdf.getPageText(i);
          if (text) parts.push(text);
        }
        await invokeWriteFileAtomic(
          outputPath,
          stringToBase64(parts.join("\n\n")),
        );
      } else {
        const canvas = pdf.state.pages[page - 1]?.canvasRef;
        if (!canvas) throw new Error("PDF page is not rendered");
        await renderMarkupOnCanvas(
          canvas,
          markup.strokes,
          outputPath,
          markup.displayWidth,
          markup.displayHeight,
        );
      }
      showToast({
        message: t("editing.markup.toast.exported"),
        color: "green",
      });
    } catch (err) {
      console.error("Failed to save PDF:", err);
      showToast({
        message: t("editing.markup.toast.exportFailed"),
        color: "red",
      });
    }
  }

  const deleteActions = createDeleteActions({
    getFilePath: () => filePath,
    getFileList: () => fileList,
    getCurrentIndex: () => currentIndex,
    loadFile,
    closeFile,
  });
  const { performDelete } = deleteActions;
  const {
    ctxCopyPdfPageFn,
    ctxCopyImageFn,
    ctxCopyFrameFn,
    ctxCopyAudioFn,
    ctxShowInExplorerFn,
    ctxRotateFn,
    ctxFlipFn,
    ctxClearMarkersFn,
    ctxEditFn,
    ctxMarkupFn,
    ctxEffectsFn,
    ctxEqualizerFn,
    ctxPropertiesFn,
    ctxShareFn,
    ctxSearchPdfFn,
    ctxSearchComicFn,
    ctxDelete,
  } = createContextActionFns({
    filePath: () => filePath,
    comicPagePath: () => {
      if (!isComic) return "";
      return comic.state.pages[comic.state.currentPage - 1]?.cachedPath ?? "";
    },
    videoEl: () => videoEl,
    openFrameInViewer: (path) => loadFile(path),
    togglePdfFindBar: () => pdf.toggleFind(),
    toggleComicFindBar: () => comic.toggleFind(),
    pdfRightClickedCanvas: () => pdfRightClickedCanvas,
    closeContextMenu,
    editing,
    viewer,
    clips,
    clearAllTimestamps,
    removeResumePoint,
    openEditMenu,
    openMarkupMenu,
    openEffectsMenu,
    openEqualizerMenu,
    propertiesOpen: () => propertiesOpen,
    setPropertiesOpen: (v) => (propertiesOpen = v),
    setMediaProps: (v) => (mediaProps = v),
    setMediaPropsLoading: (v) => (mediaPropsLoading = v),
    setShareOpen: (v) => (shareOpen = v),
    deleteActions,
  });
  const {
    propsCopyPath,
    propsOpenFolder,
    propsCopyAll,
    copyPropValue,
    viewPropsOpenFolder,
    viewPropsCopyPath,
    viewPropsCopyAll,
  } = createPropertiesActions({
    getFile: () => ({
      fileName,
      filePath,
      isVideo,
      isPdf,
      isComic,
      pageCount: isComic
        ? comic.state.pageCount
        : isPdf
          ? pdf.state.pageCount
          : 0,
      fileDimensions,
      fileSize,
      fileCreated,
      fileModified,
      durationDisplay,
      mediaProps,
    }),
    getViewInfo: () => library.viewInfo,
    getParentFolder,
  });

  const paletteCommands = $derived<PaletteCommand[]>([
    {
      id: "command-settings",
      label: t("settings.dialog.title"),
      category: "app",
      order: 0,
      run: () => menuBindings.openSettings(),
    },
    {
      id: "command-accessibility",
      label: t("dialogs.accessibility.title"),
      category: "app",
      order: 1,
      run: () => menuBindings.openAccessibility(),
    },
    {
      id: "command-help",
      label: t("dialogs.help.title"),
      category: "app",
      order: 2,
      run: () => menuBindings.openHelp(),
    },
    {
      id: "command-open-source",
      label: t("network.title"),
      category: "file",
      order: 2,
      run: () => {
        menuStore.networkRequest = "";
        menuStore.networkOpen = true;
      },
    },
    {
      id: "command-properties",
      label: t("dialogs.dialog.properties.title"),
      category: "file",
      kinds: ANY_FILE_KINDS,
      order: 6,
      run: () => ctxPropertiesFn(),
    },
    {
      id: "command-share",
      label: t("dialogs.dialog.menu.share"),
      category: "file",
      kinds: ANY_FILE_KINDS,
      order: 7,
      run: () => ctxShareFn(),
    },
    {
      id: "command-show-in-folder",
      label: t("dialogs.dialog.menu.showInExplorer"),
      category: "file",
      kinds: ANY_FILE_KINDS,
      order: 9,
      run: () => ctxShowInExplorerFn(),
    },
    {
      id: "command-copy-image",
      label: t("dialogs.dialog.menu.copyImage"),
      category: "file",
      kinds: ["image", "comic"],
      order: 11,
      run: () => void ctxCopyImageFn(),
    },
    {
      id: "command-edit-menu",
      label: t("menus.edit.title"),
      category: "edit",
      kinds: VISUAL_KINDS,
      order: 2,
      run: () => openEditMenu(),
    },
    {
      id: "command-markup-menu",
      label: t("menus.markup.title"),
      category: "edit",
      kinds: EDITABLE_KINDS,
      order: 3,
      run: () => openMarkupMenu(),
    },
    {
      id: "command-apply-edits",
      label: t("menus.edit.tooltip.apply"),
      category: "edit",
      kinds: EDITABLE_KINDS,
      order: 4,
      run: () => handleApplyEdits(),
    },
    {
      id: "command-reset-edits",
      label: t("menus.edit.tooltip.reset"),
      category: "edit",
      kinds: EDITABLE_KINDS,
      order: 5,
      run: () => handleReset(),
    },
    {
      id: "command-effects-menu",
      label: t("menus.effects.title"),
      category: "playback",
      kinds: TIMED_KINDS,
      order: 9,
      run: () => openEffectsMenu(),
    },
    {
      id: "command-equalizer-menu",
      label: t("menus.eq.title"),
      category: "playback",
      kinds: TIMED_KINDS,
      order: 10,
      run: () => openEqualizerMenu(),
    },
    {
      id: "command-queue-menu",
      label: t("menus.queue.title"),
      category: "playback",
      kinds: ANY_FILE_KINDS,
      order: 11,
      run: () => toggleQueueMenu(),
    },
    {
      id: "command-find",
      label: t("settings.keybinds.actions.pdfFind.label"),
      category: "view",
      kinds: DOCUMENT_KINDS,
      order: 3,
      run: () => {
        if (isPdf) pdf.toggleFind();
        else if (isComic) comic.toggleFind();
      },
    },
    {
      id: "command-pdf-night",
      label: t("settings.keybinds.actions.pdfNightMode.label"),
      category: "view",
      kinds: PDF_KINDS,
      order: 4,
      run: () => pdf.toggleNightMode(),
    },
  ]);

  const handleGlobalMouseDown = createGlobalMouseHandler({
    contextMenuStore,
    menuStore: {
      get editMenuVisible() {
        return menuStore.editMenuVisible;
      },
      get markupMenuVisible() {
        return menuStore.markupMenuVisible;
      },
      get effectsMenuVisible() {
        return menuStore.effectsMenuVisible;
      },
      get equalizerMenuVisible() {
        return menuStore.equalizerMenuVisible;
      },
      get queueMenuVisible() {
        return menuStore.queueMenuVisible;
      },
      get sleepTimerMenuVisible() {
        return menuStore.sleepTimerMenuVisible;
      },
      get appDropdownVisible() {
        return menuStore.appDropdownVisible;
      },
      get libraryOpen() {
        return menuStore.libraryOpen;
      },
    },
    markerStore: {
      get tsEditMenu() {
        return markerStore.tsEditMenu;
      },
    },
    closeEditMenu,
    closeMarkupMenu,
    closeEffectsMenu,
    closeEqualizerMenu,
    closeQueueMenu,
    closeSleepTimerMenu,
    closeTimestampEditor,
  });

  const comicPageSize = $derived.by(() => {
    if (!isComic) return "";
    const page = comic.state.pages[comic.state.currentPage - 1];
    return page && page.width > 0 && page.height > 0
      ? `${page.width} × ${page.height} px`
      : "";
  });

  function openLibraryPropertiesDialog() {
    if (library.collagePickMode) library.cancelCollagePick();
    libraryPropertiesMode = "properties";
    libraryPropertiesOpen = true;
  }

  function startCollagePick() {
    library.beginCollagePick();
    libraryPropertiesOpen = false;
  }

  function finishCollagePick() {
    libraryPropertiesMode = "collage";
    libraryPropertiesOpen = true;
  }

  const _shellProps = $derived({
    fileName,
    fileSrc,
    filePath,
    isRemote,
    fileList,
    currentIndex,
    isVideo,
    isAudio,
    isPdf,
    isComic,
    playing,
    getMediaEl,
    clearTimestamps: clearAllTimestamps,
    clearClips: () => clips.clearBoundaries(),
    pdfPageCount: pdf.state.pageCount,
    pdfVersion: pdf.state.pdfVersion,
    pdfPageSize: pdf.state.pdfPageSize,
    pdfDocumentInfo: pdf.state.documentInfo,
    pdfDocumentMeta: pdf.state.documentMeta,
    pdfScale: pdf.state.scale,
    pdfFitScale: pdf.state.fitScale,
    pdfAutoFit: pdf.state.autoFit,
    pdfSetScale: pdf.setScale,
    pdfCurrentPage: pdf.state.currentPage,
    pdfGoToPage: pdf.goToPage,
    comicCurrentPage: comic.state.currentPage,
    comicPageCount: comic.state.pageCount,
    comicMetadata: comic.state.metadata,
    comicPageSize,
    comicGoToPage: comic.goToPage,
    fileDimensions,
    fileSize,
    fileInfoLoading,
    isLoadingFile,
    loadingFadingOut,
    anyMenuOpen,
    thumbnailBarVisible,
    adjustZoom: viewer.adjustZoom,
    toggleQueueMenu,
    closeQueueMenu,
    toggleThumbnailBar,
    onSortChange,
    navigate,
    startDrag,
    showFilenameTooltip: (e: MouseEvent) =>
      showFilenameTooltip(e, library.displayPath(filePath)),
    hideFilenameTooltip,
    closeFile,
    openFileDialog,
    minimizeWindow,
    maximizeWindow,
    closeWindow,
    closeEditMenu,
    closeMarkupMenu,
    closeEffectsMenu,
    markupMenuHasEdits: markup.hasUnapplied || pdf.state.redactions.length > 0,
    onPdfUndoRedaction: pdf.undoRedaction,
    onPdfSaveAs: handlePdfSaveAs,
    onPdfResetRedaction: pdf.clearRedactions,
    onPdfRequestRedactApply: pdf.requestRedactionConfirm,
    markupRedactActive: pdf.state.redactActive,
    markupRedactionCount: pdf.state.redactions.length,
    openConvertedFile,
    showValue,
    muted,
    volume,
    setVolume,
    propertiesOpen,
    libraryPropertiesOpen,
    libraryPropertiesMode,
    onOpenLibraryProperties: openLibraryPropertiesDialog,
    onCloseLibraryProperties: () => (libraryPropertiesOpen = false),
    onStartCollagePick: startCollagePick,
    onCollagePickDone: finishCollagePick,
    viewPropsOpenFolder,
    viewPropsCopyPath,
    viewPropsCopyAll,
    shareOpen,
    fileCreated,
    fileModified,
    durationDisplay,
    audioBitrateDisplay,
    mediaPropsLoading,
    mediaProps,
    propsCopyPath,
    propsOpenFolder,
    propsCopyAll,
    copyPropValue,
    performDelete,
    ctxDelete,
    getTitleEditorWidthCh,
    updateEditorTitle,
    closeTimestampEditor,
    onEditorScissor,
    onEditorDeleteTimestamp,
    onEditorDeleteSegment,
    invokeOpenDirectory,
  });

  async function migrateFilePathState(
    oldPath: string,
    newPath: string,
    reopen = true,
  ) {
    if (!oldPath || !newPath || oldPath === newPath) return;
    try {
      await dbMigrateFilePath(oldPath, newPath);
    } catch (e) {
      console.error("Failed to migrate file metadata:", e);
    }
    library.migrateFilePath(oldPath, newPath);
    editing.migratePath(oldPath, newPath);
    markup.migratePath(oldPath, newPath);
    queue.replacePath(oldPath, newPath);
    migrateFilePathStorage(oldPath, newPath);
    clearFolderCache(getParentFolder(oldPath));
    clearFolderCache(getParentFolder(newPath));
    if (reopen && samePath(filePath, oldPath)) {
      filePath = newPath;
      await loadFile(newPath);
    }
  }
  // Bulk moves run from the library; reopening the file would leave it.
  library.setMovedFileMigrator((oldPath, newPath) =>
    migrateFilePathState(oldPath, newPath, false),
  );

  async function migrateFolderPathState(oldFolder: string, newFolder: string) {
    if (!oldFolder || !newFolder || oldFolder === newFolder) return;
    try {
      await dbMigrateFolderPaths(oldFolder, newFolder);
    } catch (e) {
      console.error("Failed to migrate folder metadata:", e);
    }
    library.migrateFolderPath(oldFolder, newFolder);
    editing.migrateFolderPath(oldFolder, newFolder);
    markup.migrateFolderPath(oldFolder, newFolder);
    queue.replacePrefix(oldFolder, newFolder);
    migrateFolderPathStorage(oldFolder, newFolder);
    clearFolderCache(oldFolder);
    clearFolderCache(newFolder);
    const nextPath = replacePathPrefix(filePath, oldFolder, newFolder);
    if (nextPath) {
      filePath = nextPath;
      await loadFile(nextPath);
    }
  }

  function hasOpenEdits(): boolean {
    return (
      editing.getHasEdits() ||
      editing.getCropBounds() !== null ||
      markup.hasUnapplied ||
      (isPdf && (pdf.state.formDirty || pdf.state.redactions.length > 0))
    );
  }

  async function cleanupBeforeClose() {
    saveCurrentPosition();
    library.flushRecentSave();
    backgroundAudio.stop();
    slideshow.stop();
    sleepTimer.clear();
    pdf.cleanup();
    editing.cleanup();
    markup.cleanup();
    fxEngine.destroy();
    eqEngine.destroy();
    void stopAllNetworkStreams().catch(() => {});
    await trackSelection.releaseAllAudioVariants();
    try {
      await invokeCleanupTempFolder();
    } catch (e) {
      console.error("Failed to clean temp files on close:", e);
    }
  }

  setupInit({
    volume: { get: () => volume, set: (v) => (volume = v) },
    loopMode: {
      get: () => loopModeStore.loopMode,
      set: (v) =>
        loopModeStore.setLoopMode(
          v,
          () => videoEl,
          () => audioEl,
        ),
      save: saveLoopMode,
    },
    volumeSliderMode: {
      get: () => volumeSliderMode,
      set: (v) => (volumeSliderMode = v),
    },
    speedSliderMode: {
      get: () => speedSliderMode,
      set: (v) => (speedSliderMode = v),
    },
    clips: { loadPrefs: clips.loadPrefs },
    isVideo: { get: () => isVideo },
    isAudio: { get: () => isAudio },
    isPdf: { get: () => isPdf },
    isPlaying: { get: () => playing },
    filePath: { get: () => filePath },
    rawCurrentSecs: { get: () => rawCurrentSecs },
    rawDurationSecs: { get: () => rawDurationSecs },
    playbackUI,
    loadFile,
    openUrl,
    setDragDropActive: (active) => (dragDropActive = active),
    openLibrary: () => (menuStore.libraryOpen = true),
    openLibraryFolder: (path) => {
      library.setActiveTab("library");
      library.requestFolder(path);
      menuStore.libraryOpen = true;
    },
    enqueueFiles: (paths) => {
      queue.enqueue(paths);
    },
    saveResumePosition: saveCurrentPosition,
    hasPlayback,
    pausePlayback,
    hasOpenEdits,
    cleanupBeforeClose,
    allowStoredRoots: () => void library.allowStoredRoots(),
    handleKeydown,
    handleKeyup,
    handleGlobalMouseDown,
  });

  let keepAwakeMode: "none" | "system" | "display" = "none";
  $effect(() => {
    const active = playing || backgroundAudio.playing;
    const mode: "none" | "system" | "display" = !active
      ? "none"
      : isVideo
        ? "display"
        : "system";
    if (mode === keepAwakeMode) return;
    keepAwakeMode = mode;
    void invokeSetKeepAwake(mode).catch((e) => {
      console.error("Failed to update keep-awake mode:", e);
    });
  });

  $effect(() => {
    const boost = playbackPrefs.volumeBoost;
    eqEngine.setVolumeBoost(boost);
    untrack(() => backgroundAudio.setBoost(boost));
  });

  $effect(() => {
    eqEngine.setAudioDelay(playbackPrefs.audioDelayMs / 1000);
  });

  $effect(() => {
    const deviceId = audioOutput.effectiveDeviceId;
    const audio = audioEl;
    const background = bgAudioEl;
    const remote = isRemote;
    const connected = eqEngine.getConnectedElement();

    void eqEngine.setSinkId(deviceId).catch(() => {});
    setAudioCueSink(deviceId);
    backgroundAudio.setSink(deviceId);
    // Local media follows the AudioContext sink; only elements that stay
    // outside Web Audio need their own sink.
    audioOutput.applyToElement(background, connected);
    if (remote) audioOutput.applyToElement(audio, connected);
  });

  function replayGainLinear(info: AudioLoudnessInfo): number {
    let gain = Math.pow(10, info.gainDb / 20);
    if (info.peak && info.peak > 0) {
      // Leave roughly 1 dB of headroom above the true peak.
      gain = Math.min(gain, 1 / (info.peak * 1.122));
    }
    return Math.min(4, Math.max(0.05, gain));
  }

  let loudnessRequest = 0;
  $effect(() => {
    const path = filePath;
    const mode = playbackPrefs.replayGainMode;
    const audio = isAudio;
    const remote = isRemote;
    const generation = ++loudnessRequest;

    eqEngine.setReplayGain(1);

    if (!path || remote || !audio || mode === "off") return;

    let cancelled = false;
    const timer = setTimeout(
      () => {
        if (cancelled || generation !== loudnessRequest) return;
        void invokeGetAudioLoudness(path, mode === "normalize")
          .then((info) => {
            if (cancelled || generation !== loudnessRequest || !info) return;
            eqEngine.setReplayGain(replayGainLinear(info));
          })
          .catch((error) => {
            if (!cancelled) {
              console.warn("[playback] loudness analysis failed:", error);
            }
          });
      },
      mode === "normalize" ? 1500 : 400,
    );

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  });

  $effect(() => {
    eqEngine.setAccessibilityAudio({
      volumeLimit: accessibility.volumeLimit,
      monoAudio: accessibility.monoAudio,
      balance: accessibility.balance,
      limitPeaks: accessibility.limitPeaks,
      boostDialogue: accessibility.boostDialogue,
    });
  });

  $effect(() => {
    void accessibility.volumeLimit;
    backgroundAudio.refreshVolume();
  });

  let prevPlayingForAlert = untrack(() => playing);
  $effect(() => {
    const current = playing;
    if (current === prevPlayingForAlert) return;
    prevPlayingForAlert = current;
    if (accessibility.visualAlerts) {
      accessibility.pulseVisualAlert(current ? "play" : "pause");
    }
  });

  $effect(() => {
    const el = isVideo ? videoEl : isAudio ? audioEl : null;
    if (!el) return;
    let seekTimer: ReturnType<typeof setTimeout> | undefined;
    const save = () => saveCurrentPosition();
    const saveSeek = () => {
      if (seekTimer) clearTimeout(seekTimer);
      seekTimer = setTimeout(save, 300);
    };
    el.addEventListener("pause", save);
    el.addEventListener("seeked", saveSeek);
    return () => {
      if (seekTimer) clearTimeout(seekTimer);
      el.removeEventListener("pause", save);
      el.removeEventListener("seeked", saveSeek);
    };
  });

  $effect(() => {
    if (playbackPrefs.resumeMode === "off") markerStore.resumePoint = null;
  });

  $effect(() => {
    const el = bgAudioEl;
    untrack(() => backgroundAudio.attach(el));
  });

  let wasLibraryOpen = false;
  $effect.pre(() => {
    const open = menuStore.libraryOpen;
    if (open === wasLibraryOpen) return;
    wasLibraryOpen = open;

    if (open) {
      if (!playbackPrefs.keepAudio || !isAudio || !filePath || !audioEl) return;
      if (audioEl.paused && audioEl.currentTime <= 0) return;
      const audioSrc = audioEl.currentSrc || audioEl.src;
      if (!audioSrc) return;
      backgroundAudio.start({
        path: filePath,
        name: fileName,
        src: audioSrc,
        currentTime: audioEl.currentTime,
        volume,
        muted,
        rate: audioEl.playbackRate,
        loop: audioEl.loop,
        playing: !audioEl.paused,
      });
      return;
    }

    if (!backgroundAudio.active) return;
    const bgPath = backgroundAudio.path;
    const pos = backgroundAudio.currentTime;
    backgroundAudio.stop();
    if (isAudio && filePath === bgPath && pos > 0) {
      backgroundAudio.queueSeek(bgPath, pos);
    }
  });

  $effect(() => {
    if (playbackPrefs.keepAudio) return;
    untrack(() => backgroundAudio.stop());
  });

  sleepTimer.configure(() => {
    getMediaEl()?.pause();
    backgroundAudio.stop();
    slideshow.stop();
    playing = false;
    if (sleepTimer.closeApp) {
      void closeWindow();
      return;
    }
    showToast({
      message: t("shell.sleep.stoppedPlayback"),
      color: "grey",
      duration: 4000,
    });
  });

  // EQ settings + video EQ on file change
  let lastLoadedPath = "";
  $effect(() => {
    const path = filePath;
    const el = videoEl;
    if (!path || path !== lastLoadedPath) {
      // A file switch or close must not leave a timeline/marker drag and its
      // EQ bypass running against the next file. Keep these out of the
      // effect's dependency graph: hideTsTooltip reads and writes marker state.
      untrack(() => {
        stopCutPreview();
        scrubbing.cleanupWindowListeners();
        isScrubbing = false;
        markerActions.cleanupWindowListeners();
        markerActions.hideTsTooltip();
      });
    }
    if (!path) {
      lastLoadedPath = "";
      return;
    }

    if (path !== lastLoadedPath) {
      lastLoadedPath = path;
      eqStore
        .loadForFile(path)
        .catch((e) => console.error("Failed to load EQ settings:", e));
      effectsStore.loadForFile(path);
    }

    if (isVideo && el && (!isRemote || isDiscPath(filePath))) {
      try {
        eqEngine.connectMediaElement(el);
      } catch (e) {
        console.error("Failed to connect EQ to video element:", e);
      }
    }
  });

  // Bypass EQ during scrubbing
  let scrubbingEqBypassed = $state(false);
  $effect(() => {
    if (isScrubbing) {
      if (!scrubbingEqBypassed) {
        eqEngine.setBypass(true);
        scrubbingEqBypassed = true;
      }
    } else if (scrubbingEqBypassed) {
      eqEngine.setBypass(false);
      scrubbingEqBypassed = false;
    }
  });

  // Close thumbnail bar when library opens
  $effect(() => {
    if (menuStore.libraryOpen) {
      thumbnailBarVisible = false;
    }
  });

  // The viewer is unmounted while the library is open, so media elements never
  // fire load events. Clear the loading border instead of leaving it spinning
  // forever when a background load (e.g. the folder watcher advancing past a
  // deleted file) starts while the library covers the viewer.
  $effect(() => {
    if (menuStore.libraryOpen && isLoadingFile) {
      setMediaState({ isLoadingFile: false, loadingFadingOut: false });
    }
  });

  // Save/restore viewer menu state across library transitions
  let prevLibraryOpen = $state(false);
  $effect(() => {
    if (menuStore.libraryOpen && !prevLibraryOpen) {
      menuStore.saveViewerMenus();
    } else if (!menuStore.libraryOpen && prevLibraryOpen) {
      libraryPropertiesOpen = false;
      library.cancelCollagePick();
      library.clearSearch();
      menuStore.restoreViewerMenus();
    }
    prevLibraryOpen = menuStore.libraryOpen;
  });
</script>

<Shell
  {..._shellProps}
  viewerStateIsFullscreen={viewer.state.isFullscreen}
  viewerFsControlsVisible={viewer.state.fsControlsVisible}
  viewerResetFsTimer={viewer.resetFsTimer}
  viewerToggleFullscreen={handleToggleFullscreen}
  pipActive={pip.state.active}
  pipPhase={pip.state.phase}
  {pipAvailable}
  togglePip={handleTogglePip}
  zoomLevel={viewer.state.zoomLevel}
  zoomLocked={viewer.state.zoomLocked}
  toggleZoomLock={handleToggleZoomLock}
  clipCount={clips.clipCount}
  clipMenuResetKey={clips.clipMenuResetKey}
  triggerClipSegments={clips.triggerSegments}
  clipJobRunning={clips.clipJobRunning}
  clipDeleteOriginal={clips.clipDeleteOriginal}
  clipMergeSegments={clips.clipMergeSegments}
  toggleClipDeleteOriginal={clips.toggleDeleteOriginal}
  toggleClipMergeSegments={clips.toggleMergeSegments}
  clipJobLabel={clips.clipJobLabel}
  cutRegion={clips.cutRegion}
  cutReplaceOriginal={clips.cutReplaceOriginal}
  cutJobRunning={clips.cutJobRunning}
  cutJobLabel={clips.cutJobLabel}
  cutMenuResetKey={clips.cutMenuResetKey}
  toggleCutReplaceOriginal={clips.toggleCutReplaceOriginal}
  {previewCut}
  triggerCut={handleCut}
  {formatTime}
  {isRemote}
  {subtitleBurnPath}
  queueMenuVisible={menuStore.queueMenuVisible}
  sortMode={sort.mode}
  sortDesc={sort.desc}
  sortMenuVisible={sort.menuVisible}
  toggleSortMenu={sort.toggle}
  closeSortMenu={sort.close}
  {...menuBindings}
  contextMenu={contextMenuStore.contextMenu}
  onOpenContextMenu={openContextMenu}
  editMenuVisible={menuStore.editMenuVisible}
  onApply={handleApplyEdits}
  onExport={handleExportEdits}
  onUndo={handleUndo}
  onReset={handleReset}
  onMarkupApply={handleApplyEdits}
  onMarkupExport={handleMarkupExport}
  markupMenuVisible={menuStore.markupMenuVisible}
  effectsMenuVisible={menuStore.effectsMenuVisible}
  equalizerMenuVisible={menuStore.equalizerMenuVisible}
  closeEqualizerMenu={() => (menuStore.equalizerMenuVisible = false)}
  showInExplorer={ctxShowInExplorerFn}
  loadMediaProperties={runLoadMediaProperties}
  onRenamed={async (newPath: string) => {
    await migrateFilePathState(filePath, newPath);
  }}
  onFolderRenamed={async (newFolderPath: string) => {
    await migrateFolderPathState(getParentFolder(filePath), newFolderPath);
  }}
  onFolderMoved={migrateFolderPathState}
  onSelect={navigateToIndex}
  {loadFile}
  onCloseClipDeleteConfirm={() => {
    clips.clipDeleteConfirm.visible = false;
    clips.clipDeleteConfirm.mode = null;
  }}
  onCloseDeleteConfirm={() => (deleteStore.deleteConfirm = false)}
  onCloseProperties={() => (propertiesOpen = false)}
  onCloseShare={() => (shareOpen = false)}
  onUpdateDeleteNoAsk={(v: boolean) => (deleteStore.deleteNoAsk = v)}
  onUpdateDeletePermanently={(v: boolean) =>
    (deleteStore.deletePermanently = v)}
  onCloseContextMenu={forceCloseContextMenu}
  tsTooltip={markerStore.tsTooltip}
  tsEditMenuVisible={markerStore.tsEditMenu.visible}
  tsEditMenu={markerStore.tsEditMenu}
  editingTimestamp={getActiveEditorTimestamp()}
  editingSegment={getActiveEditorSegment()}
  currentTitle={getEditorTitle()}
  volumeTooltipVisible={playbackUI.volumeTooltipVisible}
  volumeTooltipX={playbackUI.volumeTooltipX}
  volumeTooltipY={playbackUI.volumeTooltipY}
  volumeTooltipVertical={playbackUI.volumeTooltipVertical}
  speedTooltipVisible={playbackUI.speedTooltipVisible}
  speedTooltipX={playbackUI.speedTooltipX}
  speedTooltipY={playbackUI.speedTooltipY}
  speedTooltipVertical={playbackUI.speedTooltipVertical}
  playbackSpeed={playbackUI.playbackSpeed}
  timestamps={markerStore.timestamps}
  clipBoundaries={clips.clipBoundaries}
  cutMarkers={clips.cutMarkers}
  resumePoint={markerStore.resumePoint}
  parentFolder={() => getParentFolder(filePath)}
  {invokeOpenDirectory}
  ctxCopyPdfPage={ctxCopyPdfPageFn}
  ctxCopyImage={ctxCopyImageFn}
  ctxCopyFrame={ctxCopyFrameFn}
  ctxCopyAudio={ctxCopyAudioFn}
  ctxRotate={ctxRotateFn}
  ctxFlip={ctxFlipFn}
  ctxEdit={ctxEditFn}
  ctxMarkup={ctxMarkupFn}
  ctxEffects={ctxEffectsFn}
  ctxEqualizer={ctxEqualizerFn}
  ctxProperties={ctxPropertiesFn}
  ctxShare={ctxShareFn}
  ctxSearchPdf={ctxSearchPdfFn}
  ctxSearchComic={ctxSearchComicFn}
  ctxClearMarkers={ctxClearMarkersFn}
  clipDeleteConfirm={clips.clipDeleteConfirm}
  deleteConfirm={deleteStore.deleteConfirm}
  deleteNoAsk={deleteStore.deleteNoAsk}
  deletePermanently={deleteStore.deletePermanently}
  fileExt={() => getFileExt(filePath)}
  corruptionWarning={corruption.state.warning}
  corruptionReason={corruption.state.reason}
  corruptionFixing={corruption.state.fixing}
  corruptionFixError={corruption.state.fixError}
  dismissCorruption={corruption.dismiss}
  fixCopy={() =>
    corruption.fixCopy({
      filePath,
    })}
  fixReplace={() =>
    corruption.fixReplace({
      filePath,
      loadFile,
    })}
>
  {#snippet children()}
    <ViewerArea
      {fileSrc}
      {isVideo}
      {isAudio}
      {isPdf}
      {isComic}
      {comic}
      {fileName}
      {filePath}
      {isRemote}
      bind:viewerEl
      bind:imageEl
      bind:videoEl
      bind:audioEl
      bind:cropContainerEl
      bind:pdfContainerEl
      bind:hoverZone
      {dragDropActive}
      {viewer}
      {style}
      {markup}
      {corruption}
      {slideshow}
      {markerStore}
      {menuStore}
      {sort}
      {discScrubStore}
      {loopModeStore}
      {playbackUI}
      tracks={trackSelection}
      {pickAudioFile}
      {currentIndex}
      {fileList}
      {isGifVideo}
      {playing}
      {muted}
      {volume}
      {isScrubbing}
      bind:volumeTrackEl
      bind:speedTrackEl
      bind:audioLayoutMode
      bind:cassetteFilenameOverflow
      bind:cassetteInfoRowEl
      bind:cdColor
      bind:cdColorIndex
      bind:showCdColorPicker
      {coverArtSrc}
      {navigate}
      {openFileDialog}
      onOpenLink={() => {
        menuStore.networkRequest = "";
        menuStore.networkOpen = true;
      }}
      {toggleThumbnailBar}
      {handleFsPillContext}
      {minimizeWindow}
      {maximizeWindow}
      {closeWindow}
      {startPan}
      {handleViewerScroll}
      toggleFullscreen={handleToggleFullscreen}
      {fsPillEl}
      {onImageLoad}
      onVideoLoad={handleVideoLoad}
      {onAudioLoad}
      {onMediaEnded}
      {timelineProps}
      {playbackProps}
      {clips}
      {setLoopMode}
      {setVolume}
      {toggleMute}
      {togglePlay}
      {addTimestamp}
      {addTimestampAndEdit}
      {addLoopStart}
      {addLoopEnd}
      {getDropOffset}
      {handlePrevClick}
      {handleNextClick}
      onRemoteError={handleRemoteError}
      {toggleTimer}
      {currentTimeDisplay}
      {durationDisplay}
      {timerTooltip}
      {setMediaState}
      {startScrubbing}
      {startDiscScrubbing}
      {toggleVolumeSliderMode}
      {toggleSpeedSliderMode}
      {progress}
      {rawCurrentSecs}
      {rawDurationSecs}
      {onSortChange}
      {pdf}
      onSavePdfForms={pdfActions.saveForms}
      onDiscardPdfForms={pdfActions.discardForms}
      onApplyPdfRedaction={pdfActions.applyRedaction}
      {fileDimensions}
      {fileSize}
      {fileInfoLoading}
      {isLoadingFile}
      {loadingFadingOut}
      {anyMenuOpen}
      {thumbnailBarVisible}
      {resetZoom}
      {audioMarkerProps}
    />
  {/snippet}
</Shell>

<CommandPalette
  actions={configuredKeybind.actions}
  commands={paletteCommands}
  fileKind={paletteFileKind}
  {fileList}
  onOpenFile={(path) => void loadFile(path)}
/>

<QuickHideOverlay
  active={panic.active}
  hint={panicHint}
  onDismiss={togglePanic}
/>

<TransparencyConfirmDialog
  open={editDialogStore.editTransparencyConfirm}
  {fileName}
  fileExtUpper={getFileExt(filePath).toUpperCase()}
  onClose={closeEditTransparencyConfirm}
  onChoice={handleTransparencyChoice}
/>

<ApplyEditDialog
  open={editDialogStore.editApplyConfirm}
  {fileName}
  applyNoAsk={editActions.applyNoAsk}
  backupMode={editing.backupMode}
  keepBackup={editDialogStore.applyKeepBackup}
  onClose={closeEditApplyConfirm}
  onConfirm={handleApplyConfirm}
  onExportInstead={handleApplyExportInstead}
  onUpdateApplyNoAsk={handleUpdateApplyNoAsk}
  onUpdateKeepBackup={(v) => (editDialogStore.applyKeepBackup = v)}
/>

<NetworkDialog
  open={menuStore.networkOpen}
  initialAddress={menuStore.networkRequest}
  onClose={() => (menuStore.networkOpen = false)}
  onOpen={openUrl}
  onPlayDisc={handleDiscPlay}
/>

<SubtitleSearchConfirmDialog
  open={subtitleSearchConfirmOpen}
  name={subtitleSearchName}
  onCancel={() => (subtitleSearchConfirmOpen = false)}
  onConfirm={openSubtitleSearch}
/>

<audio
  bind:this={bgAudioEl}
  hidden
  onplay={() => backgroundAudio.setPlaying(true)}
  onpause={() => backgroundAudio.setPlaying(false)}
  onended={backgroundAudio.handleEnded}
></audio>

{#if backgroundAudio.active && !pip.state.active}
  <NowPlayingPill />
{/if}
