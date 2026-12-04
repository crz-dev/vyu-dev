<script lang="ts">
  import { fly } from "svelte/transition";
  import RangeSlider from "$lib/components/RangeSlider.svelte";
  import { locale } from "$lib/features/i18n/locale.svelte";
  import { appearance } from "$lib/features/theme/appearance.svelte";

  const t = locale.t;

  let {
    visible,
    onClose,
    x,
    y,
    viewMode,
    onViewChange,
    density,
    onDensityChange,
  }: {
    visible: boolean;
    onClose: () => void;
    /** Trigger center X in viewport pixels. */
    x: number;
    /** Trigger top Y in viewport pixels. */
    y: number;
    viewMode: "grid" | "list" | "river" | "filmstrip";
    onViewChange: (mode: "grid" | "list" | "river" | "filmstrip") => void;
    density: number;
    onDensityChange: (v: number) => void;
  } = $props();

  const VIEW_OPTIONS: {
    value: "grid" | "list" | "river" | "filmstrip";
    label: string;
    icon: string;
  }[] = [
    {
      value: "grid",
      label: "menus.view.grid",
      icon: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/></svg>`,
    },
    {
      value: "river",
      label: "menus.view.river",
      icon: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2 6c.6.5 1.2 1 2.5 1C7 7 7 5 9.5 5c2.6 0 2.4 2 5 2 2.5 0 2.5-2 5-2 1.3 0 1.9.5 2.5 1"/><path d="M2 12c.6.5 1.2 1 2.5 1 2.5 0 2.5-2 5-2 2.6 0 2.4 2 5 2 2.5 0 2.5-2 5-2 1.3 0 1.9.5 2.5 1"/><path d="M2 18c.6.5 1.2 1 2.5 1 2.5 0 2.5-2 5-2 2.6 0 2.4 2 5 2 2.5 0 2.5-2 5-2 1.3 0 1.9.5 2.5 1"/></svg>`,
    },
    {
      value: "list",
      label: "menus.view.list",
      icon: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="8" y1="6" x2="21" y2="6"/><line x1="8" y1="12" x2="21" y2="12"/><line x1="8" y1="18" x2="21" y2="18"/><line x1="3" y1="6" x2="3.01" y2="6"/><line x1="3" y1="12" x2="3.01" y2="12"/><line x1="3" y1="18" x2="3.01" y2="18"/></svg>`,
    },
    {
      value: "filmstrip",
      label: "menus.view.filmstrip",
      icon: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="4" width="20" height="16" rx="2"/><line x1="2" y1="8" x2="22" y2="8"/><line x1="2" y1="16" x2="22" y2="16"/><line x1="7" y1="4" x2="7" y2="8"/><line x1="12" y1="4" x2="12" y2="8"/><line x1="17" y1="4" x2="17" y2="8"/><line x1="7" y1="16" x2="7" y2="20"/><line x1="12" y1="16" x2="12" y2="20"/><line x1="17" y1="16" x2="17" y2="20"/></svg>`,
    },
  ];

  let menuElement = $state<HTMLDivElement | null>(null);
  const menuTransitionMs = $derived(appearance.reducedMotion ? 0 : 170);

  function positionMenu() {
    const menu = menuElement;
    if (!menu) return;

    const margin = 8;
    const gap = 8;
    const width = menu.offsetWidth;
    const height = menu.offsetHeight;
    const maxLeft = Math.max(margin, window.innerWidth - width - margin);
    const maxTop = Math.max(margin, window.innerHeight - height - margin);
    const left = Math.max(margin, Math.min(x - width / 2, maxLeft));
    const top = Math.max(margin, Math.min(y - gap - height, maxTop));

    menu.style.left = `${left}px`;
    menu.style.top = `${top}px`;
    menu.style.bottom = "auto";
  }

  $effect(() => {
    if (!visible || !menuElement) return;
    void x;
    void y;
    positionMenu();
    const frame = requestAnimationFrame(positionMenu);
    return () => cancelAnimationFrame(frame);
  });

  function handleWindowMouseDown(e: MouseEvent) {
    if (
      visible &&
      !(e.target as HTMLElement).closest(".sort-menu") &&
      !(e.target as HTMLElement).closest(".lib-view-toggle")
    ) {
      onClose();
    }
  }

  function handleWindowKeydown(e: KeyboardEvent) {
    if (!visible || e.key !== "Escape") return;
    e.preventDefault();
    e.stopPropagation();
    onClose();
  }
</script>

<svelte:window
  onmousedown={handleWindowMouseDown}
  onkeydowncapture={handleWindowKeydown}
  onresize={positionMenu}
/>

{#if visible}
  <div
    class="sort-menu"
    bind:this={menuElement}
    style="left: {x}px; top: {y}px;"
    transition:fly={{ y: 8, duration: menuTransitionMs, opacity: 0.08 }}
  >
    <div class="sort-menu-header">
      <span class="sort-menu-title">{t("menus.view.title")}</span>
    </div>
    <div class="sort-menu-separator"></div>
    {#each VIEW_OPTIONS as option, i}
      <button
        class="sort-menu-item"
        class:active={viewMode === option.value}
        style="animation-delay: {i * 35}ms"
        onclick={() => onViewChange(option.value)}
      >
        {@html option.icon}
        <span class="sort-menu-label">{t(option.label)}</span>
      </button>
    {/each}
    <div class="sort-menu-separator"></div>
    <div
      class="view-density-wrap menu-row-stagger"
      style="animation-delay: {VIEW_OPTIONS.length * 35}ms"
    >
      <div class="view-density-row">
        <RangeSlider
          min={0}
          max={1}
          step={0.05}
          value={density}
          ariaLabel={t("menus.view.thumbnailSize")}
          ariaValueText={`${Math.round(density * 100)}%`}
          showTooltip
          formatValue={(v) => `${Math.round(v * 100)}%`}
          presets={[
            { value: 0, ariaLabel: t("menus.view.setLarge") },
            { value: 0.5, ariaLabel: t("menus.view.setMedium") },
            { value: 1, ariaLabel: t("menus.view.setSmall") },
          ]}
          oninput={onDensityChange}
        />
        <div class="view-density-icon">
          <svg
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
          >
            <polyline points="15 3 21 3 21 9" />
            <polyline points="9 21 3 21 3 15" />
            <line x1="21" y1="3" x2="14" y2="10" />
            <line x1="3" y1="21" x2="10" y2="14" />
          </svg>
        </div>
      </div>
    </div>
  </div>
{/if}

<style>
  /* Mirrors the sort menu that opens on the opposite side of the bar: the
     header and option icons sit flush right. */
  .sort-menu-header {
    justify-content: flex-end;
  }

  .sort-menu-item {
    flex-direction: row-reverse;
  }

  .view-density-wrap {
    padding: 6px 10px;
  }

  .view-density-row {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .view-density-icon {
    color: var(--text-muted);
    display: flex;
    align-items: center;
    flex-shrink: 0;
  }
</style>
