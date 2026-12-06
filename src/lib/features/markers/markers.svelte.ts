import {
  createTimeline,
  chapterSeekTarget,
} from "$lib/features/markers/timeline";
import {
  writeTimestamps,
  deleteTimestamps,
  deleteResumePoint as deleteDbResumePoint,
} from "$lib/services/database";
import { deleteResumePoint as deleteLocalResumePoint } from "$lib/services/storage";
import type { LoopMode } from "$lib/shared/constants";
import type {
  ClipBoundary,
  MediaChapter,
  VideoMarker,
} from "$lib/shared/types";
import { locale } from "$lib/features/i18n/locale.svelte";
import { showToast } from "$lib/components/toast.svelte";

const timeline = createTimeline();

const MARKER_COLLISION_EPSILON = 0.25;
const MARKER_COLLISION_OFFSET_SECS = 5;

export type MarkerTooltipTone = "yellow" | "blue" | "green" | "red" | "grey";

export interface MarkerTooltip {
  visible: boolean;
  x: number;
  y: number;
  title?: string;
  timeLabel: string;
  tone?: MarkerTooltipTone;
  targetId?: string;
}

export interface MarkerEditMenu {
  visible: boolean;
  x: number;
  y: number;
  targetId: string;
  targetType: "timestamp" | "segment";
}

function createMarkerStore() {
  let timestamps = $state<VideoMarker[]>([]);
  let chapters = $state<MediaChapter[]>([]);
  let resumePoint = $state<number | null>(null);
  let loopStart = $state<number | null>(null);
  let loopEnd = $state<number | null>(null);
  let loopMarkerJustDragged = $state(false);
  let timestampDragJustEnded = $state(false);
  let resumeTooltipVisible = $state(false);
  let tsTooltip = $state<MarkerTooltip>({
    visible: false,
    x: 0,
    y: 0,
    title: "",
    timeLabel: "",
    tone: "yellow",
  });
  let tsEditMenu = $state<MarkerEditMenu>({
    visible: false,
    x: 0,
    y: 0,
    targetId: "",
    targetType: "timestamp",
  });

  const abLoopRegion = $derived(
    loopStart !== null && loopEnd !== null
      ? { start: loopStart, end: loopEnd }
      : null,
  );

  return {
    get timestamps() {
      return timestamps;
    },
    set timestamps(v: VideoMarker[]) {
      timestamps = v;
    },
    get chapters() {
      return chapters;
    },
    set chapters(v: MediaChapter[]) {
      chapters = v;
    },
    get resumePoint() {
      return resumePoint;
    },
    set resumePoint(v: number | null) {
      resumePoint = v;
    },
    get loopStart() {
      return loopStart;
    },
    set loopStart(v: number | null) {
      loopStart = v;
    },
    get loopEnd() {
      return loopEnd;
    },
    set loopEnd(v: number | null) {
      loopEnd = v;
    },
    get loopMarkerJustDragged() {
      return loopMarkerJustDragged;
    },
    set loopMarkerJustDragged(v: boolean) {
      loopMarkerJustDragged = v;
    },
    get timestampDragJustEnded() {
      return timestampDragJustEnded;
    },
    set timestampDragJustEnded(v: boolean) {
      timestampDragJustEnded = v;
    },
    get resumeTooltipVisible() {
      return resumeTooltipVisible;
    },
    set resumeTooltipVisible(v: boolean) {
      resumeTooltipVisible = v;
    },
    get tsTooltip() {
      return tsTooltip;
    },
    set tsTooltip(v: MarkerTooltip) {
      tsTooltip = v;
    },
    get tsEditMenu() {
      return tsEditMenu;
    },
    set tsEditMenu(v: MarkerEditMenu) {
      tsEditMenu = v;
    },
    get abLoopRegion() {
      return abLoopRegion;
    },
  };
}

export type MarkersStore = typeof markerStore;
export const markerStore = createMarkerStore();

