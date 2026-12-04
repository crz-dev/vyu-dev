<script lang="ts">
  import { onDestroy } from "svelte";

  export type RangeSliderPreset = {
    value: number;
    /** Localized accessible name for the preset shortcut. */
    ariaLabel?: string;
  };

  let {
    value,
    min = 0,
    max = 100,
    step = 1,
    presets = [],
    origin = "start",
    disabled = false,
    ariaLabel = "",
    ariaValueText,
    showTooltip = false,
    formatValue,
    class: className = "",
    oninput,
    onchange,
    onstart,
  }: {
    value: number;
    min?: number;
    max?: number;
    step?: number;
    presets?: RangeSliderPreset[];
    /** Fill grows from the start of the track, or outward from the middle. */
    origin?: "start" | "center";
    disabled?: boolean;
    ariaLabel?: string;
    ariaValueText?: string;
    showTooltip?: boolean;
    formatValue?: (value: number) => string;
    class?: string;
    oninput?: (value: number) => void;
    onchange?: (value: number) => void;
    onstart?: () => void;
  } = $props();

  let railEl = $state<HTMLDivElement | null>(null);
  let dragging = $state(false);
  let hovered = $state(false);
  let hoveredPreset = $state<RangeSliderPreset | null>(null);
  let pressedPreset: RangeSliderPreset | null = null;
  let dragMoved = false;
  let dragStartX = 0;
  let dragStartY = 0;
  let gliding = $state(false);
  let glideTimer: ReturnType<typeof setTimeout> | null = null;

  const span = $derived(max - min);
  const pct = $derived(
    span <= 0 ? 0 : Math.min(100, Math.max(0, ((value - min) / span) * 100)),
  );
  const fillStyle = $derived(
    origin === "center"
      ? `left:${Math.min(50, pct)}%;width:${Math.abs(pct - 50)}%`
      : `left:0%;width:${pct}%`,
  );
  const tooltipText = $derived(
    formatValue ? formatValue(value) : String(value),
  );
  const resolvedValueText = $derived(
    ariaValueText ?? (formatValue ? formatValue(value) : undefined),
  );

  const tooltipState = $derived.by(() => {
    if (hoveredPreset) {
      return {
        pct: pctOf(hoveredPreset.value),
        text: formatValue
          ? formatValue(hoveredPreset.value)
          : String(hoveredPreset.value),
      };
    }
    if (!showTooltip) return null;
    if (dragging) return { pct, text: tooltipText };
    return hovered ? { pct, text: tooltipText } : null;
  });
  // Keep the bubble inside the track at both ends.
  const tooltipShift = $derived(
    tooltipState
      ? tooltipState.pct < 14
        ? "0%"
        : tooltipState.pct > 86
          ? "-100%"
          : "-50%"
      : "-50%",
  );

  function snap(raw: number): number {
    const size = step > 0 ? step : 1;
    const stepped = min + Math.round((raw - min) / size) * size;
    const clamped = Math.min(max, Math.max(min, stepped));
    const decimals = (String(size).split(".")[1] ?? "").length;
    return Number(clamped.toFixed(Math.min(6, decimals)));
  }

  function pctOf(target: number): number {
    return span <= 0 ? 0 : ((target - min) / span) * 100;
  }

  function isActivePreset(target: number): boolean {
    const size = step > 0 ? step : 1;
    return Math.abs(target - value) < size / 2;
  }

  function valueFromClientX(clientX: number): number {
    const el = railEl;
    if (!el) return value;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) return value;
    const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
    return snap(min + ratio * span);
  }

  function startGlide() {
    if (glideTimer !== null) clearTimeout(glideTimer);
    gliding = true;
    glideTimer = setTimeout(() => {
      glideTimer = null;
      gliding = false;
    }, 280);
  }

  function stopGlide() {
    if (glideTimer !== null) {
      clearTimeout(glideTimer);
      glideTimer = null;
    }
    gliding = false;
  }

  function apply(next: number, final: boolean) {
    if (next !== value) oninput?.(next);
    if (final) onchange?.(next);
  }

  function presetFromEvent(
    e: PointerEvent | MouseEvent,
  ): RangeSliderPreset | null {
    const target = e.target instanceof Element ? e.target : null;
    const element = target?.closest<HTMLElement>("[data-range-preset]");
    if (!element) return null;
    const index = Number(element.dataset.rangePreset);
    return Number.isInteger(index) ? (presets[index] ?? null) : null;
  }

  function handlePointerDown(e: PointerEvent) {
    if (disabled || e.button !== 0) return;
    e.preventDefault();
    (e.currentTarget as HTMLElement).focus({ preventScroll: true });
    const preset = presetFromEvent(e);
    pressedPreset = preset;
    dragMoved = false;
    dragStartX = e.clientX;
    dragStartY = e.clientY;
    const next = preset ? snap(preset.value) : valueFromClientX(e.clientX);
    if (next !== value) onstart?.();
    dragging = true;
    startGlide();
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
    apply(next, false);
  }

  function handlePointerMove(e: PointerEvent) {
    if (!dragging) return;
    e.preventDefault();
    if (
      Math.abs(e.clientX - dragStartX) > 2 ||
      Math.abs(e.clientY - dragStartY) > 2
    ) {
      dragMoved = true;
    }
    if (pressedPreset && !dragMoved) return;
    stopGlide();
    apply(valueFromClientX(e.clientX), false);
  }

  function handlePointerUp(e: PointerEvent) {
    if (!dragging) return;
    dragging = false;
    const presetValue =
      pressedPreset && !dragMoved ? snap(pressedPreset.value) : null;
    apply(presetValue ?? valueFromClientX(e.clientX), true);
    pressedPreset = null;
    dragMoved = false;
    const target = e.currentTarget as HTMLElement;
    if (target.hasPointerCapture?.(e.pointerId)) {
      target.releasePointerCapture(e.pointerId);
    }
  }

  function handlePreset(preset: RangeSliderPreset) {
    if (disabled) return;
    if (!isActivePreset(preset.value)) onstart?.();
    startGlide();
    apply(snap(preset.value), true);
  }

  function handleKeydown(e: KeyboardEvent) {
    if (disabled) return;
    const size = step > 0 ? step : 1;
    const page = Math.max(size, span / 10);
    let next: number | null = null;

    if (e.key === "ArrowLeft" || e.key === "ArrowDown") next = value - size;
    else if (e.key === "ArrowRight" || e.key === "ArrowUp") next = value + size;
    else if (e.key === "PageDown") next = value - page;
    else if (e.key === "PageUp") next = value + page;
    else if (e.key === "Home") next = min;
    else if (e.key === "End") next = max;

    if (next === null) return;
    e.preventDefault();
    e.stopPropagation();
    const snapped = snap(next);
    if (snapped !== value) onstart?.();
    startGlide();
    apply(snapped, true);
  }

  function handleEnter() {
    hovered = true;
  }

  function handleLeave() {
    hovered = false;
    hoveredPreset = null;
  }

  function handlePresetEnter(preset: RangeSliderPreset) {
    hoveredPreset = preset;
  }

  function handlePresetLeave(preset: RangeSliderPreset) {
    if (hoveredPreset === preset) hoveredPreset = null;
  }

  onDestroy(() => {
    if (glideTimer !== null) clearTimeout(glideTimer);
  });
