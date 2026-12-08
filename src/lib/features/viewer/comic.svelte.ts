import { convertFileSrc } from "@tauri-apps/api/core";
import {
  extractComicPage,
  listComicPages,
  ocrComicPage,
} from "$lib/features/media/api";
import { locale } from "$lib/features/i18n/locale.svelte";
import type {
  ComicMetadata,
  ComicOcrPage,
  ComicOcrWord,
  ComicPageInfo,
} from "$lib/shared/types";

export interface ComicPage extends ComicPageInfo {
  src: string;
  cachedPath: string;
  width: number;
  height: number;
}

export interface ComicFindRect {
  left: number;
  top: number;
  width: number;
  height: number;
  index: number;
}

export interface ComicFindHighlight {
  pageNum: number;
  rects: ComicFindRect[];
}

export interface ComicFindMatch extends ComicFindRect {
  pageNum: number;
}

export interface ComicState {
  pages: ComicPage[];
  pageCount: number;
  metadata: ComicMetadata;
  currentPage: number;
  loading: boolean;
  error: string;
  thumbs: Record<number, string>;
  showPagePanel: boolean;
  findOpen: boolean;
  findQuery: string;
  findResults: number;
  findCurrentIdx: number;
  findMatchCase: boolean;
  findWholeWord: boolean;
  findRegex: boolean;
  findIndexing: boolean;
  findScanned: number;
  findTotal: number;
  findError: string;
  findHighlights: ComicFindHighlight[];
  scrollRequest: number;
}

export type ComicStore = ReturnType<typeof createComic>;

const THUMB_SIZE = 320;
const MAX_CONCURRENT_EXTRACTIONS = 2;

function emptyComicMetadata(): ComicMetadata {
  return {
    title: null,
    series: null,
    number: null,
    year: null,
    genre: null,
    writer: null,
  };
}