export interface ClipsBridge {
  getBoundaryById: (id: string) => ClipBoundary | undefined;
  removeClipBoundary: (id: string) => void;
  addClipBoundary: (
    kind: "start" | "end",
    time: number,
  ) => ClipBoundary | undefined;
  updateBoundaryTitle: (id: string, title: string) => void;
  setBoundaryKind: (id: string, kind: "start" | "end") => void;
  setBoundaryTime: (id: string, time: number) => void;
  readonly clipBoundaries: ClipBoundary[];
  get clipMarkerJustDragged(): boolean;
  set clipMarkerJustDragged(v: boolean);
  readonly cutStart: number | null;
  readonly cutEnd: number | null;
  setCutMarker: (kind: "start" | "end", time: number) => void;
  clearCutMarker: (kind: "start" | "end") => void;
  get cutMarkerJustDragged(): boolean;
  set cutMarkerJustDragged(v: boolean);
}

export interface MarkerActionsDeps {
  getFilePath: () => string;
  getRawDurationSecs: () => number;
  getLoopMode: () => LoopMode;
  getMediaEl: () => HTMLMediaElement | null;
  formatTime: (s: number) => string;
  clips: ClipsBridge;
  onClipMenuReopen: () => void;
  setRawCurrentSecs: (v: number) => void;
  setProgress: (v: number) => void;
}

function getProgressBar(): HTMLElement | null {
  return (document.querySelector(".fs-progress") ??
    document.querySelector(".progress-bar") ??
    document.querySelector(".audio-waveform-bar")) as HTMLElement | null;
}

