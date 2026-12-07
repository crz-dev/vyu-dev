import {
  loadQuickHideCatPosition,
  loadQuickHideImage,
  loadQuickHideMode,
  saveQuickHideCatPosition,
  saveQuickHideImage,
  saveQuickHideMode,
  type QuickHideMode,
} from "$lib/services/storage";

export type { QuickHideMode };

function createPanic() {
  let active = $state(false);
  let mode = $state<QuickHideMode>(
    typeof localStorage !== "undefined" ? loadQuickHideMode() : "blackout",
  );
  let customImage = $state(
    typeof localStorage !== "undefined" ? loadQuickHideImage() : "",
  );
  const initialCatPosition =
    typeof localStorage !== "undefined"
      ? loadQuickHideCatPosition()
      : { x: 50, y: 42 };
  let catX = $state(initialCatPosition.x);
  let catY = $state(initialCatPosition.y);

  function activate() {
    active = true;
  }

  function deactivate() {
    active = false;
  }

  function setMode(next: QuickHideMode) {
    mode = next;
    saveQuickHideMode(next);
  }

  function setCustomImage(path: string) {
    customImage = path;
    saveQuickHideImage(path);
  }

  function clearCustomImage() {
    setCustomImage("");
    if (mode === "custom") setMode("blackout");
  }

  function setCatPosition(x: number, y: number) {
    catX = Math.max(0, Math.min(100, x));
    catY = Math.max(0, Math.min(100, y));
    saveQuickHideCatPosition({ x: catX, y: catY });
  }

  return {
    get active() {
      return active;
    },
    get mode() {
      return mode;
    },
    get customImage() {
      return customImage;
    },
    get catX() {
      return catX;
    },
    get catY() {
      return catY;
    },
    activate,
    deactivate,
    setMode,
    setCustomImage,
    clearCustomImage,
    setCatPosition,
  };
}

export const panic = createPanic();
