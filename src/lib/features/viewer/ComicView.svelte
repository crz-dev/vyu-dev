<script lang="ts">
  import { onDestroy } from "svelte";
  import { fly, slide } from "svelte/transition";
  import DrawOverlay from "$lib/features/markup/DrawOverlay.svelte";
  import { markup } from "$lib/features/markup/markup.svelte";
  import { keybindStore } from "$lib/features/keybinds/keybindStore.svelte";
  import { menuStore } from "$lib/features/menus/menuVisibility.svelte";
  import { locale } from "$lib/features/i18n/locale.svelte";
  import {
    deletePdfBookmarks,
    loadPdfBookmarks,
    savePdfBookmarks,
  } from "$lib/services/database";
  import { PDF_BOOKMARK_COLORS, type PdfBookmark } from "./pdf.svelte";
  import PdfSearchMenu from "./PdfSearchMenu.svelte";
  import type { ComicStore } from "./comic.svelte";

  let {
    filePath,
    comic,
  }: {
    filePath: string;
    comic: ComicStore;
  } = $props();

  const t = locale.t;

  function tooltipLabel(label: string, keybindId: string): string {
    const key = keybindStore.label(keybindId);
    return key ? `${label} (${key})` : label;
  }

  let containerEl = $state<HTMLElement | null>(null);
  let containerWidth = $state(0);
  let containerHeight = $state(0);
  let singlePage = $state(false);
  let nightMode = $state(false);
  let fitWidth = $state(false);
  let rotation = $state(0);
  let bookmarks = $state<PdfBookmark[]>([]);
  let zoom = $state(1);
  const AUTO_SCROLL_MIN = 10;
  const AUTO_SCROLL_MAX = 150;
  let autoScrollOpen = $state(false);
  let autoScrollPlaying = $state(false);
  let autoScrollSpeed = $state(40);
  let autoScrollTimer: ReturnType<typeof setInterval> | null = null;
  let autoScrollPos = 0;
  let speedDragging = false;
  let speedTrackEl = $state<HTMLDivElement | null>(null);
  let editingBookmarkPage = $state<number | null>(null);
  let bookmarkTitleDraft = $state("");
  const autoScrollPct = $derived(
    ((autoScrollSpeed - AUTO_SCROLL_MIN) /
      (AUTO_SCROLL_MAX - AUTO_SCROLL_MIN)) *
      100,
  );
  let scrollFrame = 0;
  let lastSinglePageWheel = 0;
  let didInitialScroll = false;
  let pageWrapperRefs = $state<(HTMLElement | null)[]>([]);
  let pageImageRefs = $state<(HTMLImageElement | null)[]>([]);

  const currentPage = $derived(comic.state.currentPage);
  const page = $derived(
    comic.state.pages[currentPage - 1] ?? comic.state.pages[0],
  );
  const currentPageWrapper = $derived(pageWrapperRefs[currentPage - 1] ?? null);
  const currentPageImage = $derived(pageImageRefs[currentPage - 1] ?? null);

  const rotated = $derived(rotation % 180 !== 0);
  const searchHint = $derived.by(() => {
    if (comic.state.findError) return comic.state.findError;
    if (comic.state.findIndexing) {
      return t("shell.viewer.comic.indexing", {
        current: comic.state.findScanned,
        total: comic.state.findTotal,
      });
    }
    return "";
  });
  const availableWidth = $derived(Math.max(160, containerWidth - 32));
  const availableHeight = $derived(Math.max(160, containerHeight - 32));
  const displayScale = $derived.by(() => {
    const width = page?.width || 800;
    const height = page?.height || 1200;
    const visualWidth = rotated ? height : width;
    const visualHeight = rotated ? width : height;
    const fit = fitWidth
      ? availableWidth / visualWidth
      : Math.min(availableWidth / visualWidth, availableHeight / visualHeight);
    return Math.max(0.05, fit * zoom);
  });

  function scaledWidth(index: number): number {
    const item = comic.state.pages[index];
    const width = item?.width || page?.width || 800;
    return Math.max(1, Math.round(width * displayScale));
  }

  function scaledHeight(index: number): number {
    const item = comic.state.pages[index];
    const height = item?.height || page?.height || 1200;
    return Math.max(1, Math.round(height * displayScale));
  }

  function wrapperWidth(index: number): number {
    return rotated ? scaledHeight(index) : scaledWidth(index);
  }

  function wrapperHeight(index: number): number {
    return rotated ? scaledWidth(index) : scaledHeight(index);
  }

  function pageAspect(index: number): string {
    return `${wrapperWidth(index)} / ${wrapperHeight(index)}`;
  }

  function pageNode(pageNum: number): HTMLElement | null {
    return pageWrapperRefs[pageNum - 1] ?? null;
  }

  function scrollToPage(pageNum: number, smooth = true): void {
    const node = pageNode(pageNum);
    node?.scrollIntoView({
      block: "start",
      behavior: smooth ? "smooth" : "auto",
    });
  }

  function goToPage(pageNum: number): void {
    comic.setCurrentPage(pageNum);
    scrollToPage(comic.state.currentPage);
  }

  function togglePagePanel(): void {
    comic.state.showPagePanel = !comic.state.showPagePanel;
    if (comic.state.showPagePanel) comic.preloadThumbs();
  }

  function toggleSinglePage(): void {
    singlePage = !singlePage;
    requestAnimationFrame(() => {
      updateCurrentPage();
      scrollToPage(comic.state.currentPage, false);
    });
  }

  function toggleNightMode(): void {
    nightMode = !nightMode;
  }

  function rotate(): void {
    rotation = (rotation + 90) % 360;
    requestAnimationFrame(() => {
      updateCurrentPage();
      scrollToPage(comic.state.currentPage, false);
    });
  }

  function bookmarkForPage(pageNum: number): PdfBookmark | null {
    return bookmarks.find((bookmark) => bookmark.page === pageNum) ?? null;
  }

  function persistBookmarks(): void {
    if (!filePath) return;
    if (bookmarks.length === 0) {
      void deletePdfBookmarks(filePath);
      return;
    }
    void savePdfBookmarks(filePath, JSON.stringify(bookmarks));
  }

  function addBookmark(pageNum = comic.state.currentPage): PdfBookmark | null {
    const target = Math.round(pageNum);
    if (
      !Number.isFinite(target) ||
      target < 1 ||
      target > comic.state.pageCount
    ) {
      return null;
    }
    const existing = bookmarkForPage(target);
    if (existing) return existing;
    const usedColors = new Set(bookmarks.map((bookmark) => bookmark.color));
    const color =
      PDF_BOOKMARK_COLORS.find((candidate) => !usedColors.has(candidate)) ??
      PDF_BOOKMARK_COLORS[bookmarks.length % PDF_BOOKMARK_COLORS.length];
    const bookmark: PdfBookmark = { page: target, color, title: "" };
    bookmarks = [...bookmarks, bookmark];
    persistBookmarks();
    return bookmark;
  }

  function updateBookmark(
    pageNum: number,
    patch: Partial<Pick<PdfBookmark, "color" | "title">>,
  ): void {
    bookmarks = bookmarks.map((bookmark) =>
      bookmark.page === pageNum ? { ...bookmark, ...patch } : bookmark,
    );
    persistBookmarks();
  }

  function removeBookmark(pageNum: number): void {
    bookmarks = bookmarks.filter((bookmark) => bookmark.page !== pageNum);
    persistBookmarks();
  }

  function openBookmarkEditor(pageNum: number): void {
    let bookmark = bookmarkForPage(pageNum);
    if (!bookmark) bookmark = addBookmark(pageNum);
    if (!bookmark) return;
    bookmarkTitleDraft = bookmark.title;
    editingBookmarkPage = pageNum;
  }

  function toggleBookmarkEditor(pageNum: number): void {
    if (editingBookmarkPage === pageNum) {
      editingBookmarkPage = null;
      return;
    }
    openBookmarkEditor(pageNum);
  }

  function commitBookmarkTitle(): void {
    if (editingBookmarkPage === null) return;
    updateBookmark(editingBookmarkPage, { title: bookmarkTitleDraft });
  }

  function handleBookmarkAction(): void {
    const existing = bookmarkForPage(comic.state.currentPage);
    if (!existing) {
      addBookmark(comic.state.currentPage);
      openBookmarkEditor(comic.state.currentPage);
      return;
    }
    toggleBookmarkEditor(comic.state.currentPage);
  }

  function handleBookmarkContext(e: MouseEvent, pageNum: number): void {
    e.preventDefault();
    e.stopPropagation();
    if (bookmarkForPage(pageNum)) {
      removeBookmark(pageNum);
      if (editingBookmarkPage === pageNum) editingBookmarkPage = null;
    } else {
      addBookmark(pageNum);
      openBookmarkEditor(pageNum);
    }
  }

  function stopAutoScroll(): void {
    autoScrollPlaying = false;
    autoScrollPos = 0;
    if (autoScrollTimer) {
      clearInterval(autoScrollTimer);
      autoScrollTimer = null;
    }
    if (containerEl) containerEl.style.scrollBehavior = "";
  }

  function autoScrollStep(): void {
    if (!autoScrollPlaying) return;
    const el = containerEl;
    if (!el) {
      stopAutoScroll();
      return;
    }
    autoScrollPos += (autoScrollSpeed * 30) / 1000;
    el.scrollTop = autoScrollPos;
    const atBottom = el.scrollTop + el.clientHeight >= el.scrollHeight - 1;
    if (atBottom) {
      if (singlePage && comic.state.currentPage < comic.state.pageCount) {
        const next = comic.state.currentPage + 1;
        comic.setCurrentPage(next);
        scrollToPage(next, false);
        autoScrollPos = 0;
      } else {
        stopAutoScroll();
      }
    }
  }

  function setAutoScrollPlaying(value: boolean): void {
    if (value === autoScrollPlaying) return;
    if (!value) {
      stopAutoScroll();
      return;
    }
    autoScrollPlaying = true;
    autoScrollPos = containerEl?.scrollTop ?? 0;
    if (containerEl) containerEl.style.scrollBehavior = "auto";
    autoScrollTimer = setInterval(autoScrollStep, 30);
  }

  function toggleAutoScrollMenu(): void {
    autoScrollOpen = !autoScrollOpen;
    if (!autoScrollOpen) stopAutoScroll();
  }

  function updateAutoScrollSpeed(e: PointerEvent): void {
    const el = speedTrackEl;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const pct = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    autoScrollSpeed =
      AUTO_SCROLL_MIN + pct * (AUTO_SCROLL_MAX - AUTO_SCROLL_MIN);
  }

  function updateCurrentPage(): void {
    const root = containerEl;
    if (!root) return;
    const top = root.getBoundingClientRect().top + 24;
    let bestPage = comic.state.currentPage;
    let bestDistance = Number.POSITIVE_INFINITY;
    const first = Math.max(1, comic.state.currentPage - 4);
    const last = Math.min(comic.state.pageCount, comic.state.currentPage + 8);
    for (let pageNum = first; pageNum <= last; pageNum++) {
      const node = pageNode(pageNum);
      if (!node) continue;
      const rect = node.getBoundingClientRect();
      if (rect.bottom < top - 40) continue;
      const distance = Math.abs(rect.top - top);
      if (distance < bestDistance) {
        bestDistance = distance;
        bestPage = pageNum;
      }
    }
    comic.setCurrentPage(bestPage);
  }

  function onScroll(): void {
    if (scrollFrame) return;
    scrollFrame = requestAnimationFrame(() => {
      scrollFrame = 0;
      updateCurrentPage();
    });
  }

  function handleWheel(e: WheelEvent): void {
    if (singlePage && !e.ctrlKey) {
      const el = containerEl;
      if (!el || Math.abs(e.deltaY) < 4) return;
      const atTop = el.scrollTop <= 1;
      const atBottom = el.scrollTop + el.clientHeight >= el.scrollHeight - 2;
      const goingDown = e.deltaY > 0;
      if ((goingDown && !atBottom) || (!goingDown && !atTop)) return;
      const now = Date.now();
      if (now - lastSinglePageWheel < 220) {
        e.preventDefault();
        return;
      }
      e.preventDefault();
      lastSinglePageWheel = now;
      goToPage(comic.state.currentPage + (goingDown ? 1 : -1));
      return;
    }
    if (!e.ctrlKey) return;
    e.preventDefault();
    zoom = Math.max(0.25, Math.min(4, zoom - e.deltaY * 0.002));
  }

  function onKeydown(e: KeyboardEvent): void {
    const target = e.target as HTMLElement;
    if (
      target.tagName === "INPUT" ||
      target.tagName === "TEXTAREA" ||
      target.isContentEditable
    ) {
      return;
    }
    if (keybindStore.isRecording || keybindStore.cheatSheetOpen) return;
    if (menuStore.isAnyOpen) return;

    if (keybindStore.matches("pdf-previous-page", e)) {
      e.preventDefault();
      e.stopPropagation();
      goToPage(comic.state.currentPage - 1);
      return;
    }
    if (keybindStore.matches("pdf-next-page", e)) {
      e.preventDefault();
      e.stopPropagation();
      goToPage(comic.state.currentPage + 1);
      return;
    }
    if (keybindStore.matches("pdf-fit-width", e)) {
      e.preventDefault();
      e.stopPropagation();
      fitWidth = !fitWidth;
      zoom = 1;
      return;
    }
    if (keybindStore.matches("pdf-single-page", e)) {
      e.preventDefault();
      e.stopPropagation();
      toggleSinglePage();
      return;
    }
    if (keybindStore.matches("pdf-night", e)) {
      e.preventDefault();
      e.stopPropagation();
      toggleNightMode();
      return;
    }
    if (keybindStore.matches("pdf-auto-scroll", e)) {
      e.preventDefault();
      e.stopPropagation();
      toggleAutoScrollMenu();
    }
  }

  $effect(() => {
    document.addEventListener("keydown", onKeydown);
    return () => document.removeEventListener("keydown", onKeydown);
  });

  $effect(() => {
    const root = containerEl;
    if (!root) return;
    const observer = new ResizeObserver(() => {
      containerWidth = root.clientWidth;
      containerHeight = root.clientHeight;
    });
    observer.observe(root);
    containerWidth = root.clientWidth;
    containerHeight = root.clientHeight;
    return () => observer.disconnect();
  });

  $effect(() => {
    const root = containerEl;
    const loading = comic.state.loading;
    const count = comic.state.pages.length;
    if (!root || loading || count === 0) return;
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          const index = Number(
            (entry.target as HTMLElement).dataset.comicPage ?? "0",
          );
          void comic.ensurePage(index);
        }
      },
      { root, rootMargin: "600px 0px", threshold: 0 },
    );
    const nodes = root.querySelectorAll<HTMLElement>("[data-comic-page]");
    for (const node of nodes) observer.observe(node);
    return () => observer.disconnect();
  });

  $effect(() => {
    if (comic.state.loading || comic.state.pageCount === 0) {
      didInitialScroll = false;
      return;
    }
    if (didInitialScroll) return;
    didInitialScroll = true;
    requestAnimationFrame(() => scrollToPage(1, false));
  });

  let lastScrollRequest = 0;
  $effect(() => {
    const request = comic.state.scrollRequest;
    if (request === 0 || request === lastScrollRequest) return;
    lastScrollRequest = request;
    requestAnimationFrame(() => scrollToPage(comic.state.currentPage, false));
  });

  $effect(() => {
    void filePath;
    didInitialScroll = false;
    zoom = 1;
    fitWidth = false;
    rotation = 0;
    singlePage = false;
    stopAutoScroll();
    autoScrollOpen = false;
    editingBookmarkPage = null;
    comic.state.showPagePanel = false;
    bookmarks = [];
  });

  onDestroy(stopAutoScroll);

  $effect(() => {
    const path = filePath;
    let cancelled = false;
    if (!path) return;
    void loadPdfBookmarks(path)
      .then((raw) => {
        if (cancelled || path !== filePath || !raw) return;
        const parsed = JSON.parse(raw) as unknown;
        if (!Array.isArray(parsed)) return;
        const allowed = new Set(PDF_BOOKMARK_COLORS);
        bookmarks = parsed
          .map((entry, index) => {
            if (typeof entry === "number") {
              if (!Number.isFinite(entry) || entry < 1) return null;
              return {
                page: Math.round(entry),
                color: PDF_BOOKMARK_COLORS[index % PDF_BOOKMARK_COLORS.length],
                title: "",
              };
            }
            if (!entry || typeof entry !== "object") return null;
            const record = entry as Record<string, unknown>;
            const page = Number(record.page);
            if (!Number.isFinite(page) || page < 1) return null;
            const color =
              typeof record.color === "string" && allowed.has(record.color)
                ? record.color
                : PDF_BOOKMARK_COLORS[0];
            const title =
              typeof record.title === "string" ? record.title.trim() : "";
            return { page: Math.round(page), color, title };
          })
          .filter((entry): entry is PdfBookmark => entry !== null);
      })
      .catch(() => {
        bookmarks = [];
      });
    return () => {
      cancelled = true;
    };
  });

  let lastFindKey = "";
  $effect(() => {
    const query = comic.state.findQuery;
    const index = comic.state.findCurrentIdx;
    if (!query || index <= 0) {
      lastFindKey = "";
      return;
    }
    const match = comic.findCurrentMatch();
    if (!match) return;
    const key = `${query}:${index}`;
    if (key === lastFindKey) return;
    lastFindKey = key;
    comic.setCurrentPage(match.pageNum);
    requestAnimationFrame(() => {
      const current = containerEl?.querySelector<HTMLElement>(
        ".comic-find-layer .pdf-highlight-rect.current",
      );
      if (current) {
        current.scrollIntoView({ block: "center", inline: "center" });
      } else {
        scrollToPage(match.pageNum, false);
      }
    });
  });

  let markupDocumentKey = "";
  $effect(() => {
    const path = filePath;
    const count = comic.state.pageCount;
    if (count > 0 && !comic.state.loading) {
      const key = `${path}:${count}`;
      if (key !== markupDocumentKey) {
        markupDocumentKey = key;
        markup.initPages(count);
      }
    } else {
      markupDocumentKey = "";
    }
  });

  $effect(() => {
    const pageNum = comic.state.currentPage;
    if (pageNum > 0 && comic.state.pageCount > 0 && !comic.state.loading) {
      markup.switchPage(pageNum);
    }
  });

  $effect(() => {
    if (!comic.state.showPagePanel) editingBookmarkPage = null;
  });
