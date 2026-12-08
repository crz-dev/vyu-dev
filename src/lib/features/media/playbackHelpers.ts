import { isAudio } from "$lib/shared/mediaKind";
import type { MediaState } from "./media.svelte";

export function createOnMediaEnded(deps: {
  slideshow: { active: boolean };
  loopModeStore: { loopMode: string };
  setPlaying: (v: boolean) => void;
  playNextQueued: () => Promise<boolean>;
  navigate: (dir: number) => void;
  getFileList: () => string[];
  getCurrentIndex: () => number;
  setCurrentIndex: (index: number) => void;
  media: {
    navigate: (
      dir: number,
      list: string[],
      idx: number,
      setState: (data: Partial<MediaState>) => void,
    ) => Promise<number | null>;
  };
  setMediaState: (data: Partial<MediaState>) => void;
}) {
  return async function onMediaEnded() {
    if (deps.slideshow.active) return;
    if (await deps.playNextQueued()) return;
    const mode = deps.loopModeStore.loopMode;
    if (mode === "stop") {
      deps.setPlaying(false);
    } else if (mode === "next") {
      deps.navigate(1);
    } else if (mode === "shuffle") {
      const list = deps.getFileList();
      if (list.length > 1) {
        const idx = Math.floor(Math.random() * list.length);
        const currentIndex = deps.getCurrentIndex();
        const nextIndex = await deps.media.navigate(
          idx - currentIndex,
          list,
          currentIndex,
          deps.setMediaState,
        );
        if (nextIndex !== null) deps.setCurrentIndex(nextIndex);
      }
    } else if (mode === "shuffle-songs") {
      const list = deps.getFileList();
      const audioFiles = list.filter((f) => isAudio(f));
      if (audioFiles.length > 1) {
        const idx = Math.floor(Math.random() * audioFiles.length);
        const currentIndex = deps.getCurrentIndex();
        const chosen = audioFiles[idx];
        const listIdx = list.indexOf(chosen);
        if (listIdx !== -1) {
          const nextIndex = await deps.media.navigate(
            listIdx - currentIndex,
            list,
            currentIndex,
            deps.setMediaState,
          );
          if (nextIndex !== null) deps.setCurrentIndex(nextIndex);
        }
      }
    }
  };
}

export function createFrameStep(deps: {
  getVideoEl: () => HTMLVideoElement | null;
  getFrameRate: () => string | null;
}) {
  function frameDuration(): number {
    const raw = deps.getFrameRate();
    if (!raw) return 1 / 30;
    const [numerator, denominator] = raw.split("/").map(Number);
    const fps =
      Number.isFinite(denominator) && denominator > 0
        ? numerator / denominator
        : numerator;
    return Number.isFinite(fps) && fps > 0 ? 1 / fps : 1 / 30;
  }

  return function frameStep(direction: -1 | 1) {
    const videoEl = deps.getVideoEl();
    if (!videoEl) return;
    const step = frameDuration();
    videoEl.currentTime = Math.max(
      0,
      Math.min(videoEl.currentTime + direction * step, videoEl.duration),
    );
  };
}
