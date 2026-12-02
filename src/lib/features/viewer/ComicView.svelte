<script lang="ts">
  import { locale } from "$lib/features/i18n/locale.svelte";
  import { keybindStore } from "$lib/features/keybinds/keybindStore.svelte";
  import { menuStore } from "$lib/features/menus/menuVisibility.svelte";
  import type { ComicStore } from "./comic.svelte";

  let {
    filePath,
    comic,
  }: {
    filePath: string;
    comic: ComicStore;
  } = $props();

  const t = locale.t;

  let containerEl = $state<HTMLElement | null>(null);
  let scrollFrame = 0;
  let didInitialScroll = false;

  function pageNode(page: number): HTMLElement | null {
    if (!containerEl) return null;
    return containerEl.querySelector<HTMLElement>(
      `[data-comic-page="${page - 1}"]`,
    );
  }

  function scrollToPage(page: number, smooth = true): void {
    const node = pageNode(page);
    node?.scrollIntoView({
      block: "start",
      behavior: smooth ? "smooth" : "auto",
    });
  }

  function goToPage(page: number): void {
    comic.setCurrentPage(page);
    scrollToPage(comic.state.currentPage);
  }

  function updateCurrentPage(): void {
    const root = containerEl;
    if (!root) return;
    const top = root.getBoundingClientRect().top + 24;
    let bestPage = comic.state.currentPage;
    let bestDistance = Number.POSITIVE_INFINITY;
    const nodes = root.querySelectorAll<HTMLElement>("[data-comic-page]");
    for (const node of nodes) {
      const rect = node.getBoundingClientRect();
      if (rect.bottom < top - 40) continue;
      const distance = Math.abs(rect.top - top);
      if (distance < bestDistance) {
        bestDistance = distance;
        bestPage = Number(node.dataset.comicPage ?? "0") + 1;
      }
    }
    comic.setCurrentPage(bestPage);
    comic.ensureAround(bestPage);
  }

  function onScroll(): void {
    if (scrollFrame) return;
    scrollFrame = requestAnimationFrame(() => {
      scrollFrame = 0;
      updateCurrentPage();
    });
  }

  function onWheel(e: WheelEvent): void {
    if (!e.ctrlKey) return;
    e.preventDefault();
    comic.setScale(comic.state.scale - e.deltaY * 0.002);
  }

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
      { root, rootMargin: "1200px 0px", threshold: 0 },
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
  });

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
      comic.toggleFitWidth();
    }
  }

  $effect(() => {
    document.addEventListener("keydown", onKeydown);
    return () => document.removeEventListener("keydown", onKeydown);
  });

  const pageWidth = $derived(
    comic.state.fitWidth ? "100%" : `${Math.round(comic.state.scale * 100)}%`,
  );
</script>

<div
  class="comic-viewer"
  bind:this={containerEl}
  onscroll={onScroll}
  onwheel={onWheel}
  role="region"
  aria-label={filePath}
