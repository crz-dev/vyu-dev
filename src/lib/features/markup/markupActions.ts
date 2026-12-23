import { save } from "@tauri-apps/plugin-dialog";
import {
  renderMarkupOnImage,
  renderMarkupOnCanvas,
  invokeApplyMarkupToPdf,
} from "$lib/features/media/api";
import { getFileExt, getParentFolder } from "$lib/services/files";
import { editing } from "$lib/features/editing/editing.svelte";
import { library } from "$lib/features/library/library.svelte";
import {
  invalidatePath,
  requestThumbnail,
} from "$lib/services/thumbnailCache.svelte";
import { markup } from "./markup.svelte";
import { showToast } from "$lib/components/toast.svelte";
import { locale } from "$lib/features/i18n/locale.svelte";

export interface MarkupActionsDeps {
  getFilePath: () => string;
  getFileName: () => string;
  loadFile: (path: string, refresh?: boolean) => Promise<void>;
  folderWatcher: {
    stopWatching: () => void;
    startWatching: (path: string) => void;
  };
  getPdfPageCanvas?: () => HTMLCanvasElement | null;
  getPdfRotation?: () => number;
  getIsComic?: () => boolean;
  getComicPagePath?: () => string;
}

export function createMarkupActions(deps: MarkupActionsDeps) {
  async function handleMarkupApply(keepBackup?: boolean) {
    // A PDF can have markup on other pages while the current one is empty.
    if (!deps.getIsComic?.() && markup.currentPage > 0) {
      await applyPdfMarkup(keepBackup);
      return;
    }
    if (markup.strokes.length === 0) return;
    if (deps.getIsComic?.()) {
      const saved = await exportComicPageMarkup();
      if (saved) markup.clearAllStrokes();
      return;
    }
    // The user can navigate while this runs; never write to the newer file.
    const path = deps.getFilePath();
    const strokes = [...markup.strokes];
    const { displayWidth, displayHeight } = markup;
    try {
      deps.folderWatcher.stopWatching();
      const shouldBackup = keepBackup ?? editing.backupMode === "always";
      if (shouldBackup) {
        await editing.backupOriginal(path, true);
      }
      await renderMarkupOnImage(
        path,
        strokes,
        path,
        displayWidth,
        displayHeight,
      );
      if (deps.getFilePath() === path) {
        markup.clearAllStrokes();
        await deps.loadFile(path, true);
      } else {
        markup.discardFileStrokes(path);
      }
      deps.folderWatcher.startWatching(
        getParentFolder(deps.getFilePath()) || "",
      );
      showToast({
        message: locale.t("editing.markup.toast.applied"),
        color: "green",
      });
    } catch (err) {
      deps.folderWatcher.startWatching(
        getParentFolder(deps.getFilePath()) || "",
      );
      const message =
        err instanceof Error
          ? err.message
          : locale.t("editing.markup.toast.applyFailed");
      showToast({ message, color: "red" });
    }
  }

  async function applyPdfMarkup(keepBackup?: boolean) {
    const path = deps.getFilePath();
    const viewRotation = deps.getPdfRotation?.() ?? 0;
    const pages = markup.collectAllPageStrokes();
    if (pages.every((p) => p.strokes.length === 0)) return;
    try {
      deps.folderWatcher.stopWatching();
      const shouldBackup = keepBackup ?? editing.backupMode === "always";
      if (shouldBackup) {
        await editing.backupOriginal(path, true);
      }
      await invokeApplyMarkupToPdf({
        filePath: path,
        viewRotation,
        pages,
      });
      if (deps.getFilePath() === path) {
        markup.clearAllStrokes();
        await deps.loadFile(path, true);
      } else {
        markup.discardFileStrokes(path);
      }
      deps.folderWatcher.startWatching(
        getParentFolder(deps.getFilePath()) || "",
      );
      showToast({
        message: locale.t("editing.markup.toast.applied"),
        color: "green",
      });
    } catch (err) {
      deps.folderWatcher.startWatching(
        getParentFolder(deps.getFilePath()) || "",
      );
      const message =
        err instanceof Error
          ? err.message
          : locale.t("editing.markup.toast.applyFailed");
      showToast({ message, color: "red" });
    }
  }

  async function handleMarkupExport() {
    if (markup.strokes.length === 0) return;
    if (deps.getIsComic?.()) {
      await exportComicPageMarkup();
      return;
    }
    if (markup.currentPage > 0) {
      await exportPdfPageMarkup();
      return;
    }
    try {
      const ext = getFileExt(deps.getFilePath()) || "png";
      const defaultName =
        deps.getFileName().replace(/\.[^.]+$/, "") + "_marked." + ext;
      const outputPath = await save({
        defaultPath: defaultName,
        filters: [
          { name: locale.t("editing.filter.image"), extensions: [ext] },
        ],
      });
      if (!outputPath) return;
      await renderMarkupOnImage(
        deps.getFilePath(),
        markup.strokes,
        outputPath,
        markup.displayWidth,
        markup.displayHeight,
      );
      invalidatePath(outputPath);
      requestThumbnail(outputPath);
      library.triggerRescan();
      showToast({
        message: locale.t("editing.markup.toast.exported"),
        color: "green",
      });
    } catch (err) {
      const message =
        err instanceof Error
          ? err.message
          : locale.t("editing.markup.toast.exportFailed");
      showToast({ message, color: "red" });
    }
  }

  async function exportComicPageMarkup(): Promise<boolean> {
    const pagePath = deps.getComicPagePath?.() ?? "";
    if (!pagePath) {
      showToast({
        message: locale.t("editing.markup.toast.exportFailed"),
        color: "red",
      });
      return false;
    }
    const pageNum = markup.currentPage > 0 ? markup.currentPage : 1;
    const outputPath = await save({
      defaultPath:
        deps.getFileName().replace(/\.[^.]+$/, "") + `_p${pageNum}_marked.png`,
      filters: [
        { name: locale.t("editing.filter.image"), extensions: ["png"] },
      ],
    });
    if (!outputPath) return false;

    try {
      await renderMarkupOnImage(
        pagePath,
        markup.strokes,
        outputPath,
        markup.displayWidth,
        markup.displayHeight,
      );
      invalidatePath(outputPath);
      requestThumbnail(outputPath);
      library.triggerRescan();
      showToast({
        message: locale.t("editing.markup.toast.exported"),
        color: "green",
      });
      return true;
    } catch (err) {
      const message =
        err instanceof Error
          ? err.message
          : locale.t("editing.markup.toast.exportFailed");
      showToast({ message, color: "red" });
      return false;
    }
  }

  async function exportPdfPageMarkup() {
    const pageCanvas = deps.getPdfPageCanvas?.();
    if (!pageCanvas) {
      showToast({
        message: locale.t("editing.markup.toast.noPdfPage"),
        color: "red",
      });
      return;
    }
    const outputPath = await save({
      defaultPath:
        deps.getFileName().replace(/\.[^.]+$/, "") +
        `_p${markup.currentPage}.png`,
      filters: [
        { name: locale.t("editing.filter.image"), extensions: ["png"] },
      ],
    });
    if (!outputPath) return;

    try {
      await renderMarkupOnCanvas(
        pageCanvas,
        markup.strokes,
        outputPath,
        markup.displayWidth,
        markup.displayHeight,
      );
      invalidatePath(outputPath);
      requestThumbnail(outputPath);
      library.triggerRescan();
      showToast({
        message: locale.t("editing.markup.toast.exported"),
        color: "green",
      });
    } catch (err) {
      const message =
        err instanceof Error
          ? err.message
          : locale.t("editing.markup.toast.exportFailed");
      showToast({ message, color: "red" });
    }
  }

  return { handleMarkupApply, handleMarkupExport };
}
