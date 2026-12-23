<script lang="ts">
  import AppMenu from "$lib/features/menus/AppMenu.svelte";
  import MediaBar from "$lib/features/media/MediaBar.svelte";
  import ThumbnailBar from "$lib/features/navigation/ThumbnailBar.svelte";
  import LibraryView from "$lib/features/library/LibraryView.svelte";
  import { library } from "$lib/features/library/library.svelte";
  import {
    deleteStore,
    performMultiDelete,
  } from "$lib/features/file-actions/deleteFile.svelte";
  import Dialog from "$lib/features/dialogs/Dialog.svelte";
  import LibraryPropertiesDialog from "$lib/features/dialogs/LibraryPropertiesDialog.svelte";
  import type { LibraryToolMode } from "$lib/features/library/libraryTools";
  import Tooltip from "$lib/components/Tooltip.svelte";
  import EditMenu from "$lib/features/menus/EditMenu.svelte";
  import MarkupMenu from "$lib/features/menus/MarkupMenu.svelte";
  import EffectsMenu from "$lib/features/menus/EffectsMenu.svelte";
  import EqualizerMenu from "$lib/features/menus/EqualizerMenu.svelte";
  import VisualizerMenu from "$lib/features/visualizer/VisualizerMenu.svelte";
  import SettingsDialog from "$lib/features/dialogs/SettingsDialog.svelte";
  import AccessibilityDialog from "$lib/features/dialogs/AccessibilityDialog.svelte";
  import VisualAlert from "$lib/features/accessibility/VisualAlert.svelte";
  import { accessibility } from "$lib/features/menus/accessibility.svelte";
  import {
    menuStore,
    type FeedbackSection,
  } from "$lib/features/menus/menuVisibility.svelte";
  import HelpDialog from "$lib/features/dialogs/HelpDialog.svelte";
  import AboutDialog from "$lib/features/dialogs/AboutDialog.svelte";
  import FeedbackDialog from "$lib/features/dialogs/FeedbackDialog.svelte";
  import ShortcutCheatSheet from "$lib/features/keybinds/ShortcutCheatSheet.svelte";
  import SleepTimerMenu from "$lib/features/menus/SleepTimerMenu.svelte";
  import SleepTimerIndicator from "$lib/components/SleepTimerIndicator.svelte";
  import DebugOverlay from "$lib/features/debug/DebugOverlay.svelte";
  import { debugPrefs } from "$lib/features/debug/debugPrefs.svelte";
  import ToastStack from "$lib/components/ToastStack.svelte";
  import { fade } from "svelte/transition";
  import { appearance } from "$lib/features/theme/appearance.svelte";
  import type { SortMode } from "$lib/shared/constants";
  import type {
    ContextMenu,
    VideoMarker,
    ClipBoundary,
    CutMarkers,
    CutRegion,
    ComicMetadata,
    MediaProperties,
    PdfDocumentMeta,
  } from "$lib/shared/types";
  import type { ClipDeleteConfirmState } from "$lib/features/media/clips.svelte";
  import type { PipPhase } from "$lib/features/viewer/pip.svelte";
  import type {
    MarkerTooltip,
    MarkerEditMenu,
  } from "$lib/features/markers/markers.svelte";

  let {
    children,
    fileName,
    fileSrc,
    filePath,
    subtitleBurnPath = "",
    isRemote,
    fileList,
    currentIndex,
    isVideo,
    isAudio,
    isPdf,
    isComic,
    playing,
    getMediaEl,
    clearTimestamps,
    clearClips,
    pdfPageCount,
    pdfVersion,
    pdfPageSize,
    pdfDocumentInfo,
    pdfDocumentMeta,
    pdfScale,
    pdfFitScale,
    pdfAutoFit,
    pdfSetScale,
    pdfCurrentPage,
    pdfGoToPage,
    comicCurrentPage,
    comicPageCount,
    comicMetadata,
    comicPageSize,
    comicGoToPage,
    fileDimensions,
    fileSize,
    fileInfoLoading,
    isLoadingFile,
    loadingFadingOut,
    anyMenuOpen,
    viewerStateIsFullscreen,
    viewerFsControlsVisible,
    viewerResetFsTimer,
    viewerToggleFullscreen,
    thumbnailBarVisible,
    zoomLevel,
    zoomLocked,
    adjustZoom,
    toggleZoomLock,
    clipCount,
    clipMenuResetKey,
    triggerClipSegments,
    clipJobRunning,
    clipDeleteOriginal,
    clipMergeSegments,
    toggleClipDeleteOriginal,
    toggleClipMergeSegments,
    clipJobLabel,
    cutRegion,
    cutReplaceOriginal,
    cutJobRunning,
    cutJobLabel,
    cutMenuResetKey,
    toggleCutReplaceOriginal,
    previewCut,
    triggerCut,
    formatTime,
    toggleQueueMenu,
    queueMenuVisible,
    closeQueueMenu,
    toggleThumbnailBar,
    sortMode,
    sortDesc,
    sortMenuVisible,
    toggleSortMenu,
    closeSortMenu,
    onSortChange,
    navigate,
    onRenamed,
    onFolderRenamed,
    onFolderMoved,
    startDrag,
    showFilenameTooltip,
    hideFilenameTooltip,
    closeFile,
    openFileDialog,
    minimizeWindow,
    maximizeWindow,
    closeWindow,
    pipActive,
    pipPhase,
    pipAvailable,
    togglePip,
    appDropdownVisible,
    toggleAppDropdown,
    closeAppDropdown,
    openSettings,
    openAccessibility,
    openHelp,
    openAbout,
    openFeedback,
    openLibrary,
    libraryOpen,
    closeLibrary,
    settingsOpen,
    closeSettings,
    accessibilityOpen,
    closeAccessibility,
    helpOpen,
    closeHelp,
    aboutOpen,
    closeAbout,
    feedbackOpen,
    closeFeedback,
    feedbackSection,
    contextMenu,
    onOpenContextMenu,
    editMenuVisible,
    onApply,
    onExport,
    onUndo,
    onReset,
    onMarkupApply,
    onMarkupExport,
    markupMenuHasEdits,
    onPdfUndoRedaction,
    onPdfSaveAs,
    onPdfResetRedaction,
    onPdfRequestRedactApply,
    markupRedactActive,
    markupRedactionCount,
    closeEditMenu,
    markupMenuVisible,
    closeMarkupMenu,
    effectsMenuVisible,
    closeEffectsMenu,
    equalizerMenuVisible,
    closeEqualizerMenu,
    openConvertedFile,
    showInExplorer,
    onSelect,
    loadFile,
    onCloseClipDeleteConfirm,
    onCloseDeleteConfirm,
    onCloseProperties,
    onCloseShare,
    onUpdateDeleteNoAsk,
    onUpdateDeletePermanently,
    onCloseContextMenu,
    tsTooltip,
    tsEditMenuVisible,
    tsEditMenu,
    editingTimestamp,
    editingSegment,
    currentTitle,
    getTitleEditorWidthCh,
    updateEditorTitle,
    closeTimestampEditor,
    onEditorScissor,
    onEditorDeleteTimestamp,
    onEditorDeleteSegment,
    volumeTooltipVisible,
    volumeTooltipX,
    volumeTooltipY,
    volumeTooltipVertical,
    speedTooltipVisible,
    speedTooltipX,
    speedTooltipY,
    speedTooltipVertical,
    playbackSpeed,
    muted,
    volume,
    setVolume,
    timestamps,
    clipBoundaries,
    cutMarkers,
    resumePoint,
    parentFolder,
    invokeOpenDirectory,
    ctxCopyPdfPage,
    ctxCopyImage,
    ctxCopyFrame,
    ctxCopyAudio,
    ctxRotate,
    ctxFlip,
    ctxEdit,
    ctxMarkup,
    ctxEffects,
    ctxEqualizer,
    ctxProperties,
    ctxSearchPdf,
    ctxSearchComic,
    ctxShare,
    ctxDelete,
    ctxClearMarkers,
    clipDeleteConfirm,
    deleteConfirm,
    deleteNoAsk,
    deletePermanently,
    propertiesOpen,
    libraryPropertiesOpen,
    libraryPropertiesMode,
    shareOpen,
    fileExt,
    fileCreated,
    fileModified,
    durationDisplay,
    audioBitrateDisplay,
    mediaPropsLoading,
    mediaProps,
    loadMediaProperties,
    showValue,
    propsCopyPath,
    propsOpenFolder,
    propsCopyAll,
    copyPropValue,
    onOpenLibraryProperties,
    onCloseLibraryProperties,
    onStartCollagePick,
    onCollagePickDone,
    viewPropsOpenFolder,
    viewPropsCopyPath,
    viewPropsCopyAll,
    performDelete,
    corruptionWarning,
    corruptionReason,
    corruptionFixing,
    corruptionFixError,
    dismissCorruption,
    fixCopy,
    fixReplace,
  }: {
    children: import("svelte").Snippet;
    fileName: string;
    fileSrc: string;
    filePath: string;
    subtitleBurnPath?: string;
    fileList: string[];
    currentIndex: number;
    isVideo: boolean;
    isAudio: boolean;
    isPdf: boolean;
    isComic: boolean;
    isRemote: boolean;
    playing: boolean;
    getMediaEl: () => HTMLMediaElement | null;
    clearTimestamps: () => void;
    clearClips: () => void;
    pdfPageCount: number;
    pdfVersion: string;
    pdfPageSize: string;
    pdfDocumentInfo: string;
    pdfDocumentMeta: PdfDocumentMeta;
    pdfScale: number;
    pdfFitScale: number;
    pdfAutoFit: boolean;
    pdfSetScale: (scale: number) => void;
    pdfCurrentPage: number;
    pdfGoToPage: (page: number) => void;
    comicCurrentPage: number;
    comicPageCount: number;
    comicMetadata: ComicMetadata;
    comicPageSize: string;
    comicGoToPage: (page: number) => void;
    fileDimensions: string;
    fileSize: string;
    fileInfoLoading: boolean;
    isLoadingFile: boolean;
    loadingFadingOut: boolean;
    anyMenuOpen: boolean;
    viewerStateIsFullscreen: boolean;
    viewerFsControlsVisible: boolean;
    viewerResetFsTimer: () => void;
    viewerToggleFullscreen: () => void;
    thumbnailBarVisible: boolean;
    zoomLevel: number;
    zoomLocked: boolean;
    adjustZoom: (delta: number) => void;
    toggleZoomLock: () => void;
    clipCount: number;
    clipMenuResetKey: number;
    triggerClipSegments: () => void;
    clipJobRunning: boolean;
    clipDeleteOriginal: boolean;
    clipMergeSegments: boolean;
    toggleClipDeleteOriginal: () => void;
    toggleClipMergeSegments: () => void;
    clipJobLabel: string;
    cutRegion: CutRegion | null;
    cutReplaceOriginal: boolean;
    cutJobRunning: boolean;
    cutJobLabel: string;
    cutMenuResetKey: number;
    toggleCutReplaceOriginal: () => void;
    previewCut: () => void;
    triggerCut: () => void;
    formatTime: (time: number) => string;
    toggleQueueMenu: () => void;
    queueMenuVisible: boolean;
    closeQueueMenu: () => void;
    toggleThumbnailBar: () => void;
    sortMode: SortMode;
    sortDesc: boolean;
    sortMenuVisible: boolean;
    toggleSortMenu: () => void;
    closeSortMenu: () => void;
    onSortChange: (mode: SortMode, desc: boolean) => void;
    onRenamed: (newPath: string) => Promise<void>;
    onFolderRenamed?: (newFolderPath: string) => void;
    onFolderMoved?: (
      oldFolderPath: string,
      newFolderPath: string,
    ) => void | Promise<void>;
    navigate: (dir: number) => void;
    startDrag: (e: MouseEvent) => void;
    showFilenameTooltip: (e: MouseEvent) => void;
    hideFilenameTooltip: () => void;
    closeFile: () => void;
    openFileDialog: () => void;
    minimizeWindow: () => void;
    maximizeWindow: () => void;
    closeWindow: () => void;
    pipActive: boolean;
    pipPhase: PipPhase;
    pipAvailable: boolean;
    togglePip: () => void;
    appDropdownVisible: boolean;
    toggleAppDropdown: () => void;
    closeAppDropdown: () => void;
    openSettings: () => void;
    openAccessibility: () => void;
    openHelp: () => void;
    openAbout: () => void;
    openFeedback: (section?: FeedbackSection) => void;
    openLibrary: () => void;
    libraryOpen: boolean;
    closeLibrary: () => void;
    settingsOpen: boolean;
    closeSettings: () => void;
    accessibilityOpen: boolean;
    closeAccessibility: () => void;
    helpOpen: boolean;
    closeHelp: () => void;
    aboutOpen: boolean;
    closeAbout: () => void;
    feedbackOpen: boolean;
    closeFeedback: () => void;
    feedbackSection: FeedbackSection | null;
    contextMenu: ContextMenu;
    onOpenContextMenu: (e: MouseEvent) => void;
    editMenuVisible: boolean;
    onApply: () => void;
    onExport: () => void;
    onUndo: () => void;
    onReset: () => void;
    onMarkupApply: () => void;
    onMarkupExport: () => void;
    markupMenuHasEdits: boolean;
    onPdfUndoRedaction: () => void;
    onPdfSaveAs: (
      format: "pdf" | "png" | "jpg" | "webp" | "txt",
      outputPath?: string,
    ) => Promise<void>;
    onPdfResetRedaction: () => void;
    onPdfRequestRedactApply: () => void;
    markupRedactActive: boolean;
    markupRedactionCount: number;
    closeEditMenu: () => void;
    markupMenuVisible: boolean;
    closeMarkupMenu: () => void;
    effectsMenuVisible: boolean;
    closeEffectsMenu: () => void;
    equalizerMenuVisible: boolean;
    closeEqualizerMenu: () => void;
    openConvertedFile: (path: string) => Promise<void>;
    showInExplorer: (path: string) => Promise<void>;
    onSelect: (index: number) => void;
    loadFile: (path: string) => Promise<void>;
    onCloseClipDeleteConfirm: () => void;
    onCloseDeleteConfirm: () => void;
    onCloseProperties: () => void;
    onCloseShare: () => void;
    onUpdateDeleteNoAsk: (v: boolean) => void;
    onUpdateDeletePermanently: (v: boolean) => void;
    onCloseContextMenu: () => void;
    tsTooltip: MarkerTooltip;
    tsEditMenuVisible: boolean;
    tsEditMenu: MarkerEditMenu;
    editingTimestamp: VideoMarker | undefined;
    editingSegment: ClipBoundary | undefined;
    currentTitle: string;
    getTitleEditorWidthCh: (title: string) => number;
    updateEditorTitle: (v: string) => void;
    closeTimestampEditor: () => void;
    onEditorScissor: (kind: "start" | "end") => void;
    onEditorDeleteTimestamp: () => void;
    onEditorDeleteSegment: () => void;
    volumeTooltipVisible: boolean;
    volumeTooltipX: number;
    volumeTooltipY: number;
    volumeTooltipVertical: boolean;
    speedTooltipVisible: boolean;
    speedTooltipX: number;
    speedTooltipY: number;
    speedTooltipVertical: boolean;
    playbackSpeed: number;
    muted: boolean;
    volume: number;
    setVolume: (volume: number) => void;
    timestamps: VideoMarker[];
    clipBoundaries: ClipBoundary[];
    cutMarkers: CutMarkers;
    resumePoint: number | null;
    parentFolder: () => string;
    invokeOpenDirectory: (path: string) => Promise<void>;
    ctxCopyPdfPage: () => void;
    ctxCopyImage: () => void;
    ctxCopyFrame: () => void;
    ctxCopyAudio: () => void;
    ctxRotate: () => void;
    ctxFlip: () => void;
    ctxEdit: () => void;
    ctxMarkup: () => void;
    ctxEffects: () => void;
    ctxEqualizer: () => void;
    ctxProperties: () => void;
    ctxSearchPdf: () => void;
    ctxSearchComic: () => void;
    ctxShare: () => void;
    ctxDelete: () => void;
    ctxClearMarkers: () => void;
    clipDeleteConfirm: ClipDeleteConfirmState;
    deleteConfirm: boolean;
    deleteNoAsk: boolean;
    deletePermanently: boolean;
    propertiesOpen: boolean;
    libraryPropertiesOpen: boolean;
    shareOpen: boolean;
    fileExt: () => string;
    fileCreated: string;
    fileModified: string;
    durationDisplay: string;
    audioBitrateDisplay: string;
    mediaPropsLoading: boolean;
    mediaProps: MediaProperties | null;
    loadMediaProperties: () => Promise<void>;
    showValue: (v: string | undefined) => string;
    propsCopyPath: () => void;
    propsOpenFolder: () => void;
    propsCopyAll: () => void;
    copyPropValue: (v: string) => void;
    onOpenLibraryProperties: () => void;
    onCloseLibraryProperties: () => void;
    libraryPropertiesMode: LibraryToolMode;
    onStartCollagePick: () => void;
    onCollagePickDone: () => void;
    viewPropsOpenFolder: () => void;
    viewPropsCopyPath: () => void;
    viewPropsCopyAll: () => void;
    performDelete: () => void;
    corruptionWarning: boolean;
    corruptionReason: string;
    corruptionFixing: boolean;
    corruptionFixError: string;
    dismissCorruption: () => void;
    fixCopy: () => void;
    fixReplace: () => void;
  } = $props();

  let viewFadeMs = $derived(appearance.reducedMotion ? 0 : 200);

  let editMenuMoved = $state(false);
  let markupMenuMoved = $state(false);
  let effectsMenuMoved = $state(false);
  let equalizerMenuMoved = $state(false);
  let clipMenuMoved = $state(false);
  let clipMenuDismissed = $state(false);

  $effect(() => {
    if (!editMenuVisible) editMenuMoved = false;
  });

  $effect(() => {
    if (!markupMenuVisible) markupMenuMoved = false;
  });

  $effect(() => {
    if (!effectsMenuVisible) effectsMenuMoved = false;
  });

  $effect(() => {
    if (!equalizerMenuVisible) equalizerMenuMoved = false;
  });

  // Clear viewer menu selection state when library opens
  const multiDeleteConfirm = $derived(deleteStore.multiDeleteConfirm);
  const multiDeleteCount = $derived(deleteStore.multiDeletePaths.length);
  const multiDeletePermanently = $derived(deleteStore.multiDeletePermanently);
  const multiDeleteNoAsk = $derived(deleteStore.multiDeleteNoAsk);

  function onPerformMultiDelete() {
    performMultiDelete({
      refreshView: () => {
        library.clearSelection();
        library.triggerRescan();
      },
    });
  }

  function onCloseMultiDeleteConfirm() {
    deleteStore.multiDeleteConfirm = false;
    deleteStore.multiDeletePaths = [];
  }

  function onUpdateMultiDeletePermanently(v: boolean) {
    deleteStore.multiDeletePermanently = v;
  }

  function onUpdateMultiDeleteNoAsk(v: boolean) {
    deleteStore.multiDeleteNoAsk = v;
  }

  $effect(() => {
    if (!libraryOpen) {
      library.clearSelection();
    }
  });

  const selectMenuVisible = $derived(
    libraryOpen && (library.selectedCount > 0 || library.collagePickMode),
  );
  // Minimized while nothing is open, but the enabled state is kept so the
  // bar returns when another file/folder is opened.
  const thumbnailBarShown = $derived(
    thumbnailBarVisible && fileList.length > 0,
  );
  let selectMenuMoved = $state(false);

  $effect(() => {
    if (!selectMenuVisible) selectMenuMoved = false;
  });

  $effect(() => {
    if (clipCount === 0) {
      clipMenuMoved = false;
    }
    clipMenuDismissed = false;
  });

  // Reset clip menu state when a clip marker is dragged
  $effect(() => {
    if (clipMenuResetKey > 0) {
      clipMenuDismissed = false;
      clipMenuMoved = false;
    }
  });

  const MENU_WIDTH = $derived(Math.min(398, window.innerWidth - 30));
  const MENU_GAP = 4;
  const MENU_OUTER_EXTRA = 13;
  const ACTION_BAR_WIDTH = 60;
  const WRAPPER_GAP = 6;
  const PEER_SPACING = $derived(
    MENU_WIDTH +
      MENU_OUTER_EXTRA +
      MENU_GAP +
      (markupMenuHasEdits ? ACTION_BAR_WIDTH + WRAPPER_GAP : 0),
  );

  const clipMenuActive = $derived(clipCount > 0 && !clipMenuDismissed);

  const layoutOffsets = $derived.by(() => {
    const editOpen = editMenuVisible && !editMenuMoved;
    const markupOpen = markupMenuVisible && !markupMenuMoved;
    const effectsOpen = effectsMenuVisible && !effectsMenuMoved;
    const eqOpen = equalizerMenuVisible && !equalizerMenuMoved;
    const clipOpen = clipMenuActive && !clipMenuMoved;

    // Count how many peer menus are open (edit, markup, effects, equalizer)
    const peerCount =
      (editOpen ? 1 : 0) +
      (markupOpen ? 1 : 0) +
      (effectsOpen ? 1 : 0) +
      (eqOpen ? 1 : 0);

    let editOffset = 0;
    let markupOffset = 0;
    let effectsOffset = 0;
    let eqOffset = 0;

    if (peerCount >= 2) {
      const ordered = [
        editOpen ? "edit" : null,
        markupOpen ? "markup" : null,
        effectsOpen ? "effects" : null,
        eqOpen ? "eq" : null,
      ].filter(Boolean) as string[];
      const center = (ordered.length - 1) / 2;
      const offsets: Record<string, number> = {};
      for (let i = 0; i < ordered.length; i++) {
        offsets[ordered[i]] = (i - center) * PEER_SPACING;
      }
      editOffset = offsets["edit"] ?? 0;
      markupOffset = offsets["markup"] ?? 0;
      effectsOffset = offsets["effects"] ?? 0;
      eqOffset = offsets["eq"] ?? 0;
    }

    // Clip shifts based on peer menu presence
    let clipOffset = 0;
    if (clipOpen && peerCount >= 1) {
      if (peerCount === 1) {
        const halfGap = PEER_SPACING / 2;
        if (editOpen) {
          editOffset = -halfGap;
          clipOffset = halfGap;
        } else if (markupOpen) {
          clipOffset = -halfGap;
          markupOffset = halfGap;
        } else if (effectsOpen) {
          clipOffset = -halfGap;
          effectsOffset = halfGap;
        } else if (eqOpen) {
          clipOffset = -halfGap;
          eqOffset = halfGap;
        }
      } else {
        // clip + 2+ peers: shift clip left
        clipOffset = -PEER_SPACING;
      }
    }

    return {
      edit: editOffset,
      clip: clipOffset,
      markup: markupOffset,
      effects: effectsOffset,
      eq: eqOffset,
    };
  });

  const editMenuStyle = $derived.by(() => {
    if (editMenuVisible && !editMenuMoved && layoutOffsets.edit !== 0) {
      return `left: calc(50% + ${layoutOffsets.edit}px);`;
    }
    return "";
  });

  const markupMenuStyle = $derived.by(() => {
    if (markupMenuVisible && !markupMenuMoved && layoutOffsets.markup !== 0) {
      return `left: calc(50% + ${layoutOffsets.markup}px);`;
    }
    return "";
  });

  const effectsMenuStyle = $derived.by(() => {
    if (
      effectsMenuVisible &&
      !effectsMenuMoved &&
      layoutOffsets.effects !== 0
    ) {
      return `left: calc(50% + ${layoutOffsets.effects}px);`;
    }
    return "";
  });

  const equalizerMenuStyle = $derived.by(() => {
    if (equalizerMenuVisible && !equalizerMenuMoved && layoutOffsets.eq !== 0) {
      return `left: calc(50% + ${layoutOffsets.eq}px);`;
    }
    return "";
  });

  const clipMenuStyle = $derived.by(() => {
    if (clipMenuActive && !clipMenuMoved && layoutOffsets.clip !== 0) {
      return `left: calc(50% + ${layoutOffsets.clip}px);`;
    }
    return "";
  });

  $effect(() => {
    if (!editMenuVisible || !markupMenuVisible) return;

    const getMenus = () => [
      {
        wrapper: document.querySelector(".edit-menu-wrapper-edit"),
        element: document.querySelector(".edit-menu-wrapper-edit .ctx-close"),
        close: closeEditMenu,
      },
      {
        wrapper: document.querySelector(".markup-menu-wrapper-markup"),
        element: document.querySelector(
          ".markup-menu-wrapper-markup .ctx-close",
        ),
        close: closeMarkupMenu,
      },
    ];

    const isInside = (element: Element | null, target: EventTarget | null) =>
      target instanceof Node && element?.contains(target);

    const containsPoint = (element: Element | null, x: number, y: number) => {
      if (!element) return false;
      const rect = element.getBoundingClientRect();
      return (
        x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom
      );
    };

    const clearHoverState = () => {
      for (const { wrapper } of getMenus()) {
        wrapper?.classList.remove("menu-control-hover", "close-target-hover");
      }
    };

    const handlePointerMove = (event: PointerEvent) => {
      const menus = getMenus();
      const target = event.target;
      const hoveredControl =
        target instanceof Element
          ? target.closest(".ctx-pin, .ctx-close")
          : null;
      const hoveredWrapper = hoveredControl?.closest(
        ".edit-menu-wrapper-edit, .markup-menu-wrapper-markup",
      );
      const closeTarget =
        menus.find(({ element }) => isInside(element, target)) ??
        menus.find(({ element }) =>
          containsPoint(element, event.clientX, event.clientY),
        );

      for (const menu of menus) {
        const active = menu.wrapper === hoveredWrapper || menu === closeTarget;
        menu.wrapper?.classList.toggle("menu-control-hover", active);
        menu.wrapper?.classList.toggle(
          "close-target-hover",
          menu === closeTarget && !isInside(menu.element, target),
        );
      }
    };

    const handleOverlappedMenuClose = (event: MouseEvent) => {
      const menus = getMenus();
      if (menus.some(({ element }) => isInside(element, event.target))) return;

      const overlappedClose = menus.find(({ element }) =>
        containsPoint(element, event.clientX, event.clientY),
      );
      if (!overlappedClose) return;

      event.preventDefault();
      event.stopImmediatePropagation();
      overlappedClose.close();
    };

    window.addEventListener("pointermove", handlePointerMove, true);
    window.addEventListener("mouseleave", clearHoverState);
    window.addEventListener("click", handleOverlappedMenuClose, true);
    return () => {
      clearHoverState();
      window.removeEventListener("pointermove", handlePointerMove, true);
      window.removeEventListener("mouseleave", clearHoverState);
      window.removeEventListener("click", handleOverlappedMenuClose, true);
    };
  });

  let mainEl = $state<HTMLElement | null>(null);
  let filterEl = $state<HTMLDivElement | null>(null);

  $effect(() => {
    if (filterEl) {
      filterEl.setAttribute("data-colorblind", accessibility.colorBlindMode);
    }
  });
