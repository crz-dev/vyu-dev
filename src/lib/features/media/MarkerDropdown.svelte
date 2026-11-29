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
    addTimestamp: () => void;
    addLoopStart: () => void;
    addLoopEnd: () => void;
    addClipStart: () => void;
    addClipEnd: () => void;
    addCutStart: () => void;
    addCutEnd: () => void;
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
    <div class="edit-menu-card marker-menu-card">
      <div class="marker-menu-grid">
        <button
          class="marker-menu-btn green"
          style={animStyle(1)}
          onclick={() => run(addLoopStart)}
          role="menuitem"
        >
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none">
            <circle
              cx="12"
              cy="12"
              r="9"
              stroke="currentColor"
              stroke-width="2"
            />
            <text
              x="12"
              y="12"
              text-anchor="middle"
              dominant-baseline="central"
              font-size="13"
              font-weight="700"
              fill="currentColor"
              font-family="var(--font-family)">A</text
            >
          </svg>
          {t("media.markers.loopStart")}
        </button>
        <button
          class="marker-menu-btn green"
          style={animStyle(2)}
          onclick={() => run(addLoopEnd)}
          role="menuitem"
        >
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none">
            <circle
              cx="12"
              cy="12"
              r="9"
              stroke="currentColor"
              stroke-width="2"
            />
            <text
              x="12"
              y="12"
              text-anchor="middle"
              dominant-baseline="central"
              font-size="13"
              font-weight="700"
              fill="currentColor"
              font-family="var(--font-family)">B</text
            >
          </svg>
          {t("media.markers.loopEnd")}
        </button>

        <button
          class="marker-menu-btn blue"
          style={animStyle(3)}
          onclick={() => run(addClipStart)}
          role="menuitem"
        >
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none">
            <circle
              cx="7"
              cy="8"
              r="2.2"
              stroke="currentColor"
              stroke-width="1.8"
            />
            <circle
              cx="7"
              cy="15.8"
              r="2.2"
              stroke="currentColor"
              stroke-width="1.8"
            />
            <path
              d="M9.5 9.6L19 5.2M9.5 14.2L19 19"
              stroke="currentColor"
              stroke-width="1.8"
            />
          </svg>
          {t("media.markers.clipStart")}
        </button>
        <button
          class="marker-menu-btn blue"
          style={animStyle(3)}
          onclick={() => run(addClipEnd)}
          role="menuitem"
        >
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none">
            <circle
              cx="17"
              cy="8"
              r="2.2"
              stroke="currentColor"
              stroke-width="1.8"
            />
            <circle
              cx="17"
              cy="15.8"
              r="2.2"
              stroke="currentColor"
              stroke-width="1.8"
            />
            <path
              d="M14.5 9.6L5 5.2M14.5 14.2L5 19"
              stroke="currentColor"
              stroke-width="1.8"
            />
          </svg>
          {t("media.markers.clipEnd")}
        </button>

        {#if canCut}
          <button
            class="marker-menu-btn red"
            style={animStyle(4)}
            onclick={() => run(addCutStart)}
            role="menuitem"
          >
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none">
              <path
                d="M6 3v18M12 8l4 4-4 4"
                stroke="currentColor"
                stroke-width="1.8"
                stroke-linecap="round"
                stroke-linejoin="round"
              />
            </svg>
            {t("media.markers.cutStart")}
          </button>
          <button
            class="marker-menu-btn red"
            style={animStyle(4)}
            onclick={() => run(addCutEnd)}
            role="menuitem"
          >
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none">
              <path
                d="M18 3v18M12 8l-4 4 4 4"
                stroke="currentColor"
                stroke-width="1.8"
                stroke-linecap="round"
                stroke-linejoin="round"
              />
            </svg>
            {t("media.markers.cutEnd")}
          </button>
        {/if}
      </div>

      <button
        class="marker-menu-btn yellow full"
        style={animStyle(canCut ? 5 : 4)}
        onclick={() => run(addTimestamp)}
        role="menuitem"
      >
        <svg
          width="12"
          height="12"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="1.7"
          stroke-linecap="round"
          stroke-linejoin="round"
        >
          <path d="M6 3h12a1 1 0 0 1 1 1v17l-7-4-7 4V4a1 1 0 0 1 1-1z" />
        </svg>
        {t("media.markers.addTimestamp")}
      </button>
    </div>
  </div>
{/if}
