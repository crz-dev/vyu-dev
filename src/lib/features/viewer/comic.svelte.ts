import { convertFileSrc } from "@tauri-apps/api/core";
import { extractComicPage, listComicPages } from "$lib/features/media/api";
import { locale } from "$lib/features/i18n/locale.svelte";
import type { ComicPageInfo } from "$lib/shared/types";

export interface ComicPage extends ComicPageInfo {
  src: string;
  width: number;
  height: number;
}

export interface ComicState {
  pages: ComicPage[];
  pageCount: number;
  currentPage: number;
  loading: boolean;
  error: string;
  scale: number;
  fitWidth: boolean;
}

export type ComicStore = ReturnType<typeof createComic>;

const MIN_SCALE = 0.5;
const MAX_SCALE = 4;

export function createComic() {
  const state = $state<ComicState>({
    pages: [],
    pageCount: 0,
    currentPage: 1,
    loading: false,
    error: "",
    scale: 1,
    fitWidth: true,
  });

  let loadGen = 0;
  let currentPath = "";
  let srcNonce = 0;
  const pageRequests = new Map<number, Promise<string>>();

  function clampScale(scale: number): number {
    return Math.max(MIN_SCALE, Math.min(MAX_SCALE, scale));
  }

  function resetPages(): void {
    state.pages = [];
    state.pageCount = 0;
    state.currentPage = 1;
    pageRequests.clear();
  }

  async function ensurePage(index: number): Promise<string> {
    if (index < 0 || index >= state.pages.length) return "";
    const page = state.pages[index];
    if (page.src) return page.src;

    const pending = pageRequests.get(index);
    if (pending) return pending;

    const gen = loadGen;
    const path = currentPath;
    const request = extractComicPage(path, index)
      .then((cachedPath) => {
        if (!cachedPath || gen !== loadGen || path !== currentPath) return "";
        const src = `${convertFileSrc(cachedPath)}?v=${++srcNonce}`;
        const current = state.pages[index];
        if (current) current.src = src;
        return src;
      })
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

  function ensureAround(index: number): void {
    void ensurePage(index);
    void ensurePage(index + 1);
    void ensurePage(index - 1);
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

  function setScale(scale: number): void {
    state.scale = clampScale(scale);
    state.fitWidth = false;
  }

  function zoomIn(): void {
    setScale(state.scale + 0.15);
  }

  function zoomOut(): void {
    setScale(state.scale - 0.15);
  }

  function toggleFitWidth(): void {
    state.fitWidth = !state.fitWidth;
    if (state.fitWidth) state.scale = 1;
  }

  function resetZoom(): void {
    state.scale = 1;
    state.fitWidth = true;
  }

  return {
    state,
    loadFile,
    cleanup,
    ensurePage,
    ensureAround,
    setPageSize,
    setCurrentPage,
    prevPage,
    nextPage,
    goToPage,
    setScale,
    zoomIn,
    zoomOut,
    toggleFitWidth,
    resetZoom,
  };
}