export function createMarkerActions(deps: MarkerActionsDeps) {
  let activeWindowListeners: Array<{
    type: string;
    handler: EventListenerOrEventListenerObject;
  }> | null = null;

  function cleanupWindowListeners() {
    if (activeWindowListeners) {
      for (const { type, handler } of activeWindowListeners) {
        window.removeEventListener(type, handler);
      }
      activeWindowListeners = null;
    }
  }

  function saveTimestamps() {
    const path = deps.getFilePath();
    if (!path) return;
    writeTimestamps(path, markerStore.timestamps);
  }

  function getTimestampById(id: string): VideoMarker | undefined {
    return timeline.getTimestampById(id, markerStore.timestamps);
  }

  function getTimestampPct(time: number): number {
    return timeline.getTimestampPct(time, deps.getRawDurationSecs());
  }

  function findTimestampNear(time: number): VideoMarker | undefined {
    let best: VideoMarker | undefined;
    let bestDistance = MARKER_COLLISION_EPSILON + 1;
    for (const ts of markerStore.timestamps) {
      const distance = Math.abs(ts.time - time);
      if (distance <= MARKER_COLLISION_EPSILON && distance < bestDistance) {
        best = ts;
        bestDistance = distance;
      }
    }
    return best;
  }

  function addTimestamp(offsetSeconds = 0) {
    const duration = deps.getRawDurationSecs();
    const raw = deps.getMediaEl()?.currentTime ?? 0;
    const current = (Number.isFinite(raw) ? raw : 0) + offsetSeconds;
    const time =
      duration > 0 ? Math.max(0, Math.min(current, duration)) : current;
    const existing = findTimestampNear(time);
    if (existing) {
      openTimestampEditorForId(existing.id);
      return;
    }
    timeline.addTimestamp(
      time,
      markerStore.timestamps,
      (v) => (markerStore.timestamps = v),
    );
    saveTimestamps();
  }

  function removeTimestamp(id: string) {
    markerStore.tsTooltip = { ...markerStore.tsTooltip, visible: false };
    markerStore.tsEditMenu = { ...markerStore.tsEditMenu, visible: false };
    if (markerStore.abLoopRegion) {
      const ts = timeline.getTimestampById(id, markerStore.timestamps);
      if (
        ts &&
        (Math.abs(ts.time - markerStore.abLoopRegion.start) < 0.01 ||
          Math.abs(ts.time - markerStore.abLoopRegion.end) < 0.01)
      ) {
        clearABLoop();
      }
    }
    timeline.removeTimestamp(
      id,
      markerStore.timestamps,
      (v) => (markerStore.timestamps = v),
    );
    saveTimestamps();
  }

  function clearAllTimestamps() {
    markerStore.tsTooltip = { ...markerStore.tsTooltip, visible: false };
    markerStore.tsEditMenu = { ...markerStore.tsEditMenu, visible: false };
    clearABLoop();
    timeline.clearTimestamps((v) => (markerStore.timestamps = v));
    const path = deps.getFilePath();
    if (path) deleteTimestamps(path);
  }

  function updateTimestampTitle(id: string, title: string) {
    timeline.updateTimestampTitle(
      id,
      title,
      markerStore.timestamps,
      (v) => (markerStore.timestamps = v),
    );
    saveTimestamps();
    if (
      markerStore.tsTooltip.visible &&
      markerStore.tsTooltip.targetId === id
    ) {
      markerStore.tsTooltip = { ...markerStore.tsTooltip, title: title.trim() };
    }
  }

  function getTitleEditorWidthCh(title: string): number {
    return Math.min(26, Math.max(10, (title || "").trim().length + 2));
  }

  function showTimestampTooltip(e: MouseEvent, ts: VideoMarker) {
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    markerStore.tsTooltip = {
      visible: true,
      x: rect.left + rect.width / 2,
      y: rect.top - 6,
      title: ts.title,
      timeLabel: deps.formatTime(ts.time),
      tone: "yellow",
      targetId: ts.id,
    };
  }

  function openTimestampEditorForId(id: string) {
    const ts = getTimestampById(id);
    if (!ts) return;
    const bar = getProgressBar();
    if (!bar) return;
    const barRect = bar.getBoundingClientRect();
    const pct =
      deps.getRawDurationSecs() > 0 ? ts.time / deps.getRawDurationSecs() : 0;
    markerStore.tsTooltip = { ...markerStore.tsTooltip, visible: false };
    markerStore.tsEditMenu = {
      visible: true,
      x: barRect.left + pct * barRect.width,
      y: barRect.top - 12,
      targetId: id,
      targetType: "timestamp",
    };
  }

  function openTimestampEditor(e: MouseEvent, id: string) {
    e.stopPropagation();
    openTimestampEditorForId(id);
  }

  function addTimestampAndEdit(offsetSeconds = 0) {
    const duration = deps.getRawDurationSecs();
    const raw = deps.getMediaEl()?.currentTime ?? 0;
    const current = (Number.isFinite(raw) ? raw : 0) + offsetSeconds;
    const time =
      duration > 0 ? Math.max(0, Math.min(current, duration)) : current;
    const existing = findTimestampNear(time);
    if (existing) {
      openTimestampEditorForId(existing.id);
      return;
    }
    const ts = timeline.addTimestamp(
      time,
      markerStore.timestamps,
      (v) => (markerStore.timestamps = v),
    );
    saveTimestamps();
    if (ts) openTimestampEditorForId(ts.id);
  }

  function openSegmentEditor(e: MouseEvent, id: string) {
    e.stopPropagation();
    const b = deps.clips.getBoundaryById(id);
    if (!b) return;
    const markerEl = e.currentTarget as HTMLElement;
    const bar = markerEl.closest(
      ".progress-bar, .fs-progress, .audio-waveform-bar",
    ) as HTMLElement | null;
    if (!bar) return;
    const barRect = bar.getBoundingClientRect();
    const pct =
      deps.getRawDurationSecs() > 0 ? b.time / deps.getRawDurationSecs() : 0;
    markerStore.tsEditMenu = {
      visible: true,
      x: barRect.left + pct * barRect.width,
      y: barRect.top - 12,
      targetId: id,
      targetType: "segment",
    };
  }

  function closeTimestampEditor() {
    markerStore.tsEditMenu = { ...markerStore.tsEditMenu, visible: false };
    hideTsTooltip();
  }

  function getActiveEditorTimestamp(): VideoMarker | undefined {
    return markerStore.tsEditMenu.targetType === "timestamp"
      ? getTimestampById(markerStore.tsEditMenu.targetId)
      : undefined;
  }

  function getActiveEditorSegment(): ClipBoundary | undefined {
    return markerStore.tsEditMenu.targetType === "segment"
      ? deps.clips.getBoundaryById(markerStore.tsEditMenu.targetId)
      : undefined;
  }

  function getEditorTitle(): string {
    const ts = getActiveEditorTimestamp();
    if (ts) return ts.title ?? "";
    const seg = getActiveEditorSegment();
    return seg?.title ?? "";
  }

  function updateEditorTitle(v: string) {
    if (markerStore.tsEditMenu.targetType === "timestamp") {
      updateTimestampTitle(markerStore.tsEditMenu.targetId, v);
    } else if (markerStore.tsEditMenu.targetType === "segment") {
      deps.clips.updateBoundaryTitle(markerStore.tsEditMenu.targetId, v);
      if (
        markerStore.tsTooltip.visible &&
        markerStore.tsTooltip.targetId === markerStore.tsEditMenu.targetId
      ) {
        markerStore.tsTooltip = { ...markerStore.tsTooltip, title: v.trim() };
      }
    }
  }

  function onEditorScissor(kind: "start" | "end") {
    const seg = getActiveEditorSegment();
    if (seg) {
      deps.clips.setBoundaryKind(seg.id, kind);
      closeTimestampEditor();
    } else {
      const ts = getActiveEditorTimestamp();
      if (ts) {
        let newBoundary = deps.clips.addClipBoundary(kind, ts.time);
        if (!newBoundary) {
          newBoundary = deps.clips.clipBoundaries.find(
            (b) => b.kind === kind && Math.abs(b.time - ts.time) < 0.25,
          );
        }
        removeTimestamp(ts.id);
        if (newBoundary) {
          markerStore.tsEditMenu = {
            ...markerStore.tsEditMenu,
            visible: true,
            targetId: newBoundary.id,
            targetType: "segment",
          };
        }
      }
    }
  }

  function onEditorDeleteTimestamp() {
    const ts = getActiveEditorTimestamp();
    if (ts) removeTimestamp(ts.id);
    closeTimestampEditor();
  }

  function onEditorDeleteSegment() {
    const seg = getActiveEditorSegment();
    if (seg) {
      deps.clips.removeClipBoundary(seg.id);
      closeTimestampEditor();
    }
  }

  function showClipBoundaryTooltip(e: MouseEvent, marker: ClipBoundary) {
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    markerStore.tsTooltip = {
      visible: true,
      x: rect.left + rect.width / 2,
      y: rect.top - 6,
      title: marker.title,
      timeLabel: deps.formatTime(marker.time),
      tone: "blue",
      targetId: marker.id,
    };
  }

  function showCutMarkerTooltip(e: MouseEvent, which: "start" | "end") {
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const time = which === "start" ? deps.clips.cutStart : deps.clips.cutEnd;
    markerStore.tsTooltip = {
      visible: true,
      x: rect.left + rect.width / 2,
      y: rect.top - 6,
      title:
        which === "start"
          ? locale.t("media.markers.cutStart")
          : locale.t("media.markers.cutEnd"),
      timeLabel: deps.formatTime(time ?? 0),
      tone: "red",
      targetId: which,
    };
  }

  function removeCutMarker(which: "start" | "end") {
    markerStore.tsTooltip = { ...markerStore.tsTooltip, visible: false };
    deps.clips.clearCutMarker(which);
  }

  function showLoopMarkerTooltip(e: MouseEvent, which: "start" | "end") {
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const time =
      which === "start" ? markerStore.loopStart : markerStore.loopEnd;
    markerStore.tsTooltip = {
      visible: true,
      x: rect.left + rect.width / 2,
      y: rect.top - 6,
      title:
        which === "start"
          ? locale.t("shell.markers.loopA")
          : locale.t("shell.markers.loopB"),
      timeLabel: deps.formatTime(time ?? 0),
      tone: "green",
      targetId: which,
    };
  }

  function hideTsTooltip() {
    markerStore.tsTooltip = { ...markerStore.tsTooltip, visible: false };
  }

  function updateTooltipDuringDrag(
    time: number,
    tone: MarkerTooltipTone,
    title: string | undefined,
    targetId: string | undefined,
  ) {
    const bar = getProgressBar();
    if (!bar) return;
    const barRect = bar.getBoundingClientRect();
    const pct =
      deps.getRawDurationSecs() > 0 ? time / deps.getRawDurationSecs() : 0;
    markerStore.tsTooltip = {
      visible: true,
      x: barRect.left + pct * barRect.width,
      y: barRect.top - 12,
      title,
      timeLabel: deps.formatTime(time),
      tone,
      targetId,
    };
  }

  function getDropOffset(clientX: number, clientY: number): number | null {
    const bar = getProgressBar();
    const duration = deps.getRawDurationSecs();
    const mediaEl = deps.getMediaEl();
    if (!bar || !mediaEl || !(duration > 0) || !Number.isFinite(duration)) {
      return null;
    }
    const rect = bar.getBoundingClientRect();
    if (rect.width <= 0) return null;
    const withinX = clientX >= rect.left - 8 && clientX <= rect.right + 8;
    const withinY = clientY >= rect.top - 24 && clientY <= rect.bottom + 24;
    if (!withinX || !withinY) return null;
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    const current = Number.isFinite(mediaEl.currentTime)
      ? mediaEl.currentTime
      : 0;
    return ratio * duration - current;
  }

  function startTimestampDrag(e: MouseEvent, id: string) {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    cleanupWindowListeners();

    const mediaEl = deps.getMediaEl();
    const duration = deps.getRawDurationSecs();
    if (!mediaEl || duration <= 0) return;

    const startTs = timeline.getTimestampById(id, markerStore.timestamps);
    if (!startTs) return;
    const dragTitle = startTs.title;

    const bar = getProgressBar();
    if (!bar) return;

    updateTooltipDuringDrag(startTs.time, "yellow", dragTitle, id);

    function timeFromClientX(clientX: number): number {
      const rect = bar!.getBoundingClientRect();
      const ratio = Math.max(
        0,
        Math.min(1, (clientX - rect.left) / rect.width),
      );
      return ratio * duration;
    }

    let moved = false;
    function onMouseMove(ev: MouseEvent) {
      moved = true;
      const time = Math.max(0, Math.min(timeFromClientX(ev.clientX), duration));
      timeline.updateTimestampTime(
        id,
        time,
        markerStore.timestamps,
        (v) => (markerStore.timestamps = v),
      );
      updateTooltipDuringDrag(time, "yellow", dragTitle, id);
      if (
        markerStore.tsEditMenu.visible &&
        markerStore.tsEditMenu.targetId === id &&
        bar
      ) {
        const barRect = bar.getBoundingClientRect();
        const pct = duration > 0 ? time / duration : 0;
        markerStore.tsEditMenu.x = barRect.left + pct * barRect.width;
        markerStore.tsEditMenu.y = barRect.top - 12;
      }
    }

    function onMouseUp() {
      cleanupWindowListeners();
      if (moved) {
        markerStore.timestampDragJustEnded = true;
        setTimeout(() => {
          markerStore.timestampDragJustEnded = false;
        }, 50);
      }
      saveTimestamps();
      hideTsTooltip();
    }

    window.addEventListener("mousemove", onMouseMove);
    window.addEventListener("mouseup", onMouseUp);
    window.addEventListener("blur", onMouseUp);
    activeWindowListeners = [
      { type: "mousemove", handler: onMouseMove as EventListener },
      { type: "mouseup", handler: onMouseUp as EventListener },
      { type: "blur", handler: onMouseUp as EventListener },
    ];
  }

  function setABLoop(start: number, end: number) {
    markerStore.loopStart = start;
    markerStore.loopEnd = end;
    const mediaEl = deps.getMediaEl();
    if (mediaEl) mediaEl.loop = true;
  }

  function clearABLoop() {
    markerStore.loopStart = null;
    markerStore.loopEnd = null;
    const mediaEl = deps.getMediaEl();
    if (mediaEl) mediaEl.loop = deps.getLoopMode() === "loop";
  }

  function collisionEndTime(start: number, duration: number): number | null {
    const shifted = Math.min(start + MARKER_COLLISION_OFFSET_SECS, duration);
    return shifted > start + 0.04 ? shifted : null;
  }

  function addLoopStart(offsetSeconds = 0) {
    const mediaEl = deps.getMediaEl();
    const duration = deps.getRawDurationSecs();
    if (!mediaEl || duration <= 0) return;
    const raw = mediaEl.currentTime;
    const time = Math.max(
      0,
      Math.min((Number.isFinite(raw) ? raw : 0) + offsetSeconds, duration),
    );
    const existingEnd = markerStore.loopEnd;
    markerStore.loopStart = time;
    if (existingEnd !== null) {
      if (Math.abs(existingEnd - time) <= MARKER_COLLISION_EPSILON) {
        markerStore.loopEnd = collisionEndTime(time, duration);
      } else if (existingEnd <= time + 0.04) {
        markerStore.loopEnd = null;
      }
    }
    const mEl = deps.getMediaEl();
    if (mEl) {
      mEl.loop = markerStore.loopEnd !== null || deps.getLoopMode() === "loop";
    }
  }

  function addLoopEnd(offsetSeconds = 0) {
    const mediaEl = deps.getMediaEl();
    const duration = deps.getRawDurationSecs();
    if (!mediaEl || duration <= 0) return;
    if (markerStore.loopStart === null) {
      showToast({
        message: locale.t("media.markers.loopEndHint"),
        color: "yellow",
      });
      return;
    }
    const raw = mediaEl.currentTime;
    const time = Math.max(
      0,
      Math.min((Number.isFinite(raw) ? raw : 0) + offsetSeconds, duration),
    );
    const start = markerStore.loopStart;
    if (time < start - MARKER_COLLISION_EPSILON) {
      showToast({
        message: locale.t("media.markers.loopEndBeforeStart"),
        color: "yellow",
      });
      return;
    }
    if (Math.abs(time - start) <= MARKER_COLLISION_EPSILON) {
      const shifted = collisionEndTime(start, duration);
      if (shifted === null) {
        showToast({
          message: locale.t("media.markers.loopEndBeforeStart"),
          color: "yellow",
        });
        return;
      }
      markerStore.loopEnd = shifted;
      mediaEl.loop = true;
      return;
    }
    markerStore.loopEnd = time;
    mediaEl.loop = true;
  }

  function clearLoopMarkers() {
    markerStore.loopStart = null;
    markerStore.loopEnd = null;
    const mediaEl = deps.getMediaEl();
    if (mediaEl) mediaEl.loop = deps.getLoopMode() === "loop";
  }

  function startLoopMarkerDrag(e: MouseEvent, which: "start" | "end") {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    cleanupWindowListeners();

    const duration = deps.getRawDurationSecs();
    if (duration <= 0) return;
    if (which === "start" && markerStore.loopStart === null) return;
    if (which === "end" && markerStore.loopEnd === null) return;

    const bar = getProgressBar();
    if (!bar) return;

    function timeFromClientX(clientX: number): number {
      const rect = bar!.getBoundingClientRect();
      const ratio = Math.max(
        0,
        Math.min(1, (clientX - rect.left) / rect.width),
      );
      return ratio * duration;
    }

    let moved = false;
    function onMouseMove(ev: MouseEvent) {
      moved = true;
      const time = timeFromClientX(ev.clientX);
      if (which === "start") {
        const max =
          markerStore.loopEnd !== null ? markerStore.loopEnd - 0.04 : duration;
        markerStore.loopStart = Math.max(0, Math.min(time, max));
      } else {
        const min =
          markerStore.loopStart !== null ? markerStore.loopStart + 0.04 : 0;
        markerStore.loopEnd = Math.max(min, Math.min(time, duration));
      }
      updateTooltipDuringDrag(
        (which === "start" ? markerStore.loopStart : markerStore.loopEnd) ??
          time,
        "green",
        which === "start"
          ? locale.t("shell.markers.loopA")
          : locale.t("shell.markers.loopB"),
        which,
      );
    }

    function onMouseUp() {
      cleanupWindowListeners();
      if (moved) {
        markerStore.loopMarkerJustDragged = true;
        setTimeout(() => {
          markerStore.loopMarkerJustDragged = false;
        }, 50);
      }
      const mediaEl = deps.getMediaEl();
      if (mediaEl) {
        mediaEl.loop =
          (markerStore.loopStart !== null && markerStore.loopEnd !== null) ||
          deps.getLoopMode() === "loop";
      }
      hideTsTooltip();
    }

    window.addEventListener("mousemove", onMouseMove);
    window.addEventListener("mouseup", onMouseUp);
    window.addEventListener("blur", onMouseUp);
    activeWindowListeners = [
      { type: "mousemove", handler: onMouseMove as EventListener },
      { type: "mouseup", handler: onMouseUp as EventListener },
      { type: "blur", handler: onMouseUp as EventListener },
    ];
  }

  function startClipMarkerDrag(e: MouseEvent, id: string) {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    cleanupWindowListeners();

    deps.onClipMenuReopen();

    const duration = deps.getRawDurationSecs();
    if (duration <= 0) return;

    const boundary = deps.clips.getBoundaryById(id);
    if (!boundary) return;
    const dragTitle = boundary.title;

    const bar = getProgressBar();
    if (!bar) return;

    updateTooltipDuringDrag(boundary.time, "blue", dragTitle, id);

    function timeFromClientX(clientX: number): number {
      const rect = bar!.getBoundingClientRect();
      const ratio = Math.max(
        0,
        Math.min(1, (clientX - rect.left) / rect.width),
      );
      return ratio * duration;
    }

    let moved = false;
    function onMouseMove(ev: MouseEvent) {
      moved = true;
      const time = timeFromClientX(ev.clientX);
      deps.clips.setBoundaryTime(id, Math.max(0, Math.min(time, duration)));
      updateTooltipDuringDrag(time, "blue", dragTitle, id);
      if (
        markerStore.tsEditMenu.visible &&
        markerStore.tsEditMenu.targetId === id &&
        bar
      ) {
        const barRect = bar.getBoundingClientRect();
        const pct = duration > 0 ? time / duration : 0;
        markerStore.tsEditMenu.x = barRect.left + pct * barRect.width;
        markerStore.tsEditMenu.y = barRect.top - 12;
      }
    }

    function onMouseUp() {
      cleanupWindowListeners();
      if (moved) {
        deps.clips.clipMarkerJustDragged = true;
        setTimeout(() => {
          deps.clips.clipMarkerJustDragged = false;
        }, 50);
      }
      hideTsTooltip();
    }

    window.addEventListener("mousemove", onMouseMove);
    window.addEventListener("mouseup", onMouseUp);
    window.addEventListener("blur", onMouseUp);
    activeWindowListeners = [
      { type: "mousemove", handler: onMouseMove as EventListener },
      { type: "mouseup", handler: onMouseUp as EventListener },
      { type: "blur", handler: onMouseUp as EventListener },
    ];
  }

  function startCutMarkerDrag(e: MouseEvent, which: "start" | "end") {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    cleanupWindowListeners();

    const duration = deps.getRawDurationSecs();
    if (duration <= 0) return;
    if (which === "start" && deps.clips.cutStart === null) return;
    if (which === "end" && deps.clips.cutEnd === null) return;

    const bar = getProgressBar();
    if (!bar) return;

    const startTime =
      which === "start" ? deps.clips.cutStart! : deps.clips.cutEnd!;
    updateTooltipDuringDrag(startTime, "red", undefined, which);

    function timeFromClientX(clientX: number): number {
      const rect = bar!.getBoundingClientRect();
      const ratio = Math.max(
        0,
        Math.min(1, (clientX - rect.left) / rect.width),
      );
      return ratio * duration;
    }

    let moved = false;
    function onMouseMove(ev: MouseEvent) {
      moved = true;
      const time = timeFromClientX(ev.clientX);
      deps.clips.setCutMarker(which, time);
      const shown =
        (which === "start" ? deps.clips.cutStart : deps.clips.cutEnd) ?? time;
      updateTooltipDuringDrag(shown, "red", undefined, which);
    }

    function onMouseUp() {
      cleanupWindowListeners();
      if (moved) {
        deps.clips.cutMarkerJustDragged = true;
        setTimeout(() => {
          deps.clips.cutMarkerJustDragged = false;
        }, 50);
      }
      hideTsTooltip();
    }

    window.addEventListener("mousemove", onMouseMove);
    window.addEventListener("mouseup", onMouseUp);
    window.addEventListener("blur", onMouseUp);
    activeWindowListeners = [
      { type: "mousemove", handler: onMouseMove as EventListener },
      { type: "mouseup", handler: onMouseUp as EventListener },
      { type: "blur", handler: onMouseUp as EventListener },
    ];
  }

  function seekToTimestamp(time: number) {
    const mediaEl = deps.getMediaEl();
    if (!mediaEl || !mediaEl.duration) return;
    mediaEl.currentTime = time;
    deps.setRawCurrentSecs(time);
    deps.setProgress((time / mediaEl.duration) * 100);
  }

  function seekChapter(direction: -1 | 1) {
    const mediaEl = deps.getMediaEl();
    if (!mediaEl) return;
    const target = chapterSeekTarget(
      mediaEl.currentTime,
      markerStore.chapters,
      deps.getRawDurationSecs(),
      direction,
    );
    if (target === null) return;
    seekToTimestamp(target);
  }

  function previousChapter() {
    seekChapter(-1);
  }

  function nextChapter() {
    seekChapter(1);
  }

  function removeResumePoint() {
    markerStore.tsTooltip = { ...markerStore.tsTooltip, visible: false };
    markerStore.resumeTooltipVisible = false;
    markerStore.resumePoint = null;
    deleteLocalResumePoint(deps.getFilePath());
    void deleteDbResumePoint(deps.getFilePath());
  }

  function seekToResumePoint() {
    const mediaEl = deps.getMediaEl();
    if (markerStore.resumePoint !== null && mediaEl) {
      seekToTimestamp(markerStore.resumePoint);
    }
  }

  function showResumeTooltip(e: MouseEvent) {
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    markerStore.tsTooltip = {
      visible: true,
      x: rect.left + rect.width / 2,
      y: rect.top - 6,
      title: locale.t("shell.markers.resume"),
      timeLabel: deps.formatTime(markerStore.resumePoint ?? 0),
      tone: "grey",
    };
  }

  function hideResumeTooltip() {
    markerStore.tsTooltip = { ...markerStore.tsTooltip, visible: false };
  }

  function removeClipBoundary(id: string) {
    markerStore.tsTooltip = { ...markerStore.tsTooltip, visible: false };
    deps.clips.removeClipBoundary(id);
  }

  return {
    addTimestamp,
    addTimestampAndEdit,
    removeTimestamp,
    clearAllTimestamps,
    updateTimestampTitle,
    getTimestampById,
    getTimestampPct,
    saveTimestamps,
    setABLoop,
    clearABLoop,
    addLoopStart,
    addLoopEnd,
    clearLoopMarkers,
    startLoopMarkerDrag,
    startTimestampDrag,
    startClipMarkerDrag,
    seekToTimestamp,
    previousChapter,
    nextChapter,
    removeResumePoint,
    seekToResumePoint,
    showResumeTooltip,
    hideResumeTooltip,
    showTimestampTooltip,
    showLoopMarkerTooltip,
    showClipBoundaryTooltip,
    showCutMarkerTooltip,
    removeCutMarker,
    startCutMarkerDrag,
    hideTsTooltip,
    updateTooltipDuringDrag,
    getDropOffset,
    openTimestampEditor,
    openSegmentEditor,
    closeTimestampEditor,
    getActiveEditorTimestamp,
    getActiveEditorSegment,
    getEditorTitle,
    updateEditorTitle,
    onEditorScissor,
    onEditorDeleteTimestamp,
    onEditorDeleteSegment,
    getTitleEditorWidthCh,
    removeClipBoundary,
    cleanupWindowListeners,
  };
}
