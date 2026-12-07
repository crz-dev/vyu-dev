<script lang="ts">
  import { fade } from "svelte/transition";
  import { convertFileSrc } from "@tauri-apps/api/core";
  import { appearance } from "$lib/features/theme/appearance.svelte";
  import { locale } from "$lib/features/i18n/locale.svelte";
  import { keybindStore } from "$lib/features/keybinds/keybindStore.svelte";
  import { panic } from "$lib/features/panic/panic.svelte";
  import WorkspaceBoard from "$lib/features/panic/WorkspaceBoard.svelte";

  let {
    active,
    hint,
    onDismiss,
  }: { active: boolean; hint: string; onDismiss: () => void } = $props();

  const t = locale.t;
  const WALLPAPER_IMAGE = "/quick-hide-wallpaper.svg";
  const CAT_IMAGE = "/quick-hide-cat.png";

  let coverEl = $state<HTMLElement | null>(null);
  let actionCopyEl = $state<HTMLSpanElement | null>(null);
  let now = $state(new Date());
  let actionWidth = $state(360);

  const clockTime = $derived(
    locale.formatDate(now, {
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }),
  );

  const actionCopyKey = $derived(`${t("shell.panic.label")}\u0000${hint}`);

  $effect(() => {
    const key = actionCopyKey;
    if (!actionCopyEl || !key) return;
    actionWidth = Math.ceil(actionCopyEl.scrollWidth) + 43;
  });

  $effect(() => {
    if (!active) return;
    now = new Date();
    const interval = window.setInterval(() => {
      now = new Date();
    }, 1000);
    return () => window.clearInterval(interval);
  });

  const customSrc = $derived(
    panic.customImage ? convertFileSrc(panic.customImage) : "",
  );

  const backgroundStyle = $derived.by(() => {
    switch (panic.mode) {
      case "wallpaper":
        return `background-color: #000; background-image: url("${WALLPAPER_IMAGE}"); background-size: 100% 100%; background-position: center;`;
      case "workspace":
        return "background: #070809;";
      case "cat":
        return `background-color: #000; background-image: url("${CAT_IMAGE}"); background-size: 100% 100%; background-position: center;`;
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
    role="dialog"
    tabindex="-1"
    aria-modal="true"
    aria-label={t("shell.panic.label")}
    style={backgroundStyle}
    transition:fade={{ duration: appearance.reducedMotion ? 0 : 120 }}
    oncontextmenu={(event) => event.preventDefault()}
  >
    {#if panic.mode === "wallpaper"}
      <div class="quick-hide-clock" aria-hidden="true">{clockTime}</div>
    {:else if panic.mode === "workspace"}
      <WorkspaceBoard time={clockTime} />
    {/if}
    <button
      type="button"
      class="quick-hide-action"
      aria-label={t("shell.panic.label")}
      style={`--quick-hide-expanded-width: ${actionWidth}px`}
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
      <span class="quick-hide-action-copy" bind:this={actionCopyEl}>
        <span class="quick-hide-action-text">
          <span class="quick-hide-action-title">{t("shell.panic.label")}</span>
          <span class="quick-hide-action-hint">{hint}</span>
        </span>
      </span>
    </button>
  </div>
{/if}
