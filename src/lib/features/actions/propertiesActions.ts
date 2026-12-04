import {
  copyPathToClipboard,
  copyAllPropertiesToClipboard,
  copyViewPropertiesToClipboard,
} from "$lib/services/clipboard";
import {
  invokeOpenDirectory,
  invokeShowInExplorer,
} from "$lib/features/media/api";
import { getFileExt } from "$lib/services/files";
import type { LibraryViewInfo, MediaProperties } from "$lib/shared/types";
import { showToast } from "$lib/components/toast.svelte";
import { locale } from "$lib/features/i18n/locale.svelte";
import { library } from "$lib/features/library/library.svelte";

export interface PropertiesFileSnapshot {
  fileName: string;
  filePath: string;
  isVideo: boolean;
  isPdf: boolean;
  isComic: boolean;
  pageCount: number;
  fileDimensions: string;
  fileSize: string;
  fileCreated: string;
  fileModified: string;
  durationDisplay: string;
  mediaProps: MediaProperties | null;
}

export interface PropertiesActionsDeps {
  getFile: () => PropertiesFileSnapshot;
  getViewInfo: () => LibraryViewInfo | null;
  getParentFolder: (path: string) => string;
}

export function createPropertiesActions(deps: PropertiesActionsDeps) {
  async function propsCopyPath() {
    try {
      await copyPathToClipboard(deps.getFile().filePath);
      showToast({
        message: locale.t("shell.actions.copiedPath"),
        color: "yellow",
      });
    } catch {
      showToast({
        message: locale.t("shell.actions.copyPathFailed"),
        color: "red",
      });
    }
  }

  async function propsOpenFolder() {
    const filePath = deps.getFile().filePath;
    if (!filePath) return;
    try {
      await invokeShowInExplorer(filePath);
    } catch {}
  }

  async function propsCopyAll() {
    const f = deps.getFile();
    try {
      await copyAllPropertiesToClipboard(
        f.fileName,
        f.filePath,
        f.isVideo,
        f.isPdf,
        f.isComic,
        getFileExt(f.filePath),
        f.fileDimensions,
        f.fileSize,
        f.fileCreated,
        f.fileModified,
        f.durationDisplay,
        deps.getParentFolder(f.filePath),
        f.mediaProps,
        f.pageCount,
        library.privacyMode,
      );
      showToast({
        message: locale.t("shell.actions.copiedAll"),
        color: "yellow",
      });
    } catch {
      showToast({
        message: locale.t("shell.actions.copyAllFailed"),
        color: "red",
      });
    }
  }

  async function copyPropValue(value: string) {
    try {
      await navigator.clipboard.writeText(value);
      showToast({
        message: locale.t("shell.actions.copiedProperty"),
        color: "yellow",
      });
    } catch {
      showToast({
        message: locale.t("shell.actions.copyPropertyFailed"),
        color: "red",
      });
    }
  }

  async function viewPropsOpenFolder() {
    const info = deps.getViewInfo();
    if (!info || info.kind !== "folder" || !info.path) return;
    try {
      await invokeOpenDirectory(info.path);
    } catch {}
  }

  async function viewPropsCopyPath() {
    const info = deps.getViewInfo();
    if (!info?.path) return;
    try {
      await copyPathToClipboard(info.path);
      showToast({
        message: locale.t("shell.actions.copiedPath"),
        color: "yellow",
      });
    } catch {
      showToast({
        message: locale.t("shell.actions.copyPathFailed"),
        color: "red",
      });
    }
  }

  async function viewPropsCopyAll() {
    const info = deps.getViewInfo();
    if (!info) return;
    try {
      await copyViewPropertiesToClipboard(info, library.privacyMode);
      showToast({
        message: locale.t("shell.actions.copiedAll"),
        color: "yellow",
      });
    } catch {
      showToast({
        message: locale.t("shell.actions.copyAllFailed"),
        color: "red",
      });
    }
  }

  return {
    propsCopyPath,
    propsOpenFolder,
    propsCopyAll,
    copyPropValue,
    viewPropsOpenFolder,
    viewPropsCopyPath,
    viewPropsCopyAll,
  };
}