</script>

<div
  class="pdf-viewer"
  class:fit-width={fitWidth}
  class:night={nightMode}
  bind:this={containerEl}
  role="presentation"
  onwheel={handleWheel}
  onscroll={onScroll}
>
  {#if comic.state.showPagePanel}
    <div
      class="pdf-page-panel"
      transition:fly={{ x: -20, duration: 180, opacity: 0.08 }}
    >
      <div class="pdf-page-panel-header">
        <span class="pdf-page-panel-title">{t("shell.viewer.pdf.index")}</span>
        <div class="pdf-page-panel-head-actions">
          <button
            class="pdf-page-panel-close"
            onclick={() => (comic.state.showPagePanel = false)}
            aria-label={t("shell.viewer.pdf.closeIndex")}
          >
            <svg
              width="10"
              height="10"
              viewBox="0 0 10 10"
              fill="none"
              aria-hidden="true"
            >
              <path
                d="M1 1l8 8M9 1l-8 8"
                stroke="currentColor"
                stroke-width="1.2"
                stroke-linecap="round"
              />
            </svg>
          </button>
        </div>
      </div>
      <div class="pdf-panel-actions">
        <button
          class="pdf-panel-action tooltip-below"
          class:active={fitWidth}
          aria-pressed={fitWidth}
          data-tooltip={tooltipLabel(
            t("shell.viewer.pdf.fitWidth"),
            "pdf-fit-width",
          )}
          aria-label={t("shell.viewer.pdf.fitWidth")}
          onclick={() => {
            fitWidth = !fitWidth;
            zoom = 1;
          }}
        >
          <svg
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            aria-hidden="true"
          >
            <rect
              x="3"
              y="5"
              width="18"
              height="14"
              rx="1.5"
              stroke="currentColor"
              stroke-width="1.5"
            />
            <path
              d="M7 12h10M9 9.5 6.5 12 9 14.5M15 9.5 17.5 12 15 14.5"
              stroke="currentColor"
              stroke-width="1.5"
              stroke-linecap="round"
              stroke-linejoin="round"
            />
          </svg>
        </button>
        <button
          class="pdf-panel-action tooltip-below"
          class:active={singlePage}
          aria-pressed={singlePage}
          data-tooltip={tooltipLabel(
            t("shell.viewer.pdf.singlePage"),
            "pdf-single-page",
          )}
          aria-label={t("shell.viewer.pdf.singlePage")}
          onclick={toggleSinglePage}
        >
          <svg
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            aria-hidden="true"
          >
            <rect
              x="6"
              y="3"
              width="12"
              height="18"
              rx="1.5"
              stroke="currentColor"
              stroke-width="1.5"
            />
            <path
              d="M9 8h6M9 12h6M9 16h4"
              stroke="currentColor"
              stroke-width="1.5"
              stroke-linecap="round"
            />
          </svg>
        </button>
        <button
          class="pdf-panel-action tooltip-below"
          class:active={nightMode}
          aria-pressed={nightMode}
          data-tooltip={nightMode
            ? t("shell.viewer.pdf.dayMode")
            : t("shell.viewer.pdf.nightMode")}
          aria-label={nightMode
            ? t("shell.viewer.pdf.dayMode")
            : t("shell.viewer.pdf.nightMode")}
          onclick={toggleNightMode}
        >
          <svg
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="1.6"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            {#if nightMode}
              <circle cx="12" cy="12" r="4" />
              <path
                d="M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M19.1 4.9l-1.4 1.4M6.3 17.7l-1.4 1.4"
              />
            {:else}
              <path d="M20 14.5A8.5 8.5 0 0 1 9.5 4a7 7 0 1 0 10.5 10.5Z" />
            {/if}
          </svg>
        </button>
        <button
          class="pdf-panel-action tooltip-below"
          data-tooltip={`${t("shell.viewer.pdf.rotate")} 90°`}
          aria-label={t("shell.viewer.pdf.rotate")}
          onclick={rotate}
        >
          <svg
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="1.6"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <path d="M20 12a8 8 0 1 1-2.3-5.6M20 4v5h-5" />
          </svg>
        </button>
        <button
          class="pdf-panel-action tooltip-below"
          class:active={autoScrollOpen || autoScrollPlaying}
          aria-pressed={autoScrollOpen}
          data-tooltip={tooltipLabel(
            t("shell.viewer.pdf.autoScroll"),
            "pdf-auto-scroll",
          )}
          aria-label={t("shell.viewer.pdf.autoScroll")}
          onclick={toggleAutoScrollMenu}
        >
          <svg
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            aria-hidden="true"
          >
            <rect
              x="5"
              y="3"
              width="14"
              height="18"
              rx="2"
              stroke="currentColor"
              stroke-width="1.6"
            />
            <path
              d="M12 8v8M9 13l3 3 3-3"
              stroke="currentColor"
              stroke-width="1.6"
              stroke-linecap="round"
              stroke-linejoin="round"
            />
          </svg>
        </button>
        <button
          class="pdf-panel-action tooltip-below"
          class:active={!!bookmarkForPage(currentPage)}
          aria-pressed={!!bookmarkForPage(currentPage)}
          style:color={bookmarkForPage(currentPage)?.color}
          data-tooltip={bookmarkForPage(currentPage)
            ? t("shell.viewer.pdf.editBookmark")
            : t("shell.viewer.pdf.bookmarkPage")}
          aria-label={bookmarkForPage(currentPage)
            ? t("shell.viewer.pdf.editBookmark")
            : t("shell.viewer.pdf.bookmarkPage")}
          onclick={handleBookmarkAction}
        >
          <svg
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            aria-hidden="true"
          >
            <path
              d="M6 3h12v18l-6-4-6 4V3z"
              stroke="currentColor"
              stroke-width="1.8"
              stroke-linecap="round"
              stroke-linejoin="round"
            />
          </svg>
        </button>
      </div>
      {#if editingBookmarkPage !== null}
        {@const editingBookmark = bookmarkForPage(editingBookmarkPage)}
        <div class="pdf-bookmark-editor" transition:slide={{ duration: 160 }}>
          <div class="pdf-bookmark-editor-head">
            <input
              class="pdf-bookmark-title-input"
              placeholder={t("shell.viewer.pdf.bookmarkTitle")}
              aria-label={t("shell.viewer.pdf.bookmarkTitle")}
              value={bookmarkTitleDraft}
              oninput={(e) => (bookmarkTitleDraft = e.currentTarget.value)}
              onblur={commitBookmarkTitle}
              onkeydown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  commitBookmarkTitle();
                }
              }}
            />
            <button
              class="pdf-bookmark-remove"
              aria-label={t("shell.viewer.pdf.removeBookmark")}
              title={t("shell.viewer.pdf.removeBookmark")}
              onclick={() => {
                if (editingBookmarkPage !== null) {
                  removeBookmark(editingBookmarkPage);
                  editingBookmarkPage = null;
                }
              }}
            >
              <svg
                width="13"
                height="13"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="1.8"
                stroke-linecap="round"
                stroke-linejoin="round"
                aria-hidden="true"
              >
                <path d="M3 6h18" />
                <path d="M8 6V4h8v2" />
                <path d="M19 6l-1 14H6L5 6" />
                <path d="M10 11v6M14 11v6" />
              </svg>
            </button>
          </div>
          <div class="pdf-bookmark-colors">
            {#each PDF_BOOKMARK_COLORS as color}
              <button
                class="pdf-bookmark-swatch"
                class:active={editingBookmark?.color === color}
                style:background={color}
                aria-label={color}
                onclick={() => {
                  if (editingBookmarkPage !== null) {
                    updateBookmark(editingBookmarkPage, { color });
                  }
                }}
              ></button>
            {/each}
          </div>
        </div>
      {/if}
      {#if autoScrollOpen}
        <div class="pdf-autoscroll-menu" transition:slide={{ duration: 160 }}>
          <div class="pdf-autoscroll-head">
            <span class="pdf-autoscroll-title"
              >{t("shell.viewer.pdf.autoScroll")}</span
            >
            <div class="pdf-autoscroll-head-actions">
              <span class="pdf-autoscroll-speed"
                >{Math.round(autoScrollSpeed)} px/s</span
              >
              <button
                class="pdf-autoscroll-play"
                class:playing={autoScrollPlaying}
                aria-label={autoScrollPlaying
                  ? t("media.playback.pause")
                  : t("media.playback.play")}
                onclick={() => setAutoScrollPlaying(!autoScrollPlaying)}
              >
                {#if autoScrollPlaying}
                  <svg
                    width="10"
                    height="10"
                    viewBox="0 0 12 12"
                    fill="none"
                    aria-hidden="true"
                  >
                    <rect
                      x="2.5"
                      y="2.5"
                      width="7"
                      height="7"
                      rx="1"
                      fill="currentColor"
                    />
                  </svg>
                {:else}
                  <svg
                    width="10"
                    height="10"
                    viewBox="0 0 12 12"
                    fill="none"
                    aria-hidden="true"
                  >
                    <path d="M3 2.2v7.6L9.5 6 3 2.2Z" fill="currentColor" />
                  </svg>
                {/if}
              </button>
            </div>
          </div>
          <div class="pdf-autoscroll-slider-row">
            <button
              class="pdf-autoscroll-step"
              onclick={() =>
                (autoScrollSpeed = Math.max(
                  AUTO_SCROLL_MIN,
                  autoScrollSpeed - 5,
                ))}>−</button
            >
            <div
              class="color-slider-track pdf-autoscroll-track"
              bind:this={speedTrackEl}
              role="slider"
              tabindex="0"
              aria-label={t("shell.viewer.pdf.autoScrollSpeed")}
              aria-valuemin={AUTO_SCROLL_MIN}
              aria-valuemax={AUTO_SCROLL_MAX}
              aria-valuenow={Math.round(autoScrollSpeed)}
              onpointerdown={(e) => {
                e.preventDefault();
                speedDragging = true;
                (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
                updateAutoScrollSpeed(e);
              }}
              onpointermove={(e) => {
                if (speedDragging) updateAutoScrollSpeed(e);
              }}
              onpointerup={(e) => {
                speedDragging = false;
                (e.currentTarget as HTMLElement).releasePointerCapture(
                  e.pointerId,
                );
              }}
              onpointercancel={() => (speedDragging = false)}
              onkeydown={(e) => {
                if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
                  e.preventDefault();
                  const delta = e.key === "ArrowLeft" ? -5 : 5;
                  autoScrollSpeed = Math.max(
                    AUTO_SCROLL_MIN,
                    Math.min(AUTO_SCROLL_MAX, autoScrollSpeed + delta),
                  );
                }
              }}
            >
              <div
                class="color-slider-fill"
                style:width="{autoScrollPct}%"
              ></div>
              <div
                class="color-slider-scrubber"
                style:left="{autoScrollPct}%"
              ></div>
            </div>
            <button
              class="pdf-autoscroll-step"
              onclick={() =>
                (autoScrollSpeed = Math.min(
                  AUTO_SCROLL_MAX,
                  autoScrollSpeed + 5,
                ))}>+</button
            >
          </div>
        </div>
      {/if}
      <div class="pdf-page-panel-list pdf-page-panel-grid">
        {#each comic.state.pages as item, i (item.index)}
          {@const bookmark = bookmarkForPage(i + 1)}
          <div
            class="pdf-page-panel-item"
            class:active={currentPage === i + 1}
            role="button"
            tabindex="0"
            onclick={() => {
              if (
                editingBookmarkPage !== null &&
                editingBookmarkPage !== i + 1
              ) {
                editingBookmarkPage = null;
              }
              goToPage(i + 1);
            }}
            onkeydown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                if (
                  editingBookmarkPage !== null &&
                  editingBookmarkPage !== i + 1
                ) {
                  editingBookmarkPage = null;
                }
                goToPage(i + 1);
              }
            }}
            ondblclick={() => {
              if (bookmarkForPage(i + 1)) toggleBookmarkEditor(i + 1);
            }}
            oncontextmenu={(e) => handleBookmarkContext(e, i + 1)}
          >
            {#if comic.state.thumbs[i]}
              <img
                src={comic.state.thumbs[i]}
                alt=""
                class="pdf-page-panel-thumb"
              />
            {:else}
              <div class="pdf-page-panel-placeholder"></div>
            {/if}
            {#if bookmark}
              <button
                class="pdf-page-panel-num bookmarked"
                style:background={bookmark.color}
                title={bookmark.title
                  ? `${bookmark.title} (${i + 1})`
                  : String(i + 1)}
                onclick={(e) => {
                  e.stopPropagation();
                  toggleBookmarkEditor(i + 1);
                }}
                ondblclick={(e) => e.stopPropagation()}
              >
                {bookmark.title ? `${bookmark.title} (${i + 1})` : i + 1}
              </button>
            {:else}
              <span class="pdf-page-panel-num">{i + 1}</span>
            {/if}
          </div>
        {/each}
      </div>
    </div>
  {/if}

  {#if comic.state.loading}
    <div class="pdf-loading">
      <div class="pdf-spinner"></div>
      <span>{t("shell.viewer.comic.loading")}</span>
    </div>
  {:else if comic.state.error}
    <div class="pdf-error">{comic.state.error}</div>
  {:else if comic.state.pageCount > 0}
    {#each comic.state.pages as item, i (item.index)}
      {@const bookmark = bookmarkForPage(i + 1)}
      {@const findHighlight = comic.findHighlightForPage(i + 1)}
      <div
        class="pdf-page-wrapper"
        class:hidden-page={singlePage && i + 1 !== currentPage}
        data-comic-page={i}
        bind:this={pageWrapperRefs[i]}
        style="width: {wrapperWidth(i)}px; height: {rotated
          ? `${wrapperHeight(i)}px`
          : 'auto'};"
      >
        {#if item.src}
          <img
            bind:this={pageImageRefs[i]}
            class="pdf-canvas"
            src={item.src}
            alt={item.name}
            loading="lazy"
            decoding="async"
            draggable="false"
            style="width: {scaledWidth(i)}px; height: {rotated
              ? `${scaledHeight(i)}px`
              : 'auto'}; transform: rotate({rotation}deg);"
            onload={(e) => {
              const img = e.currentTarget as HTMLImageElement;
              comic.setPageSize(i, img.naturalWidth, img.naturalHeight);
            }}
          />
        {:else}
          <div
            class="pdf-canvas comic-page-placeholder"
            style="width: {wrapperWidth(i)}px; aspect-ratio: {pageAspect(i)};"
          ></div>
        {/if}
        {#if findHighlight}
          <div
            class="comic-find-layer"
            style="width: {scaledWidth(i)}px; height: {scaledHeight(
              i,
            )}px; transform: translate(-50%, -50%) rotate({rotation}deg);"
          >
            {#each findHighlight.rects as rect}
              <div
                class="pdf-highlight-rect"
                class:current={rect.index === comic.state.findCurrentIdx - 1}
                style="left: {rect.left * 100}%; top: {rect.top *
                  100}%; width: {rect.width * 100}%; height: {rect.height *
                  100}%;"
              ></div>
            {/each}
          </div>
        {/if}
        <button
          class="pdf-page-label tooltip-ctrl"
          class:bookmarked={!!bookmark}
          style="z-index: 5;"
          style:background={bookmark?.color}
          style:color={bookmark ? "#17181a" : undefined}
          onclick={togglePagePanel}
          oncontextmenu={(e) => handleBookmarkContext(e, i + 1)}
          data-tooltip={comic.state.showPagePanel
            ? t("shell.viewer.pdf.closeIndex")
            : t("shell.viewer.pdf.openIndex")}
          aria-label={comic.state.showPagePanel
            ? t("shell.viewer.pdf.closeIndex")
            : t("shell.viewer.pdf.openIndex")}
          >{bookmark?.title ? `${bookmark.title} (${i + 1})` : i + 1}</button
        >
        {#if i + 1 === currentPage}
          <DrawOverlay
            containerEl={currentPageWrapper}
            mediaEl={currentPageImage}
          />
        {/if}
      </div>
      {#if !singlePage && i < comic.state.pages.length - 1}
        <div class="pdf-page-separator"></div>
      {/if}
    {/each}
  {/if}
</div>

<PdfSearchMenu
  visible={comic.state.findOpen}
  query={comic.state.findQuery}
  results={comic.state.findResults}
  current={comic.state.findCurrentIdx}
  matchCase={comic.state.findMatchCase}
  wholeWord={comic.state.findWholeWord}
  regex={comic.state.findRegex}
  placeholder={t("shell.viewer.comic.findPlaceholder")}
  hint={searchHint}
  hintError={!!comic.state.findError}
  onSearch={comic.findText}
  onNext={comic.findNext}
  onPrev={comic.findPrev}
  onClose={comic.toggleFind}
  onToggleOption={comic.setFindOption}
/>

<style>
  .pdf-page-wrapper {
    align-items: center;
  }

  .comic-find-layer {
    position: absolute;
    left: 50%;
    top: 50%;
    z-index: 2;
    pointer-events: none;
  }

  .pdf-canvas {
    flex-shrink: 0;
  }

  .comic-page-placeholder {
    background: var(--bg-secondary);
    border: 0.5px solid var(--bg-elevated);
    box-sizing: border-box;
  }
</style>
