import type {
  ClipBoundary,
  ClipPair,
  CutMarkers,
  CutRegion,
  CutResult,
} from "$lib/shared/types";
import {
  writeClipBoundaries,
  deleteClipBoundaries,
  writeCutMarkers,
  deleteCutMarkers,
} from "$lib/services/database";
import {
  loadClipPreferences,
  saveClipPreferences,
} from "$lib/services/storage";
import {
  invokeProcessVideoClips,
  invokeCutMedia,
  invokeOpenDirectory,
} from "$lib/features/media/api";
import { showToast } from "$lib/components/toast.svelte";
import { locale } from "$lib/features/i18n/locale.svelte";

const MARKER_COLLISION_EPSILON = 0.25;
const MARKER_COLLISION_OFFSET_SECS = 5;

function collisionEndTime(start: number, duration: number): number | null {
  const shifted =
    duration > 0
      ? Math.min(start + MARKER_COLLISION_OFFSET_SECS, duration)
      : start + MARKER_COLLISION_OFFSET_SECS;
  return shifted > start + 0.04 ? shifted : null;
}

export interface ClipDeleteConfirmState {
  visible: boolean;
  mode: "separate" | "merge" | null;
}

export interface ClipsDeps {
  getFilePath: () => string;
  getRawDurationSecs: () => number;
  getIsVideo: () => boolean;
  getVideoEl: () => HTMLVideoElement | null;
  getAudioEl: () => HTMLAudioElement | null;
  getFileParentFolder: () => string;
  ensureFfprobe?: () => Promise<boolean>;
}

export type ClipsStore = ReturnType<typeof createClips>;

