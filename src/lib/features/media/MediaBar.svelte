<script lang="ts">
  import { tick } from "svelte";
  import { fly, scale } from "svelte/transition";
  import QueueMenu from "$lib/features/menus/QueueMenu.svelte";
  import SelectMenu from "$lib/features/menus/SelectMenu.svelte";
  import { slideshow } from "$lib/features/media/slideshow.svelte";
  import { queue } from "$lib/features/media/queue.svelte";
  import { streamRecording } from "$lib/features/media/streamRecording.svelte";
  import SortMenu from "$lib/features/navigation/SortMenu.svelte";
  import ViewMenu from "$lib/features/navigation/ViewMenu.svelte";
  import CutPanel from "$lib/features/media/CutPanel.svelte";
  import { library } from "$lib/features/library/library.svelte";
  import { SORT_MODES } from "$lib/shared/constants";
  import type { SortMode } from "$lib/shared/constants";
  import { keybindStore } from "$lib/features/keybinds/keybindStore.svelte";
  import { accessibility } from "$lib/features/menus/accessibility.svelte";
  import { isHlsUrl } from "$lib/shared/mediaKind";
  import { locale } from "$lib/features/i18n/locale.svelte";
  import { formatByteSize } from "$lib/shared/fileMeta";
  import type { CutRegion } from "$lib/shared/types";

  const t = locale.t;
  const tp = locale.tp;

  function shortcutSuffix(id: string): string {
    const label = keybindStore.label(id);
    return label ? ` (${label})` : "";
  }

  const SORT_LABEL_KEYS: Record<string, string> = {
    name: "menus.sort.name",
    "date-modified": "menus.sort.date-modified",
    size: "menus.sort.size",
    type: "menus.sort.type",
  };

  const BASE_SORT_MODES = $derived(
    SORT_MODES.map((mode) => ({
      value: mode.value,
      label: t(SORT_LABEL_KEYS[mode.value] ?? "menus.sort.name"),
    })),
  );

  const RECENTS_SORT_MODES = $derived([
    { value: "date-opened", label: t("media.bar.sortDateOpened") },
    ...BASE_SORT_MODES,
  ]);

  const COLLECTIONS_SORT_MODES = $derived([
    { value: "date-created", label: t("media.bar.sortDateCreated") },
    ...BASE_SORT_MODES,
  ]);

  const FAVORITES_SORT_MODES = $derived([
    { value: "date-favorited", label: t("media.bar.sortDateFavorited") },
    ...BASE_SORT_MODES,
  ]);

  function toggleDividers() {
    library.setDividersOn(!library.dividersOn);
  }

  function toggleNames() {
    library.setNamesOn(!library.namesOn);
  }

  const SORT_ICONS: Record<string, string> = {
    name: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="4" y1="6" x2="20" y2="6"/><line x1="4" y1="12" x2="20" y2="12"/><line x1="4" y1="18" x2="14" y2="18"/></svg>`,
    "date-modified": `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="18" rx="2" ry="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>`,
    size: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><ellipse cx="12" cy="5" rx="9" ry="3"/><path d="M21 12c0 1.66-4 3-9 3s-9-1.34-9-3"/><path d="M3 5v14c0 1.66 4 3 9 3s9-1.34 9-3V5"/></svg>`,
    type: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/></svg>`,
    "date-opened": `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>`,
    "date-created": `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="12" y1="18" x2="12" y2="12"/><line x1="9" y1="15" x2="15" y2="15"/></svg>`,
    "date-favorited": `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>`,
  };

  const VIEW_ICONS: Record<string, string> = {
    grid: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/></svg>`,
    list: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="8" y1="6" x2="21" y2="6"/><line x1="8" y1="12" x2="21" y2="12"/><line x1="8" y1="18" x2="21" y2="18"/><line x1="3" y1="6" x2="3.01" y2="6"/><line x1="3" y1="12" x2="3.01" y2="12"/><line x1="3" y1="18" x2="3.01" y2="18"/></svg>`,
    river: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2 6c.6.5 1.2 1 2.5 1C7 7 7 5 9.5 5c2.6 0 2.4 2 5 2 2.5 0 2.5-2 5-2 1.3 0 1.9.5 2.5 1"/><path d="M2 12c.6.5 1.2 1 2.5 1 2.5 0 2.5-2 5-2 2.6 0 2.4 2 5 2 2.5 0 2.5-2 5-2 1.3 0 1.9.5 2.5 1"/><path d="M2 18c.6.5 1.2 1 2.5 1 2.5 0 2.5-2 5-2 2.6 0 2.4 2 5 2 2.5 0 2.5-2 5-2 1.3 0 1.9.5 2.5 1"/></svg>`,
    filmstrip: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="4" width="20" height="16" rx="2"/><line x1="2" y1="8" x2="22" y2="8"/><line x1="2" y1="16" x2="22" y2="16"/><line x1="7" y1="4" x2="7" y2="8"/><line x1="12" y1="4" x2="12" y2="8"/><line x1="17" y1="4" x2="17" y2="8"/><line x1="7" y1="16" x2="7" y2="20"/><line x1="12" y1="16" x2="12" y2="20"/><line x1="17" y1="16" x2="17" y2="20"/></svg>`,
  };

  let dismissed = $state(false);
  let pinned = $state(false);
  let clipMenuElement = $state<HTMLElement | null>(null);
  let clipPanelHeight = $state(0);
  let cutDismissed = $state(false);
  let filePositionTooltipVisible = $state(true);
  let sortMenuX = $state(0);
  let sortMenuY = $state(0);

  let libSortMenuVisible = $state(false);
  let libSortMenuX = $state(0);
  let libSortMenuY = $state(0);

  let viewMenuVisible = $state(false);
  let viewMenuX = $state(0);
  let viewMenuY = $state(0);

  function clampClipMenuPosition() {
    const menu = clipMenuElement;
    if (!menu) return;
    const rect = menu.getBoundingClientRect();
    const maxLeft = Math.max(0, window.innerWidth - rect.width);
    const maxTop = Math.max(0, window.innerHeight - rect.height);
    const left = Math.max(0, Math.min(rect.left, maxLeft));
    const top = Math.max(0, Math.min(rect.top, maxTop));
    if (left !== rect.left) {
      menu.style.left = `${left}px`;
      menu.style.transform = "none";
    }
    if (top !== rect.top) menu.style.top = `${top}px`;
  }

  $effect(() => {
    if (dismissed) {
      pinned = false;
    }
  });

  let {
    fileList,
    fileListLength,
    currentIndex,
    fileDimensions,
    fileSize,
    fileInfoLoading,
    fileName,
    fileSrc,
    onOpenProperties,
    onOpenLibraryProperties,
    zoomLevel,
    zoomLocked,
    toggleZoomLock,
    toggleFullscreen,
    isVideo,
    isAudio,
    volume = 1,
    muted = false,
    setVolume,
    isPdf = false,
    pdfScale = 1,
    pdfFitScale = 1,
    pdfAutoFit = false,
    pdfSetScale,
    pdfCurrentPage = 1,
    pdfPageCount = 0,
    pdfGoToPage = () => {},
    isComic = false,
    comicCurrentPage = 1,
    comicPageCount = 0,
    comicGoToPage = () => {},
    adjustZoom,
    durationDisplay,
    audioBitrateDisplay,
    fullscreen = false,
    clipCount,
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
    isRemote = false,
    toggleQueueMenu,
    queueMenuVisible,
    closeQueueMenu,
    thumbnailBarVisible,
    toggleThumbnailBar,
    sortMode,
    sortDesc,
    sortMenuVisible,
    toggleSortMenu,
    closeSortMenu,
    onSortChange,
    editMenuVisible = false,
    markupMenuVisible = false,
    editMenuMoved = false,
    markupMenuMoved = false,
    clipMenuMoved = false,
    clipMenuResetKey = 0,
    onClipMenuMoved,
    onClipMenuDismissed,
    clipMenuDismissed = false,
    editMenuStyleOverride = "",
    markupMenuStyleOverride = "",
    clipMenuStyleOverride = "",
    libraryOpen = false,
    selectedCount = 0,
    allFilesSelected = false,
    selectMenuVisible = false,
    getSelectedPaths,
    onSelectAll,
    onClearSelection,
    onCloseSelectMenu,
    onSelectMenuMoved,
    onCollagePickDone,
  }: {
    fileList: string[];
    fileListLength: number;
    currentIndex: number;
    fileDimensions: string;
    fileSize: string;
    fileInfoLoading: boolean;
    fileName: string;
    fileSrc: string;
    onOpenProperties: () => void;
    onOpenLibraryProperties: () => void;
    zoomLevel: number;
    zoomLocked: boolean;
    toggleZoomLock?: () => void;
    toggleFullscreen: () => void;
    isVideo: boolean;
    isAudio: boolean;
    volume?: number;
    muted?: boolean;
    setVolume: (volume: number) => void;
    isPdf?: boolean;
    pdfScale?: number;
    pdfFitScale?: number;
    pdfAutoFit?: boolean;
    pdfSetScale: (scale: number) => void;
    pdfCurrentPage?: number;
    pdfPageCount?: number;
    pdfGoToPage?: (page: number) => void;
    isComic?: boolean;
    comicCurrentPage?: number;
    comicPageCount?: number;
    comicGoToPage?: (page: number) => void;
    adjustZoom: (delta: number) => void;
    durationDisplay: string;
    audioBitrateDisplay: string;
    fullscreen?: boolean;
    clipCount: number;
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
    isRemote?: boolean;
    toggleQueueMenu: () => void;
    queueMenuVisible: boolean;
    closeQueueMenu: () => void;
    thumbnailBarVisible: boolean;
    toggleThumbnailBar: () => void;
    sortMode: SortMode;
    sortDesc: boolean;
    sortMenuVisible: boolean;
    toggleSortMenu: () => void;
    closeSortMenu: () => void;
    onSortChange: (mode: SortMode, desc: boolean) => void;
    editMenuVisible?: boolean;
    markupMenuVisible?: boolean;
    editMenuMoved?: boolean;
    markupMenuMoved?: boolean;
    clipMenuMoved?: boolean;
    clipMenuResetKey?: number;
    onClipMenuMoved?: () => void;
    onClipMenuDismissed?: () => void;
    clipMenuDismissed?: boolean;
    editMenuStyleOverride?: string;
    markupMenuStyleOverride?: string;
    clipMenuStyleOverride?: string;
    libraryOpen?: boolean;
    selectedCount?: number;
    allFilesSelected?: boolean;
    selectMenuVisible?: boolean;
    getSelectedPaths?: () => string[];
    onSelectAll?: () => void;
    onClearSelection?: () => void;
    onCloseSelectMenu?: () => void;
    onSelectMenuMoved?: () => void;
    onCollagePickDone?: () => void;
  } = $props();

  $effect(() => {
    streamRecording.stopIfSourceChanged(fileSrc);
  });

  const canRecordSource = $derived(
    isRemote &&
      isVideo &&
      !!fileSrc &&
      (isHlsUrl(fileSrc) || /^(rtsp|rtmp|udp|rtp):/i.test(fileSrc)),
  );

  let previousLibraryOpen: boolean | null = null;
  $effect(() => {
    if (previousLibraryOpen !== null && previousLibraryOpen !== libraryOpen) {
      libSortMenuVisible = false;
      viewMenuVisible = false;
      closeSortMenu();
    }
    previousLibraryOpen = libraryOpen;
  });

  $effect(() => {
    if (
      !(isVideo || isAudio) ||
      clipCount <= 0 ||
      dismissed ||
      !clipMenuElement
    )
      return;
    void clipMenuStyleOverride;
    const frame = requestAnimationFrame(clampClipMenuPosition);
    return () => cancelAnimationFrame(frame);
  });

  $effect(() => {
    if (clipCount > 0) dismissed = false;
  });

  // Reopen clip menu when a clip marker is dragged on the timeline
  $effect(() => {
    if (clipMenuResetKey && clipMenuResetKey > 0) {
      dismissed = false;
    }
  });

  $effect(() => {
    void cutMenuResetKey;
    cutDismissed = false;
  });

  $effect(() => {
    if (!cutRegion) cutDismissed = false;
  });

  $effect(() => {
    const el = clipMenuElement;
    if (!el || clipCount <= 0 || dismissed || !cutRegion) {
      clipPanelHeight = 0;
      return;
    }
    void clipJobRunning;
    const frame = requestAnimationFrame(() => {
      clipPanelHeight = el.offsetHeight;
    });
    return () => cancelAnimationFrame(frame);
  });

  const cutPanelVisible = $derived(
    (isVideo || isAudio) && !!cutRegion && !isRemote && !cutDismissed,
  );
  const cutPanelTop = $derived(
    42 +
      ((isVideo || isAudio) && clipCount > 0 && !dismissed
        ? clipPanelHeight + 8
        : 0),
  );

  const paged = $derived(isPdf || isComic);
  const pagedCurrentPage = $derived(
    isComic ? comicCurrentPage : pdfCurrentPage,
  );
  const pagedPageCount = $derived(isComic ? comicPageCount : pdfPageCount);
  // Split the localized "Page {current} of {total}" label so only the current
  // page number swaps between the label button and the edit field.
  const PAGE_CURRENT_TOKEN = "\uE000";
  const PAGE_TOTAL_TOKEN = "\uE001";
  const pageOfParts = $derived(
    t("shell.viewer.pdf.pageOf", {
      current: PAGE_CURRENT_TOKEN,
      total: PAGE_TOTAL_TOKEN,
    }).split(PAGE_CURRENT_TOKEN),
  );
  const pagePrefix = $derived(
    (pageOfParts[0] ?? "").split(PAGE_TOTAL_TOKEN).join(String(pagedPageCount)),
  );
  const pageSuffix = $derived(
    (pageOfParts[1] ?? "").split(PAGE_TOTAL_TOKEN).join(String(pagedPageCount)),
  );

  let zoomMenuVisible = $state(false);
  let zoomTooltipVisible = $state(true);
  let zoomRepeatDelay: ReturnType<typeof setTimeout> | null = null;
  let zoomRepeatInterval: ReturnType<typeof setInterval> | null = null;
  // Matches the width transition on .pdf-info-input in layout.css.
  const INFO_PAGE_CLOSE_MS = 190;
  let infoPageEditing = $state(false);
  let infoPageClosing = $state(false);
  let infoPageValue = $state("");
  let infoPageWidth = $state(0);
  let infoPageInputEl: HTMLInputElement | null = $state(null);
  let infoPageCloseTimer: ReturnType<typeof setTimeout> | null = null;
  let infoPageMeasureCtx: CanvasRenderingContext2D | null = null;
  let volumeMenuVisible = $state(false);
  let volumeTooltipVisible = $state(true);
  let volumeRepeatDelay: ReturnType<typeof setTimeout> | null = null;
  let volumeRepeatInterval: ReturnType<typeof setInterval> | null = null;

  function adjustZoomBy(delta: number) {
    if (isPdf) {
      if (zoomLocked) {
        pdfSetScale(pdfScale + delta / 100);
        return;
      }

      const currentZoom = pdfAutoFit ? 100 : (pdfScale / pdfFitScale) * 100;
      const nextZoom = Math.max(100, currentZoom + delta);
      pdfSetScale((pdfFitScale * nextZoom) / 100);
      return;
    }

    adjustZoom(delta);
  }

  function toggleZoomMenu() {
    zoomMenuVisible = !zoomMenuVisible;
    if (zoomMenuVisible) zoomTooltipVisible = false;
  }

  function handleZoomMouseEnter() {
    zoomTooltipVisible = true;
  }

  function adjustVolumeBy(delta: number) {
    setVolume(volume + delta / 100);
  }

  function toggleVolumeMenu() {
    volumeMenuVisible = !volumeMenuVisible;
    if (volumeMenuVisible) volumeTooltipVisible = false;
  }

  function handleVolumeMouseEnter() {
    volumeTooltipVisible = true;
  }

  function toggleFilePositionBar() {
    const opening = !thumbnailBarVisible;
    toggleThumbnailBar();
    if (opening) filePositionTooltipVisible = false;
  }

  function handleFilePositionMouseEnter() {
    filePositionTooltipVisible = true;
  }

  function stopZoomRepeat() {
    if (zoomRepeatDelay) clearTimeout(zoomRepeatDelay);
    if (zoomRepeatInterval) clearInterval(zoomRepeatInterval);
    zoomRepeatDelay = null;
    zoomRepeatInterval = null;
    window.removeEventListener("pointerup", stopZoomRepeat);
    window.removeEventListener("pointercancel", stopZoomRepeat);
    window.removeEventListener("blur", stopZoomRepeat);
  }

  function startZoomRepeat(delta: number) {
    stopZoomRepeat();
    adjustZoomBy(delta);
    zoomRepeatDelay = setTimeout(() => {
      zoomRepeatDelay = null;
      zoomRepeatInterval = setInterval(() => adjustZoomBy(delta), 40);
    }, 250);
    window.addEventListener("pointerup", stopZoomRepeat);
    window.addEventListener("pointercancel", stopZoomRepeat);
    window.addEventListener("blur", stopZoomRepeat);
  }

  function handleZoomClick(delta: number, e: MouseEvent) {
    if (e.detail === 0) adjustZoomBy(delta);
  }

  function beginInfoPageEdit() {
    if (infoPageEditing) {
      cancelInfoPageClose();
      return;
    }
    if (infoPageCloseTimer) {
      clearTimeout(infoPageCloseTimer);
      infoPageCloseTimer = null;
    }
    infoPageClosing = false;
    infoPageValue = String(pagedCurrentPage);
    infoPageWidth = 24;
    infoPageEditing = true;
    void tick().then(() => {
      const input = infoPageInputEl;
      if (!input) return;
      // Do not set a narrower inline width here: if the measured target equals
      // the previous state, Svelte will not overwrite it and the field stays
      // too narrow to show a 1-digit page number. Grow from the 24px mount
      // width to the measured width instead.
      infoPageWidth = measureInfoPageWidth(input);
      input.focus();
      input.select();
      input.scrollLeft = 0;
      const resetScroll = () => {
        if (infoPageInputEl === input) input.scrollLeft = 0;
      };
      requestAnimationFrame(resetScroll);
      setTimeout(resetScroll, 200);
    });
  }

  function measureInfoPageTextWidth(
    input: HTMLInputElement,
    text?: string,
  ): number {
    const value = text ?? input.value ?? "1";
    const style = getComputedStyle(input);
    if (!infoPageMeasureCtx) {
      infoPageMeasureCtx = document.createElement("canvas").getContext("2d");
    }
    let textWidth = 0;
    if (infoPageMeasureCtx) {
      infoPageMeasureCtx.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
      textWidth = infoPageMeasureCtx.measureText(value).width;
    }
    return Math.max(8, Math.ceil(textWidth) + 2);
  }

  function measureInfoPageWidth(
    input: HTMLInputElement,
    text?: string,
  ): number {
    const style = getComputedStyle(input);
    const chrome =
      parseFloat(style.paddingLeft) +
      parseFloat(style.paddingRight) +
      parseFloat(style.borderLeftWidth) +
      parseFloat(style.borderRightWidth);
    return Math.max(30, measureInfoPageTextWidth(input, text) + chrome);
  }

  function resizeInfoPageInput() {
    const input = infoPageInputEl;
    if (!input || infoPageClosing) return;
    infoPageWidth = measureInfoPageWidth(input);
  }

  function closeInfoPageEdit(showPage: number) {
    if (!infoPageEditing || infoPageClosing) return;
    infoPageClosing = true;
    infoPageValue = String(showPage);
    const input = infoPageInputEl;
    if (input) {
      input.blur();
      infoPageWidth = measureInfoPageTextWidth(input, String(showPage));
    }
    infoPageCloseTimer = setTimeout(() => {
      infoPageCloseTimer = null;
      infoPageEditing = false;
      infoPageClosing = false;
    }, INFO_PAGE_CLOSE_MS);
  }

  function cancelInfoPageClose() {
    if (!infoPageClosing) return;
    if (infoPageCloseTimer) {
      clearTimeout(infoPageCloseTimer);
      infoPageCloseTimer = null;
    }
    infoPageClosing = false;
    const input = infoPageInputEl;
    if (input) {
      infoPageWidth = measureInfoPageWidth(input);
      input.focus();
      input.select();
    }
  }

  function commitInfoPageEdit() {
    if (!infoPageEditing || infoPageClosing) return;
    const parsed = Number.parseInt(infoPageValue, 10);
    const valid = Number.isFinite(parsed);
    const target = valid
      ? Math.max(1, Math.min(pagedPageCount, parsed))
      : pagedCurrentPage;
    if (valid) {
      if (isComic) comicGoToPage(target);
      else pdfGoToPage(target);
    }
    closeInfoPageEdit(target);
  }

  function handleInfoPageKeydown(e: KeyboardEvent) {
    if (e.key === "Enter") {
      e.preventDefault();
      commitInfoPageEdit();
      return;
    }
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      closeInfoPageEdit(pagedCurrentPage);
    }
  }

  function stopVolumeRepeat() {
    if (volumeRepeatDelay) clearTimeout(volumeRepeatDelay);
    if (volumeRepeatInterval) clearInterval(volumeRepeatInterval);
    volumeRepeatDelay = null;
    volumeRepeatInterval = null;
    window.removeEventListener("pointerup", stopVolumeRepeat);
    window.removeEventListener("pointercancel", stopVolumeRepeat);
    window.removeEventListener("blur", stopVolumeRepeat);
  }

  function startVolumeRepeat(delta: number) {
    stopVolumeRepeat();
    adjustVolumeBy(delta);
    volumeRepeatDelay = setTimeout(() => {
      volumeRepeatDelay = null;
      volumeRepeatInterval = setInterval(() => adjustVolumeBy(delta), 40);
    }, 250);
    window.addEventListener("pointerup", stopVolumeRepeat);
    window.addEventListener("pointercancel", stopVolumeRepeat);
    window.addEventListener("blur", stopVolumeRepeat);
  }

  function handleVolumePointerDown(delta: number, e: PointerEvent) {
    (e.currentTarget as HTMLButtonElement).setPointerCapture(e.pointerId);
    startVolumeRepeat(delta);
  }

  function handleVolumeClick(delta: number, e: MouseEvent) {
    if (e.detail === 0) adjustVolumeBy(delta);
  }

  $effect(() => {
    if (!fileSrc) zoomMenuVisible = false;
    if (!fileSrc || !isAudio) volumeMenuVisible = false;
    if (!fileSrc || !paged) {
      if (infoPageCloseTimer) {
        clearTimeout(infoPageCloseTimer);
        infoPageCloseTimer = null;
      }
      infoPageClosing = false;
      infoPageEditing = false;
    }
    return () => {
      stopZoomRepeat();
      stopVolumeRepeat();
    };
  });

  // Destroy-only cleanup: do not let a reactive re-run cancel a pending close,
  // which would leave the field stuck in its transparent closing state.
  $effect(() => {
    return () => {
      if (infoPageCloseTimer) clearTimeout(infoPageCloseTimer);
    };
  });

  function handleViewerSortClick(e: MouseEvent) {
    e.stopPropagation();
    if (fileListLength <= 0) return;
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    sortMenuX = rect.left + rect.width / 2;
    sortMenuY = rect.top;
    toggleSortMenu();
  }

  function handleLibSortClick(e: MouseEvent) {
    e.stopPropagation();
    const btn = e.currentTarget as HTMLElement;
    const rect = btn.getBoundingClientRect();
    libSortMenuX = rect.left + rect.width / 2;
    libSortMenuY = rect.top;
    libSortMenuVisible = !libSortMenuVisible;
  }

  function handleLibSortChange(mode: SortMode, desc: boolean) {
    library.setSortMode(mode, desc);
    libSortMenuVisible = false;
  }

  function handleViewMenuClick(e: MouseEvent) {
    e.stopPropagation();
    const btn = e.currentTarget as HTMLElement;
    const rect = btn.getBoundingClientRect();
    viewMenuX = rect.left + rect.width / 2;
    viewMenuY = rect.top;
    viewMenuVisible = !viewMenuVisible;
  }

  function handleViewChange(mode: "grid" | "list" | "river" | "filmstrip") {
    library.setViewMode(mode);
    viewMenuVisible = false;
  }
</script>

<div class="bottombar" class:library-mode={libraryOpen}>
  <div class="bottombar-left">
    <div class="icon-slot" class:hidden={libraryOpen}>
      <div class="queue-anchor">
        <button
          class="fs-btn queue-btn tooltip-above-shift-right"
          class:active={slideshow.active}
          class:menu-active={queueMenuVisible}
          data-tooltip={t("media.bar.queue")}
          onclick={toggleQueueMenu}
          aria-label={t("media.bar.queueAria")}
        >
          <svg
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
          >
            <line x1="8" y1="6" x2="21" y2="6" />
            <line x1="8" y1="12" x2="21" y2="12" />
            <line x1="8" y1="18" x2="16" y2="18" />
            <circle cx="4" cy="6" r="1" />
            <circle cx="4" cy="12" r="1" />
            <circle cx="4" cy="18" r="1" />
          </svg>
          {#if queue.length > 0}
            <span class="queue-btn-count"
              >{queue.length > 99 ? "99+" : queue.length}</span
            >
          {/if}
        </button>
        <QueueMenu
          visible={queueMenuVisible}
          onClose={closeQueueMenu}
          {fileList}
          {currentIndex}
          {thumbnailBarVisible}
        />
      </div>
      {#if fileSrc}
        <button
          class="file-count tooltip-above"
          transition:fly={{ y: 10, duration: 180 }}
          class:active={thumbnailBarVisible}
          class:menu-active={thumbnailBarVisible || sortMenuVisible}
          class:tooltip-hidden={!filePositionTooltipVisible}
          data-tooltip={t("media.bar.filePosition")}
          onclick={toggleFilePositionBar}
          onmouseenter={handleFilePositionMouseEnter}
        >
          {fileListLength > 0 ? `${currentIndex + 1}/${fileListLength}` : "—"}
        </button>
        {#if thumbnailBarVisible}
          <button
            class="fs-btn file-count-sort tooltip-above"
            transition:fly={{ x: -10, duration: 160 }}
            data-tooltip={t("media.bar.sortBy")}
            onmousedown={handleViewerSortClick}
            aria-label={t("media.bar.sortByAria")}
            aria-haspopup="menu"
            aria-expanded={sortMenuVisible}
          >
            {#key sortMode}
              <span class="icon-swap" in:scale={{ duration: 150, start: 0.6 }}>
                {@html SORT_ICONS[sortMode] || SORT_ICONS.name}
              </span>
            {/key}
          </button>
        {/if}
      {/if}
    </div>
    <div class="icon-slot" class:hidden={!libraryOpen}>
      <button
        class="fs-btn lib-sort-toggle tooltip-above-shift-right"
        class:menu-active={libSortMenuVisible}
        data-tooltip={t("media.bar.sortBy")}
        onmousedown={handleLibSortClick}
        aria-label={t("media.bar.sortByAria")}
        aria-haspopup="menu"
        aria-expanded={libSortMenuVisible}
      >
        {#key library.sortMode}
          <span class="icon-swap" in:scale={{ duration: 150, start: 0.6 }}>
            {@html SORT_ICONS[library.sortMode] || SORT_ICONS.name}
          </span>
        {/key}
      </button>
    </div>
    <div class="icon-slot" class:hidden={!libraryOpen}>
      <button
        class="fs-btn tooltip-above"
        class:is-on={library.dividersOn}
        data-tooltip={t("media.bar.sectionHeaders")}
        onclick={toggleDividers}
        aria-label={t("media.bar.toggleDividersAria")}
        aria-pressed={library.dividersOn}
      >
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none"
          ><rect
            x="3"
            y="3"
            width="18"
            height="18"
            rx="2"
            stroke="currentColor"
            stroke-width="2"
          /><line
            x1="3"
            y1="9"
            x2="21"
            y2="9"
            stroke="currentColor"
            stroke-width="2"
          /></svg
        >
      </button>
    </div>
  </div>
  <div class="file-info-wrapper">
    {#if libraryOpen}
      {@const info = library.viewInfo}
      {#if info}
        <button
          class="file-info file-info-button tooltip-above"
          transition:fly={{ y: 10, duration: 180 }}
          data-tooltip={t("dialogs.dialog.properties.title")}
          onclick={onOpenLibraryProperties}
          aria-label={t("dialogs.dialog.properties.openAria")}
          aria-haspopup="dialog"
        >
          {#if info.kind === "collections"}
            {t("media.bar.collectionBreakdown", {
              custom: info.customCollectionCount,
              linked: info.linkedCollectionCount,
            })}
          {:else if info.kind === "favorites"}
            {tp("media.bar.favorite", info.fileCount)}
          {:else}
            {tp("media.bar.file", info.fileCount)}
            {#if info.loading}
              · ...
            {:else if info.totalSize > 0}
              · {formatByteSize(info.totalSize)}
            {/if}
          {/if}
        </button>
      {/if}
    {:else if !accessibility.reduceUi}
      {#if fileSrc}
        {#if paged && pagedPageCount > 0}
          <div
            class="file-info file-info-pdf"
            transition:fly={{ y: 10, duration: 180 }}
          >
            {#if infoPageEditing}
              <span class="pdf-info-affix" aria-hidden="true">{pagePrefix}</span
              >
              <input
                bind:this={infoPageInputEl}
                class="pdf-info-input"
                class:closing={infoPageClosing}
                style:width={`${infoPageWidth}px`}
                bind:value={infoPageValue}
                inputmode="numeric"
                aria-label={t("shell.viewer.pdf.goToPage")}
                oninput={resizeInfoPageInput}
                onclick={cancelInfoPageClose}
                onkeydown={handleInfoPageKeydown}
                onblur={commitInfoPageEdit}
              />
              <span class="pdf-info-affix" aria-hidden="true">{pageSuffix}</span
              >
            {:else}
              <button
                class="pdf-info-segment pdf-info-page tooltip-above"
                data-tooltip={t("shell.viewer.pdf.goToPage")}
                aria-label={t("shell.viewer.pdf.pageOf", {
                  current: pagedCurrentPage,
                  total: pagedPageCount,
                })}
                onclick={beginInfoPageEdit}
              >
                {pagePrefix}{pagedCurrentPage}{pageSuffix}
              </button>
            {/if}
          </div>
        {:else}
          <button
            class="file-info file-info-button tooltip-above"
            transition:fly={{ y: 10, duration: 180 }}
            data-tooltip={isAudio
              ? t("media.bar.audioDetails")
              : paged
                ? t("dialogs.dialog.properties.title")
                : t("media.bar.mediaDetails")}
            onclick={onOpenProperties}
            aria-label={t("media.bar.openPropertiesAria")}
            aria-haspopup="dialog"
          >
            {#if isAudio && durationDisplay && audioBitrateDisplay && fileSize}
              {durationDisplay} · {audioBitrateDisplay} · {fileSize}
            {:else if fileDimensions && fileSize}
              {fileDimensions} · {fileSize}
            {:else if !fileInfoLoading && fileName !== t("media.player.noFileOpen")}
              {library.displayFileName(fileName)}
            {/if}
          </button>
        {/if}
      {/if}
    {/if}
  </div>
  <div class="bottombar-right">
    <div class="icon-slot viewer-right" class:hidden={libraryOpen}>
      {#if isAudio}
        <div class="zoom-control" transition:fly={{ y: 10, duration: 180 }}>
          <button
            class="zoom audio-volume tooltip-above"
            class:menu-active={volumeMenuVisible}
            class:tooltip-hidden={!volumeTooltipVisible}
            data-tooltip={t("media.bar.currentVolume")}
            onclick={toggleVolumeMenu}
            onmouseenter={handleVolumeMouseEnter}
            aria-expanded={volumeMenuVisible}
            aria-label={t("media.bar.volumeControlsAria")}
          >
            {muted ? t("media.bar.muted") : `${Math.round(volume * 100)}%`}
          </button>
          {#if volumeMenuVisible}
            <div
              class="zoom-menu-clip"
              out:fly={{ y: 8, duration: 140, opacity: 0.08 }}
            >
              <div class="zoom-menu" in:fly={{ y: 10, duration: 150 }}>
                <button
                  class="zoom-menu-btn"
                  onpointerdown={(e) => handleVolumePointerDown(-1, e)}
                  onpointerup={stopVolumeRepeat}
                  onpointercancel={stopVolumeRepeat}
                  onclick={(e) => handleVolumeClick(-1, e)}
                  aria-label={t("media.bar.volumeDecrease")}
                >
                  <svg
                    width="12"
                    height="12"
                    viewBox="0 0 12 12"
                    fill="none"
                    aria-hidden="true"
                  >
                    <path
                      d="M1.5 6h9"
                      stroke="currentColor"
                      stroke-width="1.4"
                      stroke-linecap="round"
                    />
                  </svg>
                </button>
                <button
                  class="zoom-menu-btn"
                  onpointerdown={(e) => handleVolumePointerDown(1, e)}
                  onpointerup={stopVolumeRepeat}
                  onpointercancel={stopVolumeRepeat}
                  onclick={(e) => handleVolumeClick(1, e)}
                  aria-label={t("media.bar.volumeIncrease")}
                >
                  <svg
                    width="12"
                    height="12"
                    viewBox="0 0 12 12"
                    fill="none"
                    aria-hidden="true"
                  >
                    <path
                      d="M6 1.5v9M1.5 6h9"
                      stroke="currentColor"
                      stroke-width="1.4"
                      stroke-linecap="round"
                    />
                  </svg>
                </button>
              </div>
            </div>
          {/if}
        </div>
      {/if}
      {#if canRecordSource}
        <div class="zoom-control" transition:fly={{ y: 10, duration: 180 }}>
          <button
            class="zoom record-stream tooltip-above"
            class:recording={streamRecording.active}
            class:tooltip-hidden={streamRecording.starting}
            data-tooltip={streamRecording.active
              ? t("media.recording.stop")
              : t("media.recording.start")}
            aria-label={streamRecording.active
              ? t("media.recording.stop")
              : t("media.recording.start")}
            aria-pressed={streamRecording.active}
            disabled={streamRecording.starting}
            onclick={() => void streamRecording.toggle(fileSrc, fileName)}
          >
            <span class="record-dot" aria-hidden="true"></span>
            {t("media.recording.short")}
          </button>
        </div>
      {/if}
      {#if !isAudio && fileSrc}
        <div class="zoom-control" transition:fly={{ y: 10, duration: 180 }}>
          {#if zoomMenuVisible && toggleZoomLock}
            <button
              class="zoom-lock-toggle tooltip-above"
              transition:fly={{ x: 10, duration: 160 }}
              data-tooltip={zoomLocked
                ? t("media.bar.unlockZoom")
                : t("media.bar.lockZoom")}
              onclick={() => toggleZoomLock?.()}
              aria-label={zoomLocked
                ? t("media.bar.unlockZoom")
                : t("media.bar.lockZoom")}
              aria-pressed={zoomLocked}
            >
              <svg
                width="11"
                height="11"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2.2"
                stroke-linecap="round"
                stroke-linejoin="round"
                aria-hidden="true"
              >
                <rect x="5" y="10" width="14" height="11" rx="2" />
                {#if zoomLocked}
                  <path d="M8 10V7a4 4 0 0 1 8 0v3" />
                {:else}
                  <path d="M8 10V7a4 4 0 0 1 7.5-2" />
                {/if}
                <circle
                  cx="12"
                  cy="15"
                  r="1"
                  fill="currentColor"
                  stroke="none"
                />
                <path d="M12 16v2" />
              </svg>
            </button>
          {/if}
          <div class="zoom-anchor">
            <button
              class="zoom tooltip-above"
              class:menu-active={zoomMenuVisible}
              class:tooltip-hidden={!zoomTooltipVisible}
              data-tooltip={t("media.bar.zoomLevel")}
              onclick={toggleZoomMenu}
              onmouseenter={handleZoomMouseEnter}
              aria-expanded={zoomMenuVisible}
              aria-label={t("media.bar.zoomControlsAria")}
            >
              {Math.round(isPdf ? pdfScale * 100 : zoomLevel)}%</button
            >
            {#if zoomMenuVisible}
              <div
                class="zoom-menu-clip"
                out:fly={{ y: 8, duration: 140, opacity: 0.08 }}
              >
                <div class="zoom-menu" in:fly={{ y: 10, duration: 150 }}>
                  <button
                    class="zoom-menu-btn"
                    onpointerdown={() => startZoomRepeat(-1)}
                    onpointerup={stopZoomRepeat}
                    onpointercancel={stopZoomRepeat}
                    onclick={(e) => handleZoomClick(-1, e)}
                    aria-label={t("media.bar.zoomDecrease")}
                  >
                    <svg
                      width="12"
                      height="12"
                      viewBox="0 0 12 12"
                      fill="none"
                      aria-hidden="true"
                    >
                      <path
                        d="M1.5 6h9"
                        stroke="currentColor"
                        stroke-width="1.4"
                        stroke-linecap="round"
                      />
                    </svg>
                  </button>
                  <button
                    class="zoom-menu-btn"
                    onpointerdown={() => startZoomRepeat(1)}
                    onpointerup={stopZoomRepeat}
                    onpointercancel={stopZoomRepeat}
                    onclick={(e) => handleZoomClick(1, e)}
                    aria-label={t("media.bar.zoomIncrease")}
                  >
                    <svg
                      width="12"
                      height="12"
                      viewBox="0 0 12 12"
                      fill="none"
                      aria-hidden="true"
                    >
                      <path
                        d="M6 1.5v9M1.5 6h9"
                        stroke="currentColor"
                        stroke-width="1.4"
                        stroke-linecap="round"
                      />
                    </svg>
                  </button>
                </div>
              </div>
            {/if}
          </div>
        </div>
      {/if}
      <button
        class="fs-btn tooltip-above-shift-left"
        data-tooltip={`${fullscreen ? t("media.bar.unfullscreen") : t("media.bar.fullscreen")}${shortcutSuffix("fullscreen")}`}
        onclick={toggleFullscreen}
        aria-label={fullscreen
          ? t("media.bar.exitFullscreenAria")
          : t("media.bar.fullscreenAria")}
      >
        {#if fullscreen}
          <svg width="14" height="14" viewBox="0 0 12 12" fill="none"
            ><path
              d="M4 1V4H1M8 1V4H11M8 11V8H11M4 11V8H1"
              stroke="currentColor"
              stroke-width="1.1"
              stroke-linecap="round"
              stroke-linejoin="round"
            /></svg
          >
        {:else}
          <svg width="14" height="14" viewBox="0 0 12 12" fill="none"
            ><path
              d="M1 4V1H4M8 1H11V4M11 8V11H8M4 11H1V8"
              stroke="currentColor"
              stroke-width="1.1"
              stroke-linecap="round"
            /></svg
          >
        {/if}
      </button>
    </div>
    <div class="icon-slot" class:hidden={!libraryOpen}>
      <button
        class="fs-btn tooltip-above"
        class:is-on={library.namesOn}
        data-tooltip={t("media.bar.fileLabels")}
        onclick={toggleNames}
        aria-label={t("media.bar.labelsAria")}
        aria-pressed={library.namesOn}
      >
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none"
          ><path
            d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
          /><line
            x1="7"
            y1="7"
            x2="7.01"
            y2="7"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
          /></svg
        >
      </button>
    </div>
    <div class="icon-slot" class:hidden={!libraryOpen}>
      <button
        class="lib-view-toggle fs-btn tooltip-above-shift-left"
        class:menu-active={viewMenuVisible}
        data-tooltip={t("media.bar.viewMode")}
        onmousedown={handleViewMenuClick}
        aria-label={t("media.bar.viewMode")}
        aria-haspopup="menu"
        aria-expanded={viewMenuVisible}
      >
        {#key library.viewMode}
          <span class="icon-swap" in:scale={{ duration: 150, start: 0.6 }}>
            {@html VIEW_ICONS[library.viewMode] || VIEW_ICONS.grid}
          </span>
        {/key}
      </button>
    </div>
  </div>
</div>

<SelectMenu
  visible={libraryOpen && selectMenuVisible}
  {selectedCount}
  allSelected={allFilesSelected}
  getSelectedPaths={getSelectedPaths ?? (() => [])}
  {onSelectAll}
  {onClearSelection}
  onClose={onCloseSelectMenu ?? (() => {})}
  onMoved={onSelectMenuMoved}
  {onCollagePickDone}
/>

<SortMenu
  visible={sortMenuVisible}
  onClose={closeSortMenu}
  x={sortMenuX}
  y={sortMenuY}
  {sortMode}
  {sortDesc}
  {onSortChange}
/>

<SortMenu
  visible={libSortMenuVisible}
  onClose={() => (libSortMenuVisible = false)}
  x={libSortMenuX}
  y={libSortMenuY}
  sortMode={library.sortMode}
  sortDesc={library.sortDesc}
  onSortChange={handleLibSortChange}
  modes={library.activeTab === "recents"
    ? RECENTS_SORT_MODES
    : library.activeTab === "collections"
      ? COLLECTIONS_SORT_MODES
      : library.activeTab === "favorites"
        ? FAVORITES_SORT_MODES
        : BASE_SORT_MODES}
  separatorIndex={library.activeTab === "recents" ||
  library.activeTab === "collections" ||
  library.activeTab === "favorites"
    ? 0
    : -1}
/>

<ViewMenu
  visible={viewMenuVisible}
  onClose={() => (viewMenuVisible = false)}
  x={viewMenuX}
  y={viewMenuY}
  viewMode={library.viewMode}
  onViewChange={handleViewChange}
  density={library.density}
  onDensityChange={(v) => library.setDensity(v)}
/>

{#if (isVideo || isAudio) && clipCount > 0 && !dismissed}
  <div
    class="clip-actions"
    class:pinned
    bind:this={clipMenuElement}
    style={clipMenuStyleOverride}
    transition:fly={{ y: 26, duration: 190, opacity: 0.08 }}
  >
    <div
      class="ctx-drag"
      role="button"
      tabindex="0"
      aria-label={t("media.bar.dragToMove")}
      onmousedown={(e) => {
        e.preventDefault();
        onClipMenuMoved?.();
        const menu = (e.currentTarget as HTMLElement).closest(
          ".clip-actions",
        ) as HTMLElement;
        if (!menu) return;
        const startX = e.clientX;
        const startY = e.clientY;
        const rect = menu.getBoundingClientRect();
        const startLeft = rect.left;
        const startTop = rect.top;
        const maxLeft = Math.max(0, window.innerWidth - rect.width);
        const maxTop = Math.max(0, window.innerHeight - rect.height);
        const savedTransition = menu.style.transition;
        menu.style.transition = "none";

        function onMouseMove(ev: MouseEvent) {
          menu.style.left = `${Math.max(0, Math.min(startLeft + ev.clientX - startX, maxLeft))}px`;
          menu.style.top = `${Math.max(0, Math.min(startTop + ev.clientY - startY, maxTop))}px`;
          menu.style.bottom = "auto";
          menu.style.height = "fit-content";
          menu.style.transform = "none";
        }

        function onMouseUp() {
          menu.style.transition = savedTransition;
          window.removeEventListener("mousemove", onMouseMove);
          window.removeEventListener("mouseup", onMouseUp);
        }

        window.addEventListener("mousemove", onMouseMove);
        window.addEventListener("mouseup", onMouseUp);
      }}
    >
      <button
        class="ctx-pin tooltip-below"
        class:active={pinned}
        data-tooltip={pinned ? t("media.bar.unpin") : t("media.bar.pin")}
        onclick={(e) => {
          e.stopPropagation();
          pinned = !pinned;
        }}
        onmousedown={(e) => e.stopPropagation()}
        aria-label={pinned ? t("media.bar.unpin") : t("media.bar.pin")}
      >
        <svg
          width="9"
          height="9"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2.5"
          stroke-linecap="round"
          stroke-linejoin="round"
        >
          <path
            d="M12 2C8 2 6 5 6 9V11L2 15V18H22V15L18 11V9C18 5 16 2 12 2ZM12 18V23"
          />
        </svg>
      </button>
      <span class="ctx-drag-title">
        <span class="ctx-dots">
          <span class="ctx-dot"></span>
          <span class="ctx-dot"></span>
          <span class="ctx-dot"></span>
        </span>
        <span>{t("media.bar.clipping")}</span>
        <span class="ctx-dots">
          <span class="ctx-dot"></span>
          <span class="ctx-dot"></span>
          <span class="ctx-dot"></span>
        </span>
      </span>
      <button
        class="ctx-close tooltip-below"
        data-tooltip={t("common.close")}
        onclick={(e) => {
          e.stopPropagation();
          dismissed = true;
          onClipMenuDismissed?.();
        }}
        onmousedown={(e) => e.stopPropagation()}
        aria-label={t("common.close")}
      >
        <svg
          width="9"
          height="9"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2.5"
          stroke-linecap="round"
        >
          <path d="M18 6L6 18M6 6l12 12" />
        </svg>
      </button>
    </div>
    <div class="edit-menu-card">
      <button
        class="clip-main-btn"
        onclick={triggerClipSegments}
        disabled={clipJobRunning || cutJobRunning}
      >
        <svg
          width="13"
          height="13"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          stroke-linejoin="round"
        >
          <rect x="3" y="5" width="18" height="15" rx="2" />
          <path d="M3 10h18" />
          <path d="M7 5l2.5 5" />
          <path d="M12 5l2.5 5" />
          <path d="M17 5l2.5 5" />
        </svg>
        <span>{t("media.bar.clipSegments")}</span>
      </button>
      <div class="edit-menu-separator"></div>
      <div class="clip-options-grid">
        <button
          class="clip-toggle-btn red"
          class:is-on={clipDeleteOriginal}
          onclick={toggleClipDeleteOriginal}
          disabled={clipJobRunning || cutJobRunning}
        >
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none"
            ><path
              d="M19 6l-1 14H6L5 6M10 11v6M14 11v6M9 6V4h6v2M3 6h18"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
            /></svg
          >
          <span>{t("media.bar.deleteOriginal")}</span>
        </button>
        <button
          class="clip-toggle-btn green"
          class:is-on={clipMergeSegments}
          onclick={toggleClipMergeSegments}
          disabled={clipJobRunning || cutJobRunning}
        >
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none"
            ><path
              d="M5 7h14M5 12h14M5 17h14M8 7v10M16 7v10"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
            /></svg
          >
          <span>{t("media.bar.mergeSegments")}</span>
        </button>
      </div>
    </div>
    {#if clipJobRunning}
      <div class="clip-job-progress">
        <span>{clipJobLabel}</span>
        <div class="clip-job-bar"><span></span></div>
      </div>
    {/if}

    <style>
      .bottombar.library-mode {
        justify-content: space-between;
      }

      .bottombar.library-mode .bottombar-left,
      .bottombar.library-mode .bottombar-right {
        gap: 4px;
      }

      .lib-view-toggle {
        line-height: 0;
      }

      .icon-swap {
        display: inline-flex;
        line-height: 0;
      }
    </style>
  </div>
{/if}

{#if cutPanelVisible && cutRegion}
  <CutPanel
    region={cutRegion}
    {isAudio}
    replaceOriginal={cutReplaceOriginal}
    running={cutJobRunning}
    disabled={clipJobRunning}
    jobLabel={cutJobLabel}
    {formatTime}
    defaultTop={cutPanelTop}
    onToggleReplace={toggleCutReplaceOriginal}
    onPreview={previewCut}
    onCut={triggerCut}
    onClose={() => (cutDismissed = true)}
  />
{/if}
