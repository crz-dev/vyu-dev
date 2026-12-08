import { ALL_EXTS, AUDIO_EXTS, PLAYLIST_EXTS } from "$lib/shared/constants";
import { locale } from "$lib/features/i18n/locale.svelte";
import { invokePickMediaFile } from "./api";

export interface FileOpenDeps {
  loadFile: (path: string) => Promise<void>;
  enqueue: (paths: string[]) => void;
}

export function createFileOpenActions(deps: FileOpenDeps) {
  async function openPaths(paths: string[]) {
    if (paths.length === 0) return;
    await deps.loadFile(paths[0]);
    if (paths.length > 1) deps.enqueue(paths.slice(1));
  }

  async function openFileDialog() {
    await openPaths(await invokePickMediaFile([...ALL_EXTS, ...PLAYLIST_EXTS]));
  }

  async function pickAudioFile() {
    await openPaths(
      await invokePickMediaFile(
        AUDIO_EXTS,
        locale.t("shell.files.filterAudio"),
      ),
    );
  }

  async function openConvertedFile(path: string) {
    await deps.loadFile(path);
  }

  return { openFileDialog, pickAudioFile, openConvertedFile };
}
