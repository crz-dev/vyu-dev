<script lang="ts">
  import type {
    VideoMarker,
    ClipBoundary,
    ClipPair,
    CutMarkers,
    MediaChapter,
  } from "$lib/shared/types";
  import { locale } from "$lib/features/i18n/locale.svelte";
  import { appearance } from "$lib/features/theme/appearance.svelte";
  import {
    getWaveformPeaks,
    setWaveformPeaks,
    WAVEFORM_PEAK_COUNT,
  } from "$lib/features/media/waveformPeaks";
  import { prepareDisplayPath } from "$lib/features/media/api";

  const t = locale.t;

  let {
    filePath,
    progress,
    isScrubbing,
    editorOpen = false,
    timestamps = [],
    durationSecs = 0,
    loopStart = null,
    loopEnd = null,
    cutMarkers = { start: null, end: null },
    clipBoundaries = [],
    resumePoint = null,
    onScrubStart,
    clipPairs = [],
    chapters = [],
    abLoopRegion = null,
    clipMarkerJustDragged = false,
    timestampDragJustEnded = false,
    loopMarkerJustDragged = false,
    getTimestampPct,
    startClipMarkerDrag,
    removeClipBoundary,
    showClipBoundaryTooltip,
    hideTsTooltip,
    seekToTimestamp,
    openSegmentEditor,
    startTimestampDrag,
    removeTimestamp,
    showTimestampTooltip,
    openTimestampEditor,
    showResumeTooltip,
    hideResumeTooltip,
    seekToResumePoint,
    removeResumePoint,
    clearABLoop,
    formatTime,
    startLoopMarkerDrag,
    showLoopMarkerTooltip,
    startCutMarkerDrag,
    cutMarkerJustDragged = false,
    showCutMarkerTooltip,
    removeCutMarker,
  }: {
    filePath: string;
    progress: number;
    isScrubbing: boolean;
    editorOpen?: boolean;
    timestamps?: VideoMarker[];
    durationSecs?: number;
    loopStart?: number | null;
    loopEnd?: number | null;
    cutMarkers?: CutMarkers;
    clipBoundaries?: ClipBoundary[];
    resumePoint?: number | null;
    onScrubStart: (e: MouseEvent) => void;
    clipPairs?: ClipPair[];
    chapters?: MediaChapter[];
    abLoopRegion?: { start: number; end: number } | null;
    clipMarkerJustDragged?: boolean;
    timestampDragJustEnded?: boolean;
    loopMarkerJustDragged?: boolean;
    getTimestampPct?: (time: number) => number;
    startClipMarkerDrag?: (e: MouseEvent, id: string) => void;
    removeClipBoundary?: (id: string) => void;
    showClipBoundaryTooltip?: (e: MouseEvent, marker: ClipBoundary) => void;
    hideTsTooltip?: () => void;
    seekToTimestamp?: (time: number) => void;
    openSegmentEditor?: (e: MouseEvent, id: string) => void;
    startTimestampDrag?: (e: MouseEvent, id: string) => void;
    removeTimestamp?: (id: string) => void;
    showTimestampTooltip?: (e: MouseEvent, ts: VideoMarker) => void;
    openTimestampEditor?: (e: MouseEvent, id: string) => void;
    showResumeTooltip?: (e: MouseEvent) => void;
    hideResumeTooltip?: () => void;
    seekToResumePoint?: () => void;
    removeResumePoint?: () => void;
    clearABLoop?: () => void;
    formatTime?: (time: number) => string;
    startLoopMarkerDrag?: (e: MouseEvent, which: "start" | "end") => void;
    showLoopMarkerTooltip?: (e: MouseEvent, which: "start" | "end") => void;
    startCutMarkerDrag?: (e: MouseEvent, which: "start" | "end") => void;
    cutMarkerJustDragged?: boolean;
    showCutMarkerTooltip?: (e: MouseEvent, which: "start" | "end") => void;
    removeCutMarker?: (which: "start" | "end") => void;
  } = $props();

  const NUM_PEAKS = WAVEFORM_PEAK_COUNT;

  let canvasEl = $state<HTMLCanvasElement | null>(null);
  let hoveredChapterIndex = $state(-1);
  let hoverPct = $state(0);
  let displayedProgress = $state(0);
  let progressAnimRaf: number | null = null;
  const clampedProgress = $derived(Math.max(0, Math.min(100, progress)));
  const renderedProgress = $derived(
    Math.max(0, Math.min(100, displayedProgress)),
  );
  let peaks = $state<Float32Array | null>(null);
  let decodeFailed = $state(false);
  let loadGeneration = 0;
  let cachedCanvasW = 0;
  let cachedCanvasH = 0;
  let bgCanvas: OffscreenCanvas | null = null;
  let playedCanvas: OffscreenCanvas | null = null;
  let bgW = 0;
  let bgH = 0;

  function pct(time: number): number {
    if (getTimestampPct) return getTimestampPct(time);
    return durationSecs > 0 ? (time / durationSecs) * 100 : 0;
  }

  async function loadPeaks(path: string) {
    const generation = ++loadGeneration;
    peaks = null;
    decodeFailed = false;

    const cached = getWaveformPeaks(path);
    if (cached) {
      peaks = cached;
      return;
    }

    try {
      const { readFile } = await import("@tauri-apps/plugin-fs");
      // WMA and other WebView2-unsupported audio is only decodable through the
      // prepared playback rendition, so decode that instead of the source.
      const decodePath = await prepareDisplayPath(path);
      if (generation !== loadGeneration) return;
      const bytes = await readFile(decodePath);
      if (generation !== loadGeneration) return;
      const ctx = new OfflineAudioContext(1, 1, 44100);
      const audioBuffer = await ctx.decodeAudioData(bytes.buffer);
      if (generation !== loadGeneration) return;
      const raw = audioBuffer.getChannelData(0);
      const samplesPerPeak = Math.floor(raw.length / NUM_PEAKS);
      if (samplesPerPeak <= 0) {
        decodeFailed = true;
        return;
      }
      const result = new Float32Array(NUM_PEAKS);
      for (let i = 0; i < NUM_PEAKS; i++) {
        let max = 0;
        const start = i * samplesPerPeak;
        const end = Math.min(start + samplesPerPeak, raw.length);
        for (let j = start; j < end; j++) {
          const abs = Math.abs(raw[j]);
          if (abs > max) max = abs;
        }
        result[i] = max;
      }
      if (generation !== loadGeneration) return;
      setWaveformPeaks(path, result);
      peaks = result;
    } catch {
      if (generation === loadGeneration) decodeFailed = true;
    }
  }

  function paintPeaks(
    w: number,
    h: number,
    dpr: number,
    colorName: string,
    fallback: string,
  ): OffscreenCanvas | null {
    if (!peaks || w === 0 || h === 0) return null;
    const offscreen = new OffscreenCanvas(w * dpr, h * dpr);
    const ctx = offscreen.getContext("2d");
    if (!ctx) return null;
    ctx.scale(dpr, dpr);

    const barWidth = w / peaks.length;
    const midY = h / 2;

    ctx.fillStyle = waveformColor(colorName, fallback);
    for (let i = 0; i < peaks.length; i++) {
      const amp = peaks[i] * midY;
      const x = i * barWidth;
      ctx.fillRect(x, midY - amp, Math.max(barWidth - 1, 1), amp * 2);
    }

    return offscreen;
  }

  function drawBackground(w: number, h: number, dpr: number) {
    if (!peaks || w === 0 || h === 0) return;

    bgCanvas = paintPeaks(
      w,
      h,
      dpr,
      "--waveform-bar",
      "rgba(255, 255, 255, 0.3)",
    );
    playedCanvas = paintPeaks(w, h, dpr, "--waveform-bar-played", "#ffffff");
    bgW = w;
    bgH = h;
  }

  function waveformColor(name: string, fallback: string): string {
    if (!canvasEl) return fallback;
    return getComputedStyle(canvasEl).getPropertyValue(name).trim() || fallback;
  }

  // Waveform decoding can fail for containers WebView2 cannot decode even after
  // playback preparation. Keep the seek surface usable with a plain bar.
  function drawProgressFallback(
    w: number,
    h: number,
    ctx: CanvasRenderingContext2D,
  ) {
    const barHeight = Math.max(3, Math.min(5, h * 0.16));
    const y = (h - barHeight) / 2;
    ctx.fillStyle = waveformColor("--waveform-bar", "rgba(255, 255, 255, 0.3)");
    ctx.fillRect(0, y, w, barHeight);
    const playedWidth = (renderedProgress / 100) * w;
    if (playedWidth > 0) {
      ctx.fillStyle = waveformColor("--waveform-bar-played", "#ffffff");
      ctx.fillRect(0, y, playedWidth, barHeight);
    }
  }

  function draw() {
    const canvas = canvasEl;
    if (!canvas) return;
    const dpr = window.devicePixelRatio || 1;
    let w = cachedCanvasW;
    let h = cachedCanvasH;
    if (w === 0 || h === 0) {
      const rect = canvas.getBoundingClientRect();
      w = rect.width;
      h = rect.height;
    }
    if (w === 0 || h === 0) return;

    if (canvas.width !== w * dpr || canvas.height !== h * dpr) {
      canvas.width = w * dpr;
      canvas.height = h * dpr;
    }
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    if (decodeFailed) {
      drawProgressFallback(w, h, ctx);
      return;
    }
    if (!peaks) return;

    if (!bgCanvas || !playedCanvas || bgW !== w || bgH !== h) {
      drawBackground(w, h, dpr);
    }

    const clipX = Math.min(Math.max(renderedProgress, 0), 100) * 0.01 * w;
    if (bgCanvas && playedCanvas) {
      if (chapters.length > 0 && durationSecs > 0) {
        drawChaptered(w, h, dpr, clipX, ctx);
      } else {
        ctx.drawImage(bgCanvas, 0, 0, w, h);
        if (playedCanvas && clipX > 0) {
          const sliceW = Math.min(clipX, w);
          ctx.drawImage(
            playedCanvas,
            0,
            0,
            sliceW * dpr,
            h * dpr,
            0,
            0,
            sliceW,
            h,
          );
        }
      }
    }
  }

  function drawChaptered(
    w: number,
    h: number,
    dpr: number,
    clipX: number,
    ctx: CanvasRenderingContext2D,
  ) {
    if (!bgCanvas || !playedCanvas) return;
    const gap = 2;
    const last = chapters.length - 1;
    for (let i = 0; i < chapters.length; i++) {
      const ch = chapters[i];
      const start = Math.max(0, Math.min(w, (pct(ch.start) / 100) * w));
      const end = Math.max(start, Math.min(w, (pct(ch.end) / 100) * w));
      const x = start + (i === 0 ? 0 : gap / 2);
      const right = end - (i === last ? 0 : gap / 2);
      const width = right - x;
      if (width <= 0.5) continue;

      ctx.save();
      ctx.beginPath();
      ctx.roundRect(x, 0, width, h, Math.min(4, width / 2));
      ctx.clip();
      ctx.drawImage(bgCanvas, x * dpr, 0, width * dpr, h * dpr, x, 0, width, h);
      if (clipX > x) {
        const sliceW = Math.min(clipX - x, width);
        if (sliceW > 0) {
          ctx.drawImage(
            playedCanvas,
            x * dpr,
            0,
            sliceW * dpr,
            h * dpr,
            x,
            0,
            sliceW,
            h,
          );
        }
      }
      ctx.restore();
    }
  }

  $effect(() => {
    const path = filePath;
    if (path) {
      bgCanvas = null;
      playedCanvas = null;
      loadPeaks(path);
    }
  });

  $effect(() => {
    peaks;
    decodeFailed;
    renderedProgress;
    chapters;
    durationSecs;
    requestAnimationFrame(draw);
  });

  // Canvas colors are sampled from CSS, so redraw when the theme changes.
  $effect(() => {
    const observer = new MutationObserver(() => {
      bgCanvas = null;
      playedCanvas = null;
      draw();
    });
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme"],
    });
    return () => observer.disconnect();
  });

  $effect(() => {
    const canvas = canvasEl;
    if (!canvas) return;
    const ro = new ResizeObserver((entries) => {
      const rect = entries[0].contentRect;
      cachedCanvasW = rect.width;
      cachedCanvasH = rect.height;
      bgCanvas = null;
      playedCanvas = null;
      draw();
    });
    ro.observe(canvas.parentElement!);
    return () => ro.disconnect();
  });

  let scrubMoveListener: ((e: MouseEvent) => void) | null = null;
  let scrubEndListener: (() => void) | null = null;

  function removeScrubListeners() {
    if (scrubMoveListener) {
      window.removeEventListener("mousemove", scrubMoveListener);
      scrubMoveListener = null;
    }
    if (scrubEndListener) {
      window.removeEventListener("mouseup", scrubEndListener);
      scrubEndListener = null;
    }
  }

  function stopProgressAnimation(snap = false) {
    if (progressAnimRaf !== null) {
      cancelAnimationFrame(progressAnimRaf);
      progressAnimRaf = null;
    }
    if (snap) displayedProgress = clampedProgress;
  }

  function animateProgressTo(targetPct: number) {
    stopProgressAnimation();
    const target = Math.max(0, Math.min(100, targetPct));
    const start = renderedProgress;
    const delta = target - start;
    if (appearance.reducedMotion || Math.abs(delta) < 0.2) {
      displayedProgress = target;
      return;
    }
    const duration = Math.min(260, 140 + Math.abs(delta) * 1.2);
    let startedAt: number | null = null;
    let lastT = 0;
    const step = (now: number) => {
      if (startedAt === null) startedAt = now;
      const rawT = Math.min(1, (now - startedAt) / duration);
      // Never skip more than a fifth per frame so a stalled frame cannot turn
      // the whole tween into a jump.
      const t = Math.min(rawT, lastT + 0.2);
      lastT = t;
      if (t >= 1) {
        progressAnimRaf = null;
        displayedProgress = Math.max(0, Math.min(100, progress));
        return;
      }
      const eased = 1 - Math.pow(1 - t, 3);
      displayedProgress = start + delta * eased;
      progressAnimRaf = requestAnimationFrame(step);
    };
    progressAnimRaf = requestAnimationFrame(step);
  }

  // Resolve a double click on the bar against nearby timestamps so opening the
  // title editor does not depend on hitting the 10px marker twice.
  function handleBarDblClick(e: MouseEvent) {
    if (durationSecs <= 0) return;
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    if (rect.width <= 0) return;
    let bestId: string | null = null;
    let bestDistance = 12;
    for (const ts of timestamps) {
      const x = rect.left + (pct(ts.time) / 100) * rect.width;
      const distance = Math.abs(x - e.clientX);
      if (distance <= bestDistance) {
        bestId = ts.id;
        bestDistance = distance;
      }
    }
    if (bestId) openTimestampEditor?.(e, bestId);
  }

  const TIMESTAMP_CLICK_SEEK_DELAY_MS = 150;
  let timestampSeekTimer: ReturnType<typeof setTimeout> | null = null;
  let timestampSeekId: string | null = null;

  function clearTimestampSeek() {
    if (timestampSeekTimer) {
      clearTimeout(timestampSeekTimer);
      timestampSeekTimer = null;
    }
    timestampSeekId = null;
  }

  // Wait out the double-click window so a double click opens the editor
  // without the first click seeking the playhead onto the marker.
  function handleTimestampClick(e: MouseEvent, ts: VideoMarker) {
    e.stopPropagation();
    if (timestampDragJustEnded) return;
    if (e.detail === 0) {
      seekToTimestamp?.(ts.time);
      return;
    }
    if (e.detail > 1) {
      clearTimestampSeek();
      return;
    }
    if (timestampSeekTimer && timestampSeekId === ts.id) {
      clearTimestampSeek();
      return;
    }
    clearTimestampSeek();
    timestampSeekId = ts.id;
    timestampSeekTimer = setTimeout(() => {
      timestampSeekTimer = null;
      timestampSeekId = null;
      seekToTimestamp?.(ts.time);
    }, TIMESTAMP_CLICK_SEEK_DELAY_MS);
  }

  function handleTimestampDblClick(e: MouseEvent, id: string) {
    clearTimestampSeek();
    openTimestampEditor?.(e, id);
  }

  function handleScrubStart(e: MouseEvent) {
    if (e.button !== 0) return;
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    if (rect.width > 0) {
      animateProgressTo(((e.clientX - rect.left) / rect.width) * 100);
    }
    const downClientX = e.clientX;
    let scrubMoved = false;
    removeScrubListeners();
    scrubMoveListener = (ev: MouseEvent) => {
      if (!scrubMoved && Math.abs(ev.clientX - downClientX) > 3) {
        scrubMoved = true;
        stopProgressAnimation(true);
      }
    };
    scrubEndListener = () => removeScrubListeners();
    window.addEventListener("mousemove", scrubMoveListener);
    window.addEventListener("mouseup", scrubEndListener);
    onScrubStart(e);
  }

  $effect(() => {
    const target = clampedProgress;
    if (progressAnimRaf !== null) return;
    displayedProgress = target;
  });

  $effect(() => {
    return () => {
      clearTimestampSeek();
      stopProgressAnimation();
      removeScrubListeners();
    };
  });

  $effect(() => {
    void filePath;
    clearTimestampSeek();
  });
