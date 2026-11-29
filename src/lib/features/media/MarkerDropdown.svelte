<script lang="ts">
  import { TS_DROP_ANIM_DELAYS_MS } from "$lib/features/menus/dropAnimations";
  import { menuOut } from "$lib/features/menus/menuTransition";
  import { locale } from "$lib/features/i18n/locale.svelte";

  const t = locale.t;

  let {
    open,
    onClose,
    canCut = true,
    addTimestamp,
    addTimestampAndEdit,
    addLoopStart,
    addLoopEnd,
    addClipStart,
    addClipEnd,
    addCutStart,
    addCutEnd,
    thin = false,
  }: {
    open: boolean;
    onClose: () => void;
    canCut?: boolean;
    addTimestamp: (offsetSeconds?: number) => void;
    addTimestampAndEdit: () => void;
    addLoopStart: (offsetSeconds?: number) => void;
    addLoopEnd: (offsetSeconds?: number) => void;
    addClipStart: (offsetSeconds?: number) => void;
    addClipEnd: (offsetSeconds?: number) => void;
    addCutStart: (offsetSeconds?: number) => void;
    addCutEnd: (offsetSeconds?: number) => void;
    thin?: boolean;
  } = $props();

  $effect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!(e.target instanceof Element)) return;
      if (!e.target.closest(".ts-menu-anchor, .marker-menu")) onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("mousedown", onDown, true);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onDown, true);
      window.removeEventListener("keydown", onKey);
    };
  });

  function animStyle(index: number): string {
    return `animation: tsDropItemPopIn 200ms cubic-bezier(0.22, 0.8, 0.3, 1) backwards; animation-delay: ${TS_DROP_ANIM_DELAYS_MS[index]}ms`;
  }

  function run(action: () => void) {
    action();
  }
</script>

{#if open}
  <div
    class="ts-drop-menu marker-menu"
    class:thin
    role="menu"
    aria-label={t("media.markers.heading")}
    out:menuOut={{ y: 8, scale: 0.9, duration: 220 }}
  >
    <div class="ts-drop-header" style={animStyle(0)}>
      <svg width="12" height="12" viewBox="0 0 24 24" fill="none">
        <polygon
          points="12,2 22,12 12,22 2,12"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          stroke-linejoin="round"
        />
      </svg>
      <span>{t("media.markers.heading")}</span>
      <svg width="12" height="12" viewBox="0 0 24 24" fill="none">
        <polygon
          points="12,2 22,12 12,22 2,12"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          stroke-linejoin="round"
        />
      </svg>
    </div>

    <div class="edit-menu-card marker-list-card">
      <div class="marker-row green" style={animStyle(1)}>
        <span class="marker-buttons">
          <button
            class="marker-slot start tooltip-ctrl"
            onclick={() => run(addLoopStart)}
            data-tooltip={t("media.markers.loopStart")}
            aria-label={t("media.markers.loopStart")}
            role="menuitem"
          >
            <span class="marker-preview">
              <span class="loop-marker start-marker"></span>
            </span>
          </button>
          <button
            class="marker-slot end tooltip-ctrl"
            onclick={() => run(addLoopEnd)}
            data-tooltip={t("media.markers.loopEnd")}
            aria-label={t("media.markers.loopEnd")}
            role="menuitem"
          >
            <span class="marker-preview">
              <span class="loop-marker end-marker"></span>
            </span>
          </button>
        </span>
        <span class="marker-row-divider" aria-hidden="true"></span>
        <span class="marker-row-label">{t("media.markers.loop")}</span>
      </div>

      <div class="marker-row blue" style={animStyle(2)}>
        <span class="marker-buttons">
          <button
            class="marker-slot start tooltip-ctrl"
            onclick={() => run(addClipStart)}
            data-tooltip={t("media.markers.clipStart")}
            aria-label={t("media.markers.clipStart")}
            role="menuitem"
          >
            <span class="marker-preview">
              <span class="clip-marker start-marker"></span>
            </span>
          </button>
          <button
            class="marker-slot end tooltip-ctrl"
            onclick={() => run(addClipEnd)}
            data-tooltip={t("media.markers.clipEnd")}
            aria-label={t("media.markers.clipEnd")}
            role="menuitem"
          >
            <span class="marker-preview">
              <span class="clip-marker end-marker"></span>
            </span>
          </button>
        </span>
        <span class="marker-row-divider" aria-hidden="true"></span>
        <span class="marker-row-label">{t("media.markers.clip")}</span>
      </div>

      {#if canCut}
        <div class="marker-row red" style={animStyle(3)}>
          <span class="marker-buttons">
            <button
              class="marker-slot start tooltip-ctrl"
              onclick={() => run(addCutStart)}
              data-tooltip={t("media.markers.cutStart")}
              aria-label={t("media.markers.cutStart")}
              role="menuitem"
            >
              <span class="marker-preview">
                <span class="cut-marker start-marker"></span>
              </span>
            </button>
            <button
              class="marker-slot end tooltip-ctrl"
              onclick={() => run(addCutEnd)}
              data-tooltip={t("media.markers.cutEnd")}
              aria-label={t("media.markers.cutEnd")}
              role="menuitem"
            >
              <span class="marker-preview">
                <span class="cut-marker end-marker"></span>
              </span>
            </button>
          </span>
          <span class="marker-row-divider" aria-hidden="true"></span>
          <span class="marker-row-label">{t("media.markers.cut")}</span>
        </div>
      {/if}

      <div class="marker-row yellow" style={animStyle(canCut ? 4 : 3)}>
        <span class="marker-buttons single">
          <button
            class="marker-slot wide tooltip-ctrl"
            onclick={() => run(addTimestamp)}
            data-tooltip={t("media.markers.addTimestamp")}
            aria-label={t("media.markers.addTimestamp")}
            role="menuitem"
          >
            <span class="marker-preview">
              <span class="ts-marker"></span>
            </span>
          </button>
        </span>
        <span class="marker-row-divider" aria-hidden="true"></span>
        <span class="marker-row-label">{t("media.markers.timestamp")}</span>
      </div>
    </div>
  </div>
{/if}