export function createClips(deps: ClipsDeps) {
  let clipBoundaries = $state<ClipBoundary[]>([]);
  let clipMarkerJustDragged = $state(false);
  let _saveTimer: ReturnType<typeof setTimeout> | undefined;

  let clipDeleteOriginal = $state(false);
  let clipMergeSegments = $state(false);
  let clipJobRunning = $state(false);
  let clipJobLabel = $state("");
  let clipMenuResetKey = $state(0);
  let clipDeleteConfirm = $state<ClipDeleteConfirmState>({
    visible: false,
    mode: null,
  });

  let cutStart = $state<number | null>(null);
  let cutEnd = $state<number | null>(null);
  let cutMarkerJustDragged = $state(false);
  let cutReplaceOriginal = $state(false);
  let cutJobRunning = $state(false);
  let cutJobLabel = $state("");
  let cutMenuResetKey = $state(0);
  let _cutSaveTimer: ReturnType<typeof setTimeout> | undefined;

  const cutMarkers = $derived<CutMarkers>({
    start: cutStart,
    end: cutEnd,
  });
  const cutRegion = $derived<CutRegion | null>(
    cutStart !== null && cutEnd !== null && cutEnd - cutStart > 0.04
      ? { start: cutStart, end: cutEnd }
      : null,
  );

  let _clipPairsKey = "";
  let _clipPairsCache: ClipPair[] = [];
  const clipPairs = $derived.by(() => {
    const key = clipBoundaries
      .map((m) => `${m.id}:${m.time}:${m.kind}`)
      .join("|");
    if (key === _clipPairsKey) return _clipPairsCache;
    _clipPairsKey = key;
    _clipPairsCache = computePairs(clipBoundaries);
    return _clipPairsCache;
  });
  const clipCount = $derived(clipPairs.length);

  function _save() {
    clearTimeout(_saveTimer);
    _saveTimer = setTimeout(() => {
      const path = deps.getFilePath();
      if (!path) return;
      writeClipBoundaries(path, clipBoundaries);
    }, 300);
  }

  function _saveCut() {
    clearTimeout(_cutSaveTimer);
    _cutSaveTimer = setTimeout(() => {
      const path = deps.getFilePath();
      if (!path) return;
      writeCutMarkers(path, { start: cutStart, end: cutEnd });
    }, 300);
  }

  function setBoundaries(v: ClipBoundary[]) {
    clipBoundaries = v;
    _save();
  }

  function setCutMarkers(markers: CutMarkers) {
    clearTimeout(_cutSaveTimer);
    const start =
      markers.start !== null && Number.isFinite(markers.start)
        ? Math.max(0, markers.start)
        : null;
    const end =
      markers.end !== null && Number.isFinite(markers.end)
        ? Math.max(0, markers.end)
        : null;
    cutStart = start;
    cutEnd = end;
    cutMarkerJustDragged = false;
    cutMenuResetKey++;
  }

  function clearCutMarkers() {
    clearTimeout(_cutSaveTimer);
    cutStart = null;
    cutEnd = null;
    cutMarkerJustDragged = false;
    cutMenuResetKey++;
    const path = deps.getFilePath();
    if (path) deleteCutMarkers(path);
  }

  function clearCutMarker(kind: "start" | "end") {
    if (kind === "start") cutStart = null;
    else cutEnd = null;
    cutMenuResetKey++;
    _saveCut();
  }

  function addCutBoundary(kind: "start" | "end", time: number): boolean {
    const duration = deps.getRawDurationSecs();
    const clamped =
      duration > 0 ? Math.max(0, Math.min(time, duration)) : Math.max(0, time);

    if (kind === "start") {
      if (cutEnd !== null) {
        if (Math.abs(cutEnd - clamped) <= MARKER_COLLISION_EPSILON) {
          cutEnd = collisionEndTime(clamped, duration);
        } else if (clamped >= cutEnd - 0.04) {
          cutEnd = null;
        }
      }
      cutStart = clamped;
    } else {
      if (cutStart !== null) {
        if (Math.abs(clamped - cutStart) <= MARKER_COLLISION_EPSILON) {
          const shifted = collisionEndTime(cutStart, duration);
          if (shifted === null) {
            showToast({
              message: locale.t("media.markers.cutEndBeforeStart"),
              color: "yellow",
            });
            return false;
          }
          cutEnd = shifted;
          cutMenuResetKey++;
          _saveCut();
          return true;
        }
        if (clamped <= cutStart + 0.04) {
          showToast({
            message: locale.t("media.markers.cutEndBeforeStart"),
            color: "yellow",
          });
          return false;
        }
      }
      cutEnd = clamped;
    }

    cutMenuResetKey++;
    _saveCut();
    return true;
  }

  function setCutMarker(kind: "start" | "end", time: number) {
    const duration = deps.getRawDurationSecs();
    const clamped =
      duration > 0 ? Math.max(0, Math.min(time, duration)) : Math.max(0, time);

    if (kind === "start") {
      const max =
        cutEnd !== null && cutEnd > 0.04
          ? cutEnd - 0.04
          : Number.POSITIVE_INFINITY;
      cutStart = Math.max(0, Math.min(clamped, max));
    } else {
      const min = cutStart !== null ? cutStart + 0.04 : 0;
      cutEnd = Math.max(min, clamped);
    }

    cutMenuResetKey++;
    _saveCut();
  }

  function addCutBoundaryFromMedia(
    kind: "start" | "end",
    offsetSeconds = 0,
  ): boolean {
    const mediaEl = deps.getIsVideo() ? deps.getVideoEl() : deps.getAudioEl();
    const duration = deps.getRawDurationSecs();
    if (!mediaEl || duration <= 0) return false;
    const raw = mediaEl.currentTime;
    return addCutBoundary(
      kind,
      Math.max(
        0,
        Math.min((Number.isFinite(raw) ? raw : 0) + offsetSeconds, duration),
      ),
    );
  }

  function findBoundaryNear(
    markers: ClipBoundary[],
    kind: "start" | "end",
    time: number,
  ): ClipBoundary | undefined {
    let best: ClipBoundary | undefined;
    let bestDistance = MARKER_COLLISION_EPSILON + 1;
    for (const marker of markers) {
      if (marker.kind !== kind) continue;
      const distance = Math.abs(marker.time - time);
      if (distance <= MARKER_COLLISION_EPSILON && distance < bestDistance) {
        best = marker;
        bestDistance = distance;
      }
    }
    return best;
  }

  function addClipBoundary(
    kind: "start" | "end",
    time: number,
  ): ClipBoundary | undefined {
    const duration = deps.getRawDurationSecs();
    let next = clipBoundaries;
    let target = time;

    if (kind === "start") {
      if (
        next.some((m) => m.kind === "start" && Math.abs(m.time - time) < 0.25)
      ) {
        return undefined;
      }
      const collisionEnd = findBoundaryNear(next, "end", time);
      if (collisionEnd) {
        const shifted = collisionEndTime(time, duration);
        if (shifted === null) {
          next = next.filter((m) => m.id !== collisionEnd.id);
        } else {
          next = next
            .map((m) =>
              m.id === collisionEnd.id ? { ...m, time: shifted } : m,
            )
            .sort((a, b) => a.time - b.time);
        }
      }
    } else {
      const collisionStart = findBoundaryNear(next, "start", time);
      if (collisionStart) {
        const shifted = collisionEndTime(collisionStart.time, duration);
        if (shifted === null) return undefined;
        target = shifted;
      }
    }

    const exists = next.some(
      (m) => m.kind === kind && Math.abs(m.time - target) < 0.25,
    );
    if (exists) return undefined;

    const marker: ClipBoundary = {
      id: `${kind}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      time: target,
      kind,
      title: "",
    };

    clipBoundaries = [...next, marker].sort((a, b) => a.time - b.time);

    _save();
    return marker;
  }

  function addClipBoundaryFromMedia(kind: "start" | "end", offsetSeconds = 0) {
    const mediaEl = deps.getIsVideo() ? deps.getVideoEl() : deps.getAudioEl();
    const duration = deps.getRawDurationSecs();
    if (!mediaEl || duration <= 0) return;
    const raw = mediaEl.currentTime;
    addClipBoundary(
      kind,
      Math.max(
        0,
        Math.min((Number.isFinite(raw) ? raw : 0) + offsetSeconds, duration),
      ),
    );
  }

  function removeClipBoundary(id: string) {
    clipBoundaries = clipBoundaries.filter((b) => b.id !== id);
    _save();
  }

  function clearBoundaries() {
    clipBoundaries = [];
    const path = deps.getFilePath();
    if (path) deleteClipBoundaries(path);
  }

  function updateBoundaryTitle(id: string, title: string) {
    clipBoundaries = clipBoundaries.map((marker) =>
      marker.id === id ? { ...marker, title: title.trim() } : marker,
    );
    _save();
  }

  function getBoundaryById(id: string): ClipBoundary | undefined {
    return clipBoundaries.find((marker) => marker.id === id);
  }

  function setBoundaryTime(id: string, time: number) {
    clipBoundaries = clipBoundaries
      .map((m) => (m.id === id ? { ...m, time } : m))
      .sort((a, b) => a.time - b.time);
    _save();
  }

  function setBoundaryKind(id: string, kind: "start" | "end") {
    clipBoundaries = clipBoundaries
      .map((m) => (m.id === id ? { ...m, kind } : m))
      .sort((a, b) => a.time - b.time);
    _save();
  }

  function findTouchTarget(time: number, tolerance = 0.6): ClipBoundary | null {
    let found: ClipBoundary | null = null;
    let best = Number.POSITIVE_INFINITY;
    for (const marker of clipBoundaries) {
      const d = Math.abs(marker.time - time);
      if (d <= tolerance && d < best) {
        found = marker;
        best = d;
      }
    }
    return found;
  }

  function loadPrefs() {
    const prefs = loadClipPreferences();
    clipDeleteOriginal = prefs.deleteOriginal;
    clipMergeSegments = prefs.mergeSegments;
    cutReplaceOriginal = prefs.cutReplaceOriginal;
  }

  function persistPrefs() {
    saveClipPreferences({
      deleteOriginal: clipDeleteOriginal,
      mergeSegments: clipMergeSegments,
      cutReplaceOriginal,
    });
  }

  function getTargetDir(): string {
    return deps.getFileParentFolder();
  }

  function showClipToast(message: string, tone: "success" | "error") {
    showToast({
      message,
      color: tone === "success" ? "green" : "red",
      duration: tone === "success" ? 5000 : 3000,
    });
  }

  function sanitizeClipPairs(): { start: number; end: number }[] {
    return clipPairs.map((p) => ({ start: p.start, end: p.end }));
  }

  function extractInvokeErrorMessage(e: unknown): string {
    if (e instanceof Error && e.message) return e.message;
    if (typeof e === "string" && e.trim()) return e;
    if (e && typeof e === "object") {
      const msg = (e as { message?: unknown }).message;
      if (typeof msg === "string" && msg.trim()) return msg;
    }
    try {
      return JSON.stringify(e);
    } catch {
      return locale.t("media.clips.unknownError");
    }
  }

  function toggleDeleteOriginal() {
    clipDeleteOriginal = !clipDeleteOriginal;
    persistPrefs();
  }

  function toggleMergeSegments() {
    clipMergeSegments = !clipMergeSegments;
    persistPrefs();
  }

  function toggleCutReplaceOriginal() {
    cutReplaceOriginal = !cutReplaceOriginal;
    persistPrefs();
  }

  async function triggerSegments() {
    if (cutJobRunning || !deps.getFilePath()) return;
    const ready = deps.ensureFfprobe ? await deps.ensureFfprobe() : true;
    if (!ready) return;
    loadPrefs();

    const segments = sanitizeClipPairs();
    if (segments.length === 0) {
      showClipToast(locale.t("media.clips.noSegments"), "error");
      return;
    }

    const mode = clipMergeSegments ? "merge" : "separate";
    clipJobRunning = true;
    clipJobLabel = locale.tp("media.clips.jobLabel", segments.length);

    let outputDir = "";
    try {
      const result = await invokeProcessVideoClips(
        deps.getFilePath(),
        getTargetDir(),
        segments,
        mode,
        clipDeleteOriginal,
      );
      outputDir = result.output_dir;
      showClipToast(
        locale.tp("media.clips.saved", result.outputs.length),
        "success",
      );
    } catch (err) {
      showClipToast(extractInvokeErrorMessage(err), "error");
    } finally {
      clipJobRunning = false;
      clipJobLabel = "";
    }
    if (outputDir) {
      await invokeOpenDirectory(outputDir).catch(() => {
        // revealing the output is best-effort
      });
    }
  }

  async function triggerCut(): Promise<{
    result: CutResult;
    start: number;
    end: number;
  } | null> {
    const path = deps.getFilePath();
    if (cutJobRunning || clipJobRunning || !path) return null;
    const region = cutRegion;
    if (!region) {
      showClipToast(locale.t("media.cut.noRegion"), "error");
      return null;
    }

    const duration = deps.getRawDurationSecs();
    const start = Math.max(0, region.start);
    const end = duration > 0 ? Math.min(region.end, duration) : region.end;
    if (end - start <= 0.04) {
      showClipToast(locale.t("media.cut.noRegion"), "error");
      return null;
    }
    if (start <= 0.04 && duration > 0 && duration - end <= 0.04) {
      showClipToast(locale.t("media.cut.noRegion"), "error");
      return null;
    }

    loadPrefs();
    cutJobRunning = true;
    cutJobLabel = locale.t("media.cut.jobLabel");
    try {
      const ready = deps.ensureFfprobe ? await deps.ensureFfprobe() : true;
      if (!ready) return null;
      const result = await invokeCutMedia(path, start, end, cutReplaceOriginal);
      return { result, start, end };
    } catch (err) {
      showClipToast(extractInvokeErrorMessage(err), "error");
      return null;
    } finally {
      cutJobRunning = false;
      cutJobLabel = "";
    }
  }

  return {
    get clipBoundaries() {
      return clipBoundaries;
    },
    get clipPairs() {
      return clipPairs;
    },
    get clipCount() {
      return clipCount;
    },
    get clipMarkerJustDragged() {
      return clipMarkerJustDragged;
    },
    set clipMarkerJustDragged(v: boolean) {
      clipMarkerJustDragged = v;
    },
    get clipDeleteOriginal() {
      return clipDeleteOriginal;
    },
    set clipDeleteOriginal(v: boolean) {
      clipDeleteOriginal = v;
    },
    get clipMergeSegments() {
      return clipMergeSegments;
    },
    set clipMergeSegments(v: boolean) {
      clipMergeSegments = v;
    },
    get clipJobRunning() {
      return clipJobRunning;
    },
    get clipJobLabel() {
      return clipJobLabel;
    },
    get clipMenuResetKey() {
      return clipMenuResetKey;
    },
    bumpMenuResetKey() {
      clipMenuResetKey++;
    },
    get clipDeleteConfirm() {
      return clipDeleteConfirm;
    },
    get cutStart() {
      return cutStart;
    },
    get cutEnd() {
      return cutEnd;
    },
    get cutMarkers() {
      return cutMarkers;
    },
    get cutRegion() {
      return cutRegion;
    },
    get cutMarkerJustDragged() {
      return cutMarkerJustDragged;
    },
    set cutMarkerJustDragged(v: boolean) {
      cutMarkerJustDragged = v;
    },
    get cutReplaceOriginal() {
      return cutReplaceOriginal;
    },
    set cutReplaceOriginal(v: boolean) {
      cutReplaceOriginal = v;
    },
    get cutJobRunning() {
      return cutJobRunning;
    },
    get cutJobLabel() {
      return cutJobLabel;
    },
    get cutMenuResetKey() {
      return cutMenuResetKey;
    },
    bumpCutMenuResetKey() {
      cutMenuResetKey++;
    },
    toggleCutReplaceOriginal,
    triggerCut,
    setCutMarkers,
    clearCutMarkers,
    clearCutMarker,
    addCutBoundary,
    addCutBoundaryFromMedia,
    setCutMarker,
    setBoundaries,
    addClipBoundary,
    addClipBoundaryFromMedia,
    removeClipBoundary,
    clearBoundaries,
    updateBoundaryTitle,
    getBoundaryById,
    setBoundaryTime,
    setBoundaryKind,
    findTouchTarget,
    loadPrefs,
    persistPrefs,
    getTargetDir,
    showClipToast,
    sanitizeClipPairs,
    extractInvokeErrorMessage,
    toggleDeleteOriginal,
    toggleMergeSegments,
    triggerSegments,
  };
}

function computePairs(boundaries: ClipBoundary[]): ClipPair[] {
  const sorted = [...boundaries].sort((a, b) => a.time - b.time);
  const pendingStarts: ClipBoundary[] = [];
  const pairs: ClipPair[] = [];

  for (const marker of sorted) {
    if (marker.kind === "start") {
      pendingStarts.push(marker);
    } else if (pendingStarts.length > 0) {
      const start = pendingStarts.shift()!;
      if (marker.time > start.time) {
        pairs.push({
          start: start.time,
          end: marker.time,
          startId: start.id,
          endId: marker.id,
        });
      }
    }
  }

  return pairs.sort((a, b) => a.start - b.start);
}
