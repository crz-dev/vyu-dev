<script lang="ts">
  import { fly } from "svelte/transition";
  import { showToast } from "$lib/components/toast.svelte";
  import { locale } from "$lib/features/i18n/locale.svelte";
  import { ocrImage, ocrVideoFrame } from "$lib/features/media/api";
  import { copyTextToClipboard } from "$lib/services/clipboard";
  import type { ComicOcrWord } from "$lib/shared/types";

  let {
    sourcePath,
    mediaEl,
    isVideo = false,
    enabled = true,
  }: {
    sourcePath: string;
    mediaEl: HTMLImageElement | HTMLVideoElement | null;
    isVideo?: boolean;
    enabled?: boolean;
  } = $props();

  const t = locale.t;
  const IMAGE_OCR_DELAY_MS = 350;
  const VIDEO_OCR_DELAY_MS = 250;
  const MIN_LINE_SIZE = 0.001;

  type OcrLine = {
    text: string;
    left: number;
    top: number;
    width: number;
    height: number;
  };

  let layerEl = $state<HTMLElement | null>(null);
  let layerHeight = $state(0);
  let words = $state<ComicOcrWord[]>([]);
  let selection = $state<{
    text: string;
    left: number;
    top: number;
    copied: boolean;
  } | null>(null);
  let copiedResetTimer: ReturnType<typeof setTimeout> | null = null;
  let ocrGeneration = 0;

  const lines = $derived.by(() => {
    const grouped = new Map<number, ComicOcrWord[]>();
    for (const word of words) {
      const line = grouped.get(word.line);
      if (line) line.push(word);
      else grouped.set(word.line, [word]);
    }

    const result: OcrLine[] = [];
    for (const lineWords of grouped.values()) {
      lineWords.sort((a, b) => a.left - b.left);
      let left = 1;
      let top = 1;
      let right = 0;
      let bottom = 0;
      const parts: string[] = [];
      for (const word of lineWords) {
        left = Math.min(left, word.left);
        top = Math.min(top, word.top);
        right = Math.max(right, word.left + word.width);
        bottom = Math.max(bottom, word.top + word.height);
        parts.push(word.text);
      }
      const width = right - left;
      const height = bottom - top;
      if (width < MIN_LINE_SIZE || height < MIN_LINE_SIZE) continue;
      result.push({
        text: parts.join(" "),
        left,
        top,
        width,
        height,
      });
    }
    // Grouping preserves the OCR line order, which is the reading order used
    // by native selection across the absolutely positioned line spans.
    return result;
  });

  function lineFontSize(line: OcrLine): number {
    return Math.max(1, line.height * layerHeight);
  }

  function clearCopiedResetTimer(): void {
    if (!copiedResetTimer) return;
    clearTimeout(copiedResetTimer);
    copiedResetTimer = null;
  }

  function clearSelection(): void {
    clearCopiedResetTimer();
    selection = null;
  }

  function elementFor(node: Node | null): Element | null {
    if (!node) return null;
    return node instanceof Element ? node : node.parentElement;
  }

  function isOcrNode(node: Node | null): boolean {
    const element = elementFor(node);
    return !!element && !!layerEl?.contains(element);
  }

  function updateSelection(): void {
    const current = window.getSelection();
    if (
      !layerEl ||
      !current ||
      current.isCollapsed ||
      current.rangeCount === 0 ||
      !isOcrNode(current.anchorNode) ||
      !isOcrNode(current.focusNode)
    ) {
      clearSelection();
      return;
    }

    const text = current.toString();
    if (!text.trim()) {
      clearSelection();
      return;
    }

    const rangeRect = current.getRangeAt(0).getBoundingClientRect();
    if (rangeRect.width <= 0 || rangeRect.height <= 0) {
      clearSelection();
      return;
    }

    const viewerRect = layerEl.closest(".viewer")?.getBoundingClientRect() ?? {
      left: 0,
      top: 0,
      right: window.innerWidth,
      bottom: window.innerHeight,
    };
    const pillWidth = 28;
    const pillHeight = 28;
    const edgePadding = 8;
    const gap = 2;
    const left = Math.max(
      viewerRect.left + pillWidth + edgePadding,
      Math.min(viewerRect.right - edgePadding, rangeRect.right),
    );
    const belowTop = rangeRect.bottom + gap;
    const top =
      belowTop + pillHeight <= viewerRect.bottom - edgePadding
        ? belowTop
        : Math.min(
            viewerRect.bottom - pillHeight - edgePadding,
            Math.max(
              viewerRect.top + edgePadding,
              rangeRect.top - pillHeight - gap,
            ),
          );

    const sameText = selection?.text === text;
    if (!sameText) clearCopiedResetTimer();
    selection = {
      text,
      left,
      top,
      copied: sameText ? (selection?.copied ?? false) : false,
    };
  }

  async function copySelection(): Promise<void> {
    const text = selection?.text;
    if (!text) return;

    try {
      await copyTextToClipboard(text);
      if (selection?.text !== text) return;
      selection = { ...selection, copied: true };
      clearCopiedResetTimer();
      copiedResetTimer = setTimeout(() => {
        if (selection?.text === text) {
          selection = { ...selection, copied: false };
        }
        copiedResetTimer = null;
      }, 2000);
    } catch {
      showToast({
        message: t("shell.viewer.pdf.copySelectedFailed"),
        color: "red",
      });
    }
  }

  function portal(node: HTMLElement) {
    document.body.appendChild(node);
    return {
      destroy() {
        node.remove();
      },
    };
  }

  $effect(() => {
    const path = sourcePath;
    const media = mediaEl;
    const active = enabled;
    const video = isVideo;
    const generation = ++ocrGeneration;

    words = [];
    clearSelection();
    if (!active || !path || !media) return;

    if (!video) {
      const timer = setTimeout(() => {
        void ocrImage(path)
          .then((page) => {
            if (generation !== ocrGeneration) return;
            clearSelection();
            words = page.words;
          })
          .catch(() => {
            if (generation !== ocrGeneration) return;
            clearSelection();
            words = [];
          });
      }, IMAGE_OCR_DELAY_MS);
      return () => clearTimeout(timer);
    }

    const videoEl = media as HTMLVideoElement;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let lastTime = Number.NaN;
    let requestToken = 0;

    const clearWords = () => {
      requestToken += 1;
      clearTimeout(timer);
      timer = undefined;
      lastTime = Number.NaN;
      words = [];
      clearSelection();
    };

    const schedule = () => {
      if (!videoEl.paused || videoEl.readyState < 2) {
        clearWords();
        return;
      }
      const time = videoEl.currentTime;
      if (Number.isFinite(lastTime) && Math.abs(time - lastTime) < 0.04) {
        return;
      }
      lastTime = time;
      clearTimeout(timer);
      const token = ++requestToken;
      timer = setTimeout(() => {
        void ocrVideoFrame(path, time)
          .then((page) => {
            if (generation !== ocrGeneration || token !== requestToken) return;
            clearSelection();
            words = page.words;
          })
          .catch(() => {
            if (generation !== ocrGeneration || token !== requestToken) return;
            clearSelection();
            words = [];
          });
      }, VIDEO_OCR_DELAY_MS);
    };

    const onPlay = () => clearWords();
    const onPause = () => schedule();
    const onSeeked = () => schedule();
    const onLoaded = () => schedule();

    if (videoEl.readyState >= 2) schedule();
    videoEl.addEventListener("play", onPlay);
    videoEl.addEventListener("pause", onPause);
    videoEl.addEventListener("seeked", onSeeked);
    videoEl.addEventListener("loadeddata", onLoaded);

    return () => {
      requestToken += 1;
      clearTimeout(timer);
      videoEl.removeEventListener("play", onPlay);
      videoEl.removeEventListener("pause", onPause);
      videoEl.removeEventListener("seeked", onSeeked);
      videoEl.removeEventListener("loadeddata", onLoaded);
    };
  });

  $effect(() => {
    const el = layerEl;
    if (!el) return;
    const update = () => {
      layerHeight = el.clientHeight;
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  });

  $effect(() => {
    let selectionFrame = 0;
    const refreshSelection = () => {
      if (selectionFrame) return;
      selectionFrame = requestAnimationFrame(() => {
        selectionFrame = 0;
        updateSelection();
      });
    };

    document.addEventListener("selectionchange", refreshSelection);
    window.addEventListener("resize", refreshSelection);
    document.addEventListener("pointerup", refreshSelection);

    return () => {
      if (selectionFrame) cancelAnimationFrame(selectionFrame);
      document.removeEventListener("selectionchange", refreshSelection);
      window.removeEventListener("resize", refreshSelection);
      document.removeEventListener("pointerup", refreshSelection);
      clearCopiedResetTimer();
    };
  });
</script>

<div class="ocr-text-layer" bind:this={layerEl}>
  {#each lines as line}
    <span
      style="left: {line.left * 100}%; top: {line.top *
        100}%; width: {line.width * 100}%; height: {line.height *
        100}%; font-size: {lineFontSize(line)}px; line-height: {lineFontSize(
        line,
      )}px;">{line.text}</span
    >
  {/each}
</div>

{#if selection}
  <div
    class="pdf-selection-pill"
    use:portal
    transition:fly={{ y: -6, duration: 150, opacity: 0.08 }}
    style="left: {selection.left}px; top: {selection.top}px;"
  >
    <button
      class="pdf-selection-copy tooltip-below"
      onclick={copySelection}
      onpointerdown={(e) => e.preventDefault()}
      data-tooltip={selection.copied
        ? t("shell.viewer.pdf.textCopied")
        : t("shell.viewer.pdf.copyText")}
      aria-label={selection.copied
        ? t("shell.viewer.pdf.textCopied")
        : t("shell.viewer.pdf.copySelected")}
      class:copied={selection.copied}
    >
      {#if selection.copied}
        <svg
          width="14"
          height="14"
          viewBox="0 0 14 14"
          fill="none"
          aria-hidden="true"
        >
          <path
            d="m2.75 7.25 2.5 2.5 6-6"
            stroke="currentColor"
            stroke-width="1.5"
            stroke-linecap="round"
            stroke-linejoin="round"
          />
        </svg>
      {:else}
        <svg
          width="14"
          height="14"
          viewBox="0 0 14 14"
          fill="none"
          aria-hidden="true"
        >
          <rect
            x="4.25"
            y="3.25"
            width="7"
            height="8"
            rx="1"
            stroke="currentColor"
            stroke-width="1.2"
          />
          <path
            d="M9.25 3.25V2.75A1.25 1.25 0 0 0 8 1.5H4A1.25 1.25 0 0 0 2.75 2.75v6A1.25 1.25 0 0 0 4 10h.25"
            stroke="currentColor"
            stroke-width="1.2"
            stroke-linecap="round"
          />
        </svg>
      {/if}
    </button>
  </div>
{/if}
