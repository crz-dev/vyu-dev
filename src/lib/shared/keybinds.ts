import { keybindStore } from "$lib/features/keybinds/keybindStore.svelte";
import type { KeybindContext } from "$lib/features/keybinds/keybindTypes";
import { isTypingTarget } from "$lib/features/keybinds/keybindUtils";

export interface KeybindActions {
  getContext: () => Exclude<KeybindContext, "global">;
  areDialogsOpen: () => boolean;
  closeDialogs: () => void;
  isFullscreen: () => boolean;
  exitFullscreen: () => void;
  isPip: () => boolean;
  exitPip: () => void;
  actions: Record<string, () => void>;
  holdActions?: Record<string, { start: () => void; end: () => void }>;
}

const SCROLL_KEYS = new Set([
  " ",
  "ArrowUp",
  "ArrowDown",
  "ArrowLeft",
  "ArrowRight",
]);

export function createKeybindHandler(deps: KeybindActions) {
  let heldActionId: string | null = null;

  function releaseHolds() {
    if (!heldActionId) return;
    deps.holdActions?.[heldActionId]?.end();
    heldActionId = null;
  }

  function handleKeydown(e: KeyboardEvent) {
    if (keybindStore.isRecording) return;
    if (e.defaultPrevented) return;

    // The emergency reset must work even when a dialog is open or a huge
    // interface scale makes the normal controls hard to reach.
    if (keybindStore.matches("reset-accessibility", e)) {
      e.preventDefault();
      if (!e.repeat) deps.actions["reset-accessibility"]?.();
      return;
    }

    if (keybindStore.cheatSheetOpen) {
      if (e.key === "Escape") {
        e.preventDefault();
        keybindStore.closeCheatSheet();
      } else if (keybindStore.matches("show-shortcuts", e)) {
        e.preventDefault();
        if (!e.repeat) keybindStore.toggleCheatSheet();
      }
      return;
    }

    // Escape closes a dialog even when focus is inside a text field or a
    // checkbox, so handle it before the typing guard.
    if (deps.areDialogsOpen() && e.key === "Escape") {
      e.preventDefault();
      deps.closeDialogs();
      return;
    }

    if (isTypingTarget(e.target)) return;

    // Keep the sheet reachable while dialogs or the library are open.
    if (keybindStore.matches("show-shortcuts", e)) {
      e.preventDefault();
      if (!e.repeat) keybindStore.toggleCheatSheet(deps.getContext());
      return;
    }

    if (deps.areDialogsOpen()) {
      if (keybindStore.matches("toggle-library", e)) {
        e.preventDefault();
        if (!e.repeat) deps.actions["toggle-library"]?.();
      }
      return;
    }

    const context = deps.getContext();
    // PDFs share the viewer actions (file skipping, fullscreen, file
    // operations). PDF page and find keys are handled by the PDF view.
    const contexts: KeybindContext[] =
      context === "library" ? ["global"] : ["global", "viewer"];
    const action = keybindStore.actionForEvent(e, contexts);

    if (action) {
      if (e.repeat && !action.allowRepeat) {
        e.preventDefault();
        return;
      }
      e.preventDefault();
      if (action.behavior === "hold") {
        const hold = deps.holdActions?.[action.id];
        if (hold) {
          releaseHolds();
          hold.start();
          heldActionId = action.id;
        }
        return;
      }
      deps.actions[action.id]?.();
      return;
    }

    if (e.key === "Escape" && deps.isFullscreen()) {
      e.preventDefault();
      deps.exitFullscreen();
      return;
    }

    if (e.key === "Escape" && deps.isPip()) {
      e.preventDefault();
      deps.exitPip();
      return;
    }

    if (context === "viewer" && SCROLL_KEYS.has(e.key)) {
      e.preventDefault();
    }
  }

  function handleKeyup(_e: KeyboardEvent) {
    // Hold actions end on any key release. This also covers releasing a
    // modifier before the primary key, which would otherwise leave compare
    // stuck on.
    releaseHolds();
  }

  return { handleKeydown, handleKeyup, releaseHolds };
}
