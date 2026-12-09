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

export function scanFolderHealth(folder: string): Promise<LibraryHealthReport> {
  return invoke("scan_folder_health", { folder });
}

export function scanFolderDuplicates(
  folder: string,
): Promise<LibraryDuplicateReport> {
  return invoke("scan_folder_duplicates", { folder });
}
