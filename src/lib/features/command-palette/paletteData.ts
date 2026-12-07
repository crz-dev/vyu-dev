export type FileKind = "none" | "image" | "video" | "audio" | "pdf" | "comic";

export type PaletteCategory = "general" | "playback" | "view" | "edit" | "file";

export interface PaletteCommand {
  id: string;
  label: string;
  category: PaletteCategory;
  kinds?: FileKind[];
  order?: number;
  run: () => void;
}

export interface PaletteActionMeta {
  category: PaletteCategory;
  kinds?: FileKind[];
  order?: number;
  requiresLibrary?: boolean;
}

const ANY_FILE: FileKind[] = ["image", "video", "audio", "pdf", "comic"];
const TIMED: FileKind[] = ["video", "audio"];
const VISUAL: FileKind[] = ["image", "video"];
const VIDEO: FileKind[] = ["video"];
const DOCUMENT: FileKind[] = ["pdf", "comic"];
const MEDIA: FileKind[] = ["image", "video", "audio"];
const EDITABLE: FileKind[] = ["image", "video", "pdf", "comic"];
const PDF: FileKind[] = ["pdf"];

export const CATEGORY_LABEL_KEYS: Record<PaletteCategory, string> = {
  general: "shell.commandPalette.categories.general",
  playback: "shell.commandPalette.categories.playback",
  view: "shell.commandPalette.categories.view",
  edit: "shell.commandPalette.categories.edit",
  file: "shell.commandPalette.categories.file",
};

export function categoryOrder(kind: FileKind): PaletteCategory[] {
  switch (kind) {
    case "video":
      return ["general", "playback", "edit", "view", "file"];
    case "audio":
      return ["general", "playback", "edit", "file"];
    case "image":
      return ["general", "edit", "playback", "view", "file"];
    case "pdf":
    case "comic":
      return ["general", "view", "edit", "file"];
    default:
      return ["general"];
  }
}

export function actionApplies(
  meta: PaletteActionMeta,
  kind: FileKind,
  libraryOpen: boolean,
): boolean {
  if (meta.requiresLibrary && !libraryOpen) return false;
  return !meta.kinds || meta.kinds.includes(kind);
}

export function commandApplies(
  command: PaletteCommand,
  kind: FileKind,
): boolean {
  return !command.kinds || command.kinds.includes(kind);
}

export const ACTION_META: Record<string, PaletteActionMeta> = {
  "open-file": { category: "general", order: 0 },
  "toggle-library": { category: "general", order: 1 },
  "close-file": { category: "general", order: 2, kinds: ANY_FILE },
  "toggle-sleep-timer": { category: "general", order: 5 },
  "show-shortcuts": { category: "general", order: 6 },
  panic: { category: "general", order: 7 },
  "library-search": { category: "general", order: 12, requiresLibrary: true },
  "reset-accessibility": { category: "general", order: 99 },

  "play-pause": { category: "playback", order: 0, kinds: TIMED },
  "seek-forward": { category: "playback", order: 1, kinds: TIMED },
  "seek-backward": { category: "playback", order: 2, kinds: TIMED },
  "volume-up": { category: "playback", order: 3, kinds: TIMED },
  "volume-down": { category: "playback", order: 4, kinds: TIMED },
  mute: { category: "playback", order: 5, kinds: TIMED },
  "speed-up": { category: "playback", order: 6, kinds: TIMED },
  "speed-down": { category: "playback", order: 7, kinds: TIMED },
  "next-audio-track": { category: "playback", order: 8, kinds: TIMED },
  "next-subtitle-track": { category: "playback", order: 9, kinds: VIDEO },
  "subtitle-delay-earlier": { category: "playback", order: 10, kinds: VIDEO },
  "subtitle-delay-later": { category: "playback", order: 11, kinds: VIDEO },
  "previous-chapter": { category: "playback", order: 12, kinds: TIMED },
  "next-chapter": { category: "playback", order: 13, kinds: TIMED },
  "jump-to-time": { category: "playback", order: 14, kinds: VIDEO },
  "frame-back": { category: "playback", order: 15, kinds: VIDEO },
  "frame-forward": { category: "playback", order: 16, kinds: VIDEO },
  "save-frame": { category: "playback", order: 17, kinds: VIDEO },
  "add-marker": { category: "playback", order: 18, kinds: TIMED },
  "loop-start": { category: "playback", order: 19, kinds: TIMED },
  "loop-end": { category: "playback", order: 20, kinds: TIMED },
  "clip-start": { category: "playback", order: 21, kinds: TIMED },
  "clip-end": { category: "playback", order: 22, kinds: TIMED },
  "cut-start": { category: "playback", order: 23, kinds: TIMED },
  "cut-end": { category: "playback", order: 24, kinds: TIMED },
  "toggle-slideshow": { category: "playback", order: 25, kinds: MEDIA },

  fullscreen: { category: "view", order: 0, kinds: ANY_FILE },
  "next-file": { category: "view", order: 10, kinds: ANY_FILE },
  "previous-file": { category: "view", order: 11, kinds: ANY_FILE },
  "first-file": { category: "view", order: 12, kinds: ANY_FILE },
  "last-file": { category: "view", order: 13, kinds: ANY_FILE },
  "zoom-in": { category: "view", order: 20, kinds: VISUAL },
  "zoom-out": { category: "view", order: 21, kinds: VISUAL },
  "zoom-reset": { category: "view", order: 22, kinds: VISUAL },
  "toggle-pip": { category: "view", order: 30, kinds: ANY_FILE },

  undo: { category: "edit", order: 10, kinds: VISUAL },
  compare: { category: "edit", order: 11, kinds: VISUAL },
  "rotate-media": { category: "edit", order: 12, kinds: VISUAL },

  "export-edits": { category: "file", order: 2, kinds: VISUAL },
  "delete-file": { category: "file", order: 3, kinds: ANY_FILE },
  "copy-path": { category: "file", order: 4, kinds: ANY_FILE },
};

export const DOCUMENT_KINDS = DOCUMENT;
export const EDITABLE_KINDS = EDITABLE;
export const VISUAL_KINDS = VISUAL;
export const TIMED_KINDS = TIMED;
export const ANY_FILE_KINDS = ANY_FILE;
export const PDF_KINDS = PDF;
