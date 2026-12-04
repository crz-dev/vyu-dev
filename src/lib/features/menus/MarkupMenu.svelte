<script lang="ts">
  import { fly } from "svelte/transition";
  import RangeSlider from "$lib/components/RangeSlider.svelte";
  import { showToast } from "$lib/components/toast.svelte";
  import {
    markup,
    DRAW_COLORS,
    HIGHLIGHT_COLORS,
  } from "$lib/features/markup/markup.svelte";
  import { locale } from "$lib/features/i18n/locale.svelte";

  const t = locale.t;

  let {
    visible,
    onClose,
    onMoved,
    onUndo,
    onReset,
    onApply,
    onExport,
    peerMenuOpen = false,
    styleOverride = "",
    redactActive = false,
    redactionCount = 0,
    onUndoRedaction,
    onResetRedaction,
    onRequestRedactionApply,
  }: {
    visible: boolean;
    onClose: () => void;
    onMoved?: () => void;
    onUndo: () => void;
    onReset: () => void;
    onApply: () => void;
    onExport: () => void;
    peerMenuOpen?: boolean;
    styleOverride?: string;
    redactActive?: boolean;
    redactionCount?: number;
    onUndoRedaction?: () => void;
    onResetRedaction?: () => void;
    onRequestRedactionApply?: () => void;
  } = $props();

  let eraserRowOpen = $state(false);
  let highlightRowOpen = $state(false);
  let drawRowOpen = $state(false);
  let textRowOpen = $state(false);
  let shapesRowOpen = $state(false);
  let highlightModeRowOpen = $state(false);
  let pinned = $state(false);
  let openTimeout: ReturnType<typeof setTimeout> | null = $state(null);
  let resetConfirming = $state(false);
  let resetConfirmTimeout: ReturnType<typeof setTimeout> | null = $state(null);
  let clearAllConfirming = $state(false);
  let clearAllConfirmTimeout: ReturnType<typeof setTimeout> | null =
    $state(null);
  let menuWrapper = $state<HTMLElement | null>(null);

  function clampMenuPosition() {
    const menu = menuWrapper;
    if (!menu) return;
    const content = menu.querySelector(".edit-menu");
    if (!content) return;
    const wrapperRect = menu.getBoundingClientRect();
    const contentRect = content.getBoundingClientRect();
    const targetRect = hasEdits ? wrapperRect : contentRect;
    const maxLeft = Math.max(0, window.innerWidth - targetRect.width);
    const maxTop = Math.max(0, window.innerHeight - targetRect.height);
    const left = Math.max(0, Math.min(targetRect.left, maxLeft));
    const top = Math.max(0, Math.min(targetRect.top, maxTop));
    if (left !== targetRect.left) {
      menu.style.left = `${wrapperRect.left + left - targetRect.left}px`;
      menu.style.transform = "none";
    }
    if (top !== targetRect.top)
      menu.style.top = `${wrapperRect.top + top - targetRect.top}px`;
  }

  $effect(() => {
    if (!visible || !menuWrapper) return;
    void hasEdits;
    void peerMenuOpen;
    void styleOverride;
    if (menuWrapper.classList.contains("dragging")) return;
    const frame = requestAnimationFrame(clampMenuPosition);
    return () => cancelAnimationFrame(frame);
  });

  let activeTextTool: "color" | "font" | "style" | "alignment" | null =
    $state(null);
  let textFontDropdownOpen = $state(false);

  const TEXT_FONTS = [
    "Arial",
    "Times New Roman",
    "Segoe UI",
    "Verdana",
    "Georgia",
    "Courier New",
  ];
  const TEXT_APP_FONTS = [
    "Archivo",
    "Albert Sans",
    "Bricolage Grotesque",
    "Onest",
  ];

  let activeDrawTool: "color" | "thickness" | "opacity" | null = $state(null);
  let localThickness = $state(3);
  let localOpacity = $state(1);

  let activeHighlightTool: "color" | "thickness" | "opacity" | null =
    $state(null);
  let localHighlightThickness = $state(20);
  let localHighlightOpacity = $state(0.4);

  $effect(() => {
    if (!visible) {
      if (openTimeout) clearTimeout(openTimeout);
      openTimeout = null;
      if (resetConfirmTimeout) clearTimeout(resetConfirmTimeout);
      resetConfirmTimeout = null;
      resetConfirming = false;
      if (clearAllConfirmTimeout) clearTimeout(clearAllConfirmTimeout);
      clearAllConfirmTimeout = null;
      clearAllConfirming = false;
      markup.drawActive = false;
      markup.highlightActive = false;
      markup.selectActive = false;
      markup.removeActive = false;
      markup.strokesHidden = false;
      eraserRowOpen = false;
      highlightRowOpen = false;
      drawRowOpen = false;
      textRowOpen = false;
      shapesRowOpen = false;
      markup.shapesPickerActive = false;
      highlightModeRowOpen = false;
      pinned = false;
      activeDrawTool = null;
      activeHighlightTool = null;
      activeTextTool = null;
      textFontDropdownOpen = false;
      markup.setActiveTool("freehand");
      markup.setFillShapes(false);
      markup.setPathMode(false);
      markup.textActive = false;
      markup.selectShape(null);
    }
  });

  $effect(() => {
    localThickness = markup.drawThickness;
  });

  $effect(() => {
    localOpacity = markup.drawOpacity;
  });

  $effect(() => {
    localHighlightThickness = markup.highlightThickness;
  });

  $effect(() => {
    localHighlightOpacity = markup.highlightOpacity;
  });

  function closeAllRows() {
    eraserRowOpen = false;
    highlightRowOpen = false;
    drawRowOpen = false;
    textRowOpen = false;
    shapesRowOpen = false;
  }

  function closeDrawSubTools() {
    activeDrawTool = null;
  }

  function closeHighlightSubTools() {
    activeHighlightTool = null;
  }

  function closeTextSubTools() {
    activeTextTool = null;
    textFontDropdownOpen = false;
  }

  function toggleEraser() {
    if (eraserRowOpen) {
      closeAllRows();
      markup.selectActive = false;
      markup.removeActive = false;
      if (clearAllConfirmTimeout) {
        clearTimeout(clearAllConfirmTimeout);
        clearAllConfirmTimeout = null;
      }
      clearAllConfirming = false;
    } else {
      if (openTimeout) clearTimeout(openTimeout);
      closeAllRows();
      closeDrawSubTools();
      closeHighlightSubTools();
      closeTextSubTools();
      markup.drawActive = false;
      markup.highlightActive = false;
      markup.textActive = false;
      openTimeout = setTimeout(() => {
        eraserRowOpen = true;
        openTimeout = null;
      }, 100);
    }
  }

  function toggleHighlight() {
    if (highlightRowOpen) {
      closeAllRows();
      closeHighlightSubTools();
      markup.highlightActive = false;
    } else {
      if (openTimeout) clearTimeout(openTimeout);
      closeAllRows();
      closeDrawSubTools();
      closeHighlightSubTools();
      closeTextSubTools();
      markup.drawActive = false;
      markup.textActive = false;
      markup.selectActive = false;
      markup.removeActive = false;
      openTimeout = setTimeout(() => {
        highlightRowOpen = true;
        markup.highlightActive = true;
        openTimeout = null;
      }, 100);
    }
  }

  function toggleDraw() {
    if (drawRowOpen) {
      closeAllRows();
      closeDrawSubTools();
      markup.drawActive = false;
    } else {
      if (openTimeout) clearTimeout(openTimeout);
      closeAllRows();
      closeDrawSubTools();
      closeHighlightSubTools();
      closeTextSubTools();
      markup.highlightActive = false;
      markup.textActive = false;
      markup.selectActive = false;
      markup.removeActive = false;
      openTimeout = setTimeout(() => {
        drawRowOpen = true;
        markup.drawActive = true;
        openTimeout = null;
      }, 100);
    }
  }

  function toggleText() {
    if (textRowOpen) {
      closeAllRows();
      closeTextSubTools();
      markup.textActive = false;
    } else {
      if (openTimeout) clearTimeout(openTimeout);
      closeAllRows();
      closeDrawSubTools();
      closeHighlightSubTools();
      closeTextSubTools();
      markup.drawActive = false;
      markup.highlightActive = false;
      markup.textActive = true;
      markup.selectActive = false;
      markup.removeActive = false;
      openTimeout = setTimeout(() => {
        textRowOpen = true;
        openTimeout = null;
      }, 100);
    }
  }

  function toggleShapes() {
    if (shapesRowOpen) {
      shapesRowOpen = false;
      markup.shapesPickerActive = false;
      markup.setActiveTool("freehand");
    } else {
      if (openTimeout) clearTimeout(openTimeout);
      closeTextSubTools();
      markup.textActive = false;
      markup.highlightActive = false;
      markup.drawActive = true;
      shapesRowOpen = false;
      openTimeout = setTimeout(() => {
        shapesRowOpen = true;
        markup.shapesPickerActive = true;
        openTimeout = null;
      }, 100);
    }
  }

  function toggleDrawSubTool(tool: "color" | "thickness" | "opacity") {
    if (activeDrawTool === tool) {
      activeDrawTool = null;
    } else {
      activeDrawTool = tool;
    }
  }

  function toggleHighlightSubTool(tool: "color" | "thickness" | "opacity") {
    if (activeHighlightTool === tool) {
      activeHighlightTool = null;
    } else {
      activeHighlightTool = tool;
      highlightModeRowOpen = false;
    }
  }

  function toggleHighlightMode() {
    if (highlightModeRowOpen) {
      highlightModeRowOpen = false;
    } else {
      highlightModeRowOpen = true;
      activeHighlightTool = null;
    }
  }

  function toggleTextSubTool(tool: "color" | "font" | "style" | "alignment") {
    if (activeTextTool === tool) {
      activeTextTool = null;
      textFontDropdownOpen = false;
    } else {
      activeTextTool = tool;
      textFontDropdownOpen = false;
    }
  }

  function handleDrawThickness(val: number) {
    localThickness = val;
    markup.setDrawThickness(val);
  }

  function handleDrawOpacity(val: number) {
    localOpacity = val;
    markup.setDrawOpacity(val);
  }

  function handleHighlightThickness(val: number) {
    localHighlightThickness = val;
    markup.setHighlightThickness(val);
  }

  function handleHighlightOpacity(val: number) {
    localHighlightOpacity = val;
    markup.setHighlightOpacity(val);
  }

  function formatPercent(val: number): string {
    return `${Math.round(val * 100)}%`;
  }

  const highlightThicknessMarkers = [0, 20, 40];
  const highlightOpacityMarkers = [0, 0.4, 0.8];
  const thicknessMarkers = [1, 10, 20];
  const opacityMarkers = [0, 0.5, 1];

  const canUndo = $derived(
    redactActive ? redactionCount > 0 : markup.strokes.length > 0,
  );
  const hasEdits = $derived(
    redactActive ? redactionCount > 0 : markup.hasUnapplied,
  );
