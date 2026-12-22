import { markerStore } from "$lib/features/markers/markers.svelte";
import { systemPrefs } from "$lib/features/system/systemPrefs.svelte";

export interface PlaybackPollerDeps {
  getIsVideo: () => boolean;
  getIsAudio: () => boolean;
  getVideoEl: () => HTMLVideoElement | null;
  getAudioEl: () => HTMLAudioElement | null;
  getIsScrubbing: () => boolean;
  setRawCurrentSecs: (v: number) => void;
  setProgress: (v: number) => void;
  setPlaying: (v: boolean) => void;
}

export function createPlaybackPoller(deps: PlaybackPollerDeps) {
  return () => {
    const mediaEl = deps.getIsVideo()
      ? deps.getVideoEl()
      : deps.getIsAudio()
        ? deps.getAudioEl()
        : null;
    if (!mediaEl) return;

    let rafId = 0;
    let wasScrubbing = false;
    let lastUpdate = 0;
    let lastRawTick = -1;

    function poll(now: number) {
      const el = mediaEl;
      if (!el) return;

      // 30 Hz progress updates (15 Hz on battery saver) look visually identical
      // while cutting reactive prop-rebuilding CPU load by 2x-4.8x.
      const interval = systemPrefs.batterySaverActive ? 1000 / 15 : 1000 / 30;
      if (now - lastUpdate >= interval) {
        lastUpdate = now;
        try {
          const isScrubbing = deps.getIsScrubbing();
          if (!isScrubbing) {
            const t = el.currentTime;
            const d = el.duration || 0;
            // Time labels render whole seconds; refreshing the raw time at
            // 10 Hz keeps them identical while sparing the reactive graph.
            const rawTick = Math.floor(t * 10);
            if (rawTick !== lastRawTick) {
              lastRawTick = rawTick;
              deps.setRawCurrentSecs(t);
            }
            deps.setProgress(d > 0 ? (t / d) * 100 : 0);

            // Skip AB loop for one frame after scrubbing ends to avoid
            // racing with the final seek dispatched on mouseUp
            const ab = markerStore.abLoopRegion;
            if (ab && !wasScrubbing && t >= ab.end) {
              el.currentTime = ab.start;
            }
          }
          wasScrubbing = isScrubbing;
        } catch {
          // Decoder may be in a bad state — keep polling to maintain RAF chain
        }
      }

      rafId = requestAnimationFrame(poll);
    }

    function onPlay() {
      deps.setPlaying(true);
      if (rafId) return;
      rafId = requestAnimationFrame(poll);
    }

    function onPause() {
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
      deps.setPlaying(false);
    }

    mediaEl.addEventListener("play", onPlay);
    mediaEl.addEventListener("pause", onPause);

    // If already playing (e.g. autoplay), start RAF loop immediately
    if (!mediaEl.paused && !rafId) {
      rafId = requestAnimationFrame(poll);
    }

    return () => {
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
      mediaEl.removeEventListener("play", onPlay);
      mediaEl.removeEventListener("pause", onPause);
    };
  };
}
