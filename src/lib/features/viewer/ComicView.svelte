<script lang="ts">
  import { fly } from "svelte/transition";
  import DrawOverlay from "$lib/features/markup/DrawOverlay.svelte";
  import { markup } from "$lib/features/markup/markup.svelte";
  import { keybindStore } from "$lib/features/keybinds/keybindStore.svelte";
  import { menuStore } from "$lib/features/menus/menuVisibility.svelte";
  import { locale } from "$lib/features/i18n/locale.svelte";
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
  let showPagePanel = $state(false);
  let dualPage = $state(false);
  let singlePage = $state(false);
  let nightMode = $state(false);
  let fitWidth = $state(true);
  let zoom = $state(1);
  let autoScrollPlaying = $state(false);
  let autoScrollSpeed = 28;
  let scrollFrame = 0;
  let didInitialScroll = false;
  let pageWrapperRefs = $state<(HTMLElement | null)[]>([]);
  let pageImageRefs = $state<(HTMLImageElement | null)[]>([]);

  const currentPage = $derived(comic.state.currentPage);
  const page = $derived(
    comic.state.pages[currentPage - 1] ?? comic.state.pages[0],
  );
  const currentPageWrapper = $derived(pageWrapperRefs[currentPage - 1] ?? null);
  const currentPageImage = $derived(pageImageRefs[currentPage - 1] ?? null);

  const availableWidth = $derived(
    dualPage && !singlePage
      ? Math.max(160, (containerWidth - 44) / 2)
      : Math.max(160, containerWidth - 32),
  );
  const availableHeight = $derived(Math.max(160, containerHeight - 32));
  const displayScale = $derived.by(() => {
    const width = page?.width || 800;
    const height = page?.height || 1200;
    const fit = fitWidth
      ? availableWidth / width
      : Math.min(availableWidth / width, availableHeight / height);
    return Math.max(0.05, fit * zoom);
  });

  function pageWidth(index: number): number {
    const item = comic.state.pages[index];
    const width = item?.width || page?.width || 800;
    return Math.max(1, Math.round(width * displayScale));
  }

  function pageAspect(index: number): string {
    const item = comic.state.pages[index];
    const width = item?.width || page?.width || 800;
    const height = item?.height || page?.height || 1200;
    return `${width} / ${height}`;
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
    showPagePanel = !showPagePanel;
    if (showPagePanel) comic.preloadThumbs();
  }

  function toggleDualPage(): void {
    dualPage = !dualPage;
    if (dualPage) singlePage = false;
    requestAnimationFrame(() => updateCurrentPage());
  }

  function toggleSinglePage(): void {
    singlePage = !singlePage;
    if (singlePage) dualPage = false;
    requestAnimationFrame(() => updateCurrentPage());
  }

  function toggleNightMode(): void {
    nightMode = !nightMode;
  }

  function toggleAutoScroll(): void {
    autoScrollPlaying = !autoScrollPlaying;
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
    if (!e.ctrlKey) return;
    e.preventDefault();
    zoom = Math.max(0.25, Math.min(4, zoom - e.deltaY * 0.002));
  }

  function zoomIn(): void {
    zoom = Math.min(4, zoom + 0.15);
  }

  function zoomOut(): void {
    zoom = Math.max(0.25, zoom - 0.15);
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
    if (keybindStore.matches("pdf-dual-page", e)) {
      e.preventDefault();
      e.stopPropagation();
      toggleDualPage();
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
      toggleAutoScroll();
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

  $effect(() => {
    void filePath;
    didInitialScroll = false;
    showPagePanel = false;
    zoom = 1;
    fitWidth = true;
    dualPage = false;
    singlePage = false;
    autoScrollPlaying = false;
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
    if (!autoScrollPlaying || !containerEl) return;
    let last = performance.now();
    let frame = 0;
    const step = (now: number) => {
      const root = containerEl;
      if (!root) return;
      const delta = (now - last) / 1000;
      last = now;
      root.scrollTop += autoScrollSpeed * delta;
      if (root.scrollTop + root.clientHeight >= root.scrollHeight - 1) {
        autoScrollPlaying = false;
        return;
      }
      frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  });
</script>

<div
  class="pdf-viewer"
  class:dual-page={dualPage && !singlePage}
  class:fit-width={fitWidth}
  class:night={nightMode}
  bind:this={containerEl}
  role="presentation"
  onwheel={handleWheel}
  onscroll={onScroll}
>
  <div class="pdf-view-controls comic-quick-controls">
    <button
      class="pdf-panel-action tooltip-below"
      data-tooltip={t("shell.viewer.pdf.openIndex")}
      aria-label={t("shell.viewer.pdf.openIndex")}
      onclick={togglePagePanel}
    >
      <svg
        width="14"
        height="14"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="1.8"
        stroke-linecap="round"
        stroke-linejoin="round"
        aria-hidden="true"
      >
        <path d="M4 6h16M4 12h16M4 18h16" />
      </svg>
    </button>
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
        fitWidth = true;
        zoom = 1;
      }}
    >
      <svg
        width="14"
        height="14"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="1.5"
        stroke-linecap="round"
        stroke-linejoin="round"
        aria-hidden="true"
      >
        <rect x="3" y="5" width="18" height="14" rx="1.5" />
        <path d="M7 12h10M9 9.5 6.5 12 9 14.5M15 9.5 17.5 12 15 14.5" />
      </svg>
    </button>
    <button
      class="pdf-panel-action tooltip-below"
      data-tooltip={t("shell.viewer.comic.zoomOut")}
      aria-label={t("shell.viewer.comic.zoomOut")}
      onclick={zoomOut}
    >
      <svg
        width="14"
        height="14"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="2"
        stroke-linecap="round"
        aria-hidden="true"
      >
        <path d="M5 12h14" />
      </svg>
    </button>
    <button
      class="pdf-panel-action tooltip-below"
      data-tooltip={t("shell.viewer.comic.zoomIn")}
      aria-label={t("shell.viewer.comic.zoomIn")}
      onclick={zoomIn}
    >
      <svg
        width="14"
        height="14"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="2"
        stroke-linecap="round"
        aria-hidden="true"
      >
        <path d="M12 5v14M5 12h14" />
      </svg>
    </button>
  </div>

  {#if showPagePanel}
    <div
      class="pdf-page-panel"
      transition:fly={{ x: -20, duration: 180, opacity: 0.08 }}
    >
      <div class="pdf-page-panel-header">
        <span class="pdf-page-panel-title">{t("shell.viewer.pdf.index")}</span>
        <div class="pdf-page-panel-head-actions">
          <button
            class="pdf-panel-head-btn tooltip-below"
            data-tooltip={t("shell.viewer.comic.zoomOut")}
            aria-label={t("shell.viewer.comic.zoomOut")}
            onclick={zoomOut}
          >
            <svg
              width="12"
              height="12"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              aria-hidden="true"
            >
              <path d="M5 12h14" />
            </svg>
          </button>
          <button
            class="pdf-panel-head-btn tooltip-below"
            data-tooltip={t("shell.viewer.comic.zoomIn")}
            aria-label={t("shell.viewer.comic.zoomIn")}
            onclick={zoomIn}
          >
            <svg
              width="12"
              height="12"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              aria-hidden="true"
            >
              <path d="M12 5v14M5 12h14" />
            </svg>
          </button>
          <button
            class="pdf-panel-head-btn tooltip-below"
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
              width="12"
              height="12"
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
            class="pdf-page-panel-close"
            onclick={() => (showPagePanel = false)}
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
      <div class="pdf-page-panel-list pdf-page-panel-grid">
        {#each comic.state.pages as item, i (item.index)}
          <div
            class="pdf-page-panel-item"
            class:active={currentPage === i + 1}
            role="button"
            tabindex="0"
            onclick={() => goToPage(i + 1)}
            onkeydown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                goToPage(i + 1);
              }
            }}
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
            <span class="pdf-page-panel-num">{i + 1}</span>
          </div>
        {/each}
      </div>
      <div class="pdf-panel-footer">
        <button
          class="pdf-panel-action tooltip-above"
          class:active={fitWidth}
          aria-pressed={fitWidth}
          data-tooltip={tooltipLabel(
            t("shell.viewer.pdf.fitWidth"),
            "pdf-fit-width",
          )}
          aria-label={t("shell.viewer.pdf.fitWidth")}
          onclick={() => {
            fitWidth = true;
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
          class="pdf-panel-action tooltip-above"
          class:active={!fitWidth}
          aria-pressed={!fitWidth}
          data-tooltip={t("shell.viewer.comic.fitPage")}
          aria-label={t("shell.viewer.comic.fitPage")}
          onclick={() => {
            fitWidth = false;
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
              x="4"
              y="4"
              width="16"
              height="16"
              rx="1.5"
              stroke="currentColor"
              stroke-width="1.5"
            />
            <path
              d="M8 8h8v8H8z"
              stroke="currentColor"
              stroke-width="1.2"
              stroke-linecap="round"
              stroke-linejoin="round"
            />
          </svg>
        </button>
        <button
          class="pdf-panel-action tooltip-above"
          class:active={dualPage}
          aria-pressed={dualPage}
          data-tooltip={tooltipLabel(
            t("shell.viewer.pdf.dualPage"),
            "pdf-dual-page",
          )}
          aria-label={t("shell.viewer.pdf.dualPage")}
          onclick={toggleDualPage}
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
              y="4"
              width="8"
              height="16"
              rx="1.2"
              stroke="currentColor"
              stroke-width="1.5"
            />
            <rect
              x="13"
              y="4"
              width="8"
              height="16"
              rx="1.2"
              stroke="currentColor"
              stroke-width="1.5"
            />
          </svg>
        </button>
        <button
          class="pdf-panel-action tooltip-above"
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
          class="pdf-panel-action tooltip-above"
          class:active={autoScrollPlaying}
          aria-pressed={autoScrollPlaying}
          data-tooltip={tooltipLabel(
            t("shell.viewer.pdf.autoScroll"),
            "pdf-auto-scroll",
          )}
          aria-label={t("shell.viewer.pdf.autoScroll")}
          onclick={toggleAutoScroll}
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
      <div
        class="pdf-page-wrapper"
        class:right-page={dualPage && (i + 1) % 2 === 0}
        class:hidden-page={singlePage && i + 1 !== currentPage}
        data-comic-page={i}
        bind:this={pageWrapperRefs[i]}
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
            style="width: {pageWidth(i)}px;"
            onload={(e) => {
              const img = e.currentTarget as HTMLImageElement;
              comic.setPageSize(i, img.naturalWidth, img.naturalHeight);
            }}
          />
        {:else}
          <div
            class="pdf-canvas comic-page-placeholder"
            style="width: {pageWidth(i)}px; aspect-ratio: {pageAspect(i)};"
          ></div>
        {/if}
        <button
          class="pdf-page-label tooltip-ctrl"
          style="z-index: 5; color: var(--bg-primary); background: var(--text-primary); border: 0.5px solid var(--bg-border); box-shadow: 0 1px 6px rgba(0, 0, 0, 0.35);"
          onclick={togglePagePanel}
          data-tooltip={showPagePanel
            ? t("shell.viewer.pdf.closeIndex")
            : t("shell.viewer.pdf.openIndex")}
          aria-label={showPagePanel
            ? t("shell.viewer.pdf.closeIndex")
            : t("shell.viewer.pdf.openIndex")}>{i + 1}</button
        >
        {#if i + 1 === currentPage}
          <DrawOverlay
            containerEl={currentPageWrapper}
            mediaEl={currentPageImage}
          />
        {/if}
      </div>
      {#if !dualPage && !singlePage && i < comic.state.pages.length - 1}
        <div class="pdf-page-separator"></div>
      {/if}
    {/each}
  {/if}
</div>

<style>
  .comic-page-placeholder {
    background: var(--bg-secondary);
    border: 0.5px solid var(--bg-elevated);
    box-sizing: border-box;
  }

  .comic-quick-controls {
    gap: 2px;
    padding: 3px;
    border-radius: 8px;
    background: color-mix(in srgb, var(--bg-secondary) 88%, transparent);
    border: 0.5px solid var(--bg-border);
    box-shadow: 0 2px 12px rgba(0, 0, 0, 0.35);
    backdrop-filter: blur(10px);
  }
</style>
