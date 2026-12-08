<script lang="ts">
  import { fly } from "svelte/transition";
  import { tick } from "svelte";
  import Marquee from "$lib/components/Marquee.svelte";
  import Controls from "$lib/components/Controls.svelte";
  import SortMenu from "$lib/features/navigation/SortMenu.svelte";
  import type { SortMode } from "$lib/shared/constants";
  import { keybindStore } from "$lib/features/keybinds/keybindStore.svelte";
  import { locale } from "$lib/features/i18n/locale.svelte";
  import { library } from "$lib/features/library/library.svelte";
  import { windowState } from "$lib/features/menus/windowState.svelte";

  const t = locale.t;

  function shortcutSuffix(id: string): string {
    const label = keybindStore.label(id);
    return label ? ` (${label})` : "";
  }

  interface FullscreenOverlayProps {
    isFullscreen: boolean;
    hasFile: boolean;
    fsControlsVisible: boolean;
    tsEditMenuVisible: boolean;
    isAudio: boolean;
    isPdf: boolean;
    isComic: boolean;
    showPagePanel: boolean;
    pdfCurrentPage: number;
    pdfPageCount: number;
    pdfGoToPage: (page: number) => void;
    comicCurrentPage: number;
    comicPageCount: number;
    comicGoToPage: (page: number) => void;
    fileName: string;
    handleViewerScroll: (e: WheelEvent) => void;
    drawActive: boolean;
    startPan: (e: MouseEvent) => void;
    handleTouchZoom: (e: TouchEvent) => void;
    handleTouchEnd: () => void;
    fsCursor: string;
    minimizeWindow: () => void;
    maximizeWindow: () => void;
    closeWindow: () => void;
    navigate: (delta: number) => void;
    isVideo: boolean;
    videoEl: HTMLVideoElement | null;
    isGifVideo: boolean;
    timelineProps: Record<string, unknown>;
    playbackProps: Record<string, unknown>;
    toggleFullscreen: () => void;
    fileListLength: number;
    currentIndex: number;
    fsPillEl: HTMLButtonElement | null;
    slideshowActive: boolean;
    toggleThumbnailBar: () => void;
    handleFsPillContext: (e: MouseEvent) => void;
    sortMenuVisible: boolean;
    sortMenuX: number;
    sortMenuY: number;
    sortMode: SortMode;
    sortDesc: boolean;
    onSortChange: (mode: SortMode, desc: boolean) => void;
    sortClose: () => void;
  }

  let {
    isFullscreen,
    hasFile,
    fsControlsVisible,
    tsEditMenuVisible,
    isAudio,
    isPdf,
    isComic,
    showPagePanel,
    pdfCurrentPage,
    pdfPageCount,
    pdfGoToPage,
    comicCurrentPage,
    comicPageCount,
    comicGoToPage,
    fileName,
    handleViewerScroll,
    drawActive,
    startPan,
    handleTouchZoom,
    handleTouchEnd,
    fsCursor,
    minimizeWindow,
    maximizeWindow,
    closeWindow,
    navigate,
    isVideo,
    videoEl,
    isGifVideo,
    timelineProps,
    playbackProps,
    toggleFullscreen,
    fileListLength,
    currentIndex,
    fsPillEl,
    slideshowActive,
    toggleThumbnailBar,
    handleFsPillContext,
    sortMenuVisible,
    sortMenuX,
    sortMenuY,
    sortMode,
    sortDesc,
    onSortChange,
    sortClose,
  }: FullscreenOverlayProps = $props();

  let pageEditing = $state(false);
  let pageInputValue = $state("");
  let pageInputEl: HTMLInputElement | null = $state(null);

  const paged = $derived(isPdf || isComic);
  const pagedCurrentPage = $derived(
    isComic ? comicCurrentPage : pdfCurrentPage,
  );
  const pagedPageCount = $derived(isComic ? comicPageCount : pdfPageCount);

  function beginPageEdit() {
    pageInputValue = String(pagedCurrentPage);
    pageEditing = true;
    void tick().then(() => {
      pageInputEl?.focus();
      pageInputEl?.select();
    });
  }

  function commitPageEdit() {
    if (!pageEditing) return;
    pageEditing = false;
    const parsed = Number.parseInt(pageInputValue, 10);
    if (!Number.isFinite(parsed)) return;
    if (isComic) comicGoToPage(parsed);
    else pdfGoToPage(parsed);
  }

  function cancelPageEdit() {
    pageEditing = false;
  }

  function handlePageInputKeydown(e: KeyboardEvent) {
    if (e.key === "Enter") {
      e.preventDefault();
      commitPageEdit();
      return;
    }
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      cancelPageEdit();
    }
  }

  $effect(() => {
    if (!isFullscreen || !paged) pageEditing = false;
  });

  $effect(() => {
    windowState.start();
  });
