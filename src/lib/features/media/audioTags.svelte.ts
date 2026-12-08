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
