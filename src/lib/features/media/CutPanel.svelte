<script lang="ts">
  import { fly } from "svelte/transition";
  import type { CutRegion } from "$lib/shared/types";
  import { locale } from "$lib/features/i18n/locale.svelte";

  const t = locale.t;

  let {
    region,
    isAudio = false,
    replaceOriginal,
    running = false,
    disabled = false,
    jobLabel = "",
    formatTime,
    defaultTop = 42,
    onToggleReplace,
    onPreview,
    onCut,
    onClose,
  }: {
    region: CutRegion;
    isAudio?: boolean;
    replaceOriginal: boolean;
    running?: boolean;
    disabled?: boolean;
    jobLabel?: string;
    formatTime: (time: number) => string;
    defaultTop?: number;
    onToggleReplace: () => void;
    onPreview: () => void;
    onCut: () => void;
    onClose: () => void;
  } = $props();

  let pinned = $state(false);

  function startDrag(e: MouseEvent) {
    e.preventDefault();
    const menu = (e.currentTarget as HTMLElement).closest(
      ".cut-actions",
    ) as HTMLElement | null;
    if (!menu) return;
    const menuEl = menu;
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
      menuEl.style.left = `${Math.max(0, Math.min(startLeft + ev.clientX - startX, maxLeft))}px`;
      menuEl.style.top = `${Math.max(0, Math.min(startTop + ev.clientY - startY, maxTop))}px`;
      menuEl.style.bottom = "auto";
      menuEl.style.transform = "none";
    }

    function onMouseUp() {
      menuEl.style.transition = savedTransition;
      window.removeEventListener("mousemove", onMouseMove);
      window.removeEventListener("mouseup", onMouseUp);
    }

    window.addEventListener("mousemove", onMouseMove);
    window.addEventListener("mouseup", onMouseUp);
  }
</script>

<div
  class="cut-actions"
  class:pinned
  style="top: {defaultTop}px;"
  transition:fly={{ y: 26, duration: 190, opacity: 0.08 }}
>
  <div
    class="ctx-drag"
    role="button"
    tabindex="0"
    aria-label={t("media.bar.dragToMove")}
    onmousedown={startDrag}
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
    <span class="ctx-drag-title cut-drag-title">
      <span class="ctx-dots">
        <span class="ctx-dot"></span>
        <span class="ctx-dot"></span>
        <span class="ctx-dot"></span>
      </span>
      <span>{t("media.cut.heading")}</span>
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
        onClose();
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
  <div class="edit-menu-card cut-card">
    <button
      class="cut-main-btn"
      onclick={onCut}
      disabled={running || disabled}
      aria-label={isAudio
        ? t("media.cut.applyAudio")
        : t("media.cut.applyVideo")}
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
        <circle cx="6.5" cy="8" r="2.5" />
        <circle cx="6.5" cy="16" r="2.5" />
        <path d="M9 9.5L20 4M9 14.5L20 20" />
      </svg>
      <span
        >{isAudio ? t("media.cut.applyAudio") : t("media.cut.applyVideo")}</span
      >
    </button>
    <div class="edit-menu-separator"></div>
    <div
      class="cut-controls-row"
      aria-label={t("media.cut.rangeAria", {
        start: formatTime(region.start),
        end: formatTime(region.end),
      })}
    >
      <span class="cut-range-times">
        <span>{formatTime(region.start)}</span>
        <svg width="10" height="10" viewBox="0 0 24 24" fill="none">
          <path
            d="M4 12h15M14 7l5 5-5 5"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
          />
        </svg>
        <span>{formatTime(region.end)}</span>
      </span>
      <button
        class="cut-replace-btn"
        class:on={replaceOriginal}
        onclick={onToggleReplace}
        disabled={running || disabled}
        aria-pressed={replaceOriginal}
        aria-label={t("media.cut.replaceOriginal")}
      >
        <svg width="11" height="11" viewBox="0 0 24 24" fill="none">
          <path
            d="M4 7h11l-3-3M20 17H9l3 3"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
          />
        </svg>
        <span>{t("media.cut.replaceOriginal")}</span>
      </button>
      <span class="cut-controls-actions">
        <span class="cut-range-duration"
          >{t("media.cut.kept", {
            duration: formatTime(Math.max(0, region.end - region.start)),
          })}</span
        >
        <button
          class="cut-icon-btn tooltip-ctrl"
          data-tooltip={t("media.cut.preview")}
          onclick={onPreview}
          disabled={running || disabled}
          aria-label={t("media.cut.preview")}
        >
          <svg width="10" height="10" viewBox="0 0 24 24" fill="none">
            <path d="M8 5l11 7-11 7V5z" fill="currentColor" />
          </svg>
        </button>
      </span>
    </div>
  </div>
  {#if running}
    <div class="clip-job-progress" role="status">
      <span>{jobLabel}</span>
      <div class="clip-job-bar"><span></span></div>
    </div>
  {/if}
</div>
