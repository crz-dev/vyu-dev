import { invokeGetAudioTags } from "$lib/features/media/api";
import type { AudioTags } from "$lib/shared/types";

function createAudioTags() {
  let current = $state<AudioTags | null>(null);
  let request = 0;

  async function load(path: string) {
    const id = ++request;
    if (!path) {
      current = null;
      return;
    }
    try {
      const tags = await invokeGetAudioTags(path);
      if (id === request) current = tags;
    } catch {
      if (id === request) current = null;
    }
  }

  function clear() {
    request++;
    current = null;
  }

  return {
    get current() {
      return current;
    },
    get title() {
      return current?.title ?? null;
    },
    get artist() {
      return current?.artist ?? null;
    },
    get album() {
      return current?.album ?? null;
    },
    get year() {
      return current?.year ?? null;
    },
    get genre() {
      return current?.genre ?? null;
    },
    get track() {
      return current?.track ?? null;
    },
    load,
    clear,
  };
}

export const audioTags = createAudioTags();

/** Compact secondary line for the audio views; skips a title that matches the filename. */
export function formatAudioTagLine(
  tags: AudioTags | null,
  fileName: string,
): string {
  if (!tags) return "";
  const stem = fileName.replace(/\.[^.]+$/, "").toLowerCase();
  const title =
    tags.title && tags.title.toLowerCase() !== stem ? tags.title : null;
  return [
    title,
    tags.artist,
    tags.album,
    tags.year ? `(${tags.year})` : null,
    tags.genre,
    tags.track ? `#${tags.track}` : null,
  ]
    .filter(Boolean)
    .join(" · ");
}
