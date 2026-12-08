import { getCurrentWindow } from "@tauri-apps/api/window";

function createWindowState() {
  let maximized = $state(false);
  let started = false;

  async function refresh() {
    maximized = await getCurrentWindow()
      .isMaximized()
      .catch(() => false);
  }

  function start() {
    if (started) return;
    if (typeof window === "undefined" || !("__TAURI_INTERNALS__" in window)) {
      return;
    }
    started = true;
    void refresh();
    void getCurrentWindow().onResized(() => void refresh());
  }

  return {
    get maximized() {
      return maximized;
    },
    start,
  };
}

export const windowState = createWindowState();
