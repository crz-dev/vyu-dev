import { invoke } from "@tauri-apps/api/core";
import { locale } from "$lib/features/i18n/locale.svelte";

export interface SystemConfig {
  hardwareAcceleration: boolean;
  launchMinimized: boolean;
  clearCacheOnExit: boolean;
  showTrayIcon: boolean;
  closeToTray: boolean;
}

export interface TrayMenuLabels {
  show: string;
  hide: string;
  playPause: string;
  next: string;
  previous: string;
  quit: string;
}

export interface RuntimeInfo {
  os: string;
  arch: string;
  exePath: string;
  args: string[];
  safeMode: boolean;
}

export interface RestartStatus {
  hardwareAcceleration: boolean;
}

export interface LoginStartState {
  supported: boolean;
  enabled: boolean;
}

export interface PowerStatus {
  supported: boolean;
  onBattery: boolean;
  percent: number;
  charging: boolean;
}

export interface CacheStats {
  thumbnails: number;
  displays: number;
  coverArt: number;
  total: number;
  thumbnailLimit: number;
}

export interface UpdateCheckResult {
  status: "update" | "current" | "no-releases" | "error";
  currentVersion: string;
  latestVersion: string | null;
  releaseUrl: string | null;
  message: string;
}

export function invokeGetSystemConfig(): Promise<SystemConfig> {
  return invoke("get_system_config");
}

export function invokeSetPipActive(active: boolean): Promise<void> {
  return invoke("set_pip_active", { active });
}

export function invokeSetPipBackground(active: boolean): Promise<void> {
  return invoke("set_pip_background", { active });
}

export function invokeRecoverPipWindow(): Promise<boolean> {
  return invoke("recover_pip_window");
}

export function invokeRevealWindow(): Promise<void> {
  return invoke("reveal_window");
}

export function invokeSetWindowBounds(
  x: number,
  y: number,
  width: number,
  height: number,
): Promise<void> {
  return invoke("set_window_bounds", { x, y, width, height });
}

export function invokeAnimateWindowBounds(
  x: number,
  y: number,
  width: number,
  height: number,
  durationMs: number,
): Promise<void> {
  return invoke("animate_window_bounds", { x, y, width, height, durationMs });
}

export function invokeGetRuntimeInfo(): Promise<RuntimeInfo> {
  return invoke("get_runtime_info");
}

export function invokeOpenDevTools(): Promise<void> {
  return invoke("open_devtools");
}

export function invokeGetSystemRestartStatus(): Promise<RestartStatus> {
  return invoke("get_system_restart_status");
}

export function invokeSetHardwareAcceleration(enabled: boolean): Promise<void> {
  return invoke("set_hardware_acceleration", { enabled });
}

export function invokeSetLaunchMinimized(enabled: boolean): Promise<void> {
  return invoke("set_launch_minimized", { enabled });
}

export function invokeSetClearCacheOnExit(enabled: boolean): Promise<void> {
  return invoke("set_clear_cache_on_exit", { enabled });
}

export function invokeSetShowTrayIcon(enabled: boolean): Promise<void> {
  return invoke("set_show_tray_icon", { enabled });
}

export function invokeSetCloseToTray(enabled: boolean): Promise<void> {
  return invoke("set_close_to_tray", { enabled });
}

export function invokeUpdateTrayMenu(labels: TrayMenuLabels): Promise<void> {
  return invoke("update_tray_menu", { labels });
}

export function invokeSetKeepAwake(
  mode: "none" | "system" | "display",
): Promise<void> {
  return invoke("set_keep_awake", { mode });
}

export function invokeGetPowerStatus(): Promise<PowerStatus> {
  return invoke("get_power_status");
}

export function invokeGetStartOnLogin(): Promise<LoginStartState> {
  return invoke("get_start_on_login");
}

export function invokeSetStartOnLogin(enabled: boolean): Promise<void> {
  return invoke("set_start_on_login", { enabled });
}

export function invokeGetExplorerContextMenu(): Promise<boolean> {
  return invoke("get_explorer_context_menu");
}

export function invokeSetExplorerContextMenu(enabled: boolean): Promise<void> {
  return invoke("set_explorer_context_menu", { enabled });
}

export function invokeGetCacheStats(): Promise<CacheStats> {
  return invoke("get_cache_stats");
}

export function invokeClearAllCaches(): Promise<number> {
  return invoke("clear_all_caches");
}

export function invokeOpenAppFolder(
  kind: "data" | "config" | "cache",
): Promise<void> {
  return invoke("open_app_folder", { kind });
}

export function invokeOpenDefaultAppsSettings(): Promise<void> {
  return invoke("open_default_apps_settings");
}

export function invokeRestartApp(): Promise<void> {
  return invoke("restart_app");
}

export function invokeRestartAppMode(safeMode: boolean): Promise<void> {
  return invoke("restart_app_mode", { safeMode });
}

export function invokeResetSystemIntegrations(): Promise<void> {
  return invoke("reset_system_integrations");
}

export function invokeCheckForUpdates(): Promise<UpdateCheckResult> {
  return invoke("check_for_updates");
}

/** Localized status text; the backend message is only used as error detail. */
export function updateStatusMessage(
  result: Pick<UpdateCheckResult, "status" | "message">,
): string {
  switch (result.status) {
    case "update":
      return locale.t("shell.update.available");
    case "current":
      return locale.t("shell.update.current");
    case "no-releases":
      return locale.t("shell.update.noReleases");
    case "error": {
      // The backend message already includes this English prefix; keep only
      // the dynamic detail so the localized key does not repeat it.
      const detail = result.message.replace(
        /^Could not check for updates:\s*/i,
        "",
      );
      return locale.t("shell.update.error", { error: detail });
    }
  }
}
