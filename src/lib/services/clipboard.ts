import type { LibraryViewInfo, MediaProperties } from "$lib/shared/types";
import { invokeCopyImageToClipboard } from "$lib/features/media/api";
import { locale } from "$lib/features/i18n/locale.svelte";
import { formatByteSize, formatMetaDate } from "$lib/shared/fileMeta";
import { getParentFolder } from "$lib/services/files";

export function showValue(v: string | undefined): string {
  return v && v.trim() ? v : locale.t("common.unknown");
}

export async function copyImageToClipboard(filePath: string): Promise<void> {
  await invokeCopyImageToClipboard(filePath);
}

export async function copyFrameToClipboard(
  videoEl: HTMLVideoElement,
): Promise<Blob> {
  if (
    videoEl.readyState < 2 ||
    videoEl.videoWidth <= 0 ||
    videoEl.videoHeight <= 0
  ) {
    throw new Error(locale.t("shell.clipboard.frameNotReady"));
  }
  const canvas = document.createElement("canvas");
  canvas.width = videoEl.videoWidth;
  canvas.height = videoEl.videoHeight;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error(locale.t("shell.clipboard.noCanvas"));
  ctx.drawImage(videoEl, 0, 0, canvas.width, canvas.height);

  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, "image/png"),
  );
  canvas.width = 0;
  canvas.height = 0;
  if (!blob) throw new Error(locale.t("shell.clipboard.encodeFailed"));

  if (typeof ClipboardItem === "undefined" || !navigator.clipboard?.write) {
    throw new Error(locale.t("shell.clipboard.imageUnavailable"));
  }
  await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
  return blob;
}

export async function copyPathToClipboard(filePath: string): Promise<void> {
  await copyTextToClipboard(filePath);
}

export async function copyTextToClipboard(text: string): Promise<void> {
  if (!navigator.clipboard?.writeText) {
    throw new Error(locale.t("shell.clipboard.textUnavailable"));
  }
  await navigator.clipboard.writeText(text);
}

export async function copyAllPropertiesToClipboard(
  fileName: string,
  filePath: string,
  isVideo: boolean,
  isPdf: boolean,
  isComic: boolean,
  fileExt: string,
  fileDimensions: string,
  fileSize: string,
  fileCreated: string,
  fileModified: string,
  durationDisplay: string,
  parentFolder: string,
  mediaProps: MediaProperties | null,
  pageCount = 0,
  privacyMode = false,
): Promise<void> {
  const typeLabel = isComic
    ? "Comic archive"
    : isPdf
      ? `Document (PDF)`
      : isVideo
        ? "Video"
        : "Image";
  const lines = [
    `Name: ${fileName}`,
    `Type: ${typeLabel} (${fileExt || "unknown"})`,
    `Container: ${showValue(mediaProps?.container)}`,
    `Video codec: ${showValue(mediaProps?.video_codec)}`,
    `Audio codec: ${showValue(mediaProps?.audio_codec)}`,
    `Pixel format: ${showValue(mediaProps?.pixel_format)}`,
    `Color space: ${showValue(mediaProps?.color_space)}`,
    `Color primaries: ${showValue(mediaProps?.color_primaries)}`,
    `Color transfer: ${showValue(mediaProps?.color_transfer)}`,
    `Bit depth: ${showValue(mediaProps?.bit_depth)}`,
    `Frame rate: ${showValue(mediaProps?.frame_rate)}`,
    `Dimensions: ${fileDimensions || "Unknown"}`,
    ...(pageCount > 0 ? [`Pages: ${pageCount}`] : []),
    ...(isVideo ? [`Duration: ${durationDisplay}`] : []),
    `Size: ${fileSize || "Unknown"}`,
    `Created: ${privacyMode ? "••••••••••••••••••" : fileCreated || "Unknown"}`,
    `Modified: ${privacyMode ? "••••••••••••••••••" : fileModified || "Unknown"}`,
    ...(privacyMode
      ? []
      : [
          `Folder: ${parentFolder || "Unknown"}`,
          `Path: ${filePath || "Unknown"}`,
        ]),
  ];
  await navigator.clipboard.writeText(lines.join("\n"));
}

export async function copyViewPropertiesToClipboard(
  info: LibraryViewInfo,
  privacyMode = false,
): Promise<void> {
  const masked = "••••••••••••••••••";
  const typeLabel =
    info.kind === "folder"
      ? "Folder"
      : info.kind === "recents"
        ? "Recents"
        : info.kind === "favorites"
          ? "Favorites"
          : "Collections";
  const lines = [`Type: ${typeLabel}`];

  if (info.kind === "collections") {
    lines.push(`Collections: ${info.collectionCount}`);
    lines.push(`Linked folders: ${info.linkedCollectionCount}`);
    lines.push(`Custom collections: ${info.customCollectionCount}`);
  } else {
    if (info.kind === "folder") {
      lines.push(`Name: ${info.name}`);
    }
    lines.push(`Files: ${info.fileCount}`);
    if (info.kind === "folder") {
      lines.push(`Folders: ${info.folderCount}`);
    }
    lines.push(`Size: ${formatByteSize(info.totalSize)}`);
    if (info.typeCounts.images > 0) {
      lines.push(`Images: ${info.typeCounts.images}`);
    }
    if (info.typeCounts.videos > 0) {
      lines.push(`Videos: ${info.typeCounts.videos}`);
    }
    if (info.typeCounts.audio > 0) {
      lines.push(`Audio: ${info.typeCounts.audio}`);
    }
    if (info.typeCounts.documents > 0) {
      lines.push(`Documents: ${info.typeCounts.documents}`);
    }
    if (info.kind === "folder") {
      lines.push(
        `Created: ${privacyMode ? masked : formatMetaDate(info.createdMs)}`,
      );
      lines.push(
        `Modified: ${privacyMode ? masked : formatMetaDate(info.modifiedMs)}`,
      );
      if (!privacyMode) {
        const parent = getParentFolder(info.path || "");
        if (parent) {
          lines.push(`Folder: ${parent}`);
        }
        lines.push(`Path: ${info.path || "Unknown"}`);
      }
    }
  }

  await navigator.clipboard.writeText(lines.join("\n"));
}