</script>

<div
  class="audio-waveform-bar"
  class:editor-open={editorOpen}
  onmousedown={handleScrubStart}
  ondblclick={handleBarDblClick}
  onmousemove={(e) => {
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const p = ((e.clientX - rect.left) / rect.width) * 100;
    const time = (p / 100) * durationSecs;
    hoveredChapterIndex =
      durationSecs > 0
        ? chapters.findIndex(
            (c, i) =>
              time >= c.start && (time < c.end || i === chapters.length - 1),
          )
        : -1;
    hoverPct = Math.max(0, Math.min(100, p));
  }}
  onmouseleave={() => (hoveredChapterIndex = -1)}
  role="button"
  tabindex="0"
  aria-label={t("media.waveform.seek")}
>
  <canvas bind:this={canvasEl} class="waveform-canvas"></canvas>
  {#if hoveredChapterIndex >= 0}
    {#each chapters as ch, i (ch.start)}
      {@const startPct = Math.max(0, Math.min(100, pct(ch.start)))}
      {@const endPct = Math.max(startPct, Math.min(100, pct(ch.end)))}
      {@const gapStart = i === 0 ? 0 : 1}
      {@const gapEnd = i === chapters.length - 1 ? 0 : 1}
      <div
        class="audio-chapter-shade"
        class:hovered={i === hoveredChapterIndex}
        style="left: calc({startPct}% + {gapStart}px); width: calc({endPct -
          startPct}% - {gapStart + gapEnd}px)"
        aria-hidden="true"
      ></div>
    {/each}
  {/if}
  <div class="audio-progress-playhead" style="left: {renderedProgress}%"></div>

  {#if abLoopRegion}
    <div
      class="audio-ab-range"
      style="left: {pct(abLoopRegion.start)}%; width: {pct(abLoopRegion.end) -
        pct(abLoopRegion.start)}%"
      role="region"
      aria-label={t("media.waveform.abLoop")}
      oncontextmenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
        clearABLoop?.();
      }}
    ></div>
  {/if}

  {#each clipPairs as pair (`pair-${pair.startId}-${pair.endId}`)}
    <div
      class="audio-clip-range"
      style="left: {pct(pair.start)}%; width: {pct(pair.end) -
        pct(pair.start)}%"
    ></div>
  {/each}

  {#if cutMarkers.start !== null}
    <div
      class="audio-cut-remove-range"
      style="left: 0; width: {Math.max(0, pct(cutMarkers.start))}%"
      aria-hidden="true"
    ></div>
  {/if}
  {#if cutMarkers.end !== null}
    <div
      class="audio-cut-remove-range"
      style="left: {Math.min(100, pct(cutMarkers.end))}%; width: {Math.max(
        0,
        100 - pct(cutMarkers.end),
      )}%"
      aria-hidden="true"
    ></div>
  {/if}
  {#if cutMarkers.start !== null && cutMarkers.end !== null && cutMarkers.end > cutMarkers.start}
    <div
      class="audio-cut-keep-range"
      style="left: {pct(cutMarkers.start)}%; width: {pct(cutMarkers.end) -
        pct(cutMarkers.start)}%"
      aria-hidden="true"
    ></div>
  {/if}

  {#each timestamps as ts (ts.id)}
    <div
      class="audio-marker audio-ts-marker"
      style="left: {pct(ts.time)}%"
      role="button"
      tabindex="0"
      onmousedown={(e) => {
        e.stopPropagation();
        clearTimestampSeek();
        startTimestampDrag?.(e, ts.id);
      }}
      onclick={(e) => handleTimestampClick(e, ts)}
      ondblclick={(e) => handleTimestampDblClick(e, ts.id)}
      oncontextmenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
        removeTimestamp?.(ts.id);
      }}
      onmouseenter={(e) => showTimestampTooltip?.(e, ts)}
      onmouseleave={() => {
        if (!editorOpen) hideTsTooltip?.();
      }}
      onkeydown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          e.stopPropagation();
          seekToTimestamp?.(ts.time);
        }
      }}
      aria-label={ts.title
        ? t("media.waveform.timestampTitledAria", {
            title: ts.title,
            time: formatTime?.(ts.time) ?? "",
          })
        : t("media.waveform.timestampAria", {
            time: formatTime?.(ts.time) ?? "",
          })}
    ></div>
  {/each}

  {#if loopStart !== null}
    <div
      class="audio-marker audio-loop-marker start-marker"
      style="left: {pct(loopStart)}%"
      role="button"
      tabindex="0"
      onmousedown={(e) => {
        e.stopPropagation();
        startLoopMarkerDrag?.(e, "start");
        showLoopMarkerTooltip?.(e, "start");
      }}
      onclick={(e) => {
        e.stopPropagation();
        if (loopMarkerJustDragged) return;
        seekToTimestamp?.(loopStart!);
      }}
      oncontextmenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
        hideTsTooltip?.();
        clearABLoop?.();
      }}
      onmouseenter={(e) => showLoopMarkerTooltip?.(e, "start")}
      onmouseleave={hideTsTooltip}
      onkeydown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          e.stopPropagation();
          seekToTimestamp?.(loopStart!);
        }
      }}
      aria-label={t("media.waveform.loopStartAria", {
        time: formatTime?.(loopStart!) ?? "",
      })}
    ></div>
  {/if}

  {#if loopEnd !== null}
    <div
      class="audio-marker audio-loop-marker end-marker"
      style="left: {pct(loopEnd)}%"
      role="button"
      tabindex="0"
      onmousedown={(e) => {
        e.stopPropagation();
        startLoopMarkerDrag?.(e, "end");
        showLoopMarkerTooltip?.(e, "end");
      }}
      onclick={(e) => {
        e.stopPropagation();
        if (loopMarkerJustDragged) return;
        seekToTimestamp?.(loopEnd!);
      }}
      oncontextmenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
        hideTsTooltip?.();
        clearABLoop?.();
      }}
      onmouseenter={(e) => showLoopMarkerTooltip?.(e, "end")}
      onmouseleave={hideTsTooltip}
      onkeydown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          e.stopPropagation();
          seekToTimestamp?.(loopEnd!);
        }
      }}
      aria-label={t("media.waveform.loopEndAria", {
        time: formatTime?.(loopEnd!) ?? "",
      })}
    ></div>
  {/if}

  {#each clipBoundaries as cb (cb.id)}
    <div
      class="audio-marker audio-clip-marker {cb.kind === 'start'
        ? 'start-marker'
        : 'end-marker'}"
      style="left: {pct(cb.time)}%"
      role="button"
      tabindex="0"
      onmousedown={(e) => {
        e.stopPropagation();
        startClipMarkerDrag?.(e, cb.id);
      }}
      onclick={(e) => {
        e.stopPropagation();
        if (clipMarkerJustDragged) return;
        seekToTimestamp?.(cb.time);
      }}
      ondblclick={(e) => openSegmentEditor?.(e, cb.id)}
      oncontextmenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
        removeClipBoundary?.(cb.id);
      }}
      onmouseenter={(e) => showClipBoundaryTooltip?.(e, cb)}
      onmouseleave={hideTsTooltip}
      onkeydown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          e.stopPropagation();
          seekToTimestamp?.(cb.time);
        }
      }}
      aria-label={cb.title
        ? t(
            cb.kind === "start"
              ? "media.waveform.clipMarkerStartTitled"
              : "media.waveform.clipMarkerEndTitled",
            { title: cb.title, time: formatTime?.(cb.time) ?? "" },
          )
        : t(
            cb.kind === "start"
              ? "media.waveform.clipMarkerStartAt"
              : "media.waveform.clipMarkerEndAt",
            { time: formatTime?.(cb.time) ?? "" },
          )}
    ></div>
  {/each}

  {#if cutMarkers.start !== null}
    <div
      class="audio-marker audio-cut-marker start-marker"
      style="left: {pct(cutMarkers.start)}%"
      role="button"
      tabindex="0"
      onmousedown={(e) => {
        e.stopPropagation();
        startCutMarkerDrag?.(e, "start");
      }}
      onclick={(e) => {
        e.stopPropagation();
        if (cutMarkerJustDragged) return;
        seekToTimestamp?.(cutMarkers.start!);
      }}
      oncontextmenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
        removeCutMarker?.("start");
      }}
      onmouseenter={(e) => showCutMarkerTooltip?.(e, "start")}
      onmouseleave={hideTsTooltip}
      onkeydown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          e.stopPropagation();
          seekToTimestamp?.(cutMarkers.start!);
        }
      }}
      aria-label={t("shell.timeline.cutStartAt", {
        time: formatTime?.(cutMarkers.start!) ?? "",
      })}
    ></div>
  {/if}

  {#if cutMarkers.end !== null}
    <div
      class="audio-marker audio-cut-marker end-marker"
      style="left: {pct(cutMarkers.end)}%"
      role="button"
      tabindex="0"
      onmousedown={(e) => {
        e.stopPropagation();
        startCutMarkerDrag?.(e, "end");
      }}
      onclick={(e) => {
        e.stopPropagation();
        if (cutMarkerJustDragged) return;
        seekToTimestamp?.(cutMarkers.end!);
      }}
      oncontextmenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
        removeCutMarker?.("end");
      }}
      onmouseenter={(e) => showCutMarkerTooltip?.(e, "end")}
      onmouseleave={hideTsTooltip}
      onkeydown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          e.stopPropagation();
          seekToTimestamp?.(cutMarkers.end!);
        }
      }}
      aria-label={t("shell.timeline.cutEndAt", {
        time: formatTime?.(cutMarkers.end!) ?? "",
      })}
    ></div>
  {/if}

  {#if resumePoint !== null}
    <div
      class="audio-marker audio-resume-marker"
      style="left: {pct(resumePoint)}%"
      role="button"
      tabindex="0"
      onclick={(e) => {
        e.stopPropagation();
        seekToResumePoint?.();
        removeResumePoint?.();
      }}
      oncontextmenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
        removeResumePoint?.();
        hideResumeTooltip?.();
      }}
      onmouseenter={showResumeTooltip}
      onmouseleave={hideResumeTooltip}
      onkeydown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          seekToResumePoint?.();
        }
      }}
      aria-label={t("media.waveform.resumeAria", {
        time: formatTime?.(resumePoint!) ?? "",
      })}
    ></div>
  {/if}
  {#if hoveredChapterIndex >= 0}
    {@const ch = chapters[hoveredChapterIndex]}
    <div
      class="ts-tooltip white scrubber-tooltip audio-chapter-tooltip"
      style="left: {Math.min(92, Math.max(8, hoverPct))}%; top: -8px;"
      aria-hidden="true"
    >
      <span class="audio-chapter-tooltip-title">{ch.title}</span>
      <span class="audio-chapter-tooltip-time"
        >{formatTime?.(Math.max(0, ch.end - ch.start)) ?? ""}</span
      >
    </div>
  {/if}
</div>

<style>
  .audio-waveform-bar {
    --waveform-bar: rgba(255, 255, 255, 0.3);
    --waveform-bar-played: #ffffff;
    position: relative;
    flex: 1;
    cursor: pointer;
    overflow: hidden;
    border-radius: 2px;
  }
  :global([data-theme="light"]) .audio-waveform-bar {
    --waveform-bar: rgba(0, 0, 0, 0.22);
    --waveform-bar-played: var(--text-primary);
  }
  .audio-marker {
    position: absolute;
    top: 0;
    bottom: 0;
    width: 2px;
    pointer-events: auto;
    z-index: 1;
    opacity: 0.8;
    transform: translateX(-1px);
    cursor: pointer;
    transition:
      width 0.15s ease,
      opacity 0.15s ease;
  }
  .audio-marker:hover {
    width: 4px;
    opacity: 1;
    transform: translateX(-2px);
  }
  .audio-ts-marker {
    background: var(--yellow);
  }
  .audio-loop-marker {
    background: var(--green);
  }
  .audio-clip-marker {
    background: var(--blue);
  }
  .audio-cut-marker {
    background: var(--red);
    z-index: 3;
  }
  .audio-resume-marker {
    background: rgba(150, 150, 150, 0.5);
  }
  .audio-ab-range {
    position: absolute;
    top: 0;
    bottom: 0;
    background: color-mix(in srgb, var(--green) 60%, transparent);
    border-left: 2px solid var(--green);
    border-right: 2px solid var(--green);
    pointer-events: auto;
    cursor: context-menu;
    z-index: 0;
    transition: background 0.2s ease;
  }
  .audio-ab-range:hover {
    background: color-mix(in srgb, var(--green) 78%, transparent);
  }
  .audio-clip-range {
    position: absolute;
    top: 0;
    bottom: 0;
    background: color-mix(in srgb, var(--blue) 60%, transparent);
    border-left: 1px solid var(--blue-light);
    border-right: 1px solid var(--blue-light);
    pointer-events: none;
    z-index: 0;
  }
  .audio-cut-remove-range {
    position: absolute;
    top: 0;
    bottom: 0;
    background: color-mix(in srgb, var(--red) 72%, transparent);
    border-left: 1px solid var(--red);
    border-right: 1px solid var(--red);
    pointer-events: none;
    z-index: 0;
  }
  .audio-cut-keep-range {
    position: absolute;
    top: 0;
    bottom: 0;
    background: rgba(255, 255, 255, 0.7);
    border-left: 1px solid rgba(255, 255, 255, 0.95);
    border-right: 1px solid rgba(255, 255, 255, 0.95);
    pointer-events: none;
    z-index: 1;
  }
  :global([data-theme="light"]) .audio-cut-keep-range {
    background: rgba(0, 0, 0, 0.28);
    border-color: rgba(0, 0, 0, 0.65);
  }
  .waveform-canvas {
    width: 100%;
    height: 32px;
    display: block;
  }

  .audio-chapter-shade {
    position: absolute;
    top: 0;
    bottom: 0;
    border-radius: 4px;
    background: color-mix(in srgb, var(--bg-secondary) 62%, transparent);
    z-index: 0;
    pointer-events: none;
    transition: background-color 0.15s ease;
  }

  .audio-chapter-shade.hovered {
    background: color-mix(in srgb, var(--text-primary) 10%, transparent);
  }

  .audio-chapter-tooltip {
    position: absolute;
    bottom: 100%;
    transform: translateX(-50%);
    margin-bottom: 6px;
    padding: 4px 8px;
    border-radius: 4px;
    background: color-mix(in srgb, var(--bg-secondary) 90%, transparent);
    backdrop-filter: blur(8px);
    border: 0.5px solid color-mix(in srgb, var(--text-primary) 20%, transparent);
    display: flex;
    flex-direction: column;
    gap: 1px;
    pointer-events: none;
    z-index: 5;
  }

  .audio-chapter-tooltip-title {
    font-size: 11px;
    font-weight: 600;
    color: var(--text-primary);
  }

  .audio-chapter-tooltip-time {
    font-size: 11.5px;
    line-height: 16px;
    color: var(--text-muted);
    font-family: var(--font-mono);
    font-weight: 400;
    font-variant-numeric: tabular-nums;
  }
</style>
