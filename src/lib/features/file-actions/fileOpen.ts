import { ALL_EXTS, AUDIO_EXTS, PLAYLIST_EXTS } from "$lib/shared/constants";
import { locale } from "$lib/features/i18n/locale.svelte";
import { invokePickMediaFile } from "./api";

export interface FileOpenDeps {
  loadFile: (path: string) => Promise<void>;
}

export function createFileOpenActions(deps: FileOpenDeps) {
  async function openFileDialog() {
    const selected = await invokePickMediaFile([...ALL_EXTS, ...PLAYLIST_EXTS]);
    if (selected) await deps.loadFile(selected);
  }

  async function pickAudioFile() {
    const selected = await invokePickMediaFile(
      AUDIO_EXTS,
      locale.t("shell.files.filterAudio"),
    );
    if (selected) await deps.loadFile(selected);
  }

  async function openConvertedFile(path: string) {
    await deps.loadFile(path);
  }

  return { openFileDialog, pickAudioFile, openConvertedFile };
}
