import {
  rescanFolder,
  samePath,
  watchFolderChanges,
} from "$lib/services/files";
import type { SortMode } from "$lib/shared/constants";

/** Events this soon after a watch starts are startup noise, not user changes. */
const WATCH_SETTLE_MS = 1000;

function listsEqual(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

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
  onExternalChange?: () => void;
}) {
  let stopWatch: (() => void) | null = null;
  let lastStartedAt = 0;
  let watchGen = 0;

  function stopWatching() {
    watchGen++;
    stopWatch?.();
    stopWatch = null;
  }

  function startWatching(folderPath: string) {
    stopWatching();
    watchGen++;
    lastStartedAt = Date.now();
    stopWatch = watchFolderChanges(folderPath, () => {
      // The watcher can report its own startup burst right after the initial
      // load. Skip cache invalidation for it, but still rescan so a real write
      // during that window is not lost.
      if (Date.now() - lastStartedAt >= WATCH_SETTLE_MS) {
        opts.onExternalChange?.();
      }
      void onFolderChanged(folderPath);
    });
  }

  async function onFolderChanged(folderPath: string) {
    const gen = watchGen;
    const prevPath = opts.getFilePath();
    const prevIndex = opts.getCurrentIndex();

    try {
      const newList = await rescanFolder(
        folderPath,
        opts.getSortMode(),
        opts.getSortDesc(),
      );
      if (gen !== watchGen || opts.getFilePath() !== prevPath) return;

      const stillHere = newList.findIndex((p) => samePath(p, prevPath));
      if (stillHere !== -1) {
        if (!listsEqual(newList, opts.getFileList())) {
          opts.setFileList(newList);
        }
        if (stillHere !== prevIndex) opts.setCurrentIndex(stillHere);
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