</script>

{#if visible}
  <div
    class="markup-menu-wrapper markup-menu-wrapper-markup"
    class:peer-open={peerMenuOpen}
    bind:this={menuWrapper}
    style={styleOverride}
  >
    <div
      class="edit-actions-bar edit-actions-left"
      class:has-edits={hasEdits}
      in:fly={{ x: 60, duration: 180, opacity: 0.08 }}
      out:fly={{ y: -26, duration: 190, opacity: 0.08 }}
    >
      <button
        class="edit-action-btn red tooltip-ctrl"
        class:confirming={resetConfirming}
        disabled={!hasEdits}
        onclick={() => {
          if (resetConfirming) {
            if (resetConfirmTimeout) {
              clearTimeout(resetConfirmTimeout);
              resetConfirmTimeout = null;
            }
            resetConfirming = false;
            if (redactActive) {
              onResetRedaction?.();
            } else {
              markup.clearAllStrokes();
              showToast({
                message: t("menus.markup.markupsReset"),
                color: "red",
              });
            }
          } else {
            resetConfirming = true;
            resetConfirmTimeout = setTimeout(() => {
              resetConfirming = false;
              resetConfirmTimeout = null;
            }, 3000);
          }
        }}
        data-tooltip={resetConfirming
          ? t("menus.markup.confirmReset")
          : t("menus.common.reset")}
        aria-label={resetConfirming
          ? t("menus.markup.confirmReset")
          : t("menus.common.reset")}
      >
        {#if resetConfirming}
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
            <circle cx="12" cy="12" r="10" />
            <path d="M12 16v0" />
            <path d="M12 8v4" />
          </svg>
          <span class="edit-action-label">{t("menus.common.confirm")}</span>
        {:else}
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
            <path d="M3 6h18" />
            <path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
            <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6" />
            <line x1="10" y1="11" x2="10" y2="17" />
            <line x1="14" y1="11" x2="14" y2="17" />
          </svg>
          <span class="edit-action-label">{t("menus.common.reset")}</span>
        {/if}
      </button>
      <button
        class="edit-action-btn blue tooltip-ctrl"
        class:inactive={!canUndo}
        disabled={!canUndo}
        onclick={() =>
          redactActive ? onUndoRedaction?.() : markup.undoLastStroke()}
        data-tooltip={t("menus.common.undo")}
        aria-label={t("menus.common.undo")}
      >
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
          <path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
          <path d="M3 3v5h5" />
        </svg>
        <span class="edit-action-label">{t("menus.common.undo")}</span>
      </button>
    </div>

    <div
      class="edit-menu edit-menu-markup"
      class:pinned
      transition:fly={{ y: -26, duration: 190, opacity: 0.08 }}
    >
      <div
        class="ctx-drag"
        role="button"
        tabindex="0"
        aria-label={t("menus.common.dragToMove")}
        onmousedown={(e) => {
          e.preventDefault();
          queueMicrotask(() => onMoved?.());
          const menu = (e.currentTarget as HTMLElement).closest(
            ".markup-menu-wrapper",
          ) as HTMLElement;
          if (!menu) return;
          menu.classList.add("dragging");
          const startX = e.clientX;
          const startY = e.clientY;
          const wrapperRect = menu.getBoundingClientRect();
          const content = menu.querySelector(".edit-menu");
          if (!content) return;
          const contentRect = content.getBoundingClientRect();
          const targetRect = hasEdits ? wrapperRect : contentRect;
          const maxLeft = Math.max(0, window.innerWidth - targetRect.width);
          const maxTop = Math.max(0, window.innerHeight - targetRect.height);
          const savedTransition = menu.style.transition;
          menu.style.transition = "none";

          function onMouseMove(ev: MouseEvent) {
            const targetLeft = Math.max(
              0,
              Math.min(targetRect.left + ev.clientX - startX, maxLeft),
            );
            const targetTop = Math.max(
              0,
              Math.min(targetRect.top + ev.clientY - startY, maxTop),
            );
            menu.style.left = `${wrapperRect.left + targetLeft - targetRect.left}px`;
            menu.style.top = `${wrapperRect.top + targetTop - targetRect.top}px`;
            menu.style.transform = "none";
          }

          function onMouseUp() {
            menu.style.transition = savedTransition;
            menu.classList.remove("dragging");
            window.removeEventListener("mousemove", onMouseMove);
            window.removeEventListener("mouseup", onMouseUp);
          }

          window.addEventListener("mousemove", onMouseMove);
          window.addEventListener("mouseup", onMouseUp);
        }}
      >
        <button
          class="ctx-pin tooltip-below"
          class:active={pinned}
          data-tooltip={pinned
            ? t("menus.common.unpin")
            : t("menus.common.pin")}
          onclick={(e) => {
            e.stopPropagation();
            pinned = !pinned;
          }}
          onmousedown={(e) => e.stopPropagation()}
          aria-label={pinned ? t("menus.common.unpin") : t("menus.common.pin")}
        >
          <svg
            width="9"
            height="9"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2.5"
            stroke-linecap="round"
            stroke-linejoin="round"
          >
            <path
              d="M12 2C8 2 6 5 6 9V11L2 15V18H22V15L18 11V9C18 5 16 2 12 2ZM12 18V23"
            />
          </svg>
        </button>
        <span class="ctx-drag-title">
          <span class="ctx-dots">
            <span class="ctx-dot"></span>
            <span class="ctx-dot"></span>
            <span class="ctx-dot"></span>
          </span>
          <span>{t("menus.markup.title")}</span>
          <span class="ctx-dots">
            <span class="ctx-dot"></span>
            <span class="ctx-dot"></span>
            <span class="ctx-dot"></span>
          </span>
        </span>
        <button
          class="ctx-close tooltip-below"
          data-tooltip={t("menus.common.close")}
          onclick={(e) => {
            e.stopPropagation();
            onClose();
          }}
          onmousedown={(e) => e.stopPropagation()}
          aria-label={t("menus.common.close")}
        >
          <svg
            width="9"
            height="9"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2.5"
            stroke-linecap="round"
          >
            <path d="M18 6L6 18M6 6l12 12" />
          </svg>
        </button>
      </div>

      <div class="edit-menu-card">
        <div class="edit-menu-row">
          <button
            class="edit-menu-btn red"
            class:sub-open={highlightRowOpen || drawRowOpen || textRowOpen}
            onclick={toggleEraser}
          >
            <svg
              width="13"
              height="13"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              stroke-linejoin="round"
            >
              <path d="M20 20H7L3 16l9-9 8 8-4 4" />
              <path d="M6.5 13.5l5-5" />
            </svg>
            <span>{t("menus.markup.erase")}</span>
          </button>
          <button
            class="edit-menu-btn yellow"
            class:sub-open={eraserRowOpen || drawRowOpen || textRowOpen}
            onclick={toggleHighlight}
          >
            <svg
              width="13"
              height="13"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              stroke-linejoin="round"
            >
              <path d="M12 20h9" />
              <path d="M16.5 3.5a2.121 2.121 0 013 3L7 19l-4 1 1-4L16.5 3.5z" />
              <path d="M2 22l1-4 3 3-1 4H2z" opacity="0.5" />
            </svg>
            <span>{t("menus.markup.highlight")}</span>
          </button>
          <button
            class="edit-menu-btn green"
            class:sub-open={eraserRowOpen || highlightRowOpen || textRowOpen}
            onclick={toggleDraw}
          >
            <svg
              width="13"
              height="13"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              stroke-linejoin="round"
            >
              <path d="M12 19l7-7 3 3-7 7-3-3z" />
              <path d="M18 13l-1.5-7.5L2 2l3.5 14.5L13 18l5-5z" />
              <path d="M2 2l7.586 7.586" />
              <circle cx="11" cy="11" r="2" />
            </svg>
            <span>{t("menus.markup.draw")}</span>
          </button>
          <button
            class="edit-menu-btn blue"
            class:sub-open={eraserRowOpen || highlightRowOpen || drawRowOpen}
            onclick={toggleText}
          >
            <svg
              width="13"
              height="13"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              stroke-linejoin="round"
            >
              <polyline points="4 7 4 4 20 4 20 7" />
              <line x1="9" y1="20" x2="15" y2="20" />
              <line x1="12" y1="4" x2="12" y2="20" />
            </svg>
            <span>{t("menus.markup.text")}</span>
          </button>
        </div>

        {#if eraserRowOpen}
          <div class="edit-menu-separator"></div>
          <div
            class="edit-menu-row"
            in:fly={{ y: -10, duration: 150, opacity: 0.05 }}
            out:fly={{ y: -10, duration: 100, opacity: 0.05 }}
          >
            <button
              class="edit-menu-btn red sub"
              class:active={markup.selectActive}
              onclick={() => {
                markup.selectActive = !markup.selectActive;
                if (markup.selectActive) {
                  markup.removeActive = false;
                  markup.drawActive = false;
                  markup.highlightActive = false;
                  markup.textActive = false;
                  if (clearAllConfirmTimeout) {
                    clearTimeout(clearAllConfirmTimeout);
                    clearAllConfirmTimeout = null;
                  }
                  clearAllConfirming = false;
                }
              }}
            >
              <svg
                width="11"
                height="11"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
                stroke-linejoin="round"
              >
                <path d="M3 3l7.07 16.97 2.51-7.39 7.39-2.51L3 3z" />
                <path d="M13 13l6 6" />
              </svg>
              <span>{t("menus.markup.select")}</span>
            </button>
            <button
              class="edit-menu-btn red sub"
              class:active={markup.removeActive}
              onclick={() => {
                markup.removeActive = !markup.removeActive;
                if (markup.removeActive) {
                  markup.selectActive = false;
                  markup.drawActive = false;
                  markup.highlightActive = false;
                  markup.textActive = false;
                  if (clearAllConfirmTimeout) {
                    clearTimeout(clearAllConfirmTimeout);
                    clearAllConfirmTimeout = null;
                  }
                  clearAllConfirming = false;
                }
              }}
            >
              <svg
                width="11"
                height="11"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
                stroke-linejoin="round"
              >
                <circle cx="12" cy="12" r="10" />
                <line x1="8" y1="8" x2="16" y2="16" />
                <line x1="16" y1="8" x2="8" y2="16" />
              </svg>
              <span>{t("menus.markup.remove")}</span>
            </button>
            <button
              class="edit-menu-btn red sub"
              class:active={markup.strokesHidden}
              onclick={() => {
                markup.strokesHidden = !markup.strokesHidden;
              }}
            >
              <svg
                width="11"
                height="11"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
                stroke-linejoin="round"
              >
                <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
                <circle cx="12" cy="12" r="3" />
              </svg>
              <span>{t("menus.markup.hide")}</span>
            </button>
            <button
              class="edit-menu-btn red sub"
              class:active={clearAllConfirming}
              onclick={() => {
                if (clearAllConfirming) {
                  if (clearAllConfirmTimeout) {
                    clearTimeout(clearAllConfirmTimeout);
                    clearAllConfirmTimeout = null;
                  }
                  clearAllConfirming = false;
                  markup.clearAllStrokes();
                  showToast({
                    message: t("menus.markup.markupsReset"),
                    color: "red",
                  });
                } else {
                  clearAllConfirming = true;
                  clearAllConfirmTimeout = setTimeout(() => {
                    clearAllConfirming = false;
                    clearAllConfirmTimeout = null;
                  }, 3000);
                }
              }}
            >
              {#if clearAllConfirming}
                <svg
                  width="11"
                  height="11"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                >
                  <circle cx="12" cy="12" r="10" />
                  <path d="M12 16v0" />
                  <path d="M12 8v4" />
                </svg>
                <span>{t("menus.markup.confirmQuestion")}</span>
              {:else}
                <svg
                  width="11"
                  height="11"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                >
                  <polyline points="3 6 5 6 21 6" />
                  <path d="M19 6l-1 14a2 2 0 01-2 2H8a2 2 0 01-2-2L5 6" />
                  <path d="M10 11v6" />
                  <path d="M14 11v6" />
                  <path d="M9 6V4a1 1 0 011-1h4a1 1 0 011 1v2" />
                </svg>
                <span>{t("menus.markup.clearAll")}</span>
              {/if}
            </button>
          </div>
        {/if}

        {#if highlightRowOpen}
          <div class="edit-menu-separator"></div>
          <div
            class="edit-menu-row"
            in:fly={{ y: -10, duration: 150, opacity: 0.05 }}
            out:fly={{ y: -10, duration: 100, opacity: 0.05 }}
          >
            <button
              class="edit-menu-btn yellow sub"
              class:active={activeHighlightTool === "color"}
              onclick={() => toggleHighlightSubTool("color")}
            >
              <svg
                width="11"
                height="11"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
                stroke-linejoin="round"
              >
                <path
                  d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10c1.66 0 3-1.34 3-3 0-.55-.15-1.07-.44-1.51-.29-.44-.46-.96-.46-1.49 0-1.1.9-2 2-2H18.5c2.49 0 4.5-2.01 4.5-4.5C23 6.08 18.08 2 12 2z"
                />
                <circle
                  cx="7.5"
                  cy="10"
                  r="1.5"
                  fill="currentColor"
                  stroke="none"
                />
                <circle
                  cx="16.5"
                  cy="8"
                  r="1.5"
                  fill="currentColor"
                  stroke="none"
                />
              </svg>
              <span>{t("menus.markup.color")}</span>
            </button>
            <button
              class="edit-menu-btn yellow sub"
              class:active={activeHighlightTool === "thickness"}
              onclick={() => toggleHighlightSubTool("thickness")}
            >
              <svg
                width="11"
                height="11"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
                stroke-linejoin="round"
              >
                <line x1="3" y1="8" x2="21" y2="8" stroke-width="2" />
                <line x1="3" y1="16" x2="21" y2="16" stroke-width="4" />
              </svg>
              <span>{t("menus.markup.thickness")}</span>
            </button>
            <button
              class="edit-menu-btn yellow sub"
              class:active={activeHighlightTool === "opacity"}
              onclick={() => toggleHighlightSubTool("opacity")}
            >
              <svg
                width="11"
                height="11"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
                stroke-linejoin="round"
              >
                <path d="M12 2.69l5.66 5.66a8 8 0 11-11.31 0z" />
              </svg>
              <span>{t("menus.markup.opacity")}</span>
            </button>
            <button
              class="edit-menu-btn yellow sub"
              class:active={highlightModeRowOpen}
              onclick={toggleHighlightMode}
              data-tooltip={t("menus.markup.mode")}
            >
              <svg
                width="11"
                height="11"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
                stroke-linejoin="round"
              >
                <rect x="2" y="2" width="20" height="20" rx="5" />
                <rect x="6" y="6" width="12" height="12" rx="2" opacity="0.5" />
              </svg>
              <span>{t("menus.markup.mode")}</span>
            </button>
          </div>

          {#if highlightModeRowOpen}
            <div class="edit-menu-separator"></div>
            <div
              class="edit-menu-row"
              in:fly={{ y: -10, duration: 150, opacity: 0.05 }}
              out:fly={{ y: -10, duration: 100, opacity: 0.05 }}
            >
              <button
                class="edit-menu-btn yellow sub"
                class:active={markup.highlightMode === "free"}
                onclick={() => markup.setHighlightMode("free")}
                data-tooltip={t("menus.markup.freehand")}
              >
                <svg
                  width="11"
                  height="11"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                >
                  <path d="M3 14 Q6 8 9 14 T15 14 T21 14" />
                </svg>
                <span>{t("menus.markup.free")}</span>
              </button>
              <button
                class="edit-menu-btn yellow sub"
                class:active={markup.highlightMode === "straight"}
                onclick={() => markup.setHighlightMode("straight")}
                data-tooltip={t("menus.markup.straight")}
              >
                <svg
                  width="11"
                  height="11"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                >
                  <line x1="4" y1="20" x2="20" y2="4" />
                </svg>
                <span>{t("menus.markup.straight")}</span>
              </button>
            </div>
          {/if}

          {#if activeHighlightTool === "color"}
            <div
              class="markup-color-cards-row"
              in:fly={{ y: -10, duration: 150, opacity: 0.05 }}
              out:fly={{ y: -10, duration: 100, opacity: 0.05 }}
            >
              <div class="markup-color-card">
                {#each HIGHLIGHT_COLORS as color, i}
                  <button
                    class="markup-color-swatch"
                    class:active={markup.highlightColor === color}
                    style="background: {color}"
                    onclick={() => {
                      markup.setHighlightColor(color);
                    }}
                    aria-label={t("menus.markup.colorSwatch", {
                      index: i + 1,
                    })}
                  ></button>
                {/each}
              </div>
              <div class="markup-color-card">
                {#each markup.highlightCustomColors as color, i}
                  <label
                    class="markup-color-swatch"
                    class:markup-color-swatch-empty={!color}
                    class:active={markup.highlightColor === color &&
                      color !== ""}
                    style={color ? `background: ${color}` : ""}
                    aria-label={t("menus.markup.customColor", {
                      index: i + 1,
                    })}
                    oncontextmenu={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      markup.setHighlightCustomColor(i, "");
                    }}
                  >
                    <input
                      type="color"
                      value={color || "#f5c518"}
                      oninput={(e) => {
                        markup.setHighlightCustomColor(
                          i,
                          (e.target as HTMLInputElement).value,
                        );
                      }}
                      class="markup-color-native-input"
                    />
                  </label>
                {/each}
              </div>
            </div>
          {/if}

          {#if activeHighlightTool === "thickness"}
            <div
              class="markup-slider-panel"
              in:fly={{ y: -10, duration: 150, opacity: 0.05 }}
              out:fly={{ y: -10, duration: 100, opacity: 0.05 }}
            >
              <RangeSlider
                min={0}
                max={40}
                step={1}
                value={localHighlightThickness}
                ariaLabel={t("menus.markup.highlightThickness")}
                showTooltip
                formatValue={(v) => `${v}px`}
                presets={highlightThicknessMarkers.map((value) => ({
                  value,
                  ariaLabel: t("menus.markup.setThickness", { value }),
                }))}
                oninput={handleHighlightThickness}
              />
            </div>
          {/if}

          {#if activeHighlightTool === "opacity"}
            <div
              class="markup-slider-panel"
              in:fly={{ y: -10, duration: 150, opacity: 0.05 }}
              out:fly={{ y: -10, duration: 100, opacity: 0.05 }}
            >
              <RangeSlider
                min={0}
                max={0.8}
                step={0.01}
                value={localHighlightOpacity}
                ariaLabel={t("menus.markup.highlightOpacity")}
                showTooltip
                formatValue={formatPercent}
                presets={highlightOpacityMarkers.map((value) => ({
                  value,
                  ariaLabel: t("menus.markup.setOpacity", {
                    value: Math.round(value * 100),
                  }),
                }))}
                oninput={handleHighlightOpacity}
              />
            </div>
          {/if}
        {/if}

        {#if drawRowOpen}
          <div class="edit-menu-separator"></div>
          <div
            class="edit-menu-row"
            in:fly={{ y: -10, duration: 150, opacity: 0.05 }}
            out:fly={{ y: -10, duration: 100, opacity: 0.05 }}
          >
            <button
              class="edit-menu-btn green sub"
              class:active={activeDrawTool === "color"}
              onclick={() => toggleDrawSubTool("color")}
            >
              <svg
                width="11"
                height="11"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
                stroke-linejoin="round"
              >
                <path
                  d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10c1.66 0 3-1.34 3-3 0-.55-.15-1.07-.44-1.51-.29-.44-.46-.96-.46-1.49 0-1.1.9-2 2-2H18.5c2.49 0 4.5-2.01 4.5-4.5C23 6.08 18.08 2 12 2z"
                />
                <circle
                  cx="7.5"
                  cy="10"
                  r="1.5"
                  fill="currentColor"
                  stroke="none"
                />
                <circle
                  cx="16.5"
                  cy="8"
                  r="1.5"
                  fill="currentColor"
                  stroke="none"
                />
              </svg>
              <span>{t("menus.markup.color")}</span>
            </button>
            <button
              class="edit-menu-btn green sub"
              class:active={activeDrawTool === "thickness"}
              onclick={() => toggleDrawSubTool("thickness")}
            >
              <svg
                width="11"
                height="11"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
                stroke-linejoin="round"
              >
                <line x1="3" y1="8" x2="21" y2="8" stroke-width="2" />
                <line x1="3" y1="16" x2="21" y2="16" stroke-width="4" />
              </svg>
              <span>{t("menus.markup.thickness")}</span>
            </button>
            <button
              class="edit-menu-btn green sub"
              class:active={activeDrawTool === "opacity"}
              onclick={() => toggleDrawSubTool("opacity")}
            >
              <svg
                width="11"
                height="11"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
                stroke-linejoin="round"
              >
                <path d="M12 2.69l5.66 5.66a8 8 0 11-11.31 0z" />
              </svg>
              <span>{t("menus.markup.opacity")}</span>
            </button>
            <button
              class="edit-menu-btn green sub"
              class:sub-open={shapesRowOpen}
              onclick={toggleShapes}
              aria-label={t("menus.markup.shapes")}
            >
              <svg
                width="11"
                height="11"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
                stroke-linejoin="round"
              >
                <rect x="3" y="3" width="7" height="7" />
                <circle cx="17.5" cy="6.5" r="3.5" />
                <polygon points="7 21 12 14 17 21" />
              </svg>
              <span>{t("menus.markup.shapes")}</span>
            </button>
          </div>

          {#if shapesRowOpen}
            <div class="edit-menu-separator"></div>
            <div
              class="edit-menu-row"
              in:fly={{ y: -10, duration: 150, opacity: 0.05 }}
              out:fly={{ y: -10, duration: 100, opacity: 0.05 }}
            >
              <button
                class="edit-menu-btn sub"
                class:green={markup.fillShapes}
                class:grey={!markup.fillShapes}
                class:active={markup.fillShapes}
                onclick={() => {
                  markup.toggleSelectedShapeFill();
                }}
                aria-pressed={markup.fillShapes}
                aria-label={t("menus.markup.fillShapes")}
                data-tooltip={t("menus.markup.fillShapes")}
              >
                <svg
                  width="11"
                  height="11"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                >
                  <rect
                    x="3"
                    y="3"
                    width="18"
                    height="18"
                    rx="2"
                    fill="currentColor"
                    fill-opacity="0.35"
                  />
                  <rect
                    x="3"
                    y="3"
                    width="18"
                    height="18"
                    rx="2"
                    stroke-dasharray="2 2"
                    opacity="0.45"
                  />
                </svg>
              </button>
              <div class="edit-menu-divider"></div>
              <button
                class="edit-menu-btn green sub"
                class:active={markup.activeTool === "square"}
                onclick={() => markup.setActiveTool("square")}
                aria-label={t("menus.markup.square")}
                data-tooltip={t("menus.markup.square")}
              >
                <svg
                  width="11"
                  height="11"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                >
                  <rect x="3" y="3" width="18" height="18" rx="2" />
                </svg>
              </button>
              <button
                class="edit-menu-btn green sub"
                class:active={markup.activeTool === "circle"}
                onclick={() => markup.setActiveTool("circle")}
                aria-label={t("menus.markup.circle")}
                data-tooltip={t("menus.markup.circle")}
              >
                <svg
                  width="11"
                  height="11"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                >
                  <circle cx="12" cy="12" r="9" />
                </svg>
              </button>
              <button
                class="edit-menu-btn green sub"
                class:active={markup.activeTool === "triangle"}
                onclick={() => markup.setActiveTool("triangle")}
                aria-label={t("menus.markup.triangle")}
                data-tooltip={t("menus.markup.triangle")}
              >
                <svg
                  width="11"
                  height="11"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                >
                  <polygon points="12,3 22,21 2,21" />
                </svg>
              </button>
              <div class="edit-menu-divider"></div>
              <button
                class="edit-menu-btn green sub"
                class:active={markup.activeTool === "line"}
                onclick={() => markup.setActiveTool("line")}
                aria-label={t("menus.markup.line")}
                data-tooltip={t("menus.markup.line")}
              >
                <svg
                  width="11"
                  height="11"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                >
                  <line x1="4" y1="12" x2="20" y2="12" />
                </svg>
              </button>
              <button
                class="edit-menu-btn green sub"
                class:active={markup.activeTool === "arrow"}
                onclick={() => markup.setActiveTool("arrow")}
                aria-label={t("menus.markup.arrow")}
                data-tooltip={t("menus.markup.arrow")}
              >
                <svg
                  width="11"
                  height="11"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                >
                  <line x1="4" y1="12" x2="20" y2="12" />
                  <polyline points="14,6 20,12 14,18" />
                </svg>
              </button>
              <button
                class="edit-menu-btn green sub"
                class:active={markup.activeTool === "bidirectional-arrow"}
                onclick={() => markup.setActiveTool("bidirectional-arrow")}
                aria-label={t("menus.markup.bidirectionalArrow")}
                data-tooltip={t("menus.markup.bidirectional")}
              >
                <svg
                  width="11"
                  height="11"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                >
                  <polyline points="8,6 2,12 8,18" />
                  <line x1="2" y1="12" x2="22" y2="12" />
                  <polyline points="16,6 22,12 16,18" />
                </svg>
              </button>
              <div class="edit-menu-divider"></div>
              <button
                class="edit-menu-btn sub"
                class:green={markup.pathMode}
                class:grey={!markup.pathMode}
                class:active={markup.pathMode}
                onclick={() => {
                  markup.setPathMode(!markup.pathMode);
                }}
                aria-pressed={markup.pathMode}
                aria-label={t("menus.markup.path")}
                data-tooltip={t("menus.markup.freeformLines")}
              >
                <svg
                  width="11"
                  height="11"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                >
                  <path d="M3 14 Q6 8 9 14 T15 14 T21 14" />
                </svg>
              </button>
            </div>
          {/if}

          {#if activeDrawTool === "color"}
            <div
              class="markup-color-cards-row"
              in:fly={{ y: -10, duration: 150, opacity: 0.05 }}
              out:fly={{ y: -10, duration: 100, opacity: 0.05 }}
            >
              <div class="markup-color-card">
                {#each DRAW_COLORS as color, i}
                  <button
                    class="markup-color-swatch"
                    class:active={markup.drawColor === color}
                    style="background: {color}"
                    onclick={() => {
                      markup.setDrawColor(color);
                    }}
                    aria-label={t("menus.markup.colorSwatch", {
                      index: i + 1,
                    })}
                  ></button>
                {/each}
              </div>
              <div class="markup-color-card">
                {#each markup.customColors as color, i}
                  <label
                    class="markup-color-swatch"
                    class:markup-color-swatch-empty={!color}
                    class:active={markup.drawColor === color && color !== ""}
                    style={color ? `background: ${color}` : ""}
                    aria-label={t("menus.markup.customColor", {
                      index: i + 1,
                    })}
                    oncontextmenu={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      markup.setCustomColor(i, "");
                    }}
                  >
                    <input
                      type="color"
                      value={color || "#000000"}
                      oninput={(e) => {
                        markup.setCustomColor(
                          i,
                          (e.target as HTMLInputElement).value,
                        );
                      }}
                      class="markup-color-native-input"
                    />
                  </label>
                {/each}
              </div>
            </div>
          {/if}

          {#if activeDrawTool === "thickness"}
            <div
              class="markup-slider-panel"
              in:fly={{ y: -10, duration: 150, opacity: 0.05 }}
              out:fly={{ y: -10, duration: 100, opacity: 0.05 }}
            >
              <RangeSlider
                min={1}
                max={20}
                step={1}
                value={localThickness}
                ariaLabel={t("menus.markup.thickness")}
                showTooltip
                formatValue={(v) => `${v}px`}
                presets={thicknessMarkers.map((value) => ({
                  value,
                  ariaLabel: t("menus.markup.setThickness", { value }),
                }))}
                oninput={handleDrawThickness}
              />
            </div>
          {/if}

          {#if activeDrawTool === "opacity"}
            <div
              class="markup-slider-panel"
              in:fly={{ y: -10, duration: 150, opacity: 0.05 }}
              out:fly={{ y: -10, duration: 100, opacity: 0.05 }}
            >
              <RangeSlider
                min={0}
                max={1}
                step={0.01}
                value={localOpacity}
                ariaLabel={t("menus.markup.opacity")}
                showTooltip
                formatValue={formatPercent}
                presets={opacityMarkers.map((value) => ({
                  value,
                  ariaLabel: t("menus.markup.setOpacity", {
                    value: Math.round(value * 100),
                  }),
                }))}
                oninput={handleDrawOpacity}
              />
            </div>
          {/if}
        {/if}

        {#if textRowOpen}
          <div class="edit-menu-separator"></div>
          <div
            class="edit-menu-row"
            in:fly={{ y: -10, duration: 150, opacity: 0.05 }}
            out:fly={{ y: -10, duration: 100, opacity: 0.05 }}
          >
            <button
              class="edit-menu-btn blue sub"
              class:active={activeTextTool === "color"}
              onclick={() => toggleTextSubTool("color")}
            >
              <svg
                width="11"
                height="11"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
                stroke-linejoin="round"
              >
                <path
                  d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10c1.66 0 3-1.34 3-3 0-.55-.15-1.07-.44-1.51-.29-.44-.46-.96-.46-1.49 0-1.1.9-2 2-2H18.5c2.49 0 4.5-2.01 4.5-4.5C23 6.08 18.08 2 12 2z"
                />
                <circle
                  cx="7.5"
                  cy="10"
                  r="1.5"
                  fill="currentColor"
                  stroke="none"
                />
                <circle
                  cx="16.5"
                  cy="8"
                  r="1.5"
                  fill="currentColor"
                  stroke="none"
                />
              </svg>
              <span>{t("menus.markup.color")}</span>
            </button>
            <button
              class="edit-menu-btn blue sub"
              class:active={activeTextTool === "font"}
              onclick={() => toggleTextSubTool("font")}
            >
              <svg
                width="11"
                height="11"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
                stroke-linejoin="round"
              >
                <polyline points="4 7 4 4 20 4 20 7" />
                <line x1="9" y1="20" x2="15" y2="20" />
                <line x1="12" y1="4" x2="12" y2="20" />
                <path d="M2 7h2" />
                <path d="M20 7h2" />
              </svg>
              <span>{t("menus.markup.font")}</span>
            </button>
            <button
              class="edit-menu-btn blue sub"
              class:active={activeTextTool === "style"}
              onclick={() => toggleTextSubTool("style")}
            >
              <svg
                width="11"
                height="11"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
                stroke-linejoin="round"
              >
                <path
                  d="M5 4v16M5 12h4a4 4 0 0 0 0-8H5M5 12h4a4 4 0 0 1 0 8H5"
                />
                <line x1="16" y1="6" x2="16" y2="18" />
                <line x1="14" y1="6" x2="18" y2="6" />
                <line x1="14" y1="18" x2="18" y2="18" />
              </svg>
              <span>{t("menus.markup.style")}</span>
            </button>
            <button
              class="edit-menu-btn blue sub"
              class:active={activeTextTool === "alignment"}
              onclick={() => toggleTextSubTool("alignment")}
            >
              <svg
                width="11"
                height="11"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
                stroke-linejoin="round"
              >
                <line x1="17" y1="10" x2="3" y2="10" />
                <line x1="21" y1="6" x2="3" y2="6" />
                <line x1="21" y1="14" x2="3" y2="14" />
                <line x1="17" y1="18" x2="3" y2="18" />
              </svg>
              <span>{t("menus.markup.alignment")}</span>
            </button>
          </div>

          {#if activeTextTool === "color"}
            <div
              class="text-color-row"
              in:fly={{ y: -10, duration: 150, opacity: 0.05 }}
              out:fly={{ y: -10, duration: 100, opacity: 0.05 }}
            >
              <div class="markup-color-card">
                {#each DRAW_COLORS as color, i}
                  <button
                    class="markup-color-swatch"
                    class:active={markup.textBgEnabled
                      ? markup.textBgColor === color
                      : markup.textColor === color}
                    style="background: {color}"
                    onclick={() =>
                      markup.textBgEnabled
                        ? markup.setTextBgColor(color)
                        : markup.setTextColor(color)}
                    aria-label={t("menus.markup.colorSwatch", {
                      index: i + 1,
                    })}
                  ></button>
                {/each}
              </div>
              <div class="markup-color-card">
                {#each markup.textCustomColors as color, i}
                  <label
                    class="markup-color-swatch"
                    class:markup-color-swatch-empty={!color}
                    class:active={(markup.textBgEnabled
                      ? markup.textBgColor
                      : markup.textColor) === color && color !== ""}
                    style={color ? `background: ${color}` : ""}
                    aria-label={t("menus.markup.customColor", {
                      index: i + 1,
                    })}
                    oncontextmenu={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      markup.setTextCustomColor(i, "");
                    }}
                  >
                    <input
                      type="color"
                      value={color || "#000000"}
                      oninput={(e) => {
                        const val = (e.target as HTMLInputElement).value;
                        markup.setTextCustomColor(i, val);
                        if (markup.textBgEnabled) markup.setTextBgColor(val);
                      }}
                      class="markup-color-native-input"
                    />
                  </label>
                {/each}
              </div>
              <button
                class="text-bg-color-btn"
                class:active={markup.textBgEnabled}
                onclick={() => markup.setTextBgEnabled(!markup.textBgEnabled)}
                data-tooltip={t("menus.markup.background")}
                aria-label={t("menus.markup.toggleTextBackground")}
              >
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
                  <rect x="3" y="3" width="18" height="18" rx="2" />
                  <line x1="7" y1="8" x2="17" y2="8" />
                  <line x1="7" y1="12" x2="14" y2="12" />
                  <line x1="7" y1="16" x2="11" y2="16" />
                </svg>
              </button>
            </div>
          {/if}

          {#if activeTextTool === "font"}
            <div
              class="text-font-row"
              in:fly={{ y: -10, duration: 150, opacity: 0.05 }}
              out:fly={{ y: -10, duration: 100, opacity: 0.05 }}
            >
              <span class="text-font-label">{t("menus.markup.fontLabel")}</span>
              <div class="text-font-anchor">
                <button
                  class="text-font-btn"
                  onclick={() => {
                    textFontDropdownOpen = !textFontDropdownOpen;
                  }}
                >
                  <span
                    style="font-family: '{markup.textFontFamily}', sans-serif"
                  >
                    {markup.textFontFamily}
                  </span>
                  <svg
                    width="8"
                    height="8"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="2.5"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                  >
                    <polyline points="6 9 12 15 18 9" />
                  </svg>
                </button>
                {#if textFontDropdownOpen}
                  <div
                    class="text-font-dropdown"
                    in:fly={{ y: -6, duration: 120, opacity: 0.08 }}
                    out:fly={{ y: -6, duration: 80, opacity: 0.08 }}
                  >
                    {#each TEXT_FONTS as font}
                      <button
                        class="text-font-item"
                        class:active={markup.textFontFamily === font}
                        onclick={() => {
                          markup.setTextFontFamily(font);
                          textFontDropdownOpen = false;
                        }}
                      >
                        <span style="font-family: '{font}', sans-serif"
                          >{font}</span
                        >
                      </button>
                    {/each}
                    <div class="text-font-separator"></div>
                    {#each TEXT_APP_FONTS as font}
                      <button
                        class="text-font-item"
                        class:active={markup.textFontFamily === font}
                        onclick={() => {
                          markup.setTextFontFamily(font);
                          textFontDropdownOpen = false;
                        }}
                      >
                        <span style="font-family: '{font}', sans-serif"
                          >{font}</span
                        >
                      </button>
                    {/each}
                  </div>
                {/if}
              </div>
              <div class="edit-menu-divider"></div>
              <span class="text-font-label">{t("menus.markup.sizeLabel")}</span>
              <button
                class="text-size-btn"
                onclick={() => markup.setTextFontSize(markup.textFontSize - 1)}
                aria-label={t("menus.markup.decreaseFontSize")}
              >
                <svg
                  width="7"
                  height="7"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2.5"
                  stroke-linecap="round"
                >
                  <line x1="5" y1="12" x2="19" y2="12" />
                </svg>
              </button>
              <input
                type="number"
                class="text-size-input"
                value={markup.textFontSize}
                min="6"
                max="72"
                oninput={(e) => {
                  const val = parseInt((e.target as HTMLInputElement).value);
                  if (!isNaN(val)) markup.setTextFontSize(val);
                }}
              />
              <button
                class="text-size-btn"
                onclick={() => markup.setTextFontSize(markup.textFontSize + 1)}
                aria-label={t("menus.markup.increaseFontSize")}
              >
                <svg
                  width="7"
                  height="7"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2.5"
                  stroke-linecap="round"
                >
                  <line x1="12" y1="5" x2="12" y2="19" />
                  <line x1="5" y1="12" x2="19" y2="12" />
                </svg>
              </button>
            </div>
          {/if}

          {#if activeTextTool === "style"}
            <div
              class="edit-menu-row"
              in:fly={{ y: -10, duration: 150, opacity: 0.05 }}
              out:fly={{ y: -10, duration: 100, opacity: 0.05 }}
            >
              <button
                class="edit-menu-btn blue sub text-style-btn"
                class:active={markup.textBold}
                onclick={() => markup.setTextBold(!markup.textBold)}
                data-tooltip={t("menus.markup.bold")}
                aria-label={t("menus.markup.bold")}
              >
                <span style="font-weight: 700">B</span>
              </button>
              <button
                class="edit-menu-btn blue sub text-style-btn"
                class:active={markup.textItalic}
                onclick={() => markup.setTextItalic(!markup.textItalic)}
                data-tooltip={t("menus.markup.italic")}
                aria-label={t("menus.markup.italic")}
              >
                <span style="font-style: italic">I</span>
              </button>
              <button
                class="edit-menu-btn blue sub text-style-btn"
                class:active={markup.textUnderline}
                onclick={() => markup.setTextUnderline(!markup.textUnderline)}
                data-tooltip={t("menus.markup.underline")}
                aria-label={t("menus.markup.underline")}
              >
                <span style="text-decoration: underline">U</span>
              </button>
              <button
                class="edit-menu-btn blue sub text-style-btn"
                class:active={markup.textStrikethrough}
                onclick={() =>
                  markup.setTextStrikethrough(!markup.textStrikethrough)}
                data-tooltip={t("menus.markup.strikethrough")}
                aria-label={t("menus.markup.strikethrough")}
              >
                <span style="text-decoration: line-through">S</span>
              </button>
            </div>
          {/if}

          {#if activeTextTool === "alignment"}
            <div
              class="edit-menu-row"
              in:fly={{ y: -10, duration: 150, opacity: 0.05 }}
              out:fly={{ y: -10, duration: 100, opacity: 0.05 }}
            >
              <button
                class="edit-menu-btn blue sub"
                class:active={markup.textAlign === "left"}
                onclick={() => markup.setTextAlign("left")}
                data-tooltip={t("menus.markup.left")}
                aria-label={t("menus.markup.alignLeft")}
              >
                <svg
                  width="11"
                  height="11"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2"
                  stroke-linecap="round"
                >
                  <line x1="3" y1="6" x2="21" y2="6" />
                  <line x1="3" y1="12" x2="15" y2="12" />
                  <line x1="3" y1="18" x2="18" y2="18" />
                </svg>
              </button>
              <button
                class="edit-menu-btn blue sub"
                class:active={markup.textAlign === "center"}
                onclick={() => markup.setTextAlign("center")}
                data-tooltip={t("menus.markup.center")}
                aria-label={t("menus.markup.alignCenter")}
              >
                <svg
                  width="11"
                  height="11"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2"
                  stroke-linecap="round"
                >
                  <line x1="3" y1="6" x2="21" y2="6" />
                  <line x1="6" y1="12" x2="18" y2="12" />
                  <line x1="4" y1="18" x2="20" y2="18" />
                </svg>
              </button>
              <button
                class="edit-menu-btn blue sub"
                class:active={markup.textAlign === "right"}
                onclick={() => markup.setTextAlign("right")}
                data-tooltip={t("menus.markup.right")}
                aria-label={t("menus.markup.alignRight")}
              >
                <svg
                  width="11"
                  height="11"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2"
                  stroke-linecap="round"
                >
                  <line x1="3" y1="6" x2="21" y2="6" />
                  <line x1="9" y1="12" x2="21" y2="12" />
                  <line x1="6" y1="18" x2="21" y2="18" />
                </svg>
              </button>
              <button
                class="edit-menu-btn blue sub"
                class:active={markup.textAlign === "justify"}
                onclick={() => markup.setTextAlign("justify")}
                data-tooltip={t("menus.markup.justify")}
                aria-label={t("menus.markup.justify")}
              >
                <svg
                  width="11"
                  height="11"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2"
                  stroke-linecap="round"
                >
                  <line x1="3" y1="6" x2="21" y2="6" />
                  <line x1="3" y1="12" x2="21" y2="12" />
                  <line x1="3" y1="18" x2="21" y2="18" />
                </svg>
              </button>
            </div>
          {/if}
        {/if}
      </div>
    </div>

    <div
      class="edit-actions-bar edit-actions-right"
      class:has-edits={hasEdits}
      in:fly={{ x: -60, duration: 180, opacity: 0.08 }}
      out:fly={{ y: -26, duration: 190, opacity: 0.08 }}
    >
      <button
        class="edit-action-btn yellow tooltip-ctrl"
        disabled={!hasEdits || redactActive}
        onclick={onExport}
        data-tooltip={t("menus.common.export")}
        aria-label={t("menus.common.export")}
      >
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
          <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
          <polyline points="17,8 12,3 7,8" />
          <line x1="12" y1="3" x2="12" y2="15" />
        </svg>
        <span class="edit-action-label">{t("menus.common.export")}</span>
      </button>
      <button
        class="edit-action-btn green tooltip-ctrl"
        disabled={!hasEdits}
        onclick={() => (redactActive ? onRequestRedactionApply?.() : onApply())}
        data-tooltip={t("menus.common.apply")}
        aria-label={t("menus.common.apply")}
      >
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
          <path d="M20 6L9 17l-5-5" />
        </svg>
        <span class="edit-action-label">{t("menus.common.apply")}</span>
      </button>
    </div>
  </div>
{/if}
