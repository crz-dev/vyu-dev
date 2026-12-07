<script lang="ts">
  import { fade } from "svelte/transition";
  import { convertFileSrc } from "@tauri-apps/api/core";
  import { appearance } from "$lib/features/theme/appearance.svelte";
  import { locale } from "$lib/features/i18n/locale.svelte";
  import { keybindStore } from "$lib/features/keybinds/keybindStore.svelte";
  import { panic } from "$lib/features/panic/panic.svelte";

  let {
    active,
    hint,
    onDismiss,
  }: { active: boolean; hint: string; onDismiss: () => void } = $props();

  const t = locale.t;
  const WALLPAPER_IMAGE = "/quick-hide-wallpaper.svg";
  const CAT_IMAGE = "/quick-hide-cat.png";

  let coverEl = $state<HTMLElement | null>(null);
  let catX = $state(panic.catX);
  let catY = $state(panic.catY);
  let panning = $state(false);
  let panPointerId = -1;
  let panStart = { clientX: 0, clientY: 0, catX: 50, catY: 42 };

  const customSrc = $derived(
    panic.customImage ? convertFileSrc(panic.customImage) : "",
  );

  const backgroundStyle = $derived.by(() => {
    switch (panic.mode) {
      case "wallpaper":
        return `background-color: #000; background-image: url("${WALLPAPER_IMAGE}"); background-size: cover; background-position: center;`;
      case "cat":
        return `background-color: #000; background-image: url("${CAT_IMAGE}"); background-size: cover; background-position: ${catX}% ${catY}%;`;
      case "custom":
        return customSrc
          ? `background-color: #000; background-image: url("${customSrc}"); background-size: cover; background-position: center;`
          : "background: #000;";
      default:
        return "background: #000;";
    }
  });

  $effect(() => {
    if (active) coverEl?.focus();
  });

  $effect(() => {
    if (!active) {
      panning = false;
      panPointerId = -1;
      return;
    }
    if (!panning) {
      catX = panic.catX;
      catY = panic.catY;
    }
  });

  function clampPercent(value: number): number {
    return Math.max(0, Math.min(100, value));
  }

  function handlePointerDown(event: PointerEvent) {
    if (panic.mode !== "cat") return;
    const target = event.target as HTMLElement | null;
    if (target?.closest(".quick-hide-action")) return;
    event.preventDefault();
    panning = true;
    panPointerId = event.pointerId;
    panStart = { clientX: event.clientX, clientY: event.clientY, catX, catY };
    coverEl?.setPointerCapture(event.pointerId);
  }

  function handlePointerMove(event: PointerEvent) {
    if (!panning || event.pointerId !== panPointerId) return;
    const width = Math.max(1, window.innerWidth);
    const height = Math.max(1, window.innerHeight);
    catX = clampPercent(
      panStart.catX - ((event.clientX - panStart.clientX) / width) * 35,
    );
    catY = clampPercent(
      panStart.catY - ((event.clientY - panStart.clientY) / height) * 35,
    );
  }

  function endPan(event: PointerEvent) {
    if (!panning || event.pointerId !== panPointerId) return;
    panning = false;
    const id = panPointerId;
    panPointerId = -1;
    if (coverEl?.hasPointerCapture(id)) coverEl.releasePointerCapture(id);
    panic.setCatPosition(catX, catY);
  }

  // Keep the app inert while the cover is up. The quick hide key and Escape
  // are handled here because this capture listener stops the event before the
  // regular keybind handler sees it.
  function handleKeydown(event: KeyboardEvent) {
    if (!active) return;

    const target = event.target as HTMLElement | null;
    if (
      (event.key === "Enter" || event.key === " ") &&
      target?.closest(".quick-hide-action")
    ) {
      event.preventDefault();
      event.stopImmediatePropagation();
      if (!event.repeat) onDismiss();
      return;
    }

    event.preventDefault();
    event.stopImmediatePropagation();
    if (event.key === "Escape" || keybindStore.matches("panic", event)) {
      if (!event.repeat) onDismiss();
    }
  }
</script>

<svelte:window onkeydowncapture={handleKeydown} />

{#if active}
  <div
    bind:this={coverEl}
    class="quick-hide-cover"
    class:pannable={panic.mode === "cat"}
    class:panning
    role="dialog"
    tabindex="-1"
    aria-modal="true"
    aria-label={t("shell.panic.label")}
    style={backgroundStyle}
    transition:fade={{ duration: appearance.reducedMotion ? 0 : 120 }}
    oncontextmenu={(event) => event.preventDefault()}
    onpointerdown={handlePointerDown}
    onpointermove={handlePointerMove}
    onpointerup={endPan}
    onpointercancel={endPan}
  >
    <button
      type="button"
      class="quick-hide-action"
      aria-label={t("shell.panic.label")}
      onclick={onDismiss}
    >
      <span class="quick-hide-action-icon" aria-hidden="true">
        <svg
          width="17"
          height="17"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="1.8"
          stroke-linecap="round"
          stroke-linejoin="round"
        >
          <path
            d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z"
          />
          <circle cx="12" cy="12" r="2.8" />
        </svg>
      </span>
      <span class="quick-hide-action-copy">
        <span class="quick-hide-action-text">
          <span class="quick-hide-action-title">{t("shell.panic.label")}</span>
          <span class="quick-hide-action-hint">{hint}</span>
        </span>
      </span>
    </button>
  </div>
{/if}