</script>

<div
  class="range-slider {className}"
  class:range-slider-disabled={disabled}
  class:range-slider-dragging={dragging}
  class:range-slider-gliding={gliding}
  role="slider"
  tabindex={disabled ? -1 : 0}
  aria-label={ariaLabel}
  aria-valuemin={min}
  aria-valuemax={max}
  aria-valuenow={value}
  aria-valuetext={resolvedValueText}
  aria-disabled={disabled}
  aria-orientation="horizontal"
  onpointerdown={handlePointerDown}
  onpointermove={handlePointerMove}
  onpointerup={handlePointerUp}
  onpointercancel={handlePointerUp}
  onkeydown={handleKeydown}
  onmouseenter={handleEnter}
  onmouseleave={handleLeave}
>
  <div class="range-slider-rail" bind:this={railEl}>
    {#if origin === "center"}
      <div class="range-slider-center"></div>
    {/if}
    <div class="range-slider-fill" style={fillStyle}></div>
    {#each presets as preset, index (preset.value)}
      <button
        type="button"
        class="range-slider-preset"
        class:active={isActivePreset(preset.value)}
        style="left:{pctOf(preset.value)}%"
        data-range-preset={index}
        aria-label={preset.ariaLabel}
        aria-pressed={isActivePreset(preset.value)}
        {disabled}
        onmouseenter={() => handlePresetEnter(preset)}
        onmouseleave={() => handlePresetLeave(preset)}
        onclick={(e) => {
          if (e.detail === 0) handlePreset(preset);
        }}
      ></button>
    {/each}
    <div class="range-slider-thumb" style="left:{pct}%"></div>
    {#if tooltipState}
      <div
        class="range-slider-tooltip"
        aria-hidden="true"
        style="left:{tooltipState.pct}%;--range-tooltip-shift:{tooltipShift}"
      >
        {tooltipState.text}
      </div>
    {/if}
  </div>
</div>
