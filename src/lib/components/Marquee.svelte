<script lang="ts">
  let {
    text = "",
    class: className = "",
    scrollOnHover = false,
    truncateMiddle = false,
    onOverflow,
    measureWidth,
  }: {
    text: string;
    class?: string;
    scrollOnHover?: boolean;
    truncateMiddle?: boolean;
    onOverflow?: (overflowing: boolean) => void;
    measureWidth?: number;
  } = $props();

  const SCROLL_SPEED = 60; // px per second
  const SEPARATOR_PX = 32;

  let containerEl = $state<HTMLElement | null>(null);
  let trackEl = $state<HTMLElement | null>(null);
  let isOverflowing = $state(false);
  let isHovering = $state(false);
  let middleText = $state("");
  let shouldScroll = $derived(
    !scrollOnHover ? isOverflowing : isOverflowing && isHovering,
  );
  let marqueeDur = $state(8);

  let canvas: HTMLCanvasElement | null = null;

  function textWidth(value: string): number {
    if (!containerEl) return 0;
    canvas ??= document.createElement("canvas");
    const ctx = canvas.getContext("2d");
    if (!ctx) return 0;
    const style = getComputedStyle(containerEl);
    ctx.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    return ctx.measureText(value).width;
  }

  function middleEllipsis(value: string, available: number): string {
    if (textWidth(value) <= available) return value;
    if (!containerEl) return value;
    const ellipsis = "…";
    const length = value.length;
    let head = Math.ceil(length * 0.55);
    let tail = length - head;
    while (head > 0 || tail > 0) {
      const candidate =
        value.slice(0, head) + ellipsis + value.slice(length - tail);
      if (textWidth(candidate) <= available) return candidate;
      if (head >= tail && head > 0) head--;
      else if (tail > 0) tail--;
      else break;
    }
    return ellipsis;
  }

  function measure() {
    if (!containerEl) return;
    if (truncateMiddle) {
      const available = containerEl.clientWidth;
      if (available <= 0) return;
      const overflowing = textWidth(text) > available;
      if (overflowing !== isOverflowing) {
        isOverflowing = overflowing;
        onOverflow?.(overflowing);
      }
      if (overflowing) {
        middleText = middleEllipsis(text, available);
        marqueeDur = (textWidth(text) + SEPARATOR_PX) / SCROLL_SPEED;
      } else {
        middleText = text;
      }
      return;
    }
    if (trackEl) {
      const available = measureWidth ?? containerEl?.clientWidth ?? 0;
      const overflowing = available > 0 && trackEl.scrollWidth > available;
      if (overflowing !== isOverflowing) {
        isOverflowing = overflowing;
        onOverflow?.(overflowing);
      }
      if (overflowing) {
        const textPx = textWidth(text) || trackEl.scrollWidth;
        marqueeDur = (textPx + SEPARATOR_PX) / SCROLL_SPEED;
      }
    }
  }

  $effect(() => {
    text;
    truncateMiddle;
    measureWidth;
    requestAnimationFrame(measure);
    if (truncateMiddle) {
      void document.fonts?.ready.then(() => requestAnimationFrame(measure));
    }
  });

  $effect(() => {
    if (!truncateMiddle || !containerEl) return;
    const observer = new ResizeObserver(() => requestAnimationFrame(measure));
    observer.observe(containerEl);
    return () => observer.disconnect();
  });

  function handleMouseEnter() {
    if (!scrollOnHover) return;
    measure();
    isHovering = true;
  }

  function handleMouseLeave() {
    if (scrollOnHover) isHovering = false;
  }
</script>

<div
  class="marquee-wrapper {className}"
  bind:this={containerEl}
  onmouseenter={handleMouseEnter}
  onmouseleave={handleMouseLeave}
  role="presentation"
>
  <span
    class="marquee-track"
    class:scrolling={shouldScroll}
    bind:this={trackEl}
    style={shouldScroll ? `--marquee-dur: ${marqueeDur}s` : ""}
  >
    <span class="marquee-text"
      >{truncateMiddle && !shouldScroll ? middleText || text : text}</span
    >
    {#if shouldScroll}
      <span class="marquee-sep" aria-hidden="true"></span>
      <span class="marquee-text" aria-hidden="true">{text}</span>
      <span class="marquee-sep" aria-hidden="true"></span>
    {/if}
  </span>
</div>
