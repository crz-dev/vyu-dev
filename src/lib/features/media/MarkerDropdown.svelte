<script lang="ts">
  import { TS_DROP_ANIM_DELAYS_MS } from "$lib/features/menus/dropAnimations";
  import { menuOut } from "$lib/features/menus/menuTransition";
  import { locale } from "$lib/features/i18n/locale.svelte";
  import { keybindStore } from "$lib/features/keybinds/keybindStore.svelte";

  const t = locale.t;

  function shortcutSuffix(id: string): string {
    const label = keybindStore.label(id);
    return label ? ` (${label})` : "";
  }

  type PullKind =
    | "timestamp"
    | "loop-start"
    | "loop-end"
    | "clip-start"
    | "clip-end"
    | "cut-start"
    | "cut-end";

  const PULL_KIND_CLASS: Record<PullKind, string> = {
    timestamp: "ts-marker",
    "loop-start": "loop-marker start-marker",
    "loop-end": "loop-marker end-marker",
    "clip-start": "clip-marker start-marker",
    "clip-end": "clip-marker end-marker",
    "cut-start": "cut-marker start-marker",
    "cut-end": "cut-marker end-marker",
  };

  const PULL_THRESHOLD_PX = 4;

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
    getDropOffset,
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
    getDropOffset: (clientX: number, clientY: number) => number | null;
    thin?: boolean;
  } = $props();

  let pull = $state<{ kind: PullKind; x: number; y: number } | null>(null);
  let pullCleanup: (() => void) | null = null;
  let clickSwallow: ((ev: MouseEvent) => void) | null = null;
  let clickSwallowTimer: ReturnType<typeof setTimeout> | null = null;
  let menuEl = $state<HTMLElement | null>(null);
  let pullOverMenu = $state(false);
  const pulledKind = $derived(pull?.kind ?? null);

  function isOverMenu(clientX: number, clientY: number): boolean {
    const rect = menuEl?.getBoundingClientRect();
    if (!rect) return false;
    return (
      clientX >= rect.left &&
      clientX <= rect.right &&
      clientY >= rect.top &&
      clientY <= rect.bottom
    );
  }

  function portalNode(node: HTMLElement) {
    document.body.appendChild(node);
    return {
      destroy: () => node.remove(),
    };
  }

  function releaseClickSwallow() {
    if (clickSwallow) {
      window.removeEventListener("click", clickSwallow, true);
      clickSwallow = null;
    }
    if (clickSwallowTimer) {
      clearTimeout(clickSwallowTimer);
      clickSwallowTimer = null;
    }
  }

  function suppressNextClick() {
    releaseClickSwallow();
    const swallow = (ev: MouseEvent) => {
      ev.preventDefault();
      ev.stopPropagation();
    };
    clickSwallow = swallow;
    window.addEventListener("click", swallow, true);
    clickSwallowTimer = setTimeout(() => {
      if (clickSwallow === swallow) {
        window.removeEventListener("click", swallow, true);
        clickSwallow = null;
      }
      clickSwallowTimer = null;
    }, 50);
  }

  function cancelPull() {
    pullCleanup?.();
    releaseClickSwallow();
  }

  function beginPull(
    e: MouseEvent,
    kind: PullKind,
    action: (offsetSeconds?: number) => void,
  ) {
    if (e.button !== 0) return;
    e.preventDefault();
    cancelPull();

    const startX = e.clientX;
    const startY = e.clientY;
    let started = false;

    function finish() {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("blur", onBlur);
      document.body.classList.remove("marker-pulling");
      pull = null;
      pullOverMenu = false;
      pullCleanup = null;
    }

    function onMove(ev: MouseEvent) {
      if (!started) {
        if (
          Math.hypot(ev.clientX - startX, ev.clientY - startY) <
          PULL_THRESHOLD_PX
        ) {
          return;
        }
        started = true;
        document.body.classList.add("marker-pulling");
      }
      pull = { kind, x: ev.clientX, y: ev.clientY };
      pullOverMenu = isOverMenu(ev.clientX, ev.clientY);
    }

    function onUp(ev: MouseEvent) {
      const offset = started ? getDropOffset(ev.clientX, ev.clientY) : null;
      finish();
      if (!started) return;
      suppressNextClick();
      if (offset !== null) action(offset);
    }

    function onKey(ev: KeyboardEvent) {
      if (ev.key !== "Escape") return;
      ev.preventDefault();
      ev.stopPropagation();
      finish();
    }

    function onBlur() {
      finish();
    }

    pullCleanup = finish;
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("blur", onBlur);
  }

  $effect(() => {
    if (!open) cancelPull();
  });

  $effect(() => {
    return () => cancelPull();
  });

  $effect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (e.button !== 0) return;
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
    class:marker-pulling={pull !== null && !pullOverMenu}
    bind:this={menuEl}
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
            class:marker-slot-empty={pulledKind === "loop-start"}
            onmousedown={(e) => beginPull(e, "loop-start", addLoopStart)}
            onclick={() => run(addLoopStart)}
            data-tooltip={`${t("media.markers.loopStart")}${shortcutSuffix("loop-start")}`}
            aria-label={t("media.markers.loopStart")}
            role="menuitem"
          >
            <span class="marker-preview">
              <span class="loop-marker start-marker"></span>
            </span>
          </button>
          <button
            class="marker-slot end tooltip-ctrl"
            class:marker-slot-empty={pulledKind === "loop-end"}
            onmousedown={(e) => beginPull(e, "loop-end", addLoopEnd)}
            onclick={() => run(addLoopEnd)}
            data-tooltip={`${t("media.markers.loopEnd")}${shortcutSuffix("loop-end")}`}
            aria-label={t("media.markers.loopEnd")}
            role="menuitem"
          >
            <span class="marker-preview">
              <span class="loop-marker end-marker"></span>
            </span>
          </button>
        </span>
        <span class="marker-row-divider" aria-hidden="true"></span>
        <span class="marker-row-label">
          <svg
            class="marker-row-icon"
            width="12"
            height="12"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <path d="M17 2l4 4-4 4" />
            <path d="M3 11V9a4 4 0 0 1 4-4h14" />
            <path d="M7 22l-4-4 4-4" />
            <path d="M21 13v2a4 4 0 0 1-4 4H3" />
          </svg>
          {t("media.markers.loop")}
        </span>
      </div>

      <div class="marker-row blue" style={animStyle(2)}>
        <span class="marker-buttons">
          <button
            class="marker-slot start tooltip-ctrl"
            class:marker-slot-empty={pulledKind === "clip-start"}
            onmousedown={(e) => beginPull(e, "clip-start", addClipStart)}
            onclick={() => run(addClipStart)}
            data-tooltip={`${t("media.markers.clipStart")}${shortcutSuffix("clip-start")}`}
            aria-label={t("media.markers.clipStart")}
            role="menuitem"
          >
            <span class="marker-preview">
              <span class="clip-marker start-marker"></span>
            </span>
          </button>
          <button
            class="marker-slot end tooltip-ctrl"
            class:marker-slot-empty={pulledKind === "clip-end"}
            onmousedown={(e) => beginPull(e, "clip-end", addClipEnd)}
            onclick={() => run(addClipEnd)}
            data-tooltip={`${t("media.markers.clipEnd")}${shortcutSuffix("clip-end")}`}
            aria-label={t("media.markers.clipEnd")}
            role="menuitem"
          >
            <span class="marker-preview">
              <span class="clip-marker end-marker"></span>
            </span>
          </button>
        </span>
        <span class="marker-row-divider" aria-hidden="true"></span>
        <span class="marker-row-label">
          <svg
            class="marker-row-icon"
            width="12"
            height="12"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <rect x="3" y="5" width="18" height="15" rx="2" />
            <path d="M3 10h18" />
            <path d="M7 5l2.5 5" />
            <path d="M12 5l2.5 5" />
            <path d="M17 5l2.5 5" />
          </svg>
          {t("media.markers.clip")}
        </span>
      </div>

      {#if canCut}
        <div class="marker-row red" style={animStyle(3)}>
          <span class="marker-buttons">
            <button
              class="marker-slot start tooltip-ctrl"
              class:marker-slot-empty={pulledKind === "cut-start"}
              onmousedown={(e) => beginPull(e, "cut-start", addCutStart)}
              onclick={() => run(addCutStart)}
              data-tooltip={`${t("media.markers.cutStart")}${shortcutSuffix("cut-start")}`}
              aria-label={t("media.markers.cutStart")}
              role="menuitem"
            >
              <span class="marker-preview">
                <span class="cut-marker start-marker"></span>
              </span>
            </button>
            <button
              class="marker-slot end tooltip-ctrl"
              class:marker-slot-empty={pulledKind === "cut-end"}
              onmousedown={(e) => beginPull(e, "cut-end", addCutEnd)}
              onclick={() => run(addCutEnd)}
              data-tooltip={`${t("media.markers.cutEnd")}${shortcutSuffix("cut-end")}`}
              aria-label={t("media.markers.cutEnd")}
              role="menuitem"
            >
              <span class="marker-preview">
                <span class="cut-marker end-marker"></span>
              </span>
            </button>
          </span>
          <span class="marker-row-divider" aria-hidden="true"></span>
          <span class="marker-row-label">
            <svg
              class="marker-row-icon"
              width="12"
              height="12"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              stroke-linejoin="round"
              aria-hidden="true"
            >
              <circle cx="6" cy="6" r="2.5" />
              <circle cx="6" cy="18" r="2.5" />
              <path d="M8.2 7.6 20 18" />
              <path d="M8.2 16.4 20 6" />
            </svg>
            {t("media.markers.cut")}
          </span>
        </div>
      {/if}

      <div class="marker-row yellow" style={animStyle(canCut ? 4 : 3)}>
        <span class="marker-buttons single">
          <button
            class="marker-slot wide tooltip-ctrl"
            class:marker-slot-empty={pulledKind === "timestamp"}
            onmousedown={(e) => beginPull(e, "timestamp", addTimestamp)}
            onclick={() => run(addTimestamp)}
            data-tooltip={`${t("media.markers.addTimestamp")}${shortcutSuffix("add-marker")}`}
            aria-label={t("media.markers.addTimestamp")}
            role="menuitem"
          >
            <span class="marker-preview">
              <span class="ts-marker"></span>
            </span>
          </button>
        </span>
        <span class="marker-row-divider" aria-hidden="true"></span>
        <span class="marker-row-label">
          <svg
            class="marker-row-icon"
            width="12"
            height="12"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <circle cx="12" cy="12" r="9" />
            <path d="M12 7v5l3 2" />
          </svg>
          {t("media.markers.timestamp")}
        </span>
      </div>
    </div>
  </div>
{/if}

{#if pull}
  <div
    class="marker-drag-ghost"
    style="left: {pull.x}px; top: {pull.y}px"
    use:portalNode
    aria-hidden="true"
  >
    <span class="marker-preview">
      <span class={PULL_KIND_CLASS[pull.kind]}></span>
    </span>
  </div>
{/if}
