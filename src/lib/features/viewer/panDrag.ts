import { getCurrentWindow } from "@tauri-apps/api/window";
import { viewer } from "./viewer.svelte";
import { accessibility } from "$lib/features/menus/accessibility.svelte";

export interface PanDragDeps {
  getIsVideo: () => boolean;
  getPipActive: () => boolean;
  exitPip: () => void;
  toggleFullscreen: () => void;
  togglePlay: () => void;
}

export function createPanDrag(deps: PanDragDeps) {
  let dragStart = { x: 0, y: 0, tx: 0, ty: 0 };
  let lastLeftClickTime = 0;
  let pendingPlay: ReturnType<typeof setTimeout> | undefined;

  function cancelPendingPlay() {
    clearTimeout(pendingPlay);
    pendingPlay = undefined;
  }

  function startPan(e: MouseEvent) {
    if (e.button !== 0) return;
    if (
      (e.target as HTMLElement).closest(
        "button, .video-controls, .fs-controls, .fs-topbar, .fs-nav-left, .fs-nav-right, .fs-file-count-pill, .context-menu, .delete-overlay, .pip-progress, .pip-audio-progress, .pip-bar, .pip-volume, .ocr-text-layer",
      )
    )
      return;
    e.preventDefault();
    let hasMoved = false;
    let nativeDragStarted = false;
    viewer.setDragging(true);
    dragStart = {
      x: e.clientX,
      y: e.clientY,
      tx: viewer.state.translateX,
      ty: viewer.state.translateY,
    };
    function onMove(ev: MouseEvent) {
      const dx = ev.clientX - dragStart.x;
      const dy = ev.clientY - dragStart.y;
      if (!hasMoved && Math.sqrt(dx * dx + dy * dy) < 8) return;
      hasMoved = true;
      if (viewer.state.isFullscreen) {
        if (!nativeDragStarted) {
          nativeDragStarted = true;
          void getCurrentWindow().startDragging();
        }
        return;
      }
      if (deps.getPipActive()) {
        if (viewer.state.zoomLevel > viewer.state.baseZoomLevel) {
          const sensitivity = accessibility.reducePanSensitivity ? 0.5 : 1;
          viewer.setTranslation(
            dragStart.tx + dx * sensitivity,
            dragStart.ty + dy * sensitivity,
          );
        } else if (!nativeDragStarted) {
          nativeDragStarted = true;
          void getCurrentWindow().startDragging();
        }
        return;
      }
      if (viewer.state.zoomLevel > viewer.state.baseZoomLevel) {
        const sensitivity = accessibility.reducePanSensitivity ? 0.5 : 1;
        viewer.setTranslation(
          dragStart.tx + dx * sensitivity,
          dragStart.ty + dy * sensitivity,
        );
      }
    }
    function onUp() {
      viewer.setDragging(false);
      if (!hasMoved) {
        const now = Date.now();
        const timeSinceLast = now - lastLeftClickTime;
        lastLeftClickTime = now;

        if (deps.getIsVideo()) {
          if (timeSinceLast < 300) {
            clearTimeout(pendingPlay);
            if (deps.getPipActive()) {
              deps.exitPip();
            } else {
              deps.toggleFullscreen();
            }
            lastLeftClickTime = 0;
          } else {
            pendingPlay = setTimeout(deps.togglePlay, 150);
          }
        } else {
          if (timeSinceLast < 300) {
            if (deps.getPipActive()) {
              deps.exitPip();
            } else {
              deps.toggleFullscreen();
            }
            lastLeftClickTime = 0;
          }
        }
      }
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    }
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  }

  async function startDrag(e: MouseEvent) {
    if (e.button !== 0) return;
    if ((e.target as HTMLElement).closest("button, .filename, .filename-input"))
      return;
    document.activeElement && (document.activeElement as HTMLElement).blur();
    await getCurrentWindow().startDragging();
  }

  return { startPan, startDrag, cancelPendingPlay };
}