</script>

<!-- Daltonization correction filters (Fidaner/Walowit/Yun pipeline).
     Each is a single precomputed matrix: M = I + strength * M_redist * (I - M_machado).
     strength = 0.75. Math in linearRGB (browser handles sRGB conversion via color-interpolation-filters). -->
<svg aria-hidden="true" style="position:absolute;width:0;height:0">
  <defs>
    <filter id="cvd-protanopia" color-interpolation-filters="linearRGB">
      <feColorMatrix
        type="matrix"
        values="1 0 0 0 0 -0.1912 1.1912 0 0 0 0.2273 -0.4088 1.1815 0 0 0 0 0 1 0"
      />
    </filter>
    <filter id="cvd-deuteranopia" color-interpolation-filters="linearRGB">
      <feColorMatrix
        type="matrix"
        values="1 0 0 0 0 -0.3281 1.3281 0 0 0 0.1969 -0.4219 1.225 0 0 0 0 0 1 0"
      />
    </filter>
    <filter id="cvd-tritanopia" color-interpolation-filters="linearRGB">
      <feColorMatrix
        type="matrix"
        values="1.0375 -0.2869 0.2494 0 0 0 1.1759 -0.1759 0 0 0 0 1 0 0 0 0 0 1 0"
      />
    </filter>
  </defs>
