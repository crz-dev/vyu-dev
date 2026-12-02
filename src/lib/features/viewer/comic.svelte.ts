import { convertFileSrc } from "@tauri-apps/api/core";
import { extractComicPage, listComicPages } from "$lib/features/media/api";
import { locale } from "$lib/features/i18n/locale.svelte";
import type { ComicPageInfo } from "$lib/shared/types";

export interface ComicPage extends ComicPageInfo {
  src: string;
  cachedPath: string;
  width: number;
  height: number;
}

export interface ComicState {
  pages: ComicPage[];
  pageCount: number;
  currentPage: number;
  loading: boolean;
  error: string;
  thumbs: Record<number, string>;
  showPagePanel: boolean;
}

export type ComicStore = ReturnType<typeof createComic>;

const THUMB_SIZE = 320;
const MAX_CONCURRENT_EXTRACTIONS = 2;

export function createComic() {
  const state = $state<ComicState>({
    pages: [],
    pageCount: 0,
    currentPage: 1,
    loading: false,
    error: "",
    thumbs: {},
    showPagePanel: false,
  });

  let loadGen = 0;
  let currentPath = "";
  let srcNonce = 0;
  const pageRequests = new Map<number, Promise<string>>();
  const thumbRequests = new Map<number, Promise<string>>();
  let activeExtractions = 0;
  const extractionQueue: Array<() => void> = [];

  async function acquireExtractionSlot(): Promise<void> {
    if (activeExtractions < MAX_CONCURRENT_EXTRACTIONS) {
      activeExtractions++;
      return;
    }
    await new Promise<void>((resolve) => {
      extractionQueue.push(() => {
        activeExtractions++;
        resolve();
      });
    });
  }

  function releaseExtractionSlot(): void {
    activeExtractions = Math.max(0, activeExtractions - 1);
    extractionQueue.shift()?.();
  }

  function resetPages(): void {
    state.pages = [];
    state.pageCount = 0;
    state.currentPage = 1;
    state.thumbs = {};
    state.showPagePanel = false;
    pageRequests.clear();
    thumbRequests.clear();
  }

  async function ensurePage(index: number): Promise<string> {
    if (index < 0 || index >= state.pages.length) return "";
    const page = state.pages[index];
    if (page.src) return page.src;

    const pending = pageRequests.get(index);
    if (pending) return pending;

    const gen = loadGen;
    const path = currentPath;
    const request = (async () => {
      await acquireExtractionSlot();
      try {
        if (gen !== loadGen || path !== currentPath) return "";
        const cachedPath = await extractComicPage(path, index);
        if (!cachedPath || gen !== loadGen || path !== currentPath) return "";
        const src = `${convertFileSrc(cachedPath)}?v=${++srcNonce}`;
        const current = state.pages[index];
        if (current) {
          current.src = src;
          current.cachedPath = cachedPath;
        }
        return src;
      } finally {
        releaseExtractionSlot();
      }
    })()
      .catch((err) => {
        console.error("Comic page extraction failed:", err);
        return "";
      })
      .finally(() => {
        pageRequests.delete(index);
      });

    pageRequests.set(index, request);
    return request;
  }

  async function ensureThumb(index: number): Promise<string> {
    if (index < 0 || index >= state.pages.length) return "";
    const cached = state.thumbs[index];
    if (cached) return cached;

    const pending = thumbRequests.get(index);
    if (pending) return pending;

    const gen = loadGen;
    const path = currentPath;
    const request = (async () => {
      await acquireExtractionSlot();
      try {
        if (gen !== loadGen || path !== currentPath) return "";
        const cachedPath = await extractComicPage(path, index, THUMB_SIZE);
        if (!cachedPath || gen !== loadGen || path !== currentPath) return "";
        const src = `${convertFileSrc(cachedPath)}?v=${++srcNonce}`;
        state.thumbs[index] = src;
        return src;
      } finally {
        releaseExtractionSlot();
      }
    })()
      .catch((err) => {
        console.error("Comic thumbnail extraction failed:", err);
        return "";
      })
      .finally(() => {
        thumbRequests.delete(index);
      });

    thumbRequests.set(index, request);
    return request;
  }

  function ensureAround(index: number): void {
    void ensurePage(index);
    void ensurePage(index + 1);
    void ensurePage(index - 1);
  }

  function preloadThumbs(): void {
    const gen = loadGen;
    const run = async () => {
      // The first page also completes the full CBR extraction; starting the
      // rest after it prevents duplicate solid-archive decoding.
      await ensureThumb(0);
      let next = 1;
      const worker = async () => {
        while (gen === loadGen && next < state.pages.length) {
          const index = next++;
          await ensureThumb(index);
        }
      };
      for (let i = 0; i < 3; i++) void worker();
    };
    void run();
  }

  async function loadFile(path: string): Promise<void> {
    const gen = ++loadGen;
    currentPath = path;
    resetPages();
    state.loading = true;
    state.error = "";

    try {
      const info = await listComicPages(path);
      if (gen !== loadGen) return;
      state.pages = info.pages.map((page) => ({
        ...page,
        src: "",
        cachedPath: "",
        width: 0,
        height: 0,
      }));
      state.pageCount = info.pageCount;
      state.currentPage = 1;
      if (info.pageCount === 0) {
        state.loading = false;
        state.error = locale.t("shell.viewer.comic.loadFailed");
        return;
      }
      const firstPage = await ensurePage(0);
      if (gen !== loadGen) return;
      if (!firstPage) {
        state.loading = false;
        state.error = locale.t("shell.viewer.comic.loadFailed");
        return;
      }
      ensureAround(1);
      state.loading = false;
    } catch (err) {
      if (gen !== loadGen) return;
      state.loading = false;
      state.error = locale.t("shell.viewer.comic.loadFailed");
      console.error("Comic load failed:", err);
    }
  }

  function cleanup(): void {
    loadGen++;
    currentPath = "";
    resetPages();
    state.loading = false;
    state.error = "";
  }

  function setPageSize(index: number, width: number, height: number): void {
    const page = state.pages[index];
    if (!page) return;
    page.width = width;
    page.height = height;
  }

  function setCurrentPage(page: number): void {
    if (state.pageCount === 0) return;
    const next = Math.max(1, Math.min(state.pageCount, Math.round(page)));
    if (next === state.currentPage) return;
    state.currentPage = next;
    ensureAround(next);
  }

  function prevPage(): void {
    setCurrentPage(state.currentPage - 1);
  }

  function nextPage(): void {
    setCurrentPage(state.currentPage + 1);
  }

  function goToPage(page: number): void {
    setCurrentPage(page);
  }

  return {
    state,
    loadFile,
    cleanup,
    ensurePage,
    ensureThumb,
    ensureAround,
    preloadThumbs,
    setPageSize,
    setCurrentPage,
    prevPage,
    nextPage,
    goToPage,
  };
}
