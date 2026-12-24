import { onMount } from "svelte";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { exists, stat } from "@tauri-apps/plugin-fs";
import { confirm } from "@tauri-apps/plugin-dialog";
import { powerStatus } from "$lib/features/system/powerStatus.svelte";
import { systemPrefs } from "$lib/features/system/systemPrefs.svelte";
import { trayPrefs } from "$lib/features/system/tray.svelte";
import {
  invokeCheckForUpdates,
  invokeRecoverPipWindow,
  invokeRevealWindow,
  updateStatusMessage,
} from "$lib/features/system/api";
import {
  showToast,
  updateToast,
  dismissToast,
} from "$lib/components/toast.svelte";
import { locale } from "$lib/features/i18n/locale.svelte";
import {
  cleanupStaleStorageEntries,
  loadVolume,
  loadLoopMode,
  loadSliderMode,
} from "$lib/services/storage";
import {
  migrateFromLocalStorage,
  getDatabaseStatus,
  retryDatabaseInit,
} from "$lib/services/database";
import type { LoopMode } from "$lib/shared/constants";
import { ALL_EXTS_SET } from "$lib/shared/constants";
import { getFileExt } from "$lib/services/files";
import { allowMediaPathSafe } from "$lib/features/media/api";
import { createPasteHandler } from "$lib/features/file-actions/paste";

export interface InitState {
  volume: { get: () => number; set: (v: number) => void };
  loopMode: {
    get: () => LoopMode;
    set: (v: LoopMode) => void;
    save: (v: LoopMode) => void;
  };
  volumeSliderMode: { get: () => boolean; set: (v: boolean) => void };
  speedSliderMode: { get: () => boolean; set: (v: boolean) => void };
  clips: { loadPrefs: () => void };
  isVideo: { get: () => boolean };
  isAudio: { get: () => boolean };
  isPdf: { get: () => boolean };
  isPlaying: { get: () => boolean };
  filePath: { get: () => string };
  rawCurrentSecs: { get: () => number };
  rawDurationSecs: { get: () => number };
  playbackUI: {
    initSliderMode: (v: boolean, s: boolean) => void;
    setPlaybackSpeed: (v: number) => void;
  };
  loadFile: (path: string) => Promise<void>;
  openUrl: (url: string) => Promise<boolean>;
  setDragDropActive: (active: boolean) => void;
  openLibrary: () => void;
  openLibraryFolder: (path: string) => void;
  enqueueFiles: (paths: string[]) => void;
  saveResumePosition: () => void;
  hasPlayback: () => boolean;
  pausePlayback: () => void;
  hasOpenEdits: () => boolean;
  cleanupBeforeClose: () => void | Promise<void>;
  allowStoredRoots: () => void;
  handleKeydown: (e: KeyboardEvent) => void;
  handleKeyup: (e: KeyboardEvent) => void;
  handleGlobalMouseDown: (e: MouseEvent) => void;
}

// The window starts cloaked. Give the opened file a moment to load so it is the
// first thing on screen, but never hold the window back for a slow one.
const REVEAL_MAX_WAIT_MS = 700;

