import { invoke } from "@tauri-apps/api/core";

export interface NetworkEntry {
  name: string;
  url: string;
  isDir: boolean;
  size: number | null;
  modifiedMs: number | null;
}

export interface ResolvedNetworkSource {
  /** `path` for SMB (UNC), `url` for relayed sources, `directory` for browsing. */
  kind: "path" | "url" | "directory";
  path: string | null;
  url: string | null;
  sessionId: string | null;
  live: boolean;
  mediaKind: "video" | "audio" | "image" | "document" | "comic" | "directory";
  name: string;
}

export function resolveNetworkSource(
  url: string,
): Promise<ResolvedNetworkSource> {
  return invoke("resolve_network_source", { url });
}

export function listNetworkDirectory(url: string): Promise<NetworkEntry[]> {
  return invoke("list_network_directory", { url });
}

export function networkFileUrl(path: string): Promise<string> {
  return invoke("network_file_url", { path });
}

export function releaseNetworkFile(url: string): Promise<void> {
  return invoke("release_network_file", { url });
}

/** Hide any user:password@ login part before showing a network link. */
export function sanitizeNetworkUrl(url: string): string {
  return url.replace(/^([a-z][a-z0-9+.-]*:\/\/)(?:[^/@]*@)/i, "$1");
}

export function stopNetworkStream(sessionId: string): Promise<void> {
  return invoke("stop_network_stream", { sessionId });
}

export function stopAllNetworkStreams(): Promise<void> {
  return invoke("stop_all_network_streams");
}

export function startNetworkRecording(
  url: string,
  outputPath: string,
): Promise<void> {
  return invoke("start_network_recording", { url, outputPath });
}

export function stopNetworkRecording(): Promise<void> {
  return invoke("stop_network_recording");
}