>
  {#if comic.state.loading}
    <div class="comic-state">
      <div class="comic-spinner"></div>
      <span>{t("shell.viewer.comic.loading")}</span>
    </div>
  {:else if comic.state.error}
    <div class="comic-state comic-state-error">
      <span>{comic.state.error}</span>
    </div>
  {:else if comic.state.pageCount === 0}
    <div class="comic-state">
      <div class="comic-spinner"></div>
      <span>{t("shell.viewer.comic.loading")}</span>
    </div>
  {:else}
    <div
      class="comic-pages"
      class:zoomed={!comic.state.fitWidth && comic.state.scale > 1}
      style="--comic-page-width: {pageWidth}"
    >
      {#each comic.state.pages as page (page.index)}
        <div
          class="comic-page"
          data-comic-page={page.index}
          aria-label={t("shell.viewer.pdf.pageOf", {
            current: page.index + 1,
            total: comic.state.pageCount,
          })}
        >
          {#if page.src}
            <img
              src={page.src}
              alt={page.name}
              decoding="async"
              draggable="false"
              onload={(e) => {
                const img = e.currentTarget as HTMLImageElement;
                comic.setPageSize(
                  page.index,
                  img.naturalWidth,
                  img.naturalHeight,
                );
              }}
            />
          {:else}
            <div class="comic-page-placeholder"></div>
          {/if}
        </div>
      {/each}
    </div>
  {/if}
</div>

{#if !comic.state.loading && !comic.state.error && comic.state.pageCount > 0}
  <div class="comic-controls">
    <button
      class="comic-control-btn"
      onclick={() => goToPage(comic.state.currentPage - 1)}
      title={t("shell.viewer.pdf.previousPage")}
      aria-label={t("shell.viewer.pdf.previousPage")}
      disabled={comic.state.currentPage <= 1}
    >
      <svg
        width="14"
        height="14"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="2"
        stroke-linecap="round"
        stroke-linejoin="round"><polyline points="18 15 12 9 6 15" /></svg
      >
    </button>
    <span class="comic-page-indicator">
      {t("shell.viewer.pdf.pageOf", {
        current: comic.state.currentPage,
        total: comic.state.pageCount,
      })}
    </span>
    <button
      class="comic-control-btn"
      onclick={() => goToPage(comic.state.currentPage + 1)}
      title={t("shell.viewer.pdf.nextPage")}
      aria-label={t("shell.viewer.pdf.nextPage")}
      disabled={comic.state.currentPage >= comic.state.pageCount}
    >
      <svg
        width="14"
        height="14"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="2"
        stroke-linecap="round"
        stroke-linejoin="round"><polyline points="6 9 12 15 18 9" /></svg
      >
    </button>
    <span class="comic-control-sep"></span>
    <button
      class="comic-control-btn"
      class:active={comic.state.fitWidth}
      onclick={() => comic.toggleFitWidth()}
      title={t("shell.viewer.pdf.fitWidth")}
      aria-label={t("shell.viewer.pdf.fitWidth")}
      aria-pressed={comic.state.fitWidth}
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
        ><polyline points="15 3 21 3 21 9" /><polyline
          points="9 21 3 21 3 15"
        /><line x1="21" y1="3" x2="14" y2="10" /><line
          x1="3"
          y1="21"
          x2="10"
          y2="14"
        /></svg
      >
    </button>
  </div>
{/if}

<style>
  .comic-viewer {
    position: absolute;
    inset: 0;
    overflow: auto;
    overscroll-behavior: contain;
    background: var(--bg-primary);
    scrollbar-width: thin;
    scrollbar-color: var(--bg-elevated) transparent;
  }

  .comic-pages {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 16px;
    padding: 18px 14px 96px;
    min-width: min-content;
  }

  .comic-pages.zoomed {
    align-items: flex-start;
  }

  .comic-page {
    width: var(--comic-page-width);
    flex-shrink: 0;
  }

  .comic-page img {
    display: block;
    width: 100%;
    height: auto;
    border-radius: 3px;
    box-shadow: 0 8px 30px rgba(0, 0, 0, 0.35);
  }

  .comic-page-placeholder {
    width: 100%;
    aspect-ratio: 2 / 3;
    border-radius: 3px;
    background: var(--bg-secondary);
    border: 0.5px solid var(--bg-elevated);
    animation: comicPulse 1.4s ease-in-out infinite;
  }

  .comic-state {
    min-height: 100%;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 12px;
    color: var(--text-muted);
    font-family: var(--font-family);
    font-size: 13px;
  }

  .comic-state-error {
    color: var(--red);
    padding: 24px;
    text-align: center;
  }

  .comic-spinner {
    width: 22px;
    height: 22px;
    border-radius: 50%;
    border: 2px solid var(--bg-elevated);
    border-top-color: var(--blue-light);
    animation: comicSpin 0.8s linear infinite;
  }

  .comic-controls {
    position: absolute;
    left: 50%;
    bottom: 16px;
    transform: translateX(-50%);
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 4px 8px;
    border-radius: 999px;
    background: color-mix(in srgb, var(--bg-secondary) 88%, transparent);
    border: 0.5px solid var(--bg-elevated);
    box-shadow: 0 4px 18px rgba(0, 0, 0, 0.3);
    backdrop-filter: blur(10px);
    z-index: 4;
  }

  .comic-control-btn {
    width: 26px;
    height: 26px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    border: none;
    border-radius: 50%;
    background: transparent;
    color: var(--text-muted);
    cursor: pointer;
    transition:
      background 0.15s,
      color 0.15s;
  }

  .comic-control-btn:hover:not(:disabled),
  .comic-control-btn.active {
    background: var(--bg-elevated);
    color: var(--text-primary);
  }

  .comic-control-btn:disabled {
    opacity: 0.35;
    cursor: default;
  }

  .comic-page-indicator {
    min-width: 90px;
    text-align: center;
    font-family: var(--font-family);
    font-size: 11px;
    color: var(--text-mid);
    font-variant-numeric: tabular-nums;
  }

  .comic-control-sep {
    width: 0.5px;
    height: 14px;
    background: var(--bg-border);
    margin: 0 2px;
  }

  @keyframes comicSpin {
    to {
      transform: rotate(360deg);
    }
  }

  @keyframes comicPulse {
    0%,
    100% {
      opacity: 0.55;
    }
    50% {
      opacity: 0.9;
    }
  }
</style>
