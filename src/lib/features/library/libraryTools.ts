import { invoke } from "@tauri-apps/api/core";
import type {
  LibraryDuplicateReport,
  LibraryHealthReport,
} from "$lib/shared/types";

export type LibraryToolMode =
  | "properties"
  | "health"
  | "duplicates"
  | "collage";

export function scanFolderHealth(
  folder: string,
): Promise<LibraryHealthReport | null> {
  return invoke("scan_folder_health", { folder });
}

export function cancelLibraryScan(): Promise<void> {
  return invoke("cancel_library_scan");
}

export function scanFolderDuplicates(
  folder: string,
): Promise<LibraryDuplicateReport> {
  return invoke("scan_folder_duplicates", { folder });
}
