import { watchImmediate } from "@tauri-apps/plugin-fs";
import { rescanFolder } from "$lib/services/files";
import type { SortMode } from "$lib/shared/constants";

export function createFolderWatcher(opts: {
  getFilePath: () => string;
  getFileList: () => string[];
  getCurrentIndex: () => number;
  getSortMode: () => SortMode;
  getSortDesc: () => boolean;
  setFileList: (v: string[]) => void;
  setCurrentIndex: (v: number) => void;
  loadFile: (path: string) => Promise<void>;
  closeFile: () => void;
  /** Called when the filesystem reports a real change in the watched folder. */
  onExternalChange?: (changedPaths: string[]) => void;
}) {
  let unwatchFn: (() => void) | null = null;
  let watchDebounce: ReturnType<typeof setTimeout> | null = null;
  let lastStartedAt = 0;
  let watchGen = 0;
  const changedPaths = new Set<string>();

  function stopWatching() {
    watchGen++;
    changedPaths.clear();
    if (watchDebounce) {
      clearTimeout(watchDebounce);
      watchDebounce = null;
    }
    if (unwatchFn) {
      unwatchFn();
      unwatchFn = null;
    }
  }

  function startWatching(folderPath: string) {
    stopWatching();
    const gen = ++watchGen;
    lastStartedAt = Date.now();
    watchImmediate(
      folderPath,
      (event) => {
        if (gen !== watchGen) return;
        for (const path of event.paths ?? []) changedPaths.add(path);
        // Debounce: reset timer on every event
        if (watchDebounce) clearTimeout(watchDebounce);
        watchDebounce = setTimeout(() => {
          watchDebounce = null;
          if (gen !== watchGen) return;
          // Suppress the initial watchImmediate callback, which fires right
          // after startWatching even though no filesystem change occurred.
          if (Date.now() - lastStartedAt < 1000) {
            changedPaths.clear();
            return;
          }
          const paths = [...changedPaths];
          changedPaths.clear();
          opts.onExternalChange?.(paths);
          onFolderChanged(folderPath);
        }, 300);
      },
      { recursive: false },
    )
      .then((unwatch) => {
        if (gen !== watchGen) {
          unwatch();
          return;
        }
        unwatchFn = unwatch;
      })
      .catch((e) => {
        console.error("Failed to start file watcher:", e);
      });
  }

  async function onFolderChanged(folderPath: string, force = false) {
    // Manual re-sorting passes force so the initial-event guard never drops it.
    if (!force && Date.now() - lastStartedAt < 1000) return;
    const gen = watchGen;

    const prevPath = opts.getFilePath();
    const prevList = [...opts.getFileList()];
    const prevIndex = opts.getCurrentIndex();

    try {
      const newList = await rescanFolder(
        folderPath,
        opts.getSortMode(),
        opts.getSortDesc(),
      );
      if (gen !== watchGen) return;

      const stillHere = newList.indexOf(prevPath);
      if (stillHere !== -1) {
        opts.setFileList(newList);
        opts.setCurrentIndex(stillHere);
        return;
      }

      // File removed — advance to nearest
      if (newList.length > 0) {
        const nextIdx = Math.min(prevIndex, newList.length - 1);
        opts.setFileList(newList);
        await opts.loadFile(newList[nextIdx]);
        return;
      }

      opts.closeFile();
    } catch (e) {
      console.error("onFolderChanged failed:", e);
    }
  }

  return {
    startWatching,
    stopWatching,
    onFolderChanged,
  };
}