async function revealWindow(ready: Promise<void>) {
  const delay = (ms: number) =>
    new Promise<void>((resolve) => setTimeout(resolve, ms));
  const painted = () =>
    new Promise<void>((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
    );
  await Promise.race([ready, delay(REVEAL_MAX_WAIT_MS)]);
  await Promise.race([painted(), delay(100)]);
  await invokeRevealWindow().catch((e) => {
    console.error("Failed to reveal window:", e);
  });
}

export function setupInit(s: InitState) {
  onMount(() => {
    s.volume.set(loadVolume());
    s.loopMode.set(loadLoopMode());
    const sliderPrefs = loadSliderMode();
    s.volumeSliderMode.set(sliderPrefs.volume ?? false);
    s.speedSliderMode.set(sliderPrefs.speed ?? false);
    s.playbackUI.initSliderMode(
      s.volumeSliderMode.get(),
      s.speedSliderMode.get(),
    );
    s.clips.loadPrefs();
    s.allowStoredRoots();
    powerStatus.start();
    void trayPrefs.load();
    // A webview reload during PiP leaves the window at mini geometry; restore
    // the bounds saved when PiP started before the app settles.
    invokeRecoverPipWindow().catch((e) => {
      console.error("Failed to restore window after PiP reload:", e);
    });
    systemPrefs.setAlwaysOnTop(systemPrefs.alwaysOnTop);

    const initialView = (async () => {
      try {
        const { invoke } = await import("@tauri-apps/api/core");
        const initial = await invoke<string | null>("get_initial_file");
        if (initial) {
          await s.loadFile(initial);
          return;
        }
        if (systemPrefs.startupView === "library") {
          s.openLibrary();
          return;
        }
        if (systemPrefs.startupView === "last-file" && systemPrefs.lastFile) {
          const last = systemPrefs.lastFile;
          await allowMediaPathSafe(last);
          if (await exists(last)) {
            await s.loadFile(last);
          } else {
            systemPrefs.clearLastFile();
          }
        }
      } catch (e) {
        console.error("Failed to load initial file:", e);
      }
    })();
    void revealWindow(initialView);

    // A failed SQLite open only degrades history and saved settings, so keep
    // the app usable and offer a bounded retry instead of blocking startup.
    void (async () => {
      let toastId: number | null = null;
      let attempts = 0;

      const retryAction = () => ({
        label: locale.t("shell.database.retry"),
        variant: "accent" as const,
        onClick: () => void retry(),
      });

      async function retry() {
        attempts++;
        let ok = false;
        try {
          ok = (await retryDatabaseInit()).ok;
        } catch (e) {
          console.error("Failed to retry database init:", e);
        }
        if (ok) {
          if (toastId !== null) dismissToast(toastId);
          toastId = null;
          return;
        }
        if (toastId === null) return;
        if (attempts >= 3) {
          updateToast(toastId, {
            message: locale.t("shell.database.restartRequired"),
            actions: [],
          });
        } else {
          updateToast(toastId, {
            message: locale.t("shell.database.unavailable"),
            actions: [retryAction()],
          });
        }
      }

      try {
        const status = await getDatabaseStatus();
        if (status.ok) return;
        toastId = showToast({
          message: locale.t("shell.database.unavailable"),
          color: "red",
          duration: 0,
          actions: [retryAction()],
        });
      } catch (e) {
        console.error("Failed to check database status:", e);
      }
    })();

    if (systemPrefs.checkUpdatesOnLaunch) {
      void invokeCheckForUpdates()
        .then((result) => {
          if (result.status === "update") {
            showToast({
              message: updateStatusMessage(result),
              color: "grey",
              duration: 7000,
            });
          }
        })
        .catch(() => {
          // Update checks are best-effort at launch.
        });
    }

    let disposed = false;
    let idleHandle: number | null = null;
    let idleTimeout: ReturnType<typeof setTimeout> | null = null;

    const runMigration = () => {
      void migrateFromLocalStorage().then((ok) => {
        if (disposed || !ok) return;
        cleanupStaleStorageEntries();
      });
    };

    if (typeof requestIdleCallback === "function") {
      idleHandle = requestIdleCallback(
        () => {
          idleHandle = null;
          runMigration();
        },
        { timeout: 3000 },
      );
    } else {
      idleTimeout = setTimeout(() => {
        idleTimeout = null;
        runMigration();
      }, 1500);
    }

    function saveResumeBeforeUnload() {
      s.saveResumePosition();
    }

    window.addEventListener("beforeunload", saveResumeBeforeUnload);

    const resumeInterval = setInterval(() => {
      // Pause and seek already save; only flush while playback is advancing.
      if (s.isPlaying.get()) s.saveResumePosition();
    }, 10_000);

    async function handleDrop(paths: string[]) {
      const files: string[] = [];
      let folder: string | null = null;
      for (const path of paths) {
        try {
          const info = await stat(path);
          if (info.isDirectory) {
            folder ??= path;
            continue;
          }
        } catch {
          continue;
        }
        if (ALL_EXTS_SET.has(getFileExt(path))) files.push(path);
      }
      if (folder) {
        s.openLibraryFolder(folder);
        return;
      }
      if (files.length === 0) return;
      const [first, ...rest] = files;
      await s.loadFile(first);
      if (rest.length > 0) s.enqueueFiles(rest);
    }

    let unlistenDragDrop: () => void = () => {};
    getCurrentWindow()
      .onDragDropEvent((event) => {
        const payload = event.payload;
        if (payload.type === "leave") {
          s.setDragDropActive(false);
          return;
        }
        if (payload.type === "drop") {
          s.setDragDropActive(false);
          if (payload.paths.length > 0) void handleDrop(payload.paths);
          return;
        }
        s.setDragDropActive(true);
      })
      .then((fn) => {
        if (disposed) fn();
        else unlistenDragDrop = fn;
      })
      .catch((e) => {
        console.error("Failed to register drag-drop listener:", e);
      });

    let unlistenOpenFile: () => void = () => {};
    listen<string>("system:open-file", (event) => {
      void s.loadFile(event.payload);
    })
      .then((fn) => {
        if (disposed) fn();
        else unlistenOpenFile = fn;
      })
      .catch((e) => {
        console.error("Failed to register second-instance listener:", e);
      });

    let unlistenFocus: () => void = () => {};
    getCurrentWindow()
      .onFocusChanged(({ payload: focused }) => {
        if (focused) return;
        s.setDragDropActive(false);
      })
      .then((fn) => {
        if (disposed) fn();
        else unlistenFocus = fn;
      })
      .catch((e) => {
        console.error("Failed to register focus listener:", e);
      });

    window.addEventListener("keydown", s.handleKeydown);
    window.addEventListener("keyup", s.handleKeyup);
    window.addEventListener("mousedown", s.handleGlobalMouseDown);

    const handlePaste = createPasteHandler({
      loadFile: s.loadFile,
      openUrl: s.openUrl,
    });

    window.addEventListener("paste", handlePaste);

    let unlistenClose: () => void = () => {};
    let unlistenQuit: () => void = () => {};
    let closing = false;
    let quitting = false;

    async function shutdown(): Promise<boolean> {
      if (closing) return true;
      if (s.hasOpenEdits()) {
        const quit = await confirm(locale.t("shell.app.closeWhileEditing"), {
          title: locale.t("shell.app.closeTitle"),
          kind: "warning",
        });
        if (!quit) return false;
      }
      closing = true;
      try {
        await s.cleanupBeforeClose();
        await getCurrentWindow().destroy();
        return true;
      } catch (e) {
        closing = false;
        console.error("Failed to close cleanly:", e);
        return false;
      }
    }

    getCurrentWindow()
      .onCloseRequested(async (event) => {
        // The runtime vetoes every close request while this listener exists,
        // so the window only goes away once we destroy it explicitly.
        event.preventDefault();
        if (closing) return;
        if (trayPrefs.closeToTray && !quitting) {
          await getCurrentWindow().hide();
          return;
        }
        await shutdown();
      })
      .then((fn) => {
        if (disposed) fn();
        else unlistenClose = fn;
      })
      .catch((e) => {
        console.error("Failed to register close listener:", e);
      });

    listen("system:quit-requested", () => {
      quitting = true;
      void shutdown().then((closed) => {
        if (!closed) quitting = false;
      });
    })
      .then((fn) => {
        if (disposed) fn();
        else unlistenQuit = fn;
      })
      .catch((e) => {
        console.error("Failed to register tray quit listener:", e);
      });

    return () => {
      disposed = true;
      if (idleHandle !== null && typeof cancelIdleCallback === "function") {
        cancelIdleCallback(idleHandle);
        idleHandle = null;
      }
      if (idleTimeout !== null) {
        clearTimeout(idleTimeout);
        idleTimeout = null;
      }
      window.removeEventListener("keydown", s.handleKeydown);
      window.removeEventListener("keyup", s.handleKeyup);
      window.removeEventListener("mousedown", s.handleGlobalMouseDown);
      window.removeEventListener("paste", handlePaste);
      window.removeEventListener("beforeunload", saveResumeBeforeUnload);
      clearInterval(resumeInterval);
      unlistenDragDrop();
      unlistenOpenFile();
      unlistenFocus();
      unlistenClose();
      unlistenQuit();
      powerStatus.stop();
    };
  });
}
