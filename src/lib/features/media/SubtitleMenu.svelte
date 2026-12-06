<script lang="ts">
  import Marquee from "$lib/components/Marquee.svelte";
  import { fly } from "svelte/transition";
  import { TS_DROP_ANIM_DELAYS_MS } from "$lib/features/menus/dropAnimations";
  import { menuOut } from "$lib/features/menus/menuTransition";
  import SubtitleSelect from "$lib/features/media/SubtitleSelect.svelte";
  import type {
    MediaTrack,
    SubtitleBackground,
    SubtitleOutline,
    SubtitleSidecar,
    SubtitleSize,
    SubtitleStyleSettings,
  } from "$lib/shared/types";
  import { locale } from "$lib/features/i18n/locale.svelte";
  import { subtitleBurn } from "$lib/features/media/subtitleBurn.svelte";
  import {
    hideFloatingTooltip,
    showFloatingTooltip,
  } from "$lib/services/session";

  const t = locale.t;
  const SUBTITLE_TOOLTIP_ID = "subtitle-menu-tooltip";

  function portalBody(node: HTMLElement) {
    document.body.appendChild(node);
    return {
      destroy() {
        node.remove();
      },
    };
  }

  function showMenuTip(event: MouseEvent | FocusEvent) {
    const target =
      event.target instanceof Element
        ? event.target.closest<HTMLElement>("[data-tip]")
        : null;
    const text = target?.dataset.tip;
    if (!target || !text) return;
    showFloatingTooltip(
      SUBTITLE_TOOLTIP_ID,
      target.getBoundingClientRect(),
      text,
      "above",
    );
  }

  function hideMenuTip(event: MouseEvent | FocusEvent) {
    const target =
      event.target instanceof Element
        ? event.target.closest<HTMLElement>("[data-tip]")
        : null;
    if (target) hideFloatingTooltip(SUBTITLE_TOOLTIP_ID);
  }

  let {
    open,
    onClose,
    tracks,
    sidecars,
    selectedId,
    loading,
    catalogLoading,
    canBurn = false,
    error,
    delayMs,
    subtitleStyle,
    customColors,
    offsetX,
    offsetY,
    rescanning,
    anchor,
    onSelect,
    onLoadSubtitle,
    onSearchOnline,
    onAdjustDelay,
    onSetSize,
    onSetFileStyles,
    onSetCustomColor,
    onSetFont,
    onSetColor,
    onSetOutline,
    onSetBackground,
    onSetOffset,
    onResetStyle,
    onResetPosition,
    onRescanSidecars,
  }: {
    open: boolean;
    onClose: () => void;
    tracks: MediaTrack[];
    sidecars: SubtitleSidecar[];
    selectedId: string;
    loading: boolean;
    catalogLoading: boolean;
    canBurn?: boolean;
    error: string;
    delayMs: number;
    subtitleStyle: SubtitleStyleSettings;
    customColors: string[];
    offsetX: number;
    offsetY: number;
    rescanning: boolean;
    anchor?: HTMLElement | null;
    onSelect: (id: string) => Promise<void>;
    onLoadSubtitle: () => Promise<void>;
    onSearchOnline: () => void;
    onAdjustDelay: (deltaMs: number) => void;
    onSetSize: (size: SubtitleSize) => void;
    onSetFileStyles: (enabled: boolean) => void;
    onSetCustomColor: (index: number, color: string) => void;
    onSetFont: (font: string) => void;
    onSetColor: (color: string) => void;
    onSetOutline: (outline: SubtitleOutline) => void;
    onSetBackground: (background: SubtitleBackground) => void;
    onSetOffset: (x: number, y: number) => void;
    onResetStyle: () => void;
    onResetPosition: () => void;
    onRescanSidecars: () => void;
  } = $props();

  let settingsPanel = $state<"timing" | "text" | "position" | "nearby" | null>(
    null,
  );
  let pendingId = $state<string | null>(null);
  let positionStep = $state(1);
  let panelMeasureEl = $state<HTMLDivElement | null>(null);
  let panelHeight = $state(0);
  let panelObserver: ResizeObserver | null = null;

  const SIZE_STEPS: SubtitleSize[] = ["small", "default", "large"];
  const FONTS = [
    "",
    "Segoe UI",
    "Calibri",
    "Georgia",
    "Times New Roman",
    "Consolas",
  ];
  const COLOR_OPTIONS = [
    "#000000",
    "#ffffff",
    "#f87171",
    "#ffe44d",
    "#4ade80",
    "#3b82f6",
  ];

  const fontOptions = $derived(
    FONTS.map((font) => ({ value: font, label: fontLabel(font) })),
  );
  const outlineOptions = $derived([
    { value: "none", label: t("common.none") },
    { value: "thin", label: t("media.subtitles.outlineThin") },
    { value: "thick", label: t("media.subtitles.outlineThick") },
  ]);
  const backgroundOptions = $derived([
    { value: "none", label: t("common.none") },
    { value: "soft", label: t("media.subtitles.backgroundSoft") },
    { value: "solid", label: t("media.subtitles.backgroundSolid") },
  ]);

  const styleIsDefault = $derived(
    subtitleStyle.size === "default" &&
      subtitleStyle.fontFamily === "" &&
      subtitleStyle.textColor === "#ffffff" &&
      subtitleStyle.outline === "thin" &&
      subtitleStyle.background === "soft" &&
      customColors.every((color) => color === ""),
  );
  const panelSize = $derived(
    settingsPanel === "timing"
      ? "small"
      : settingsPanel === "text"
        ? subtitleStyle.useFileStyles
          ? "small"
          : "big"
        : "big",
  );

  $effect(() => {
    if (!open) {
      settingsPanel = null;
      pendingId = null;
      hideFloatingTooltip(SUBTITLE_TOOLTIP_ID);
    }
  });

  $effect(() => {
    const el = panelMeasureEl;
    panelObserver?.disconnect();
    if (!el) return;
    let frame = 0;
    panelObserver = new ResizeObserver(() => {
      if (!settingsPanel) return;
      panelHeight = el.offsetHeight;
    });
    panelObserver.observe(el);
    if (settingsPanel) {
      frame = requestAnimationFrame(() => {
        panelHeight = el.offsetHeight;
      });
    }
    return () => {
      cancelAnimationFrame(frame);
      panelObserver?.disconnect();
      panelObserver = null;
    };
  });

  let menuStyle = $state("");

  function positionMenu() {
    const rect = anchor?.getBoundingClientRect();
    if (!rect) return;
    menuStyle = `left:${Math.round(rect.left + rect.width / 2)}px;top:${Math.round(rect.top - 20)}px;`;
  }

  function portalMenu(node: HTMLElement) {
    document.body.appendChild(node);
    const rect = anchor?.getBoundingClientRect();
    if (rect) {
      node.style.left = `${Math.round(rect.left + rect.width / 2)}px`;
      node.style.top = `${Math.round(rect.top - 20)}px`;
    }
    return {
      destroy() {
        node.remove();
      },
    };
  }

  $effect(() => {
    if (!open) return;
    positionMenu();
    window.addEventListener("resize", positionMenu);
    return () => window.removeEventListener("resize", positionMenu);
  });

  function togglePanel(panel: "timing" | "text" | "position" | "nearby") {
    settingsPanel = settingsPanel === panel ? null : panel;
  }

  function stepSize(delta: number) {
    const next = SIZE_STEPS[SIZE_STEPS.indexOf(subtitleStyle.size) + delta];
    if (next) onSetSize(next);
  }

  function toggleFileStyles() {
    onSetFileStyles(!subtitleStyle.useFileStyles);
  }

  function fontLabel(font: string): string {
    return font || t("media.subtitles.fontSystem");
  }

  function previewStyle(): string {
    const font = subtitleStyle.fontFamily
      ? `"${subtitleStyle.fontFamily}", var(--font-family)`
      : "var(--font-family)";
    const thickness = subtitleStyle.outline === "thick" ? 1.5 : 0.75;
    const outline =
      subtitleStyle.outline === "none"
        ? "none"
        : [
            `0 -${thickness}px 0 #000`,
            `0 ${thickness}px 0 #000`,
            `-${thickness}px 0 0 #000`,
            `${thickness}px 0 0 #000`,
            `-${thickness}px -${thickness}px 0 #000`,
            `${thickness}px -${thickness}px 0 #000`,
            `-${thickness}px ${thickness}px 0 #000`,
            `${thickness}px ${thickness}px 0 #000`,
          ].join(", ");
    const background =
      subtitleStyle.background === "none"
        ? "transparent"
        : subtitleStyle.background === "solid"
          ? "rgba(0, 0, 0, 0.88)"
          : "rgba(0, 0, 0, 0.68)";
    const size =
      subtitleStyle.size === "small"
        ? 11
        : subtitleStyle.size === "large"
          ? 15
          : 13;
    return `font-family:${font};color:${subtitleStyle.textColor};text-shadow:${outline};background:${background};font-size:${size}px;`;
  }

  function sizeLabel(): string {
    const key =
      subtitleStyle.size === "small"
        ? "media.subtitles.sizeSmall"
        : subtitleStyle.size === "large"
          ? "media.subtitles.sizeLarge"
          : "media.subtitles.sizeDefault";
    return t(key);
  }

  function trackTitle(track: MediaTrack, position: number): string {
    return (
      track.title ||
      track.language?.toUpperCase() ||
      t("media.subtitles.subtitleN", { n: position + 1 })
    );
  }

  function bitmapCodecLabel(track: MediaTrack): string {
    switch (track.codec) {
      case "hdmv_pgs_subtitle":
        return "PGS";
      case "dvd_subtitle":
        return "DVD";
      case "vobsub":
        return "VobSub";
      default:
        return track.codec?.toUpperCase() ?? "";
    }
  }

  function delayLabel(): string {
    const seconds = Math.abs(delayMs) / 1000;
    return `${delayMs > 0 ? "+" : delayMs < 0 ? "-" : ""}${seconds.toFixed(2)}s`;
  }

  function timingStateLabel(): string {
    if (delayMs === 0) return t("media.subtitles.onTime");
    const seconds = (Math.abs(delayMs) / 1000).toFixed(2);
    return delayMs > 0
      ? t("media.subtitles.lateBy", { seconds })
      : t("media.subtitles.earlyBy", { seconds });
  }

  function nudge(dx: number, dy: number) {
    onSetOffset(offsetX + dx, offsetY + dy);
  }

  function offsetLabel(value: number): string {
    const rounded = Math.round(value);
    return `${rounded > 0 ? "+" : ""}${rounded}%`;
  }

  function sidecarType(name: string): string {
    const dot = name.lastIndexOf(".");
    return dot > 0 ? name.slice(dot + 1).toUpperCase() : "";
  }

  async function select(id: string) {
    if (id === "off") {
      await onSelect(id);
      return;
    }
    pendingId = id;
    try {
      await onSelect(id);
    } finally {
      pendingId = null;
    }
  }

  async function loadSubtitle() {
    await onLoadSubtitle();
    if (!loading) onClose();
  }

  function animStyle(index: number): string {
    const delay =
      TS_DROP_ANIM_DELAYS_MS[
        Math.min(index, TS_DROP_ANIM_DELAYS_MS.length - 1)
      ];
    return `animation: tsDropItemPopIn 200ms cubic-bezier(0.22, 0.8, 0.3, 1) backwards; animation-delay: ${delay}ms`;
  }
