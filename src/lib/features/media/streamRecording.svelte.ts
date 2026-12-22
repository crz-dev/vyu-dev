import { save } from "@tauri-apps/plugin-dialog";
import { showToast } from "$lib/components/toast.svelte";
import { locale } from "$lib/features/i18n/locale.svelte";
import {
  startNetworkRecording,
  stopNetworkRecording,
} from "$lib/features/network/api";
import { getFileName } from "$lib/services/files";

function createStreamRecording() {
  let active = $state(false);
  let starting = $state(false);
  let stopping = false;
  let sourceUrl = $state("");

  async function start(url: string, suggestedName: string) {
    if (active || starting) return;
    starting = true;
    try {
      const stem =
        suggestedName
          .replace(/\.[^.]+$/, "")
          .replace(/[<>:"/\\|?*]/g, "_")
          .trim() || "stream";
      const selected = await save({
        defaultPath: `${stem}-recording.mkv`,
        filters: [
          { name: "Matroska", extensions: ["mkv"] },
          { name: "MP4", extensions: ["mp4"] },
        ],
      });
      if (!selected) return;

      const target = /\.[a-z0-9]+$/i.test(selected)
        ? selected
        : `${selected}.mkv`;
      await startNetworkRecording(url, target);
      active = true;
      sourceUrl = url;
      showToast({
        message: locale.t("media.recording.started", {
          file: getFileName(target),
        }),
        color: "green",
      });
    } catch (error) {
      console.error("Failed to record the stream:", error);
      showToast({ message: locale.t("media.recording.failed"), color: "red" });
    } finally {
      starting = false;
    }
  }

  async function stop(silent = false) {
    if (!active || stopping) return;
    stopping = true;
    try {
      await stopNetworkRecording();
      if (!silent) {
        showToast({
          message: locale.t("media.recording.saved"),
          color: "green",
        });
      }
    } catch (error) {
      console.error("Failed to stop the stream recording:", error);
      if (!silent) {
        showToast({
          message: locale.t("media.recording.failed"),
          color: "red",
        });
      }
    } finally {
      active = false;
      sourceUrl = "";
      stopping = false;
    }
  }

  function toggle(url: string, suggestedName: string) {
    if (active) return stop();
    return start(url, suggestedName);
  }

  function stopIfSourceChanged(url: string) {
    if (active && sourceUrl !== url) void stop(true);
  }

  return {
    get active() {
      return active;
    },
    get starting() {
      return starting;
    },
    toggle,
    stop,
    stopIfSourceChanged,
  };
}

export const streamRecording = createStreamRecording();
