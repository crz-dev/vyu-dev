export type FileKind = "none" | "image" | "video" | "audio" | "pdf" | "comic";

export type PaletteCategory = "file" | "view" | "playback" | "edit" | "app";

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
  file: "shell.commandPalette.categories.file",
  view: "shell.commandPalette.categories.view",
  playback: "shell.commandPalette.categories.playback",
  edit: "shell.commandPalette.categories.edit",
  app: "shell.commandPalette.categories.app",
};

// One stable order for every media kind: predictable muscle memory beats
// per-kind reordering, and empty sections disappear on their own.
export const CATEGORY_ORDER: PaletteCategory[] = [
  "file",
  "view",
  "playback",
  "edit",
  "app",
];

export function actionApplies(
  meta: PaletteActionMeta,
  kind: FileKind,
): boolean {
  return !meta.kinds || meta.kinds.includes(kind);
}

export function commandApplies(
  command: PaletteCommand,
  kind: FileKind,
): boolean {
  return !command.kinds || command.kinds.includes(kind);
}

// Only actions listed here appear in the palette. Keybind actions without
// metadata stay fully functional but are left out of the palette on purpose.
export const ACTION_META: Record<string, PaletteActionMeta> = {
  // File: open/close, navigation, and file-level outputs.
  "open-file": { category: "file", order: 0 },
  "close-file": { category: "file", order: 1, kinds: ANY_FILE },
  "toggle-library": { category: "file", order: 3 },
  "next-file": { category: "file", order: 4, kinds: ANY_FILE },
  "previous-file": { category: "file", order: 5, kinds: ANY_FILE },
  "export-edits": { category: "file", order: 8, kinds: VISUAL },
  "copy-path": { category: "file", order: 10, kinds: ANY_FILE },
  "delete-file": { category: "file", order: 12, kinds: ANY_FILE },

  // View: display state for the current file.
  fullscreen: { category: "view", order: 0, kinds: ANY_FILE },
  "toggle-pip": { category: "view", order: 1, kinds: ANY_FILE },
  "zoom-reset": { category: "view", order: 2, kinds: VISUAL },

  // Playback: transport, tracks, and timed-media commands.
  "play-pause": { category: "playback", order: 0, kinds: TIMED },
  mute: { category: "playback", order: 1, kinds: TIMED },
  "next-audio-track": { category: "playback", order: 2, kinds: TIMED },
  "next-subtitle-track": { category: "playback", order: 3, kinds: VIDEO },
  "previous-chapter": { category: "playback", order: 4, kinds: TIMED },
  "next-chapter": { category: "playback", order: 5, kinds: TIMED },
  "jump-to-time": { category: "playback", order: 6, kinds: VIDEO },
  "save-frame": { category: "playback", order: 7, kinds: VIDEO },
  "add-marker": { category: "playback", order: 8, kinds: TIMED },
  "toggle-slideshow": { category: "playback", order: 12, kinds: MEDIA },
  "toggle-sleep-timer": { category: "playback", order: 13 },

  // Edit: persistent changes to the media.
  undo: { category: "edit", order: 0, kinds: VISUAL },
  "rotate-media": { category: "edit", order: 1, kinds: VISUAL },

  // App: settings, info, and safety.
  "show-shortcuts": { category: "app", order: 3 },
  panic: { category: "app", order: 4 },
};

export const DOCUMENT_KINDS = DOCUMENT;
export const EDITABLE_KINDS = EDITABLE;
export const VISUAL_KINDS = VISUAL;
export const TIMED_KINDS = TIMED;
export const ANY_FILE_KINDS = ANY_FILE;
export const PDF_KINDS = PDF;
