import { invoke } from "@tauri-apps/api/core";

export type OpticalDiscKind = "audio-cd" | "dvd" | "blu-ray" | "data" | "empty";

export type OpticalMediaKind = "video" | "audio";

export interface OpticalDrive {
  path: string;
  letter: string;
  label: string;
  hasMedia: boolean;
  kind: OpticalDiscKind;
}

export interface OpticalEntry {
  /** Real path for data discs, virtual `vyu-disc://` path otherwise. */
  path: string;
  mediaKind: OpticalMediaKind;
  number: number;
  label: string;
  durationSecs: number | null;
  sizeBytes: number | null;
}

export interface OpticalDisc {
  drive: string;
  letter: string;
  label: string;
  kind: OpticalDiscKind;
  encrypted: boolean;
  entries: OpticalEntry[];
}

export interface OpticalSource {
  kind: "url" | "file";
  url: string | null;
  path: string | null;
}

export function listOpticalDrives(): Promise<OpticalDrive[]> {
  return invoke("list_optical_drives");
}

export function readOpticalDisc(drive: string): Promise<OpticalDisc> {
  return invoke("read_optical_disc", { drive });
}

export function resolveOpticalEntry(path: string): Promise<OpticalSource> {
  return invoke("resolve_optical_entry", { path });
}
