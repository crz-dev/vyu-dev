<script lang="ts">
  import AudioTrackMenu from "$lib/features/media/AudioTrackMenu.svelte";
  import { locale } from "$lib/features/i18n/locale.svelte";

  const t = locale.t;

  let { buttonClass = "ctrl-btn" }: { buttonClass?: string } = $props();

  let open = $state(false);
  let anchorEl = $state<HTMLDivElement | null>(null);

  function toggleMenu() {
    open = !open;
  }

  function closeMenu() {
    open = false;
  }

  function handleWindowMouseDown(event: MouseEvent) {
    if (!open || !(event.target instanceof Element)) return;
    if (anchorEl?.contains(event.target)) return;
    open = false;
  }

  function handleWindowKeydown(event: KeyboardEvent) {
    if (event.key !== "Escape" || !open) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    open = false;
  }
</script>

<svelte:window
  onmousedown={handleWindowMouseDown}
  onkeydown={handleWindowKeydown}
/>

<div class="audio-output-anchor" bind:this={anchorEl}>
  <button
    class="{buttonClass} tooltip-ctrl"
    class:active={open}
    class:tooltip-hidden={open}
    data-tooltip={t("media.playback.outputDevice")}
    aria-label={t("media.playback.outputDevice")}
    aria-haspopup="menu"
    aria-expanded={open}
    onclick={toggleMenu}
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
        rx="2.4"
        stroke="currentColor"
        stroke-width="1.7"
      />
      <circle
        cx="12"
        cy="15.2"
        r="3.3"
        stroke="currentColor"
        stroke-width="1.7"
      />
      <circle
        cx="12"
        cy="7.6"
        r="1.1"
        stroke="currentColor"
        stroke-width="1.4"
      />
    </svg>
  </button>
  <AudioTrackMenu {open} variant="output" onClose={closeMenu} />
</div>
