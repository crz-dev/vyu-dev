import { save } from "@tauri-apps/plugin-dialog";
import { isTypingTarget } from "$lib/features/keybinds/keybindUtils";
import {
  isRemoteUrl,
  isUncPath,
  extensionForClipboardFile,
} from "$lib/shared/mediaKind";
import {
  invokeGetClipboardFilePath,
  invokeGetClipboardImagePath,
  invokeGetClipboardText,
  invokeCopyFile,
  invokeWriteTempFile,
} from "$lib/features/media/api";
import { arrayBufferToBase64 } from "$lib/shared/base64";
import { ALL_EXTS_SET } from "$lib/shared/constants";
import { getFileExt } from "$lib/services/files";
import { showToast } from "$lib/components/toast.svelte";
import { locale } from "$lib/features/i18n/locale.svelte";

export interface PasteDeps {
  loadFile: (path: string) => Promise<void>;
  openUrl: (url: string) => Promise<boolean>;
}

// Clipboard files are base64-encoded across IPC and held in memory, so refuse
// oversized payloads instead of letting a paste exhaust the process.
const MAX_PASTE_BYTES = 256 * 1024 * 1024;

export function createPasteHandler(deps: PasteDeps) {
  return async function handlePaste(e: ClipboardEvent) {
    if (isTypingTarget(e.target)) return;

    // A file copied in Explorer also arrives as a File blob in WebView2. Read
    // the real clipboard path first so the original file opens instead of
    // cloning its bytes into the app temp folder.
    try {
      const clipboardFile = await invokeGetClipboardFilePath();
      if (clipboardFile) {
        const ext = getFileExt(clipboardFile);
        if (ALL_EXTS_SET.has(ext)) {
          await deps.loadFile(clipboardFile);
          return;
        }
      }
    } catch {}

    const mediaItem = Array.from(e.clipboardData?.items ?? []).find(
      (item) =>
        item.kind === "file" &&
        (item.type.startsWith("image/") ||
          item.type.startsWith("video/") ||
          item.type.startsWith("audio/")),
    );
    if (mediaItem) {
      const file = mediaItem.getAsFile();
      if (file) {
        if (file.size > MAX_PASTE_BYTES) {
          showToast({
            message: locale.t("shell.files.pasteTooLarge"),
            color: "red",
          });
          return;
        }
        const ext = extensionForClipboardFile(file);
        const arrayBuffer = await file.arrayBuffer();
        try {
          const dest = await invokeWriteTempFile(
            arrayBufferToBase64(arrayBuffer),
            ext,
          );
          await deps.loadFile(dest);
          showToast({
            message: locale.t("shell.files.pasted"),
            color: "green",
            duration: 5000,
            actions: [
              {
                label: locale.t("common.save"),
                variant: "accent",
                icon: '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M19 21H5a2 2 0 01-2-2V5a2 2 0 012-2h11l5 5v11a2 2 0 01-2 2z"/><polyline points="17 21 17 13 7 13 7 21"/><polyline points="7 3 7 8 15 8"/></svg>',
                onClick: async () => {
                  const saveExt = getFileExt(dest) || ext;
                  const defaultName = `vyu-export-${Date.now()}.${saveExt}`;
                  const outputPath = await save({
                    defaultPath: defaultName,
                    filters: [
                      {
                        name: locale.t("shell.files.filterMedia"),
                        extensions: [saveExt],
                      },
                    ],
                  });
                  if (!outputPath) return;
                  try {
                    await invokeCopyFile(dest, outputPath);
                    showToast({
                      message: locale.t("shell.files.saved"),
                      color: "green",
                    });
                  } catch (err) {
                    console.error("Failed to save file:", err);
                    showToast({
                      message: locale.t("shell.files.saveFailed"),
                      color: "red",
                    });
                  }
                },
              },
            ],
          });
        } catch (err) {
          console.error("Failed to paste media:", err);
        }
      }
      return;
    }

    // Image-only clipboard (screenshot, or an image copied from Vyu itself).
    // WebView2 surfaces no File for native CF_DIB data, so the backend
    // materializes it as a PNG before the text fallback runs.
    try {
      const clipboardImage = await invokeGetClipboardImagePath();
      if (clipboardImage) {
        await deps.loadFile(clipboardImage);
        return;
      }
    } catch {}

    // WebView2's paste event has no data outside editable contexts, so the
    // clipboard text is read through the backend when the event is empty.
    const eventText = e.clipboardData?.getData("text/plain")?.trim();
    const text =
      eventText ||
      (await invokeGetClipboardText().catch(() => null))?.trim() ||
      "";
    if (text) {
      const lines = text.split(/\r?\n/).map((l) =>
        l
          .trim()
          .replace(/^file:\/\/\//, "")
          .replace(/^file:\/\//, ""),
      );
      const decoded = lines.map((l) => {
        try {
          return decodeURIComponent(l);
        } catch {
          return l;
        }
      });
      // A pasted UNC path names a network location. Media files keep the
      // existing direct-load path; folders open the network browser.
      const unc = decoded.find(
        (l) => isUncPath(l) && !ALL_EXTS_SET.has(getFileExt(l)),
      );
      if (unc) {
        await deps.openUrl(unc);
        return;
      }
      const url = decoded.find((l) => isRemoteUrl(l));
      if (url) {
        await deps.openUrl(url);
        return;
      }
      const match = decoded.find((l) => {
        if (l.includes("://")) return false;
        const ext = getFileExt(l);
        return ALL_EXTS_SET.has(ext);
      });
      if (match) {
        await deps.loadFile(match);
      }
    }
  };
}
