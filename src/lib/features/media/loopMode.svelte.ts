import { loadLoopMode, saveLoopMode } from "$lib/services/storage";
import { LOOP_MODES, type LoopMode } from "$lib/shared/constants";

/** Native looping is only safe when no queue item or slideshow can advance. */
export function shouldLoopNatively(
  mode: LoopMode,
  queueLength: number,
  slideshowActive: boolean,
): boolean {
  return mode === "loop" && queueLength === 0 && !slideshowActive;
}

function createLoopModeStore() {
  let loopMode = $state<LoopMode>(loadLoopMode());

  function applyToMedia(
    mode: LoopMode,
    videoEl: HTMLVideoElement | null,
    audioEl: HTMLAudioElement | null,
  ) {
    if (videoEl) videoEl.loop = mode === "loop";
    if (audioEl) audioEl.loop = mode === "loop";
  }

  function setMode(mode: LoopMode) {
    loopMode = mode;
    saveLoopMode(loopMode);
  }

  function setLoopMode(
    mode: LoopMode,
    getVideoEl: () => HTMLVideoElement | null,
    getAudioEl: () => HTMLAudioElement | null,
  ) {
    setMode(mode);
    applyToMedia(loopMode, getVideoEl(), getAudioEl());
  }

  function cycleLoopMode(
    getVideoEl: () => HTMLVideoElement | null,
    getAudioEl: () => HTMLAudioElement | null,
  ) {
    const idx = LOOP_MODES.indexOf(loopMode);
    const next = LOOP_MODES[(idx + 1) % LOOP_MODES.length];
    setLoopMode(next, getVideoEl, getAudioEl);
  }

  return {
    get loopMode() {
      return loopMode;
    },
    setMode,
    setLoopMode,
    cycleLoopMode,
  };
}

export type LoopModeStoreType = typeof loopModeStore;
export const loopModeStore = createLoopModeStore();
