import { invoke } from "@tauri-apps/api/core";

/** Native media picker; returns null when the user cancels. */
export async function invokePickMediaFile(
  extensions: string[],
  label = "Media",
): Promise<string | null> {
  return invoke("pick_media_file", { extensions, label });
}