</script>

{#if open}
  <div
    class="track-menu subtitle-menu subtitle-menu-portal"
    style={menuStyle}
    use:portalMenu
    role="menu"
    tabindex="-1"
    aria-label={t("media.subtitles.aria")}
    out:menuOut={{ y: 8, scale: 0.9, duration: 220 }}
    onmouseover={showMenuTip}
    onmouseout={hideMenuTip}
    onfocus={showMenuTip}
    onblur={hideMenuTip}
    onfocusin={showMenuTip}
    onfocusout={hideMenuTip}
  >
    <div class="track-menu-heading" style={animStyle(0)}>
      <svg width="10" height="10" viewBox="0 0 24 24" fill="none">
        <rect
          x="3"
          y="5"
          width="18"
          height="14"
          rx="3"
          stroke="currentColor"
          stroke-width="1.8"
        />
        <path
          d="M7 14h4M13 14h4"
          stroke="currentColor"
          stroke-width="1.8"
          stroke-linecap="round"
        />
      </svg>
      <span>{t("media.subtitles.heading")}</span>
      <svg width="10" height="10" viewBox="0 0 24 24" fill="none">
        <rect
          x="3"
          y="5"
          width="18"
          height="14"
          rx="3"
          stroke="currentColor"
          stroke-width="1.8"
        />
        <path
          d="M7 14h4M13 14h4"
          stroke="currentColor"
          stroke-width="1.8"
          stroke-linecap="round"
        />
      </svg>
    </div>
    <div class="edit-menu-card subtitle-track-card" style={animStyle(1)}>
      <div class="track-menu-options">
        <button
          type="button"
          class="track-menu-option"
          class:selected={selectedId === "off"}
          role="menuitemradio"
          aria-checked={selectedId === "off"}
          disabled={loading}
          onclick={() => void select("off")}
          style={animStyle(2)}
        >
          <span class="track-menu-check" aria-hidden="true">
            {#if selectedId === "off"}
              <svg width="12" height="12" viewBox="0 0 16 16" fill="none">
                <path
                  d="m3 8 3.2 3.2L13 4.8"
                  stroke="currentColor"
                  stroke-width="2"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                />
              </svg>
            {/if}
          </span>
          <span class="track-menu-option-copy">
            <span class="track-menu-option-title"
              >{t("media.subtitles.off")}</span
            >
            {#if tracks.length === 0 && sidecars.length === 0 && !error}
              <span class="track-menu-option-detail"
                >{t("media.subtitles.none")}</span
              >
            {/if}
          </span>
        </button>

        {#each tracks as track, i (track.index)}
          <button
            type="button"
            class="track-menu-option"
            class:selected={selectedId === `embedded:${track.index}`}
            class:loading={pendingId === `embedded:${track.index}`}
            class:unsupported={!track.supported}
            role="menuitemradio"
            aria-checked={selectedId === `embedded:${track.index}`}
            aria-busy={pendingId === `embedded:${track.index}`}
            disabled={loading || !track.supported}
            onclick={() => void select(`embedded:${track.index}`)}
            style={animStyle(i + 3)}
          >
            <span class="track-menu-check" aria-hidden="true">
              {#if selectedId === `embedded:${track.index}`}
                <svg width="12" height="12" viewBox="0 0 16 16" fill="none">
                  <path
                    d="m3 8 3.2 3.2L13 4.8"
                    stroke="currentColor"
                    stroke-width="2"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                  />
                </svg>
              {/if}
            </span>
            <span class="track-menu-option-copy">
              <Marquee
                text={trackTitle(track, i)}
                scrollOnHover
                class="track-menu-marquee"
              />
              {#if !track.supported}
                <span class="track-menu-option-detail"
                  >{t("media.subtitles.unavailable")}</span
                >
              {:else if track.bitmap}
                <span class="track-menu-option-detail">
                  {[t("media.subtitles.image"), bitmapCodecLabel(track)]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
              {:else if track.codec || (track.title && track.language)}
                <span class="track-menu-option-detail">
                  {[
                    track.title && track.language
                      ? track.language.toUpperCase()
                      : "",
                    track.codec?.toUpperCase() ?? "",
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
              {/if}
            </span>
          </button>
        {/each}
      </div>
    </div>

    {#if catalogLoading}
      <div class="track-menu-message" style={animStyle(1)} role="status">
        {t("media.tracks.reading")}
      </div>
    {/if}
    {#if loading}
      <div class="track-menu-message" style={animStyle(1)} role="status">
        {t("media.subtitles.preparing")}
      </div>
    {/if}
    {#if error}
      <div class="track-menu-error" style={animStyle(1)} role="status">
        {error}
      </div>
    {/if}

    <div class="track-menu-divider" style={animStyle(tracks.length + 3)}></div>
    <div
      class="track-menu-actions subtitle-actions"
      role="group"
      aria-label={t("media.subtitles.optionsAria")}
      style={animStyle(tracks.length + 3)}
    >
      <button
        type="button"
        class="track-menu-icon-btn tooltip-ctrl"
        class:active={settingsPanel === "timing"}
        class:accent={delayMs !== 0}
        data-tooltip={t("media.subtitles.timing")}
        aria-label={t("media.subtitles.timingAria")}
        aria-expanded={settingsPanel === "timing"}
        disabled={loading}
        onclick={() => togglePanel("timing")}
      >
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none">
          <circle
            cx="12"
            cy="12"
            r="9"
            stroke="currentColor"
            stroke-width="1.8"
          />
          <path
            d="M12 7v5l3 2"
            stroke="currentColor"
            stroke-width="1.8"
            stroke-linecap="round"
            stroke-linejoin="round"
          />
        </svg>
      </button>
      <button
        type="button"
        class="track-menu-icon-btn tooltip-ctrl"
        class:active={settingsPanel === "text"}
        class:accent={!subtitleStyle.useFileStyles ||
          subtitleStyle.size !== "default"}
        data-tooltip={t("media.subtitles.textStyle")}
        aria-label={t("media.subtitles.textStyleAria")}
        aria-expanded={settingsPanel === "text"}
        onclick={() => togglePanel("text")}
      >
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none">
          <path
            d="M5 19 11 5l6 14M7.5 14h7"
            stroke="currentColor"
            stroke-width="1.8"
            stroke-linecap="round"
            stroke-linejoin="round"
          />
        </svg>
      </button>
      <button
        type="button"
        class="track-menu-icon-btn tooltip-ctrl"
        class:active={settingsPanel === "position"}
        class:accent={offsetX !== 0 || offsetY !== 0}
        data-tooltip={t("media.subtitles.position")}
        aria-label={t("media.subtitles.positionAria")}
        aria-expanded={settingsPanel === "position"}
        onclick={() => togglePanel("position")}
      >
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none">
          <path
            d="M12 3v18M3 12h18"
            stroke="currentColor"
            stroke-width="1.6"
            stroke-linecap="round"
          />
          <path
            d="m9 6 3-3 3 3M9 18l3 3 3-3M6 9l-3 3 3 3M18 9l3 3-3 3"
            stroke="currentColor"
            stroke-width="1.6"
            stroke-linecap="round"
            stroke-linejoin="round"
          />
        </svg>
      </button>
      <button
        type="button"
        class="track-menu-icon-btn tooltip-ctrl"
        class:active={settingsPanel === "nearby"}
        class:accent={selectedId.startsWith("sidecar:")}
        data-tooltip={t("media.subtitles.nearby")}
        aria-label={t("media.subtitles.nearbyAria")}
        aria-expanded={settingsPanel === "nearby"}
        onclick={() => togglePanel("nearby")}
      >
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none">
          <path
            d="M3 8a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8Z"
            stroke="currentColor"
            stroke-width="1.8"
            stroke-linejoin="round"
          />
        </svg>
      </button>
    </div>

    <div
      class="subtitle-panel-shell"
      style:height={settingsPanel ? `${panelHeight}px` : "0px"}
    >
      <div class="track-menu-subpanel" bind:this={panelMeasureEl}>
        {#if settingsPanel}
          {#key settingsPanel}
            <div
              class="subtitle-panel-view"
              data-size={panelSize}
              in:fly={{ y: 4, duration: 160, opacity: 0 }}
            >
              {#if settingsPanel === "timing"}
                <div class="track-menu-setting">
                  <div class="track-menu-setting-head">
                    <span class="track-menu-setting-label"
                      >{t("media.subtitles.timing")}</span
                    >
                    <button
                      type="button"
                      class="track-menu-reset"
                      disabled={selectedId === "off" ||
                        delayMs === 0 ||
                        loading}
                      data-tip={t("media.subtitles.resetTiming")}
                      onclick={() => onAdjustDelay(-delayMs)}
                      >{t("media.subtitles.reset")}</button
                    >
                  </div>
                  <div class="track-menu-card subtitle-timing-card">
                    <div class="track-menu-stepper subtitle-size-stepper">
                      <button
                        type="button"
                        class="track-menu-small-button"
                        aria-label={t("media.subtitles.delayEarlier")}
                        data-tip={t("media.subtitles.delayEarlier")}
                        disabled={selectedId === "off" || loading}
                        onclick={() => onAdjustDelay(-250)}>−0.25</button
                      >
                      <span class="track-menu-delay">{delayLabel()}</span>
                      <button
                        type="button"
                        class="track-menu-small-button"
                        aria-label={t("media.subtitles.delayLater")}
                        data-tip={t("media.subtitles.delayLater")}
                        disabled={selectedId === "off" || loading}
                        onclick={() => onAdjustDelay(250)}>+0.25</button
                      >
                    </div>
                    <span
                      class="subtitle-timing-state"
                      class:active={delayMs !== 0}>{timingStateLabel()}</span
                    >
                  </div>
                </div>
              {:else if settingsPanel === "text"}
                <div class="track-menu-setting subtitle-style-setting">
                  <div class="track-menu-setting-head subtitle-style-head">
                    <span class="track-menu-setting-label"
                      >{t("media.subtitles.textStyle")}</span
                    >
                    <button
                      type="button"
                      class="track-menu-reset"
                      disabled={subtitleStyle.useFileStyles || styleIsDefault}
                      aria-label={t("media.subtitles.resetStyle")}
                      data-tip={t("media.subtitles.resetStyle")}
                      onclick={onResetStyle}
                      >{t("media.subtitles.reset")}</button
                    >
                  </div>

                  <div class="track-menu-card subtitle-style-card">
                    <div
                      class="pill-group subtitle-mode-switch"
                      role="group"
                      aria-label={t("media.subtitles.fileStyles")}
                    >
                      <button
                        type="button"
                        class="pill-btn"
                        class:active={subtitleStyle.useFileStyles}
                        aria-pressed={subtitleStyle.useFileStyles}
                        onclick={() => onSetFileStyles(true)}
                        >{t("media.subtitles.modeDefault")}</button
                      >
                      <button
                        type="button"
                        class="pill-btn"
                        class:active={!subtitleStyle.useFileStyles}
                        aria-pressed={!subtitleStyle.useFileStyles}
                        onclick={() => onSetFileStyles(false)}
                        >{t("media.subtitles.modeCustom")}</button
                      >
                    </div>

                    {#if subtitleStyle.useFileStyles}
                      <p class="subtitle-hint">
                        {t("media.subtitles.fileStylesHint")}
                      </p>
                    {/if}

                    {#if !subtitleStyle.useFileStyles}
                      <div class="subtitle-pair-row">
                        <div class="subtitle-field">
                          <span class="subtitle-field-label"
                            >{t("media.subtitles.size")}</span
                          >
                          <div class="track-menu-stepper subtitle-size-stepper">
                            <button
                              type="button"
                              class="track-menu-small-button"
                              aria-label={t("media.subtitles.sizeDecrease")}
                              data-tip={t("media.subtitles.sizeDecrease")}
                              disabled={subtitleStyle.size === "small"}
                              onclick={() => stepSize(-1)}>−</button
                            >
                            <span class="track-menu-delay">{sizeLabel()}</span>
                            <button
                              type="button"
                              class="track-menu-small-button"
                              aria-label={t("media.subtitles.sizeIncrease")}
                              data-tip={t("media.subtitles.sizeIncrease")}
                              disabled={subtitleStyle.size === "large"}
                              onclick={() => stepSize(1)}>+</button
                            >
                          </div>
                        </div>

                        <div class="subtitle-field">
                          <span class="subtitle-field-label"
                            >{t("media.subtitles.font")}</span
                          >
                          <SubtitleSelect
                            value={subtitleStyle.fontFamily}
                            options={fontOptions}
                            ariaLabel={t("media.subtitles.font")}
                            onchange={onSetFont}
                          />
                        </div>
                      </div>

                      <div class="subtitle-field">
                        <span class="subtitle-field-label"
                          >{t("media.subtitles.textColor")}</span
                        >
                        <div class="subtitle-color-row">
                          {#each COLOR_OPTIONS as color, i (color)}
                            <button
                              type="button"
                              class="subtitle-color-swatch"
                              class:active={subtitleStyle.textColor === color}
                              style="background:{color}"
                              aria-label={t("media.subtitles.colorSwatch", {
                                index: i + 1,
                              })}
                              data-tip={t("media.subtitles.colorSwatch", {
                                index: i + 1,
                              })}
                              aria-pressed={subtitleStyle.textColor === color}
                              onclick={() => onSetColor(color)}
                            ></button>
                          {/each}
                          {#each customColors as color, i (i)}
                            <label
                              class="subtitle-color-swatch subtitle-color-custom"
                              class:empty={!color}
                              class:active={subtitleStyle.textColor === color &&
                                color !== ""}
                              style={color ? `background:${color}` : ""}
                              aria-label={t("media.subtitles.customColor", {
                                index: i + 1,
                              })}
                              data-tip={t("media.subtitles.customColor", {
                                index: i + 1,
                              })}
                              oncontextmenu={(event) => {
                                event.preventDefault();
                                event.stopPropagation();
                                onSetCustomColor(i, "");
                              }}
                            >
                              <input
                                class="subtitle-color-input"
                                type="color"
                                value={color || "#ffffff"}
                                oninput={(event) =>
                                  onSetCustomColor(
                                    i,
                                    event.currentTarget.value,
                                  )}
                              />
                            </label>
                          {/each}
                        </div>
                      </div>

                      <div class="subtitle-split-row">
                        <div class="subtitle-field">
                          <span class="subtitle-field-label"
                            >{t("media.subtitles.outline")}</span
                          >
                          <SubtitleSelect
                            value={subtitleStyle.outline}
                            options={outlineOptions}
                            ariaLabel={t("media.subtitles.outline")}
                            onchange={(next) =>
                              onSetOutline(next as SubtitleOutline)}
                          />
                        </div>
                        <div class="subtitle-field">
                          <span class="subtitle-field-label"
                            >{t("media.subtitles.background")}</span
                          >
                          <SubtitleSelect
                            value={subtitleStyle.background}
                            options={backgroundOptions}
                            ariaLabel={t("media.subtitles.background")}
                            onchange={(next) =>
                              onSetBackground(next as SubtitleBackground)}
                          />
                        </div>
                      </div>

                      <div
                        class="subtitle-style-preview"
                        style={previewStyle()}
                        aria-hidden="true"
                      >
                        {t("media.subtitles.preview")}
                      </div>
                    {/if}
                  </div>
                </div>
              {:else if settingsPanel === "position"}
                <div class="track-menu-setting subtitle-position-setting">
                  <div class="track-menu-setting-head">
                    <span class="track-menu-setting-label"
                      >{t("media.subtitles.position")}</span
                    >
                    <button
                      type="button"
                      class="track-menu-reset"
                      disabled={offsetX === 0 && offsetY === 0}
                      aria-label={t("media.subtitles.resetPosition")}
                      data-tip={t("media.subtitles.resetPosition")}
                      onclick={onResetPosition}
                      >{t("media.subtitles.reset")}</button
                    >
                  </div>

                  <div
                    class="pill-group subtitle-step-group subtitle-position-step-group"
                    role="group"
                    aria-label={t("media.subtitles.positionStep")}
                  >
                    <button
                      type="button"
                      class="pill-btn"
                      class:active={positionStep === 1}
                      aria-pressed={positionStep === 1}
                      onclick={() => (positionStep = 1)}>1%</button
                    >
                    <button
                      type="button"
                      class="pill-btn"
                      class:active={positionStep === 5}
                      aria-pressed={positionStep === 5}
                      onclick={() => (positionStep = 5)}>5%</button
                    >
                    <button
                      type="button"
                      class="pill-btn"
                      class:active={positionStep === 10}
                      aria-pressed={positionStep === 10}
                      onclick={() => (positionStep = 10)}>10%</button
                    >
                    <button
                      type="button"
                      class="pill-btn"
                      class:active={positionStep === 25}
                      aria-pressed={positionStep === 25}
                      onclick={() => (positionStep = 25)}>25%</button
                    >
                  </div>

                  <div class="track-menu-card subtitle-position-pad-card">
                    <div class="subtitle-position-pad">
                      <button
                        type="button"
                        class="subtitle-nudge up"
                        aria-label={t("media.subtitles.positionUp")}
                        data-tip={t("media.subtitles.positionUp")}
                        onclick={() => nudge(0, -positionStep)}
                      >
                        <svg
                          width="12"
                          height="12"
                          viewBox="0 0 24 24"
                          fill="none"
                        >
                          <path
                            d="m6 14 6-6 6 6"
                            stroke="currentColor"
                            stroke-width="2"
                            stroke-linecap="round"
                            stroke-linejoin="round"
                          />
                        </svg>
                      </button>
                      <button
                        type="button"
                        class="subtitle-nudge left"
                        aria-label={t("media.subtitles.positionLeft")}
                        data-tip={t("media.subtitles.positionLeft")}
                        onclick={() => nudge(-positionStep, 0)}
                      >
                        <svg
                          width="12"
                          height="12"
                          viewBox="0 0 24 24"
                          fill="none"
                        >
                          <path
                            d="m6 14 6-6 6 6"
                            stroke="currentColor"
                            stroke-width="2"
                            stroke-linecap="round"
                            stroke-linejoin="round"
                          />
                        </svg>
                      </button>
                      <span class="subtitle-pad-center" aria-hidden="true"
                      ></span>
                      <button
                        type="button"
                        class="subtitle-nudge right"
                        aria-label={t("media.subtitles.positionRight")}
                        data-tip={t("media.subtitles.positionRight")}
                        onclick={() => nudge(positionStep, 0)}
                      >
                        <svg
                          width="12"
                          height="12"
                          viewBox="0 0 24 24"
                          fill="none"
                        >
                          <path
                            d="m6 14 6-6 6 6"
                            stroke="currentColor"
                            stroke-width="2"
                            stroke-linecap="round"
                            stroke-linejoin="round"
                          />
                        </svg>
                      </button>
                      <button
                        type="button"
                        class="subtitle-nudge down"
                        aria-label={t("media.subtitles.positionDown")}
                        data-tip={t("media.subtitles.positionDown")}
                        onclick={() => nudge(0, positionStep)}
                      >
                        <svg
                          width="12"
                          height="12"
                          viewBox="0 0 24 24"
                          fill="none"
                        >
                          <path
                            d="m6 14 6-6 6 6"
                            stroke="currentColor"
                            stroke-width="2"
                            stroke-linecap="round"
                            stroke-linejoin="round"
                          />
                        </svg>
                      </button>
                    </div>
                  </div>

                  <span class="subtitle-position-readout">
                    X {offsetLabel(offsetX)} · Y {offsetLabel(offsetY)}
                  </span>

                  <div class="subtitle-burn-section">
                    <button
                      type="button"
                      class="subtitle-burn-btn"
                      class:is-on={subtitleBurn.enabled && canBurn}
                      class:is-unavailable={!canBurn}
                      aria-pressed={subtitleBurn.enabled && canBurn}
                      aria-disabled={!canBurn}
                      aria-label={!canBurn
                        ? t("media.subtitles.burnUnavailable")
                        : subtitleBurn.enabled
                          ? t("media.subtitles.burnDisable")
                          : t("media.subtitles.burnEnable")}
                      data-tip={!canBurn
                        ? t("media.subtitles.burnUnavailable")
                        : subtitleBurn.enabled
                          ? t("media.subtitles.burnDisable")
                          : t("media.subtitles.burnEnable")}
                      onclick={() => {
                        if (canBurn) subtitleBurn.toggle();
                      }}
                    >
                      <svg
                        width="12"
                        height="12"
                        viewBox="0 0 24 24"
                        fill="none"
                        aria-hidden="true"
                      >
                        <rect
                          x="3"
                          y="5"
                          width="18"
                          height="14"
                          rx="3"
                          stroke="currentColor"
                          stroke-width="1.8"
                        />
                        <path
                          d="M7 14h4M13 14h4"
                          stroke="currentColor"
                          stroke-width="1.8"
                          stroke-linecap="round"
                        />
                      </svg>
                      <span>{t("media.subtitles.burn")}</span>
                    </button>
                  </div>
                </div>
              {:else}
                <div class="track-menu-setting">
                  <div class="track-menu-setting-head">
                    <span class="track-menu-setting-label"
                      >{t("media.subtitles.nearby")}</span
                    >
                    <button
                      type="button"
                      class="track-menu-reset"
                      disabled={rescanning}
                      aria-label={t("media.subtitles.rescan")}
                      data-tip={t("media.subtitles.rescan")}
                      onclick={onRescanSidecars}
                      >{t("media.subtitles.rescan")}</button
                    >
                  </div>
                  <div class="track-menu-card subtitle-nearby-card">
                    {#if sidecars.length === 0}
                      <div class="track-menu-subpanel-empty">
                        <svg
                          width="14"
                          height="14"
                          viewBox="0 0 24 24"
                          fill="none"
                          aria-hidden="true"
                        >
                          <path
                            d="m6 6 12 12M18 6 6 18"
                            stroke="currentColor"
                            stroke-width="1.8"
                            stroke-linecap="round"
                          />
                        </svg>
                        <span>{t("media.subtitles.noneNearby")}</span>
                      </div>
                    {:else}
                      <div class="track-menu-subpanel-list">
                        {#each sidecars as sidecar (sidecar.path)}
                          <button
                            type="button"
                            class="track-menu-option"
                            class:selected={selectedId ===
                              `sidecar:${sidecar.path}`}
                            class:loading={pendingId ===
                              `sidecar:${sidecar.path}`}
                            role="menuitemradio"
                            aria-checked={selectedId ===
                              `sidecar:${sidecar.path}`}
                            aria-busy={pendingId === `sidecar:${sidecar.path}`}
                            disabled={loading}
                            onclick={() =>
                              void select(`sidecar:${sidecar.path}`)}
                          >
                            <span class="track-menu-check" aria-hidden="true">
                              {#if selectedId === `sidecar:${sidecar.path}`}
                                <svg
                                  width="12"
                                  height="12"
                                  viewBox="0 0 16 16"
                                  fill="none"
                                >
                                  <path
                                    d="m3 8 3.2 3.2L13 4.8"
                                    stroke="currentColor"
                                    stroke-width="2"
                                    stroke-linecap="round"
                                    stroke-linejoin="round"
                                  />
                                </svg>
                              {/if}
                            </span>
                            <span class="track-menu-option-copy">
                              <Marquee
                                text={sidecar.name}
                                scrollOnHover
                                class="track-menu-marquee"
                              />
                            </span>
                            {#if sidecarType(sidecar.name)}
                              <span class="subtitle-sidecar-type"
                                >{sidecarType(sidecar.name)}</span
                              >
                            {/if}
                          </button>
                        {/each}
                      </div>
                    {/if}
                  </div>
                  <button
                    type="button"
                    class="subtitle-nearby-add"
                    disabled={loading}
                    onclick={() => void loadSubtitle()}
                  >
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none">
                      <path
                        d="M12 5v14M5 12h14"
                        stroke="currentColor"
                        stroke-width="2"
                        stroke-linecap="round"
                      />
                    </svg>
                    <span>{t("media.subtitles.add")}</span>
                  </button>
                  <button
                    type="button"
                    class="subtitle-online-search"
                    disabled={loading}
                    data-tip={t("media.subtitles.searchOnlineHint")}
                    onclick={() => {
                      hideFloatingTooltip(SUBTITLE_TOOLTIP_ID);
                      onSearchOnline();
                    }}
                  >
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none">
                      <circle
                        cx="11"
                        cy="11"
                        r="7"
                        stroke="currentColor"
                        stroke-width="2"
                      />
                      <path
                        d="m20 20-3.5-3.5"
                        stroke="currentColor"
                        stroke-width="2"
                        stroke-linecap="round"
                      />
                    </svg>
                    <span>{t("media.subtitles.searchOnline")}</span>
                  </button>
                </div>
              {/if}
            </div>
          {/key}
        {/if}
      </div>
    </div>
  </div>
  <div
    id={SUBTITLE_TOOLTIP_ID}
    class="filename-tooltip subtitle-menu-tooltip"
    use:portalBody
    style="position: fixed; opacity: 0; left: 0; top: 0; pointer-events: none; z-index: 10003"
  ></div>
{/if}
