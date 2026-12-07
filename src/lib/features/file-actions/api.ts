import { invoke } from "@tauri-apps/api/core";
import { locale } from "$lib/features/i18n/locale.svelte";

/** Native media picker; returns null when the user cancels. */
export async function invokePickMediaFile(
  extensions: string[],
  label?: string,
): Promise<string | null> {
  return invoke("pick_media_file", {
    extensions,
    label: label ?? locale.t("shell.files.filterMedia"),
  });
}