export function createComic() {
  const state = $state<ComicState>({
    pages: [],
    pageCount: 0,
    metadata: emptyComicMetadata(),
    currentPage: 1,
    loading: false,
    error: "",
    thumbs: {},
    showPagePanel: false,
    findOpen: false,
    findQuery: "",
    findResults: 0,
    findCurrentIdx: 0,
    findMatchCase: false,
    findWholeWord: false,
    findRegex: false,
    findIndexing: false,
    findScanned: 0,
    findTotal: 0,
    findError: "",
    findHighlights: [],
    scrollRequest: 0,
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
    state.metadata = emptyComicMetadata();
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

  let findRunId = 0;
  let findMatches: ComicFindMatch[] = [];
  const ocrCache = new Map<number, ComicOcrPage>();
  const ocrRequests = new Map<number, Promise<ComicOcrPage>>();

  function resetFind(close: boolean): void {
    findRunId++;
    findMatches = [];
    ocrCache.clear();
    ocrRequests.clear();
    state.findResults = 0;
    state.findCurrentIdx = 0;
    state.findQuery = "";
    state.findHighlights = [];
    state.findIndexing = false;
    state.findScanned = 0;
    state.findTotal = 0;
    state.findError = "";
    if (close) state.findOpen = false;
  }

  function toggleFind(): void {
    state.findOpen = !state.findOpen;
    if (state.findOpen) {
      state.findError = "";
      return;
    }
    resetFind(false);
  }

  function ocrPage(index: number): Promise<ComicOcrPage> {
    const cached = ocrCache.get(index);
    if (cached) return Promise.resolve(cached);
    const pending = ocrRequests.get(index);
    if (pending) return pending;

    const gen = loadGen;
    const path = currentPath;
    const request = ocrComicPage(path, index)
      .then((page) => {
        if (gen === loadGen && path === currentPath) ocrCache.set(index, page);
        return page;
      })
      .finally(() => {
        ocrRequests.delete(index);
      });
    ocrRequests.set(index, request);
    return request;
  }

  function lineMatches(
    text: string,
    needle: string,
    regex: RegExp | null,
  ): { start: number; end: number }[] {
    const matches: { start: number; end: number }[] = [];
    const isWholeWord = (index: number, length: number) => {
      if (!state.findWholeWord) return true;
      const before = index > 0 ? text[index - 1] : "";
      const after = index + length < text.length ? text[index + length] : "";
      return (
        !/[\p{L}\p{N}\p{M}_]/u.test(before) &&
        !/[\p{L}\p{N}\p{M}_]/u.test(after)
      );
    };

    if (regex) {
      regex.lastIndex = 0;
      let match: RegExpExecArray | null;
      while ((match = regex.exec(text)) !== null) {
        const length = match[0].length;
        if (length === 0) {
          regex.lastIndex += 1;
          continue;
        }
        if (!isWholeWord(match.index, length)) continue;
        matches.push({ start: match.index, end: match.index + length });
      }
      return matches;
    }

    const haystack = state.findMatchCase ? text : text.toLowerCase();
    let index = 0;
    while ((index = haystack.indexOf(needle, index)) !== -1) {
      if (isWholeWord(index, needle.length)) {
        matches.push({ start: index, end: index + needle.length });
        index += needle.length;
      } else {
        index += 1;
      }
    }
    return matches;
  }

  function matchOcrPage(
    page: ComicOcrPage,
    needle: string,
    regex: RegExp | null,
  ): ComicFindRect[] {
    const lines = new Map<number, ComicOcrWord[]>();
    for (const word of page.words) {
      const line = lines.get(word.line);
      if (line) line.push(word);
      else lines.set(word.line, [word]);
    }

    const rects: ComicFindRect[] = [];
    for (const words of lines.values()) {
      let text = "";
      const spans: {
        start: number;
        end: number;
        word: ComicOcrWord;
      }[] = [];
      for (const word of words) {
        if (text) text += " ";
        const start = text.length;
        text += word.text;
        spans.push({ start, end: text.length, word });
      }
      for (const match of lineMatches(text, needle, regex)) {
        for (const span of spans) {
          if (span.end <= match.start || span.start >= match.end) continue;
          rects.push({
            left: span.word.left,
            top: span.word.top,
            width: span.word.width,
            height: span.word.height,
            index: 0,
          });
        }
      }
    }
    return rects;
  }

  async function findText(query: string): Promise<void> {
    const runId = ++findRunId;
    const gen = loadGen;
    const path = currentPath;
    const previousQuery = state.findQuery;
    const previousIndex = state.findCurrentIdx;
    const keepCurrent = previousQuery === query && previousIndex > 0;

    state.findQuery = query;
    state.findResults = 0;
    state.findCurrentIdx = 0;
    state.findHighlights = [];
    state.findError = "";
    state.findScanned = 0;
    state.findTotal = state.pageCount;
    state.findIndexing = false;
    findMatches = [];
    if (!query || !path || state.pageCount === 0 || state.loading) return;

    let regex: RegExp | null = null;
    if (state.findRegex) {
      try {
        regex = new RegExp(query, state.findMatchCase ? "g" : "gi");
      } catch {
        return;
      }
    }
    const needle = state.findMatchCase ? query : query.toLowerCase();
    state.findIndexing = true;

    for (let i = 1; i <= state.pageCount; i++) {
      if (runId !== findRunId || gen !== loadGen || path !== currentPath) {
        return;
      }
      state.findScanned = i;
      let page: ComicOcrPage;
      try {
        page = await ocrPage(i - 1);
      } catch (err) {
        if (runId !== findRunId || gen !== loadGen) return;
        const message = err instanceof Error ? err.message : String(err);
        const ocrUnavailable = message.includes("OCR_UNAVAILABLE");
        if (!ocrUnavailable) console.error("Comic search failed:", err);
        state.findError = ocrUnavailable
          ? locale.t("shell.viewer.comic.ocrUnavailable")
          : locale.t("shell.viewer.comic.searchFailed");
        state.findIndexing = false;
        return;
      }
      if (runId !== findRunId || gen !== loadGen || path !== currentPath) {
        return;
      }

      const rects = matchOcrPage(page, needle, regex);
      if (rects.length === 0) continue;

      rects.sort((a, b) => {
        const aCenter = a.top + a.height / 2;
        const bCenter = b.top + b.height / 2;
        const tolerance = Math.min(a.height, b.height) * 0.75;
        if (Math.abs(aCenter - bCenter) > tolerance) {
          return aCenter - bCenter;
        }
        return a.left - b.left;
      });
      const startIndex = state.findResults;
      rects.forEach((rect, offset) => {
        rect.index = startIndex + offset;
      });
      state.findResults += rects.length;
      state.findHighlights.push({ pageNum: i, rects });
      for (const rect of rects) {
        findMatches.push({ pageNum: i, ...rect });
      }
      if (state.findCurrentIdx === 0) state.findCurrentIdx = 1;
    }

    if (runId !== findRunId || gen !== loadGen) return;
    state.findIndexing = false;
    if (keepCurrent && findMatches.length > 0) {
      state.findCurrentIdx = Math.max(
        1,
        Math.min(previousIndex, findMatches.length),
      );
    }
  }

  function findNext(): void {
    if (findMatches.length === 0) return;
    const next =
      state.findCurrentIdx >= findMatches.length ? 0 : state.findCurrentIdx;
    state.findCurrentIdx = next + 1;
    setCurrentPage(findMatches[next].pageNum);
  }

  function findPrev(): void {
    if (findMatches.length === 0) return;
    const prev =
      state.findCurrentIdx <= 1
        ? findMatches.length - 1
        : state.findCurrentIdx - 2;
    state.findCurrentIdx = prev + 1;
    setCurrentPage(findMatches[prev].pageNum);
  }

  function setFindOption(option: "case" | "word" | "regex"): void {
    if (option === "case") {
      state.findMatchCase = !state.findMatchCase;
    } else if (option === "word") {
      state.findWholeWord = !state.findWholeWord;
    } else {
      state.findRegex = !state.findRegex;
    }
    if (state.findQuery) void findText(state.findQuery);
  }

  function findCurrentMatch(): ComicFindMatch | null {
    return findMatches[state.findCurrentIdx - 1] ?? null;
  }

  function findHighlightForPage(pageNum: number): ComicFindHighlight | null {
    return (
      state.findHighlights.find((entry) => entry.pageNum === pageNum) ?? null
    );
  }

  async function loadFile(path: string): Promise<void> {
    const gen = ++loadGen;
    currentPath = path;
    resetPages();
    resetFind(true);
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
      state.metadata = info.metadata;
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
    resetFind(true);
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
    state.scrollRequest++;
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
    toggleFind,
    findText,
    findNext,
    findPrev,
    setFindOption,
    findCurrentMatch,
    findHighlightForPage,
  };
}
