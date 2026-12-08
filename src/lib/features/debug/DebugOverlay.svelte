<script lang="ts">
  import { debugPrefs } from "$lib/features/debug/debugPrefs.svelte";
  import { menuStore } from "$lib/features/menus/menuVisibility.svelte";
  import { locale } from "$lib/features/i18n/locale.svelte";
  import { library } from "$lib/features/library/library.svelte";

  const t = locale.t;

  let {
    fileName,
    filePath,
    isVideo,
    isAudio,
    isPdf,
    playing,
    getMediaEl,
    fileDimensions,
    zoomLevel,
    playbackSpeed,
    durationDisplay,
  }: {
    fileName: string;
    filePath: string;
    isVideo: boolean;
    isAudio: boolean;
    isPdf: boolean;
    playing: boolean;
    getMediaEl: () => HTMLMediaElement | null;
    fileDimensions: string;
    zoomLevel: number;
    playbackSpeed: number;
    durationDisplay: string;
  } = $props();

  const visible = $derived(debugPrefs.overlayOpen && !menuStore.isAnyOpen);

  let fps = $state(0);
  let frameMs = $state(0);
  let heapUsed = $state(0);
  let heapLimit = $state(0);
  let mediaTime = $state(0);
  let mediaDuration = $state(0);
  let readyState = $state(0);
  let buffered = $state(0);
  let paused = $state(true);
  let viewportWidth = $state(0);
  let viewportHeight = $state(0);

  let raf = 0;
  let frames = 0;
  let lastFrame = 0;
  let lastSample = 0;
  let lastMediaSample = 0;

  function shortPath(path: string): string {
    if (!path) return t("settings.debug.overlay.noFile");
    const parts = path.replace(/\//g, "\\").split("\\").filter(Boolean);
    return parts.slice(-2).join("\\");
  }

  function formatSeconds(value: number): string {
    if (!Number.isFinite(value) || value <= 0) return "0:00";
    const mins = Math.floor(value / 60);
    const secs = Math.floor(value % 60);
    return `${mins}:${secs.toString().padStart(2, "0")}`;
  }

  function tick(now: number) {
    if (!lastFrame) {
      lastFrame = now;
      lastSample = now;
      lastMediaSample = now;
    }
    frames++;
    if (now - lastSample >= 500) {
      fps = Math.round((frames * 1000) / (now - lastSample));
      frameMs = (now - lastSample) / Math.max(frames, 1);
      frames = 0;
      lastSample = now;
      const memory = (
        performance as Performance & {
          memory?: { usedJSHeapSize: number; jsHeapSizeLimit: number };
        }
      ).memory;
      heapUsed = memory?.usedJSHeapSize ?? 0;
      heapLimit = memory?.jsHeapSizeLimit ?? 0;
    }
    if (now - lastMediaSample >= 250) {
      viewportWidth = window.innerWidth;
      viewportHeight = window.innerHeight;
      const el = getMediaEl();
      if (el) {
        mediaTime = el.currentTime;
        mediaDuration = el.duration;
        readyState = el.readyState;
        paused = el.paused;
        buffered =
          el.buffered.length > 0 ? el.buffered.end(el.buffered.length - 1) : 0;
      } else {
        mediaTime = 0;
        mediaDuration = 0;
        readyState = 0;
        paused = true;
        buffered = 0;
      }
      lastMediaSample = now;
    }
    lastFrame = now;
    raf = requestAnimationFrame(tick);
  }

  $effect(() => {
    if (!visible) return;

    frames = 0;
    lastFrame = 0;
    lastSample = 0;
    lastMediaSample = 0;
    raf = requestAnimationFrame(tick);

    return () => cancelAnimationFrame(raf);
  });
</script>

{#if visible}
  <div
    class="debug-overlay"
    role="status"
    aria-label={t("settings.debug.overlay.aria")}
  >
    <div class="debug-overlay-header">
      <span>{t("settings.debug.header")}</span>
      <button
        class="debug-overlay-close"
        onclick={() => debugPrefs.setOverlayOpen(false)}
        aria-label={t("settings.debug.overlay.close")}>×</button
      >
    </div>
    <div class="debug-overlay-grid">
      <span>FPS</span><strong>{fps}</strong>
      <span>{t("settings.debug.overlay.frame")}</span><strong
        >{frameMs.toFixed(1)} ms</strong
      >
      <span>{t("settings.debug.overlay.heap")}</span>
      <strong
        >{heapUsed
          ? `${(heapUsed / 1024 / 1024).toFixed(1)} MB`
          : t("settings.debug.status.unavailable")}</strong
      >
      <span>{t("settings.debug.overlay.heapLimit")}</span>
      <strong
        >{heapLimit
          ? `${(heapLimit / 1024 / 1024).toFixed(0)} MB`
          : t("settings.debug.status.dash")}</strong
      >
      <span>{t("settings.debug.overlay.file")}</span><strong
        title={library.privacyMode &&
        (library.privacyHidePaths || library.privacyHideNames)
          ? library.displayPath(filePath)
          : filePath}
        >{library.privacyMode &&
        (library.privacyHidePaths || library.privacyHideNames)
          ? library.displayPath(filePath)
          : shortPath(filePath)}</strong
      >
      <span>{t("settings.debug.overlay.type")}</span>
      <strong
        >{isVideo
          ? t("settings.debug.type.video")
          : isAudio
            ? t("settings.debug.type.audio")
            : isPdf
              ? t("settings.debug.type.pdf")
              : filePath
                ? t("settings.debug.type.image")
                : t("settings.debug.type.none")}</strong
      >
      <span>{t("settings.debug.overlay.dimensions")}</span><strong
        >{fileDimensions || t("settings.debug.status.dash")}</strong
      >
      <span>{t("settings.debug.overlay.zoom")}</span><strong
        >{zoomLevel}%</strong
      >
      <span>{t("settings.debug.overlay.speed")}</span><strong
        >{playbackSpeed.toFixed(2)}x</strong
      >
      <span>{t("settings.debug.overlay.state")}</span><strong
        >{paused
          ? t("settings.debug.state.paused")
          : playing
            ? t("settings.debug.state.playing")
            : t("settings.debug.status.dash")}</strong
      >
      <span>{t("settings.debug.overlay.time")}</span>
      <strong
        >{formatSeconds(mediaTime)} / {durationDisplay ||
          t("settings.debug.status.dash")}</strong
      >
      <span>{t("settings.debug.overlay.ready")}</span><strong
        >{readyState}</strong
      >
      <span>{t("settings.debug.overlay.buffered")}</span><strong
        >{formatSeconds(buffered)}</strong
      >
      <span>{t("settings.debug.overlay.viewport")}</span>
      <strong>{viewportWidth} × {viewportHeight}</strong>
      <span>{t("settings.debug.overlay.name")}</span><strong
        title={library.displayFileName(fileName)}
        >{library.displayFileName(fileName)}</strong
      >
    </div>
  </div>
{/if}