</script>

{#snippet unfullscreenButton()}
  <button
    class="fs-ctrl-btn tooltip-ctrl"
    data-tooltip={`${t("media.bar.unfullscreen")}${shortcutSuffix("fullscreen")}`}
    onclick={toggleFullscreen}
    aria-label={t("media.bar.exitFullscreenAria")}
    ><svg width="14" height="14" viewBox="0 0 12 12" fill="none"
      ><path
        d="M4 1v3h-3M8 1v3h3M8 11v-3h3M4 11v-3h-3"
        stroke="currentColor"
        stroke-width="1.2"
        stroke-linecap="round"
        stroke-linejoin="round"
      /></svg
    ></button
  >
{/snippet}

{#if isFullscreen}
  {#if !hasFile}
    <!-- Empty state: only the unfullscreen control -->
    <div
      class="fs-controls image-only"
      style="position: fixed; left: 0; right: 0; z-index: 200; transition: opacity 0.25s ease; {fsControlsVisible
        ? ''
        : 'opacity: 0; pointer-events: none;'}"
    >
      <div class="fs-controls-row">
        <div class="fs-right">
          {@render unfullscreenButton()}
        </div>
      </div>
    </div>
  {:else if isPdf || isComic}
    <!-- PDF fullscreen: floating UI only, no blocking overlay -->
    <div
      class="fs-topbar fs-pdf-chrome"
      class:hidden={!fsControlsVisible}
      style="position: fixed; top: 0; left: 0; right: 0; z-index: 200;"
    >
      <span class="fs-filename"
        ><Marquee
          text={library.displayFileName(fileName)}
          scrollOnHover
          class="fs-marquee"
        /></span
      >
      <div class="fs-window-controls">
        <button
          class="fs-wc-btn"
          onclick={minimizeWindow}
          aria-label={t("menus.app.minimize")}
        >
          <svg
            width="10"
            height="10"
            viewBox="0 0 10 10"
            fill="none"
            aria-hidden="true"
          >
            <path
              d="M1 5h8"
              stroke="currentColor"
              stroke-width="1.2"
              stroke-linecap="round"
            />
          </svg>
        </button>
        <button
          class="fs-wc-btn"
          onclick={maximizeWindow}
          aria-label={t(
            windowState.maximized ? "menus.app.restore" : "menus.app.maximize",
          )}
        >
          <svg
            width="10"
            height="10"
            viewBox="0 0 10 10"
            fill="none"
            aria-hidden="true"
          >
            {#if windowState.maximized}
              <rect
                x="1"
                y="3.5"
                width="5.5"
                height="5.5"
                rx="0.75"
                stroke="currentColor"
                stroke-width="1.2"
              />
              <path
                d="M3.5 3.5V2.25A1.25 1.25 0 0 1 4.75 1h3A1.25 1.25 0 0 1 9 2.25v3a1.25 1.25 0 0 1-1.25 1.25H7"
                stroke="currentColor"
                stroke-width="1.2"
                stroke-linecap="round"
              />
            {:else}
              <rect
                x="1"
                y="1"
                width="8"
                height="8"
                rx="0.75"
                stroke="currentColor"
                stroke-width="1.2"
              />
            {/if}
          </svg>
        </button>
        <button
          class="fs-wc-btn close"
          onclick={closeWindow}
          aria-label={t("common.close")}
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
    <div
      class="fs-nav-left fs-pdf-chrome"
      class:hidden={!fsControlsVisible && !showPagePanel}
      class:index-open={showPagePanel}
      style="position: fixed; z-index: 200;"
    >
      <button
        class="fs-nav-btn tooltip-ctrl tooltip-right"
        data-tooltip={t("shell.viewer.nav.previous")}
        transition:fly={{ x: -24, duration: 220 }}
        onclick={() => navigate(-1)}
        aria-label={t("shell.viewer.nav.previous")}
      >
        <svg
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="none"
          aria-hidden="true"
        >
          <path
            d="M15 18l-6-6 6-6"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
          />
        </svg>
      </button>
    </div>
    <div
      class="fs-nav-right fs-pdf-chrome"
      class:hidden={!fsControlsVisible}
      style="position: fixed; z-index: 200;"
    >
      <button
        class="fs-nav-btn tooltip-ctrl tooltip-left"
        data-tooltip={t("shell.viewer.nav.next")}
        transition:fly={{ x: 24, duration: 220 }}
        onclick={() => navigate(1)}
        aria-label={t("shell.viewer.nav.next")}
      >
        <svg
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="none"
          aria-hidden="true"
        >
          <path
            d="M9 18l6-6-6-6"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
          />
        </svg>
      </button>
    </div>
    <div
      class="fs-controls image-only"
      style="position: fixed; left: 0; right: 0; z-index: 200; transition: opacity 0.25s ease; {fsControlsVisible
        ? ''
        : 'opacity: 0; pointer-events: none;'}"
    >
      <div class="fs-controls-row">
        <div class="fs-right">
          {@render unfullscreenButton()}
        </div>
      </div>
    </div>
  {:else}
    <!-- Normal fullscreen: blocking overlay -->
    <div
      class="fs-overlay"
      class:visible={fsControlsVisible || tsEditMenuVisible}
      class:audio-fullscreen={isAudio}
      role="button"
      tabindex="0"
      onwheel={isAudio ? undefined : handleViewerScroll}
      onmousedown={drawActive ? undefined : startPan}
      ontouchstart={(e) => {
        if (!isAudio && e.touches.length === 2) e.preventDefault();
      }}
      ontouchmove={isAudio ? undefined : handleTouchZoom}
      ontouchend={isAudio ? undefined : handleTouchEnd}
      style="cursor: {fsCursor}"
    >
      <div class="fs-topbar">
        <span class="fs-filename"
          ><Marquee
            text={library.displayFileName(fileName)}
            scrollOnHover
            class="fs-marquee"
          /></span
        >
        <div class="fs-window-controls">
          <button
            class="fs-wc-btn"
            onclick={minimizeWindow}
            aria-label={t("menus.app.minimize")}
          >
            <svg
              width="10"
              height="10"
              viewBox="0 0 10 10"
              fill="none"
              aria-hidden="true"
            >
              <path
                d="M1 5h8"
                stroke="currentColor"
                stroke-width="1.2"
                stroke-linecap="round"
              />
            </svg>
          </button>
          <button
            class="fs-wc-btn"
            onclick={maximizeWindow}
            aria-label={t(
              windowState.maximized
                ? "menus.app.restore"
                : "menus.app.maximize",
            )}
          >
            <svg
              width="10"
              height="10"
              viewBox="0 0 10 10"
              fill="none"
              aria-hidden="true"
            >
              {#if windowState.maximized}
                <rect
                  x="1"
                  y="3.5"
                  width="5.5"
                  height="5.5"
                  rx="0.75"
                  stroke="currentColor"
                  stroke-width="1.2"
                />
                <path
                  d="M3.5 3.5V2.25A1.25 1.25 0 0 1 4.75 1h3A1.25 1.25 0 0 1 9 2.25v3a1.25 1.25 0 0 1-1.25 1.25H7"
                  stroke="currentColor"
                  stroke-width="1.2"
                  stroke-linecap="round"
                />
              {:else}
                <rect
                  x="1"
                  y="1"
                  width="8"
                  height="8"
                  rx="0.75"
                  stroke="currentColor"
                  stroke-width="1.2"
                />
              {/if}
            </svg>
          </button>
          <button
            class="fs-wc-btn close"
            onclick={closeWindow}
            aria-label={t("common.close")}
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
      <div class="fs-nav-left">
        <button
          class="fs-nav-btn tooltip-ctrl tooltip-right"
          data-tooltip={t("shell.viewer.nav.previous")}
          onclick={() => navigate(-1)}
          aria-label={t("shell.viewer.nav.previous")}
        >
          <svg
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            aria-hidden="true"
          >
            <path
              d="M15 18l-6-6 6-6"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              stroke-linejoin="round"
            />
          </svg>
        </button>
      </div>
      <div class="fs-nav-right">
        <button
          class="fs-nav-btn tooltip-ctrl tooltip-left"
          data-tooltip={t("shell.viewer.nav.next")}
          onclick={() => navigate(1)}
          aria-label={t("shell.viewer.nav.next")}
        >
          <svg
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            aria-hidden="true"
          >
            <path
              d="M9 18l6-6-6-6"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              stroke-linejoin="round"
            />
          </svg>
        </button>
      </div>
      {#if isVideo && videoEl}
        <div class="fs-controls" class:gif-only={isGifVideo}>
          <Controls fullscreen={true} {timelineProps} {playbackProps} />
        </div>
      {:else}
        <div class="fs-controls image-only">
          <div class="fs-controls-row">
            <div class="fs-right">
              {@render unfullscreenButton()}
            </div>
          </div>
        </div>
      {/if}
      <SortMenu
        visible={sortMenuVisible}
        onClose={sortClose}
        x={sortMenuX}
        y={sortMenuY}
        {sortMode}
        {sortDesc}
        {onSortChange}
      />
    </div>
  {/if}
  <div
    class="fs-page-top"
    class:visible={paged && pagedPageCount > 0 && fsControlsVisible}
    class:hidden={!fsControlsVisible}
  >
    {#if paged && pagedPageCount > 0}
      {#if pageEditing}
        <input
          bind:this={pageInputEl}
          class="fs-page-jump-input"
          style="width: calc({Math.max(1, pageInputValue.length)}ch + 16px)"
          bind:value={pageInputValue}
          inputmode="numeric"
          aria-label={t("shell.viewer.pdf.goToPage")}
          onkeydown={handlePageInputKeydown}
          onblur={commitPageEdit}
        />
      {:else}
        <button
          class="fs-page-jump tooltip-below"
          data-tooltip={t("shell.viewer.pdf.goToPage")}
          aria-label={t("shell.viewer.pdf.pageOf", {
            current: pagedCurrentPage,
            total: pagedPageCount,
          })}
          onclick={beginPageEdit}
        >
          {pagedCurrentPage}/{pagedPageCount}
        </button>
      {/if}
    {/if}
  </div>
  {#if fileListLength > 0}
    <button
      bind:this={fsPillEl}
      class="fs-file-count-pill tooltip-above"
      class:slideshow-active={slideshowActive}
      class:menu-active={sortMenuVisible}
      class:hidden={!fsControlsVisible}
      data-tooltip={t("shell.viewer.filePosition")}
      onclick={toggleThumbnailBar}
      oncontextmenu={handleFsPillContext}
    >
      {currentIndex + 1}/{fileListLength}
    </button>
  {/if}
{/if}
