import { getCurrentWindow } from "@tauri-apps/api/window";
import { powerStatus } from "$lib/features/system/powerStatus.svelte";
import {
  clearLastFile as clearStoredLastFile,
  loadAlwaysOnTop,
  loadBatterySaverThumbnails,
  loadCheckUpdatesOnLaunch,
  loadExternalAppPaths,
  loadLastFile,
  loadStartupView,
  saveAlwaysOnTop,
  saveBatterySaverThumbnails,
  saveCheckUpdatesOnLaunch,
  saveExternalAppPath,
  saveLastFile,
  saveStartupView,
  type ExternalAppKind,
  type ExternalAppPaths,
  type StartupView,
} from "$lib/services/storage";

function createSystemPrefs() {
  let startupView = $state<StartupView>(loadStartupView());
  let alwaysOnTop = $state(loadAlwaysOnTop());
  let batterySaverThumbnails = $state(loadBatterySaverThumbnails());
  let checkUpdatesOnLaunch = $state(loadCheckUpdatesOnLaunch());
  let lastFile = $state(loadLastFile());
  let externalApps = $state<ExternalAppPaths>(loadExternalAppPaths());

  async function applyAlwaysOnTop() {
    if (typeof window === "undefined") return;
    try {
      await getCurrentWindow().setAlwaysOnTop(alwaysOnTop);
    } catch (e) {
      console.error("Failed to apply always-on-top:", e);
    }
  }

  function setStartupView(view: StartupView) {
    startupView = view;
    saveStartupView(view);
  }

  function setAlwaysOnTop(enabled: boolean) {
    alwaysOnTop = enabled;
    saveAlwaysOnTop(enabled);
    void applyAlwaysOnTop();
  }

  function setBatterySaverThumbnails(enabled: boolean) {
    batterySaverThumbnails = enabled;
    saveBatterySaverThumbnails(enabled);
  }

  function setCheckUpdatesOnLaunch(enabled: boolean) {
    checkUpdatesOnLaunch = enabled;
    saveCheckUpdatesOnLaunch(enabled);
  }

  function setLastFile(path: string) {
    lastFile = path;
    saveLastFile(path);
  }

  function clearLastFile() {
    lastFile = "";
    clearStoredLastFile();
  }

  function setExternalApp(kind: ExternalAppKind, path: string) {
    externalApps = { ...externalApps, [kind]: path };
    saveExternalAppPath(kind, path);
  }

  function clearExternalApps() {
    externalApps = { vlc: "", spotify: "", paint: "" };
    saveExternalAppPath("vlc", "");
    saveExternalAppPath("spotify", "");
    saveExternalAppPath("paint", "");
  }

  if (typeof window !== "undefined") {
    void applyAlwaysOnTop();
  }

  return {
    get startupView() {
      return startupView;
    },
    get reopenLastFile() {
      return startupView === "last-file";
    },
    get alwaysOnTop() {
      return alwaysOnTop;
    },
    get batterySaverThumbnails() {
      return batterySaverThumbnails;
    },
    get batterySaverActive() {
      return batterySaverThumbnails && powerStatus.onBattery;
    },
    get checkUpdatesOnLaunch() {
      return checkUpdatesOnLaunch;
    },
    get lastFile() {
      return lastFile;
    },
    get externalApps() {
      return externalApps;
    },
    setStartupView,
    setAlwaysOnTop,
    setBatterySaverThumbnails,
    setCheckUpdatesOnLaunch,
    setLastFile,
    clearLastFile,
    setExternalApp,
    clearExternalApps,
  };
}

export const systemPrefs = createSystemPrefs();