</svg>

<main
  bind:this={mainEl}
  class:fullscreen={viewerStateIsFullscreen}
  class:pip={pipActive && pipPhase !== "expanding"}
  class:pip-entering={pipPhase === "entering"}
  class:pip-moving={pipPhase === "moving"}
  class:pip-returning={pipPhase === "returning"}
  class:pip-expanding={pipPhase === "expanding"}
  class:pip-revealing={pipPhase === "revealing"}
  class:menu-open={anyMenuOpen}
  class:subtitle-menu-open={menuStore.subtitleMenuOpen}
  class:thumbnail-bar-open={thumbnailBarShown &&
    (!pipActive || pipPhase === "entering" || pipPhase === "expanding")}
  class:is-audio={isAudio}
  class:library-mode={libraryOpen}
  class:fs-controls-hidden={viewerStateIsFullscreen &&
    thumbnailBarShown &&
    !viewerFsControlsVisible}
  onmousemove={viewerStateIsFullscreen ? viewerResetFsTimer : undefined}
  ondrop={(e) => e.preventDefault()}
  ondragover={(e) => e.preventDefault()}
  oncontextmenu={onOpenContextMenu}
>
  <AppMenu
    {fileName}
    {fileSrc}
    {filePath}
    {onRenamed}
    {onFolderRenamed}
    {startDrag}
    {showFilenameTooltip}
    {hideFilenameTooltip}
    {closeFile}
    {openFileDialog}
    {minimizeWindow}
    {maximizeWindow}
    {closeWindow}
    {pipActive}
    {pipAvailable}
    onTogglePip={togglePip}
    dropdownVisible={appDropdownVisible}
    onToggleDropdown={toggleAppDropdown}
    onCloseDropdown={closeAppDropdown}
    onOpenSettings={openSettings}
    onOpenAccessibility={openAccessibility}
    onOpenHelp={openHelp}
    onOpenAbout={openAbout}
    onOpenFeedback={openFeedback}
    onOpenLibrary={openLibrary}
    {libraryOpen}
    onCloseLibrary={closeLibrary}
    {parentFolder}
  />

  <div
    bind:this={filterEl}
    class:pip-expand-overflow={pipPhase === "expanding"}
    style="flex: 1; display: flex; flex-direction: column; overflow: hidden;"
  >
    <div
      class:pip-expand-overflow={pipPhase === "expanding"}
      style="flex: 1; display: grid; grid-template: 1fr / 1fr; overflow: hidden;"
    >
      {#if libraryOpen}
        <div
          transition:fade={{ duration: viewFadeMs }}
          style="grid-area: 1 / 1; display: flex; flex-direction: column; overflow: hidden;"
        >
          <LibraryView
            {fileList}
            {currentIndex}
            selectMode={library.selectedCount > 0 || library.collagePickMode}
            {onFolderMoved}
            onSelect={async (path) => {
              const idx = fileList.indexOf(path);
              if (idx !== -1) {
                onSelect(idx);
              } else {
                await loadFile(path);
              }
              closeLibrary();
            }}
            onClose={closeLibrary}
          />
        </div>
      {:else}
        <div
          transition:fade={{ duration: viewFadeMs }}
          class:pip-expand-overflow={pipPhase === "expanding"}
          style="grid-area: 1 / 1; display: flex; flex-direction: column; overflow: hidden;"
        >
          {@render children?.()}
        </div>
      {/if}
    </div>
  </div>

  <MediaBar
    {fileList}
    fileListLength={fileList.length}
    {currentIndex}
    {fileDimensions}
    {fileSize}
    {fileInfoLoading}
    {fileName}
    {fileSrc}
    onOpenProperties={ctxProperties}
    {onOpenLibraryProperties}
    {zoomLevel}
    {zoomLocked}
    {adjustZoom}
    {toggleZoomLock}
    toggleFullscreen={viewerToggleFullscreen}
    {isVideo}
    {isAudio}
    {volume}
    {muted}
    {setVolume}
    {isPdf}
    {pdfScale}
    {pdfFitScale}
    {pdfAutoFit}
    {pdfSetScale}
    {pdfCurrentPage}
    {pdfPageCount}
    {pdfGoToPage}
    {isComic}
    {comicCurrentPage}
    {comicPageCount}
    {comicGoToPage}
    {durationDisplay}
    {audioBitrateDisplay}
    {clipCount}
    {triggerClipSegments}
    {clipJobRunning}
    {clipDeleteOriginal}
    {clipMergeSegments}
    {toggleClipDeleteOriginal}
    {toggleClipMergeSegments}
    {clipJobLabel}
    {cutRegion}
    {cutReplaceOriginal}
    {cutJobRunning}
    {cutJobLabel}
    {cutMenuResetKey}
    {toggleCutReplaceOriginal}
    {previewCut}
    {triggerCut}
    {formatTime}
    {isRemote}
    {toggleQueueMenu}
    {queueMenuVisible}
    {closeQueueMenu}
    {thumbnailBarVisible}
    {toggleThumbnailBar}
    {sortMode}
    {sortDesc}
    {sortMenuVisible}
    {toggleSortMenu}
    {closeSortMenu}
    {onSortChange}
    {editMenuVisible}
    {markupMenuVisible}
    {editMenuMoved}
    {markupMenuMoved}
    {clipMenuMoved}
    {clipMenuResetKey}
    onClipMenuMoved={() => (clipMenuMoved = true)}
    onClipMenuDismissed={() => (clipMenuDismissed = true)}
    clipMenuDismissed
    editMenuStyleOverride={editMenuStyle}
    markupMenuStyleOverride={markupMenuStyle}
    clipMenuStyleOverride={clipMenuStyle}
    fullscreen={viewerStateIsFullscreen}
    {libraryOpen}
    selectedCount={library.selectedCount}
    allFilesSelected={library.visibleFiles.length > 0 &&
      library.visibleFiles.every((path) => library.isSelected(path))}
    {selectMenuVisible}
    getSelectedPaths={library.getSelectedPaths}
    onSelectAll={() => library.selectRange(library.visibleFiles)}
    onClearSelection={() => library.clearSelection()}
    onCloseSelectMenu={() => library.clearSelection()}
    onSelectMenuMoved={() => (selectMenuMoved = true)}
    {onCollagePickDone}
  />

  <ThumbnailBar
    {fileList}
    {currentIndex}
    visible={thumbnailBarShown &&
      (!pipActive || pipPhase === "entering" || pipPhase === "expanding")}
    {onSelect}
    fullscreen={viewerStateIsFullscreen}
  />

  {#if isLoadingFile}
    <div class="border-sweep" class:fading={loadingFadingOut}></div>
  {/if}

  <Dialog
    {contextMenu}
    {isVideo}
    {isAudio}
    {isPdf}
    {isComic}
    {isRemote}
    {getMediaEl}
    {pdfPageCount}
    {pdfCurrentPage}
    {pdfVersion}
    {pdfPageSize}
    {pdfDocumentInfo}
    {pdfDocumentMeta}
    {comicPageCount}
    {comicMetadata}
    {comicPageSize}
    {onPdfSaveAs}
    {timestamps}
    {clipBoundaries}
    {cutMarkers}
    {resumePoint}
    {clipDeleteConfirm}
    {deleteConfirm}
    {propertiesOpen}
    {deleteNoAsk}
    {deletePermanently}
    {fileName}
    {filePath}
    {subtitleBurnPath}
    {fileExt}
    {fileDimensions}
    {fileSize}
    {fileCreated}
    {fileModified}
    {durationDisplay}
    {mediaPropsLoading}
    {mediaProps}
    {loadMediaProperties}
    {showValue}
    {propsCopyPath}
    {propsOpenFolder}
    {propsCopyAll}
    {copyPropValue}
    {performDelete}
    {parentFolder}
    {invokeOpenDirectory}
    {ctxCopyPdfPage}
    {ctxCopyImage}
    {ctxCopyFrame}
    {ctxCopyAudio}
    {ctxRotate}
    {ctxFlip}
    {ctxEdit}
    {ctxMarkup}
    {ctxEffects}
    {ctxEqualizer}
    {ctxProperties}
    {ctxSearchPdf}
    {ctxSearchComic}
    {ctxShare}
    {ctxDelete}
    {ctxClearMarkers}
    closeClipDeleteConfirm={onCloseClipDeleteConfirm}
    closeDeleteConfirm={onCloseDeleteConfirm}
    {multiDeleteConfirm}
    {multiDeleteCount}
    {multiDeletePermanently}
    {multiDeleteNoAsk}
    performMultiDelete={onPerformMultiDelete}
    closeMultiDeleteConfirm={onCloseMultiDeleteConfirm}
    updateMultiDeletePermanently={onUpdateMultiDeletePermanently}
    updateMultiDeleteNoAsk={onUpdateMultiDeleteNoAsk}
    closeProperties={onCloseProperties}
    closeShare={onCloseShare}
    {shareOpen}
    updateDeleteNoAsk={onUpdateDeleteNoAsk}
    updateDeletePermanently={onUpdateDeletePermanently}
    onClose={onCloseContextMenu}
    {corruptionWarning}
    {corruptionReason}
    {corruptionFixing}
    {corruptionFixError}
    {dismissCorruption}
    {fixCopy}
    {fixReplace}
  />

  <LibraryPropertiesDialog
    open={libraryPropertiesOpen}
    openMode={libraryPropertiesMode}
    viewInfo={library.viewInfo}
    files={libraryOpen ? library.visibleFiles : fileList}
    onClose={onCloseLibraryProperties}
    onOpenFolder={viewPropsOpenFolder}
    onCopyPath={viewPropsCopyPath}
    onCopyAll={viewPropsCopyAll}
    {onStartCollagePick}
    {copyPropValue}
  />

  <ToastStack />
  <VisualAlert />

  <SleepTimerMenu
    visible={menuStore.sleepTimerMenuVisible}
    onClose={() => (menuStore.sleepTimerMenuVisible = false)}
  />
  <SleepTimerIndicator
    onOpen={() => (menuStore.sleepTimerMenuVisible = true)}
  />

  <EditMenu
    visible={editMenuVisible}
    onClose={closeEditMenu}
    onMoved={() => (editMenuMoved = true)}
    styleOverride={editMenuStyle}
    {onApply}
    {onExport}
    {onUndo}
    {onReset}
  />

  <MarkupMenu
    visible={markupMenuVisible}
    peerMenuOpen={editMenuVisible && !editMenuMoved && markupMenuHasEdits}
    onClose={closeMarkupMenu}
    onMoved={() => (markupMenuMoved = true)}
    styleOverride={markupMenuStyle}
    {onUndo}
    {onReset}
    onApply={onMarkupApply}
    onExport={onMarkupExport}
    redactActive={markupRedactActive}
    redactionCount={markupRedactionCount}
    onUndoRedaction={onPdfUndoRedaction}
    onResetRedaction={onPdfResetRedaction}
    onRequestRedactionApply={onPdfRequestRedactApply}
  />

  <EffectsMenu
    visible={effectsMenuVisible}
    onClose={closeEffectsMenu}
    onMoved={() => (effectsMenuMoved = true)}
    styleOverride={effectsMenuStyle}
    {filePath}
  />

  <EqualizerMenu
    visible={equalizerMenuVisible}
    onClose={closeEqualizerMenu}
    onMoved={() => (equalizerMenuMoved = true)}
    styleOverride={equalizerMenuStyle}
    {isVideo}
  />

  <VisualizerMenu type="pulse" />
  <VisualizerMenu type="spectrum" />
  <VisualizerMenu type="heartbeat" />
  <VisualizerMenu type="diamonds" />

  {#key menuStore.settingsInstance}
    <SettingsDialog
      {settingsOpen}
      closeSettings={() => closeSettings()}
      fileInfo={{
        fileName,
        filePath,
        fileSize,
        fileDimensions,
        fileCreated,
        fileModified,
        mediaProps,
        isVideo,
        isAudio,
        isPdf,
        index: currentIndex,
        count: fileList.length,
      }}
      {clearTimestamps}
      {clearClips}
      {clipDeleteOriginal}
      {toggleClipDeleteOriginal}
    />
  {/key}
  {#key menuStore.accessibilityInstance}
    <AccessibilityDialog
      {accessibilityOpen}
      closeAccessibility={() => closeAccessibility()}
    />
  {/key}
  {#key menuStore.helpInstance}
    <HelpDialog {helpOpen} closeHelp={() => closeHelp()} />
  {/key}
  {#key menuStore.aboutInstance}
    <AboutDialog
      {aboutOpen}
      closeAbout={() => closeAbout()}
      onReportIssue={() => {
        closeAbout();
        openFeedback("bug");
      }}
    />
  {/key}
  {#key menuStore.feedbackInstance}
    <FeedbackDialog
      {feedbackOpen}
      initialSection={feedbackSection}
      closeFeedback={() => closeFeedback()}
    />
  {/key}

  <ShortcutCheatSheet />

  {#if debugPrefs.overlayOpen}
    <DebugOverlay
      {fileName}
      {filePath}
      {isVideo}
      {isAudio}
      {isPdf}
      {playing}
      {getMediaEl}
      {fileDimensions}
      {zoomLevel}
      {playbackSpeed}
      {durationDisplay}
    />
  {/if}

  <Tooltip
    {tsTooltip}
    {tsEditMenuVisible}
    {volumeTooltipVisible}
    {volumeTooltipX}
    {volumeTooltipY}
    {volumeTooltipVertical}
    {speedTooltipVisible}
    {speedTooltipX}
    {speedTooltipY}
    {speedTooltipVertical}
    {playbackSpeed}
    {muted}
    {volume}
    {tsEditMenu}
    {editingTimestamp}
    {editingSegment}
    {currentTitle}
    {updateEditorTitle}
    {closeTimestampEditor}
    {onEditorScissor}
    {onEditorDeleteTimestamp}
    {onEditorDeleteSegment}
  />
</main>
