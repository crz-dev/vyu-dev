import { convertFileSrc } from "@tauri-apps/api/core";
import { untrack } from "svelte";
import {
  getCached,
  invalidatePath,
  registerDocumentThumbnailRenderer,
  setCached,
} from "$lib/services/thumbnailCache.svelte";
import type { DocumentThumbnailResult } from "$lib/services/thumbnailCache.svelte";
import {
  invokeRemoveThumbnail,
  invokeStoreThumbnail,
} from "$lib/features/media/api";
import { loadPdfNightMode, savePdfNightMode } from "$lib/services/storage";
import {
  deletePdfBookmarks,
  loadPdfBookmarks,
  savePdfBookmarks,
} from "$lib/services/database";
import { DRAW_COLORS } from "$lib/features/markup/markup.svelte";
import { locale } from "$lib/features/i18n/locale.svelte";
import type {
  PDFDocumentLoadingTask,
  PDFDocumentProxy,
  PDFPageProxy,
  RefProxy,
  RenderTask,
} from "pdfjs-dist/types/src/display/api";
import type { PdfDocumentMeta } from "$lib/shared/types";

// Standalone PDF page 1 thumbnail generator.
// Used by library and thumbnail bar when the backend (FFmpeg) can't handle PDFs.
const PDF_THUMB_CONCURRENT = 2;
const PDF_THUMB_TIMEOUT_MS = 15_000;
let pdfThumbActive = 0;
let pdfThumbQueue: Array<() => void> = [];
const pdfThumbRequests = new Map<string, Promise<DocumentThumbnailResult>>();
// Paths already reported as locked, so we only prune stale cache entries once.
const lockedPdfPaths = new Set<string>();

async function acquirePdfSlot(): Promise<void> {
  if (pdfThumbActive < PDF_THUMB_CONCURRENT) {
    pdfThumbActive++;
    return;
  }
  // releasePdfSlot hands the slot directly to the next waiter, so the
  // active count stays unchanged across the handoff.
  await new Promise<void>((resolve) => pdfThumbQueue.push(resolve));
}

function releasePdfSlot(): void {
  const next = pdfThumbQueue.shift();
  if (next) {
    next();
    return;
  }
  pdfThumbActive = Math.max(0, pdfThumbActive - 1);
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("PDF thumbnail timed out")), ms);
  });
  return Promise.race([promise, timeout]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

function isPdfPasswordError(err: unknown): boolean {
  return (
    typeof err === "object" &&
    err !== null &&
    (err as { name?: unknown }).name === "PasswordException"
  );
}

async function renderPdfThumbnail(
  path: string,
  size: number,
): Promise<DocumentThumbnailResult> {
  await acquirePdfSlot();
  let loadingTask: PDFDocumentLoadingTask | null = null;
  let pdfDoc: PDFDocumentProxy | null = null;
  let renderTask: RenderTask | null = null;
  try {
    const pdfjsLib = await import("pdfjs-dist/build/pdf.mjs");
    const pdfjsWorker = await import("pdfjs-dist/build/pdf.worker.min.mjs");
    globalThis.pdfjsWorker = pdfjsWorker;
    pdfjsLib.GlobalWorkerOptions.workerSrc = ".";

    const url = convertFileSrc(path);
    loadingTask = pdfjsLib.getDocument({
      url,
      enableXfa: true,
      disableAutoFetch: false,
    });
    pdfDoc = await withTimeout(loadingTask.promise, PDF_THUMB_TIMEOUT_MS);

    const page = await withTimeout(pdfDoc.getPage(1), PDF_THUMB_TIMEOUT_MS);
    const vp = page.getViewport({ scale: 1 });
    const scale = size / Math.max(vp.width, vp.height);
    const renderVp = page.getViewport({ scale });

    const canvas = document.createElement("canvas");
    canvas.width = Math.floor(renderVp.width);
    canvas.height = Math.floor(renderVp.height);
    const ctx = canvas.getContext("2d");
    if (!ctx) return { kind: "failed" };

    renderTask = page.render({ canvasContext: ctx, viewport: renderVp });
    await withTimeout(renderTask.promise, PDF_THUMB_TIMEOUT_MS);
    renderTask = null;
    return { kind: "ready", dataUrl: canvas.toDataURL("image/jpeg", 0.7) };
  } catch (err) {
    if (isPdfPasswordError(err)) {
      // Never cache or keep a preview for a locked document. Pruning may find
      // entries left by an older build or a previous unlocked session.
      invalidatePath(path);
      if (!lockedPdfPaths.has(path)) {
        lockedPdfPaths.add(path);
        void invokeRemoveThumbnail(path).catch(() => {});
      }
      return { kind: "locked" };
    }
    return { kind: "failed" };
  } finally {
    // Release the slot before cleanup so a slow destroy cannot block others.
    releasePdfSlot();
    if (renderTask) {
      try {
        renderTask.cancel();
      } catch {
        // Ignore cancellation errors during teardown.
      }
      renderTask = null;
    }
    if (pdfDoc) {
      void pdfDoc.destroy().catch(() => {});
    } else if (loadingTask) {
      void loadingTask.destroy().catch(() => {});
    }
  }
}

export function generatePdfThumbnail(
  path: string,
  size: number,
): Promise<DocumentThumbnailResult> {
  const cached = getCached(path, size);
  if (cached) return Promise.resolve({ kind: "ready", dataUrl: cached });

  const key = `${path}\0${size}`;
  const existing = pdfThumbRequests.get(key);
  if (existing) return existing;

  const request = renderPdfThumbnail(path, size)
    .then((result) => {
      if (result.kind === "ready" && result.dataUrl) {
        lockedPdfPaths.delete(path);
        setCached(path, size, result.dataUrl);
        // Persist so later sessions can return it from the backend cache.
        void invokeStoreThumbnail(path, size, result.dataUrl).catch(() => {});
      }
      return result;
    })
    .finally(() => {
      pdfThumbRequests.delete(key);
    });

  pdfThumbRequests.set(key, request);
  return request;
}

// Let the shared thumbnail service route PDFs here instead of the backend.
registerDocumentThumbnailRenderer(generatePdfThumbnail);

export interface PdfLink {
  left: number;
  top: number;
  width: number;
  height: number;
  dest: string | unknown[] | null;
}

export interface PdfOutlineEntry {
  title: string;
  pageNum: number;
  depth: number;
}

export interface PdfPage {
  pageNum: number;
  canvasRef: HTMLCanvasElement | null;
  textLayerRef: HTMLDivElement | null;
  annotationsRef: HTMLDivElement | null;
  rendered: boolean;
  width: number;
  height: number;
  pageHeight: number;
  links: PdfLink[];
}

export interface PdfPasswordPrompt {
  visible: boolean;
  incorrect: boolean;
}

export interface PdfRedactionRect {
  id: number;
  pageNum: number;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface PdfRedactionPageImage {
  pageNum: number;
  dataBase64: string;
  width: number;
  height: number;
  widthPt: number;
  heightPt: number;
}

export interface FindHighlight {
  pageNum: number;
  rects: {
    left: number;
    top: number;
    width: number;
    height: number;
    index: number;
  }[];
}

export interface PdfBookmark {
  page: number;
  color: string;
  title: string;
}

export const PDF_BOOKMARK_COLORS = DRAW_COLORS.filter(
  (color) => !["#000000", "#888888", "#ffffff"].includes(color),
);

function emptyPdfDocumentMeta(): PdfDocumentMeta {
  return {
    title: "",
    author: "",
    subject: "",
    keywords: "",
    creator: "",
    producer: "",
    creationDate: "",
    modificationDate: "",
    linearized: null,
  };
}

export interface PdfState {
  pages: PdfPage[];
  scale: number;
  fitScale: number;
  autoFit: boolean;
  fitWidth: boolean;
  rotation: number;
  dualPage: boolean;
  singlePage: boolean;
  nightMode: boolean;
  encrypted: boolean;
  passwordPrompt: PdfPasswordPrompt;
  formDirty: boolean;
  redactActive: boolean;
  redactions: PdfRedactionRect[];
  redactionConfirmOpen: boolean;
  signatureOpen: boolean;
  pageCount: number;
  currentPage: number;
  loading: boolean;
  error: string;
  findOpen: boolean;
  findQuery: string;
  findResults: number;
  findCurrentIdx: number;
  findMatchPages: number[];
  findHighlights: FindHighlight[];
  findMatchCase: boolean;
  findWholeWord: boolean;
  findRegex: boolean;
  showPagePanel: boolean;
  panelTab: "pages" | "outline";
  outline: PdfOutlineEntry[];
  pdfVersion: string;
  pdfPageSize: string;
  documentInfo: string;
  documentMeta: PdfDocumentMeta;
  resumePage: number | null;
  bookmarks: PdfBookmark[];
}

const RENDER_DEBOUNCE_MS = 60;
// Wait briefly before fetching a page proxy so a page that only flashes past
// during a fast scroll is never parsed or rendered.
const PAGE_LOAD_DEBOUNCE_MS = 80;
const LOAD_TIMEOUT_MS = 45_000;
// Jumps longer than this animate with the viewport work suppressed; short
// jumps keep the native smooth scroll.
const SMOOTH_PAGE_JUMP_MAX = 3;
// Duration for a long, work-suppressed page jump.
const SMOOTH_JUMP_MS = 400;
// Keep a couple of pages around the viewport prepared so ordinary scrolling
// does not show a blank page at the edge.
const PAGE_PREFETCH_MARGIN = "1200px 0px";
// Vertical gap between page rows; keep in sync with .pdf-page-separator margin.
const PAGE_SEP = 25;
// Horizontal gap between the two pages of a spread.
const PAGE_GAP = 12;
type PdfJsModule = typeof import("pdfjs-dist/build/pdf.mjs");
type PdfTextContent = Awaited<ReturnType<PDFPageProxy["getTextContent"]>>;
type TextLayerTask = {
  cancel: () => void;
  render: () => Promise<void>;
};

export function groupPdfRows(pages: PdfPage[], dual: boolean): PdfPage[][] {
  if (!dual) return pages.map((page) => [page]);
  const rows: PdfPage[][] = [];
  for (let i = 0; i < pages.length; i += 2) {
    rows.push(pages.slice(i, i + 2));
  }
  return rows;
}

export type PdfStore = ReturnType<typeof createPdf>;

export function createPdf() {
  const state = $state<PdfState>({
    pages: [],
    scale: 1.0,
    fitScale: 1.0,
    autoFit: true,
    fitWidth: false,
    rotation: 0,
    dualPage: false,
    singlePage: false,
    nightMode: loadPdfNightMode(),
    encrypted: false,
    passwordPrompt: { visible: false, incorrect: false },
    formDirty: false,
    redactActive: false,
    redactions: [],
    redactionConfirmOpen: false,
    signatureOpen: false,
    pageCount: 0,
    currentPage: 1,
    loading: false,
    error: "",
    findOpen: false,
    findQuery: "",
    findResults: 0,
    findCurrentIdx: 0,
    findMatchPages: [],
    findHighlights: [],
    findMatchCase: false,
    findWholeWord: false,
    findRegex: false,
    showPagePanel: false,
    panelTab: "pages",
    outline: [],
    pdfVersion: "",
    pdfPageSize: "",
    documentInfo: "",
    documentMeta: emptyPdfDocumentMeta(),
    resumePage: null,
    bookmarks: [],
  });

  let pdfDoc: PDFDocumentProxy | null = null;
  let pdfjsLib: PdfJsModule | null = null;
  let loadingTaskRef: PDFDocumentLoadingTask | null = null;
  let passwordCallback: ((password: string) => void) | null = null;
  let observer: IntersectionObserver | null = null;
  let renderTimers: Map<number, ReturnType<typeof setTimeout>> = new Map();
  let loadTimers: Map<number, ReturnType<typeof setTimeout>> = new Map();
  let textContentCache: Map<number, PdfTextContent> = new Map();
  let textLayerTasks: Map<number, TextLayerTask> = new Map();
  let textLayerVersions: Map<number, number> = new Map();
  let annotationLayerVersions: Map<number, number> = new Map();
  let pageProxies: Map<number, PDFPageProxy> = new Map();
  let pageLoads: Map<number, Promise<PDFPageProxy | null>> = new Map();
  let visibleCanvases: Set<HTMLCanvasElement> = new Set();
  let canvasPages: WeakMap<HTMLCanvasElement, PdfPage> = new WeakMap();
  let currentPageFrame = 0;
  let jumpActive = false;
  let jumpFrame = 0;
  let jumpCancelHandler: (() => void) | null = null;
  let jumpPrevScrollBehavior = "";
  let annotationCache: Map<number, unknown[]> = new Map();
  let redactionId = 0;
  let pdfContainerEl: HTMLElement | null = null;
  let scrollHandler: ((e: Event) => void) | null = null;
  let currentFilePath = "";
  let disposed = false;
  let loadGen = 0;
  let sourceNonce = 0;

  function setContainer(el: HTMLElement | null) {
    pdfContainerEl = el;
  }

  function clampScale(value: number): number {
    return Math.max(0.25, Math.min(5, value));
  }

  function isDualLayout(): boolean {
    return state.dualPage;
  }

  function layoutRows(): { pages: PdfPage[]; width: number; height: number }[] {
    return groupPdfRows(state.pages, isDualLayout()).map((pages) => {
      let width = 0;
      let height = 0;
      for (const page of pages) {
        width += page.width + (width > 0 ? PAGE_GAP : 0);
        height = Math.max(height, page.height);
      }
      return { pages, width, height };
    });
  }

  function updateCanvasStyles() {
    for (const page of state.pages) {
      const canvas = page.canvasRef;
      if (!canvas || page.width <= 0 || page.height <= 0) continue;
      canvas.style.width = `${page.width * state.scale}px`;
      canvas.style.height = `${page.height * state.scale}px`;
    }
  }

  function clearTextLayer(pageNum: number): void {
    textLayerVersions.set(pageNum, (textLayerVersions.get(pageNum) ?? 0) + 1);
    textLayerTasks.get(pageNum)?.cancel();
    textLayerTasks.delete(pageNum);
    const page = state.pages.find((item) => item.pageNum === pageNum);
    page?.textLayerRef?.replaceChildren();
  }

  function clearAnnotationLayer(pageNum: number): void {
    annotationLayerVersions.set(
      pageNum,
      (annotationLayerVersions.get(pageNum) ?? 0) + 1,
    );
    const page = state.pages.find((item) => item.pageNum === pageNum);
    page?.annotationsRef?.replaceChildren();
  }

  async function getPageAnnotations(
    pdfPage: PDFPageProxy,
    pageNum: number,
  ): Promise<unknown[] | null> {
    const cached = annotationCache.get(pageNum);
    if (cached) return cached;
    if (!pdfDoc || disposed) return null;
    const documentRef = pdfDoc;
    try {
      const annotations = (await pdfPage.getAnnotations({
        intent: "display",
      })) as unknown[];
      if (disposed || pdfDoc !== documentRef) return null;
      annotationCache.set(pageNum, annotations);
      return annotations;
    } catch {
      return null;
    }
  }

  async function renderAnnotationLayer(
    pdfPage: PDFPageProxy,
    page: PdfPage,
  ): Promise<void> {
    const container = page.annotationsRef;
    const lib = pdfjsLib;
    const documentRef = pdfDoc;
    if (!container || !lib || !documentRef || disposed) return;

    clearAnnotationLayer(page.pageNum);
    const version = annotationLayerVersions.get(page.pageNum) ?? 0;
    const annotations = await getPageAnnotations(pdfPage, page.pageNum);
    if (
      !annotations ||
      disposed ||
      pdfDoc !== documentRef ||
      annotationLayerVersions.get(page.pageNum) !== version ||
      page.annotationsRef !== container
    ) {
      return;
    }

    const visible = annotations.filter((item) => {
      const annotation = item as { subtype?: string; noHTML?: boolean };
      return annotation.subtype !== "Link" && !annotation.noHTML;
    });
    if (visible.length === 0) return;

    container.style.setProperty("--scale-factor", String(state.scale));
    const viewport = pdfPage.getViewport({
      scale: state.scale,
      rotation: pageRotation(pdfPage),
    });

    try {
      const layer = new lib.AnnotationLayer({
        div: container,
        accessibilityManager: undefined,
        annotationCanvasMap: undefined,
        annotationEditorUIManager: undefined,
        page: pdfPage,
        viewport: viewport.clone({ dontFlip: true }),
        structTreeLayer: undefined,
      });
      await layer.render({
        viewport,
        div: container,
        annotations: visible,
        page: pdfPage,
        linkService: {
          addLinkAttributes() {},
          getDestinationHash: () => "",
          getAnchorUrl: () => "",
          setHash() {},
          executeNamedAction() {},
          executeAction() {},
          goToDestination() {},
        } as never,
        annotationStorage: documentRef.annotationStorage,
        renderForms: true,
      });
      if (state.encrypted) {
        container.classList.add("readonly");
        for (const field of container.querySelectorAll<
          HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement
        >("input, textarea, select")) {
          field.disabled = true;
        }
      } else {
        container.classList.remove("readonly");
      }
    } catch (err) {
      if (annotationLayerVersions.get(page.pageNum) === version && !disposed) {
        console.error(
          `Failed to render PDF annotation layer ${page.pageNum}:`,
          err,
        );
      }
    }
  }

  function applyScale(value: number, autoFit: boolean) {
    const newScale = autoFit ? value : clampScale(value);
    // Manual zoom leaves any fit mode; the menu should stop showing Fit width.
    if (!autoFit) state.fitWidth = false;
    if (state.scale === newScale && state.autoFit === autoFit) return;

    state.scale = newScale;
    state.autoFit = autoFit;
    updateCanvasStyles();

    for (const page of state.pages) {
      clearTextLayer(page.pageNum);
      clearAnnotationLayer(page.pageNum);
      page.rendered = false;
      page.links = [];
    }
    if (observer && pdfContainerEl) {
      for (const page of state.pages) {
        if (page.canvasRef) {
          canvasPages.set(page.canvasRef, page);
          observer.observe(page.canvasRef);
        }
      }
    }
    renderVisiblePages();
    if (state.findQuery) {
      findText(state.findQuery);
    }
  }

  function setScale(val: number) {
    applyScale(val, false);
  }

  function fitToScreen(containerWidth: number, containerHeight: number) {
    if (containerWidth <= 0 || containerHeight <= 0) return;

    let maxWidth = 0;
    let maxHeight = 0;
    for (const row of layoutRows()) {
      maxWidth = Math.max(maxWidth, row.width);
      maxHeight = Math.max(maxHeight, row.height);
    }
    if (maxWidth <= 0 || maxHeight <= 0) return;

    const widthScale = containerWidth / maxWidth;
    const fitScale = state.fitWidth
      ? Math.min(10, widthScale)
      : Math.min(10, widthScale, containerHeight / maxHeight);
    if (!Number.isFinite(fitScale) || fitScale <= 0) return;

    state.fitScale = fitScale;
    applyScale(fitScale, true);
  }

  function setFitWidth(
    enabled: boolean,
    containerWidth: number,
    containerHeight: number,
  ) {
    state.fitWidth = enabled;
    fitToScreen(containerWidth, containerHeight);
  }

  function resetScale() {
    applyScale(1, false);
  }

  function scheduleRender(pdfPage: PDFPageProxy, page: PdfPage) {
    const pageNum = page.pageNum;
    const existing = renderTimers.get(pageNum);
    if (existing) clearTimeout(existing);

    const timer = setTimeout(() => {
      renderTimers.delete(pageNum);
      if (jumpActive) return;
      renderPage(pdfPage, page);
    }, RENDER_DEBOUNCE_MS);

    renderTimers.set(pageNum, timer);
  }

  function clearPageWork(page: PdfPage) {
    const renderTimer = renderTimers.get(page.pageNum);
    if (renderTimer) {
      clearTimeout(renderTimer);
      renderTimers.delete(page.pageNum);
    }
    const loadTimer = loadTimers.get(page.pageNum);
    if (loadTimer) {
      clearTimeout(loadTimer);
      loadTimers.delete(page.pageNum);
    }
  }

  /// Load and render a page only if it is still on screen when the short
  /// debounce elapses. The current page skips the load delay.
  function ensureVisiblePage(page: PdfPage) {
    if (jumpActive) return;
    if (page.rendered) return;
    const proxy = pageProxies.get(page.pageNum);
    if (proxy) {
      scheduleRender(proxy, page);
      return;
    }
    const existing = loadTimers.get(page.pageNum);
    if (existing) clearTimeout(existing);
    const delay =
      page.pageNum === state.currentPage ? 0 : PAGE_LOAD_DEBOUNCE_MS;
    const timer = setTimeout(() => {
      loadTimers.delete(page.pageNum);
      if (jumpActive) return;
      if (page.rendered) return;
      if (!page.canvasRef || !visibleCanvases.has(page.canvasRef)) return;
      void ensurePageLoaded(page.pageNum).then((loaded) => {
        if (!loaded || page.rendered) return;
        if (!page.canvasRef || !visibleCanvases.has(page.canvasRef)) return;
        scheduleRender(loaded, page);
      });
    }, delay);
    loadTimers.set(page.pageNum, timer);
  }

  async function renderPagesForPrint(scale = 1.4): Promise<string[]> {
    if (!pdfDoc || disposed) return [];
    const images: string[] = [];
    for (let i = 1; i <= state.pageCount; i++) {
      if (disposed) break;
      const proxy = await ensurePageLoaded(i);
      if (!proxy) continue;
      const viewport = proxy.getViewport({
        scale,
        rotation: pageRotation(proxy),
      });
      const canvas = document.createElement("canvas");
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      const ctx = canvas.getContext("2d");
      if (!ctx) continue;
      try {
        await proxy.render({ canvasContext: ctx, viewport }).promise;
        images.push(canvas.toDataURL("image/jpeg", 0.92));
      } catch {
        // Skip pages that fail to render.
      }
    }
    return images;
  }

  async function renderPage(pdfPage: PDFPageProxy, page: PdfPage) {
    if (disposed) return;
    if (jumpActive) return;
    const canvas = page.canvasRef;
    if (!canvas || !pdfPage) return;
    if (page.rendered) return;
    // A fast scroll or a long jump can leave a page before its debounce fires.
    if (!visibleCanvases.has(canvas)) return;

    const viewport = pdfPage.getViewport({
      scale: state.scale,
      rotation: pageRotation(pdfPage),
    });

    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.floor(viewport.width * dpr);
    canvas.height = Math.floor(viewport.height * dpr);
    canvas.style.width = `${viewport.width}px`;
    canvas.style.height = `${viewport.height}px`;

    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    try {
      await pdfPage.render({ canvasContext: ctx, viewport }).promise;
      page.rendered = true;
      void renderTextLayer(pdfPage, page);
      void renderAnnotationLayer(pdfPage, page);
      void loadPageLinks(pdfPage, page, viewport);
      updateCurrentPage();
      if (page.pageNum === 1 && currentFilePath) {
        try {
          const dataUrl = canvas.toDataURL("image/jpeg", 0.7);
          setCached(currentFilePath, 120, dataUrl);
          // Also cache at library size so the library finds it without re-rendering
          setCached(currentFilePath, 256, dataUrl);
          window.dispatchEvent(
            new CustomEvent("vyu-pdf-thumbnail-ready", {
              detail: { path: currentFilePath, dataUrl },
            }),
          );
        } catch {
          // thumbnail caching is non-critical
        }
      }
    } catch (err) {
      console.error(`Failed to render PDF page ${page.pageNum}:`, err);
    }
  }

  async function getTextContent(
    pageNum: number,
    pdfPage?: PDFPageProxy,
  ): Promise<PdfTextContent | null> {
    const cached = textContentCache.get(pageNum);
    if (cached) return cached;
    if (!pdfDoc || disposed) return null;
    const documentRef = pdfDoc;

    try {
      const content = await (
        pdfPage ?? (await pdfDoc.getPage(pageNum))
      ).getTextContent();
      if (disposed || pdfDoc !== documentRef) return null;
      textContentCache.set(pageNum, content);
      return content;
    } catch {
      return null;
    }
  }

  async function getPageText(pageNum: number): Promise<string> {
    const content = await getTextContent(pageNum);
    if (!content) return "";
    return content.items
      .map((item) => ("str" in item ? item.str : ""))
      .join(" ")
      .replace(/\s+/g, " ")
      .trim();
  }

  async function renderTextLayer(
    pdfPage: PDFPageProxy,
    page: PdfPage,
  ): Promise<void> {
    const container = page.textLayerRef;
    const lib = pdfjsLib;
    const documentRef = pdfDoc;
    if (!container || !lib || !documentRef || disposed) return;

    clearTextLayer(page.pageNum);
    const version = textLayerVersions.get(page.pageNum) ?? 0;
    const textContent = await getTextContent(page.pageNum, pdfPage);
    if (
      !textContent ||
      disposed ||
      pdfDoc !== documentRef ||
      textLayerVersions.get(page.pageNum) !== version ||
      page.textLayerRef !== container
    ) {
      return;
    }

    container.style.setProperty("--scale-factor", String(state.scale));
    const viewport = pdfPage.getViewport({
      scale: state.scale,
      rotation: pageRotation(pdfPage),
    });
    const task = new lib.TextLayer({
      textContentSource: textContent,
      container,
      viewport: viewport.clone({ dontFlip: true }),
    }) as TextLayerTask;
    textLayerTasks.set(page.pageNum, task);

    try {
      await task.render();
    } catch (err) {
      if (textLayerTasks.get(page.pageNum) === task && !disposed) {
        console.error(`Failed to render PDF text layer ${page.pageNum}:`, err);
      }
    } finally {
      if (textLayerTasks.get(page.pageNum) === task) {
        textLayerTasks.delete(page.pageNum);
      }
    }
  }

  async function loadPageLinks(
    pdfPage: PDFPageProxy,
    page: PdfPage,
    viewport: ReturnType<PDFPageProxy["getViewport"]>,
  ): Promise<void> {
    const documentRef = pdfDoc;
    const scale = state.scale;
    const rotation = state.rotation;
    if (!documentRef || disposed) return;

    try {
      const annotations = await getPageAnnotations(pdfPage, page.pageNum);
      if (
        !annotations ||
        disposed ||
        pdfDoc !== documentRef ||
        state.scale !== scale ||
        state.rotation !== rotation
      ) {
        return;
      }

      const links: PdfLink[] = [];
      for (const item of annotations) {
        const annotation = item as {
          subtype?: string;
          rect?: number[];
          dest?: string | unknown[] | null;
        };
        if (annotation.subtype !== "Link" || !annotation.dest) continue;
        const rect = annotation.rect;
        if (!Array.isArray(rect) || rect.length < 4) continue;
        const [x1, y1, x2, y2] = viewport.convertToViewportRectangle(rect);
        const left = Math.min(x1, x2);
        const top = Math.min(y1, y2);
        const width = Math.abs(x2 - x1);
        const height = Math.abs(y2 - y1);
        if (width <= 0 || height <= 0) continue;
        links.push({ left, top, width, height, dest: annotation.dest });
      }
      page.links = links;
    } catch {
      // Link annotations are optional; keep the page readable without them.
    }
  }

  async function resolveDestPage(
    doc: PDFDocumentProxy,
    dest: string | unknown[] | null,
  ): Promise<number | null> {
    if (!dest) return null;
    const resolved =
      typeof dest === "string" ? await doc.getDestination(dest) : dest;
    if (!Array.isArray(resolved) || resolved.length === 0) return null;
    const ref = resolved[0];
    if (typeof ref === "number") return ref + 1;
    if (ref && typeof ref === "object") {
      const refProxy = ref as RefProxy;
      if (typeof refProxy.num === "number") {
        try {
          return (await doc.getPageIndex(refProxy)) + 1;
        } catch {
          return null;
        }
      }
    }
    return null;
  }

  function cancelJumpAnimation(resume = true) {
    if (jumpFrame) {
      cancelAnimationFrame(jumpFrame);
      jumpFrame = 0;
    }
    if (!jumpActive) return;
    jumpActive = false;
    if (pdfContainerEl) {
      pdfContainerEl.style.scrollBehavior = jumpPrevScrollBehavior;
    }
    if (resume) {
      requestAnimationFrame(() => {
        renderVisiblePages();
        requestCurrentPageUpdate();
      });
    }
  }

  /// Animate a long page jump while suppressing page fetches/renders. The
  /// viewport moves smoothly, but pages passed on the way are never loaded;
  /// only the destination (and its prefetch margin) is prepared afterwards.
  function animateScrollTo(top: number, duration = SMOOTH_JUMP_MS) {
    const el = pdfContainerEl;
    if (!el) return;
    cancelJumpAnimation(false);
    // The viewer's CSS asks for smooth scrolling; disable it for the duration
    // so each rAF write is applied immediately instead of starting its own
    // browser animation.
    jumpPrevScrollBehavior = el.style.scrollBehavior;
    el.style.scrollBehavior = "auto";
    const from = el.scrollTop;
    const distance = top - from;
    const restoreBehavior = () => {
      el.style.scrollBehavior = jumpPrevScrollBehavior;
    };
    const finish = () => {
      // Two frames let IntersectionObserver publish the destination pages.
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          renderVisiblePages();
          requestCurrentPageUpdate();
        });
      });
    };
    if (Math.abs(distance) < 1 || duration <= 0) {
      el.scrollTop = top;
      jumpActive = false;
      restoreBehavior();
      finish();
      return;
    }
    jumpActive = true;
    const start = performance.now();
    const step = (now: number) => {
      const t = Math.min(1, (now - start) / duration);
      // easeOutCubic, matching the feel of the native smooth scroll.
      const eased = 1 - Math.pow(1 - t, 3);
      el.scrollTop = from + distance * eased;
      if (t < 1) {
        jumpFrame = requestAnimationFrame(step);
      } else {
        jumpFrame = 0;
        jumpActive = false;
        restoreBehavior();
        finish();
      }
    };
    jumpFrame = requestAnimationFrame(step);
  }

  function requestCurrentPageUpdate() {
    if (currentPageFrame) return;
    currentPageFrame = requestAnimationFrame(() => {
      currentPageFrame = 0;
      updateCurrentPage();
    });
  }

  function updateCurrentPage() {
    if (jumpActive) return;
    if (!pdfContainerEl || state.pages.length === 0) return;
    if (state.singlePage) return;
    const containerRect = pdfContainerEl.getBoundingClientRect();
    const containerTop = containerRect.top;
    const containerCenterX = containerRect.left + containerRect.width / 2;

    let minTopDistance = Infinity;
    let anyVisible = false;
    const rects = new Map<number, DOMRect>();
    // Reading every page rect on every scroll forced a layout for the whole
    // document. The observer already tells us which pages are on screen.
    for (const canvas of visibleCanvases) {
      const page = canvasPages.get(canvas);
      if (!page) continue;
      const rect = canvas.getBoundingClientRect();
      rects.set(page.pageNum, rect);
      if (rect.bottom > containerRect.top && rect.top < containerRect.bottom) {
        anyVisible = true;
      }
      minTopDistance = Math.min(
        minTopDistance,
        Math.abs(rect.top - containerTop),
      );
    }
    // The observer set can still describe the previous viewport for a frame
    // right after a jump; wait for the destination pages instead of snapping
    // the indicator back to the old page.
    if (!Number.isFinite(minTopDistance) || !anyVisible) return;

    // Stay on the manually selected page when it shares the visible row.
    const currentRect = rects.get(state.currentPage);
    if (
      currentRect &&
      Math.abs(currentRect.top - containerTop) <= minTopDistance + 1
    ) {
      return;
    }

    let closest = state.currentPage;
    let closestDist = Infinity;
    for (const [pageNum, rect] of rects) {
      const vertical = Math.abs(rect.top - containerTop);
      if (vertical > minTopDistance + 1) continue;
      // Horizontal center breaks ties between the two pages of a spread.
      const dist = Math.abs(rect.left + rect.width / 2 - containerCenterX);
      if (dist < closestDist) {
        closestDist = dist;
        closest = pageNum;
      }
    }
    state.currentPage = closest;
  }

  // PDF.js replaces the page's own /Rotate when a rotation is passed, so the
  // viewer rotation has to be added on top of it.
  function pageRotation(proxy: PDFPageProxy): number {
    return (proxy.rotate + state.rotation) % 360;
  }

  function applyPageSize(proxy: PDFPageProxy, page: PdfPage) {
    let viewport;
    try {
      viewport = proxy.getViewport({ scale: 1, rotation: pageRotation(proxy) });
    } catch {
      return;
    }
    if (
      Math.abs(page.width - viewport.width) < 0.5 &&
      Math.abs(page.height - viewport.height) < 0.5
    ) {
      return;
    }
    page.width = viewport.width;
    page.height = viewport.height;
    page.pageHeight = viewport.height;
    if (page.canvasRef) {
      page.canvasRef.style.width = `${viewport.width * state.scale}px`;
      page.canvasRef.style.height = `${viewport.height * state.scale}px`;
    }
  }

  /// Fetch a page proxy on demand. Opening the document no longer materializes
  /// every page, which is what made long PDFs slow and memory-heavy.
  function ensurePageLoaded(pageNum: number): Promise<PDFPageProxy | null> {
    const existing = pageProxies.get(pageNum);
    if (existing) return Promise.resolve(existing);
    const inflight = pageLoads.get(pageNum);
    if (inflight) return inflight;
    const doc = pdfDoc;
    if (!doc) return Promise.resolve(null);
    const pending = doc
      .getPage(pageNum)
      .then((proxy) => {
        if (disposed || pdfDoc !== doc) return null;
        pageProxies.set(pageNum, proxy);
        const page = state.pages[pageNum - 1];
        if (page) applyPageSize(proxy, page);
        return proxy;
      })
      .catch(() => null)
      .finally(() => {
        if (pageLoads.get(pageNum) === pending) pageLoads.delete(pageNum);
      });
    pageLoads.set(pageNum, pending);
    return pending;
  }

  function renderVisiblePages() {
    for (const canvas of visibleCanvases) {
      const page = canvasPages.get(canvas);
      if (!page || page.rendered) continue;
      ensureVisiblePage(page);
    }
  }

  function setupObserver() {
    if (disposed) return;
    if (observer) observer.disconnect();
    visibleCanvases.clear();
    canvasPages = new WeakMap();
    if (scrollHandler && pdfContainerEl) {
      pdfContainerEl.removeEventListener("scroll", scrollHandler);
      scrollHandler = null;
    }
    if (jumpCancelHandler && pdfContainerEl) {
      pdfContainerEl.removeEventListener("wheel", jumpCancelHandler);
      pdfContainerEl.removeEventListener("pointerdown", jumpCancelHandler);
      jumpCancelHandler = null;
    }
    cancelJumpAnimation(false);
    if (currentPageFrame) {
      cancelAnimationFrame(currentPageFrame);
      currentPageFrame = 0;
    }

    observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const canvas = entry.target as HTMLCanvasElement;
          const page =
            canvasPages.get(canvas) ??
            state.pages.find((p) => p.canvasRef === canvas);
          if (!page) continue;
          canvasPages.set(canvas, page);
          if (!entry.isIntersecting) {
            visibleCanvases.delete(canvas);
            // Do not let a page that just left finish a queued fetch or render.
            clearPageWork(page);
            continue;
          }
          visibleCanvases.add(canvas);
          ensureVisiblePage(page);
        }
        // The visible set is what updateCurrentPage now reads; refresh it after
        // a jump or fast scroll so the page indicator cannot stay stale.
        requestCurrentPageUpdate();
      },
      {
        root: pdfContainerEl,
        rootMargin: PAGE_PREFETCH_MARGIN,
        threshold: 0.01,
      },
    );

    jumpCancelHandler = () => cancelJumpAnimation(true);
    pdfContainerEl?.addEventListener("wheel", jumpCancelHandler, {
      passive: true,
    });
    pdfContainerEl?.addEventListener("pointerdown", jumpCancelHandler);

    scrollHandler = () => requestCurrentPageUpdate();
    pdfContainerEl?.addEventListener("scroll", scrollHandler, {
      passive: true,
    });
  }

  async function loadFile(path: string): Promise<void> {
    cleanup();
    const gen = ++loadGen;
    disposed = false;
    currentFilePath = path;
    state.loading = true;
    state.error = "";
    state.pages = [];
    state.pageCount = 0;
    state.currentPage = 1;

    const timeoutId = setTimeout(() => {
      if (state.loading && gen === loadGen) {
        state.loading = false;
        state.error =
          "PDF loading timed out. The file may be too large or corrupted.";
        console.error("PDF load timed out after", LOAD_TIMEOUT_MS, "ms");
      }
    }, LOAD_TIMEOUT_MS);

    try {
      // Dynamic import so pdfjs-dist only loads when a PDF is opened (code-split)
      const loadedPdfjsLib = await import("pdfjs-dist/build/pdf.mjs");
      if (gen !== loadGen) {
        clearTimeout(timeoutId);
        return;
      }
      pdfjsLib = loadedPdfjsLib;

      // Preload the worker module on the main thread — this triggers PDF.js's
      // built-in "fake worker" mode, which runs worker logic on the main thread
      // instead of spawning a Web Worker.  Necessary because Tauri's WebView2
      // custom protocol (asset://) does not support Web Workers.
      const pdfjsWorker = await import("pdfjs-dist/build/pdf.worker.min.mjs");
      if (gen !== loadGen) {
        clearTimeout(timeoutId);
        return;
      }
      globalThis.pdfjsWorker = pdfjsWorker;

      // Must be a truthy non-empty string — PDF.js 4.x checks for falsy
      loadedPdfjsLib.GlobalWorkerOptions.workerSrc = ".";

      const url = `${convertFileSrc(path)}?v=${++sourceNonce}`;
      const loadingTask = loadedPdfjsLib.getDocument({
        url,
        enableXfa: true,
        disableAutoFetch: true,
      });
      loadingTaskRef = loadingTask;
      loadingTask.onPassword = (
        updatePassword: (password: string) => void,
        reason: number,
      ) => {
        if (gen !== loadGen || disposed) return;
        clearTimeout(timeoutId);
        passwordCallback = updatePassword;
        state.encrypted = true;
        state.passwordPrompt = {
          visible: true,
          incorrect:
            reason === loadedPdfjsLib.PasswordResponses.INCORRECT_PASSWORD,
        };
      };
      const pdfDocument = await loadingTask.promise;
      if (gen !== loadGen) {
        clearTimeout(timeoutId);
        void pdfDocument.destroy();
        return;
      }
      pdfDoc = pdfDocument;
      loadingTaskRef = null;
      passwordCallback = null;
      state.passwordPrompt = { visible: false, incorrect: false };

      const storage = pdfDocument.annotationStorage;
      storage.onSetModified = () => {
        if (!disposed) state.formDirty = true;
      };
      storage.onResetModified = () => {
        if (!disposed) state.formDirty = false;
      };

      const numPages = pdfDocument.numPages;
      state.pageCount = numPages;

      // Fetch only the first page up front; the rest are materialized as they
      // scroll into view. Its viewport is used as the size estimate for pages
      // that have not been measured yet, so row layout and scroll math still
      // work before they load.
      let estimateWidth = 612;
      let estimateHeight = 792;
      let firstPage: PDFPageProxy | null = null;
      try {
        firstPage = await pdfDocument.getPage(1);
        const viewport = firstPage.getViewport({
          scale: 1,
          rotation: pageRotation(firstPage),
        });
        estimateWidth = viewport.width;
        estimateHeight = viewport.height;
      } catch {
        // Keep the US Letter fallback for documents that reject page 1.
      }
      if (gen !== loadGen) return;

      const pages: PdfPage[] = [];
      for (let i = 1; i <= numPages; i++) {
        pages.push({
          pageNum: i,
          canvasRef: null,
          textLayerRef: null,
          annotationsRef: null,
          rendered: false,
          width: estimateWidth,
          height: estimateHeight,
          pageHeight: estimateHeight,
          links: [],
        });
      }
      state.pages = pages;
      state.loading = false;
      state.error = "";
      clearTimeout(timeoutId);

      // Let the page wrappers mount, then pre-set canvas dimensions so layout
      // is correct even for pages that have not been proxied yet.
      await new Promise((r) =>
        requestAnimationFrame(() => requestAnimationFrame(r)),
      );
      if (gen !== loadGen) return;

      pageProxies.clear();
      pageLoads.clear();
      if (firstPage) pageProxies.set(1, firstPage);
      for (const page of state.pages) {
        const canvas = page.canvasRef;
        if (canvas) {
          canvas.style.width = `${page.width * state.scale}px`;
          canvas.style.height = `${page.height * state.scale}px`;
        }
      }

      if (numPages > 0) {
        const w = state.pages[0].width;
        const h = state.pages[0].pageHeight;
        state.pdfPageSize = `${Math.round(w)} × ${Math.round(h)} pt`;
      }
      try {
        const meta = await pdfDocument.getMetadata();
        if (gen !== loadGen) return;
        const info = meta.info as Record<string, unknown> | undefined;
        if (info?.PDFFormatVersion) {
          state.pdfVersion = String(info.PDFFormatVersion);
        }
        const readString = (key: string): string => {
          const value = info?.[key];
          return typeof value === "string" ? value.trim() : "";
        };
        const meaningful = (value: string) =>
          value && !/^\(?(anonymous|unspecified|unknown)\)?$/i.test(value);
        const documentParts = [
          readString("Title"),
          readString("Author"),
          readString("Producer"),
          readString("Creator"),
        ].filter(meaningful);
        state.documentInfo = documentParts.slice(0, 2).join(" · ");
        state.documentMeta = {
          title: readString("Title"),
          author: readString("Author"),
          subject: readString("Subject"),
          keywords: readString("Keywords"),
          creator: readString("Creator"),
          producer: readString("Producer"),
          creationDate: readString("CreationDate"),
          modificationDate: readString("ModDate"),
          linearized:
            typeof info?.IsLinearized === "boolean" ? info.IsLinearized : null,
        };
      } catch {
        /* ignore */
      }
      void loadPdfBookmarks(path).then((raw) => {
        if (gen !== loadGen || disposed) return;
        state.bookmarks = parseBookmarks(raw);
      });
      if (gen !== loadGen) return;

      void loadOutline(pdfDocument, gen);

      setupObserver();

      if (observer) {
        for (const page of state.pages) {
          if (page.canvasRef) {
            canvasPages.set(page.canvasRef, page);
            observer.observe(page.canvasRef);
          }
        }
      }
    } catch (err) {
      clearTimeout(timeoutId);
      if (gen !== loadGen) return;
      state.loading = false;
      state.error =
        err instanceof Error
          ? err.message
          : locale.t("shell.viewer.pdf.loadFailed");
      console.error("PDF load error:", err);
    }
  }

  function cleanup() {
    // A password-protected document exists in memory only while it is open.
    // Keep that promise when the viewer closes or moves to another file.
    // cleanup() runs inside the viewer's load effect, so read reactive state
    // untracked: otherwise the password prompt would re-trigger the load.
    const protectedPath = untrack(() =>
      state.encrypted ? currentFilePath : "",
    );
    loadGen++;
    disposed = true;
    for (const [, timer] of renderTimers) clearTimeout(timer);
    renderTimers.clear();
    for (const [, timer] of loadTimers) clearTimeout(timer);
    loadTimers.clear();
    for (const task of textLayerTasks.values()) task.cancel();
    textLayerTasks.clear();
    textLayerVersions.clear();
    annotationLayerVersions.clear();
    passwordCallback = null;
    state.passwordPrompt = { visible: false, incorrect: false };
    if (loadingTaskRef) {
      try {
        void loadingTaskRef.destroy();
      } catch {
        // ignore
      }
      loadingTaskRef = null;
    }
    if (observer) {
      observer.disconnect();
      observer = null;
    }
    if (scrollHandler && pdfContainerEl) {
      pdfContainerEl.removeEventListener("scroll", scrollHandler);
      scrollHandler = null;
    }
    if (jumpFrame) {
      cancelAnimationFrame(jumpFrame);
      jumpFrame = 0;
    }
    if (jumpActive) {
      jumpActive = false;
      if (pdfContainerEl) {
        pdfContainerEl.style.scrollBehavior = jumpPrevScrollBehavior;
      }
    }
    if (jumpCancelHandler && pdfContainerEl) {
      pdfContainerEl.removeEventListener("wheel", jumpCancelHandler);
      pdfContainerEl.removeEventListener("pointerdown", jumpCancelHandler);
      jumpCancelHandler = null;
    }
    if (currentPageFrame) {
      cancelAnimationFrame(currentPageFrame);
      currentPageFrame = 0;
    }
    visibleCanvases.clear();
    canvasPages = new WeakMap();
    if (pdfDoc) {
      try {
        pdfDoc.annotationStorage.onSetModified = null;
        pdfDoc.annotationStorage.onResetModified = null;
        pdfDoc.destroy();
      } catch {
        // ignore
      }
      pdfDoc = null;
    }
    state.pages = [];
    state.pageCount = 0;
    state.currentPage = 1;
    state.loading = false;
    state.error = "";
    state.scale = 1.0;
    state.fitScale = 1.0;
    state.autoFit = true;
    state.fitWidth = false;
    state.rotation = 0;
    state.dualPage = false;
    state.encrypted = false;
    state.formDirty = false;
    state.redactActive = false;
    state.redactions = [];
    state.redactionConfirmOpen = false;
    state.signatureOpen = false;
    state.findOpen = false;
    state.findQuery = "";
    state.findResults = 0;
    state.findCurrentIdx = 0;
    state.findMatchPages = [];
    state.findHighlights = [];
    state.findMatchCase = false;
    state.findWholeWord = false;
    state.findRegex = false;
    findRunId++;
    findMatchRects = [];
    findItemsCache.clear();
    state.panelTab = "pages";
    state.outline = [];
    state.pdfVersion = "";
    state.pdfPageSize = "";
    state.documentInfo = "";
    state.documentMeta = emptyPdfDocumentMeta();
    state.resumePage = null;
    state.bookmarks = [];
    pageThumbnailCache.clear();
    textContentCache.clear();
    annotationCache.clear();
    pageProxies.clear();
    pageLoads.clear();
    if (protectedPath) {
      untrack(() => invalidatePath(protectedPath));
      void invokeRemoveThumbnail(protectedPath).catch(() => {});
    }
  }

  let pageThumbnailCache: Map<number, string> = new Map();

  function togglePagePanel(tab?: "pages" | "outline") {
    if (state.showPagePanel && (!tab || state.panelTab === tab)) {
      state.showPagePanel = false;
      pageThumbnailCache.clear();
      return;
    }
    state.showPagePanel = true;
    state.panelTab = tab ?? "pages";
  }

  function setPanelTab(tab: "pages" | "outline") {
    state.panelTab = tab;
  }

  async function getPageThumbnail(pageNum: number): Promise<string> {
    const cached = pageThumbnailCache.get(pageNum);
    if (cached) return cached;
    if (!pdfDoc || disposed) return "";
    try {
      const pdfPage = await pdfDoc.getPage(pageNum);
      const vp = pdfPage.getViewport({ scale: 0.25 });
      const canvas = document.createElement("canvas");
      canvas.width = Math.floor(vp.width);
      canvas.height = Math.floor(vp.height);
      const ctx = canvas.getContext("2d");
      if (!ctx) return "";
      await pdfPage.render({ canvasContext: ctx, viewport: vp }).promise;
      const dataUrl = canvas.toDataURL("image/jpeg", 0.7);
      pageThumbnailCache.set(pageNum, dataUrl);
      return dataUrl;
    } catch {
      return "";
    }
  }

  async function preloadAllThumbnails(): Promise<void> {
    const batchSize = 4;
    for (let i = 1; i <= state.pageCount; i += batchSize) {
      const batch = [];
      for (let j = i; j < i + batchSize && j <= state.pageCount; j++) {
        batch.push(getPageThumbnail(j));
      }
      await Promise.all(batch);
    }
  }

  function scrollToPage(pageNum: number) {
    if (!pdfContainerEl) return;
    const target = Math.max(1, Math.min(state.pageCount, pageNum));
    const smooth = Math.abs(target - state.currentPage) <= SMOOTH_PAGE_JUMP_MAX;
    state.currentPage = target;
    if (state.singlePage) {
      centerPage(target, smooth);
      return;
    }
    const FALLBACK = 800;
    let top = 0;
    for (const row of layoutRows()) {
      if (row.pages.some((page) => page.pageNum >= target)) break;
      top += (row.height > 0 ? row.height * state.scale : FALLBACK) + PAGE_SEP;
    }
    if (smooth) {
      pdfContainerEl.scrollTo({ top, behavior: "smooth" });
    } else {
      animateScrollTo(top);
    }
  }

  function centerPage(pageNum: number, smooth = true) {
    if (!pdfContainerEl) return;
    if (state.singlePage) {
      pdfContainerEl.scrollTo({
        top: 0,
        behavior: smooth ? "smooth" : "instant",
      });
      return;
    }
    const FALLBACK = 800;
    let pageTop = 0;
    let pageH = 0;
    for (const row of layoutRows()) {
      if (row.pages.some((page) => page.pageNum === pageNum)) {
        pageH = row.height > 0 ? row.height * state.scale : FALLBACK;
        break;
      }
      pageTop +=
        (row.height > 0 ? row.height * state.scale : FALLBACK) + PAGE_SEP;
    }
    const viewH = pdfContainerEl.clientHeight;
    const top = pageTop - (viewH - pageH) / 2;
    if (smooth) {
      pdfContainerEl.scrollTo({ top: Math.max(0, top), behavior: "smooth" });
    } else {
      animateScrollTo(Math.max(0, top));
    }
  }

  function stepPage(delta: number) {
    if (state.singlePage) {
      selectPage(
        Math.max(1, Math.min(state.pageCount, state.currentPage + delta)),
      );
      return;
    }
    const rows = layoutRows();
    if (rows.length === 0) return;
    const index = rows.findIndex((row) =>
      row.pages.some((page) => page.pageNum === state.currentPage),
    );
    const target = Math.max(
      0,
      Math.min(rows.length - 1, (index < 0 ? 0 : index) + delta),
    );
    state.currentPage = rows[target].pages[0].pageNum;
    centerPage(rows[target].pages[0].pageNum);
  }

  function prevPage() {
    stepPage(-1);
  }

  function nextPage() {
    stepPage(1);
  }

  function goToPage(pageNum: number) {
    const target = Math.round(pageNum);
    if (!Number.isFinite(target)) return;
    const clamped = Math.max(1, Math.min(state.pageCount, target));
    const smooth =
      Math.abs(clamped - state.currentPage) <= SMOOTH_PAGE_JUMP_MAX;
    state.currentPage = clamped;
    centerPage(clamped, smooth);
  }

  function selectPage(pageNum: number) {
    if (pageNum < 1 || pageNum > state.pageCount) return;
    const smooth =
      Math.abs(pageNum - state.currentPage) <= SMOOTH_PAGE_JUMP_MAX;
    state.currentPage = pageNum;
    centerPage(pageNum, smooth);
  }

  function fitToWidth(containerWidth: number, containerHeight: number) {
    setFitWidth(true, containerWidth, containerHeight);
  }

  function fitToPage(containerWidth: number, containerHeight: number) {
    setFitWidth(false, containerWidth, containerHeight);
  }

  function clearRenderLayers() {
    for (const page of state.pages) {
      clearTextLayer(page.pageNum);
      clearAnnotationLayer(page.pageNum);
      page.rendered = false;
      page.links = [];
    }
    updateCanvasStyles();
    if (observer && pdfContainerEl) {
      for (const page of state.pages) {
        if (page.canvasRef) {
          canvasPages.set(page.canvasRef, page);
          observer.observe(page.canvasRef);
        }
      }
    }
    renderVisiblePages();
  }

  function rotate() {
    if (state.pages.length === 0) return;
    state.rotation = (state.rotation + 90) % 360;

    for (const [pageNum, proxy] of pageProxies) {
      const page = state.pages.find((item) => item.pageNum === pageNum);
      if (!page) continue;
      try {
        const viewport = proxy.getViewport({
          scale: 1,
          rotation: pageRotation(proxy),
        });
        page.width = viewport.width;
        page.height = viewport.height;
        page.pageHeight = viewport.height;
      } catch {
        // Keep the previous dimensions if the page cannot report a viewport.
      }
    }

    findItemsCache.clear();
    clearRenderLayers();
    if (state.autoFit && pdfContainerEl) {
      fitToScreen(pdfContainerEl.clientWidth, pdfContainerEl.clientHeight);
    }
    if (state.findQuery) {
      findText(state.findQuery);
    }
    centerPageAfterLayout(state.currentPage);
  }

  function centerPageAfterLayout(pageNum: number) {
    if (typeof requestAnimationFrame !== "function") {
      centerPage(pageNum);
      return;
    }
    requestAnimationFrame(() => centerPage(pageNum));
  }

  function toggleDualPage() {
    state.dualPage = !state.dualPage;
    if (state.dualPage) state.singlePage = false;
    if (state.autoFit && pdfContainerEl) {
      fitToScreen(pdfContainerEl.clientWidth, pdfContainerEl.clientHeight);
    }
    centerPageAfterLayout(state.currentPage);
  }

  function toggleSinglePage() {
    state.singlePage = !state.singlePage;
    if (state.singlePage) state.dualPage = false;
    if (state.autoFit && pdfContainerEl) {
      fitToScreen(pdfContainerEl.clientWidth, pdfContainerEl.clientHeight);
    }
    centerPageAfterLayout(state.currentPage);
  }

  function parseBookmarks(raw: string | null): PdfBookmark[] {
    if (!raw) return [];
    try {
      const parsed = JSON.parse(raw) as unknown;
      if (!Array.isArray(parsed)) return [];
      const allowed = new Set(PDF_BOOKMARK_COLORS);
      const pageCount = state.pageCount;
      return parsed
        .map((entry) => {
          if (!entry || typeof entry !== "object") return null;
          const record = entry as Record<string, unknown>;
          const page = Number(record.page);
          if (!Number.isFinite(page) || page < 1) return null;
          if (pageCount > 0 && page > pageCount) return null;
          const color =
            typeof record.color === "string" && allowed.has(record.color)
              ? record.color
              : PDF_BOOKMARK_COLORS[0];
          const title =
            typeof record.title === "string" ? record.title.trim() : "";
          return { page: Math.round(page), color, title };
        })
        .filter((entry): entry is PdfBookmark => entry !== null);
    } catch {
      return [];
    }
  }

  function bookmarkForPage(pageNum: number): PdfBookmark | null {
    return (
      state.bookmarks.find((bookmark) => bookmark.page === pageNum) ?? null
    );
  }

  function persistBookmarks() {
    if (!currentFilePath) return;
    if (state.bookmarks.length === 0) {
      void deletePdfBookmarks(currentFilePath);
      return;
    }
    void savePdfBookmarks(currentFilePath, JSON.stringify(state.bookmarks));
  }

  function addBookmark(pageNum = state.currentPage): PdfBookmark | null {
    const target = Math.round(pageNum);
    if (!Number.isFinite(target) || target < 1 || target > state.pageCount) {
      return null;
    }
    const existing = bookmarkForPage(target);
    if (existing) return existing;
    const usedColors = new Set(
      state.bookmarks.map((bookmark) => bookmark.color),
    );
    const color =
      PDF_BOOKMARK_COLORS.find((candidate) => !usedColors.has(candidate)) ??
      PDF_BOOKMARK_COLORS[state.bookmarks.length % PDF_BOOKMARK_COLORS.length];
    const bookmark: PdfBookmark = { page: target, color, title: "" };
    state.bookmarks = [...state.bookmarks, bookmark];
    persistBookmarks();
    return bookmark;
  }

  function updateBookmark(
    pageNum: number,
    patch: Partial<Pick<PdfBookmark, "color" | "title">>,
  ) {
    state.bookmarks = state.bookmarks.map((bookmark) =>
      bookmark.page === pageNum ? { ...bookmark, ...patch } : bookmark,
    );
    persistBookmarks();
  }

  function removeBookmark(pageNum: number) {
    state.bookmarks = state.bookmarks.filter(
      (bookmark) => bookmark.page !== pageNum,
    );
    persistBookmarks();
  }

  function toggleNightMode() {
    state.nightMode = !state.nightMode;
    savePdfNightMode(state.nightMode);
  }

  async function loadOutline(doc: PDFDocumentProxy, gen: number) {
    try {
      const raw = await doc.getOutline();
      if (!raw || raw.length === 0) {
        if (gen === loadGen && !disposed) state.outline = [];
        return;
      }

      const entries: PdfOutlineEntry[] = [];
      const walk = async (items: unknown[], depth: number) => {
        for (const item of items) {
          const node = item as {
            title?: string;
            dest?: string | unknown[] | null;
            items?: unknown[];
          };
          if (gen !== loadGen || disposed) return;
          const pageNum = await resolveDestPage(doc, node.dest ?? null);
          const title = String(node.title ?? "").trim();
          if (pageNum && title) {
            entries.push({ title, pageNum, depth });
          }
          if (Array.isArray(node.items) && node.items.length > 0) {
            await walk(node.items, depth + 1);
          }
        }
      };
      await walk(raw, 0);

      if (gen !== loadGen || disposed) return;
      state.outline = entries.filter(
        (entry) => entry.pageNum >= 1 && entry.pageNum <= state.pageCount,
      );
    } catch {
      if (gen === loadGen && !disposed) state.outline = [];
    }
  }

  async function openLink(link: PdfLink) {
    const doc = pdfDoc;
    if (!doc || disposed || !link.dest) return;
    try {
      const page = await resolveDestPage(doc, link.dest);
      if (page && !disposed && pdfDoc === doc) {
        scrollToPage(page);
      }
    } catch {
      // Broken destinations should not break the viewer.
    }
  }

  function submitPassword(password: string) {
    const callback = passwordCallback;
    if (!callback) return;
    passwordCallback = null;
    state.passwordPrompt = { visible: false, incorrect: false };
    callback(password);
  }

  function cancelPassword() {
    passwordCallback = null;
    state.passwordPrompt = { visible: false, incorrect: false };
    state.loading = false;
    state.error = locale.t("shell.viewer.pdf.passwordRequired");
    const task = loadingTaskRef;
    loadingTaskRef = null;
    loadGen++;
    disposed = true;
    if (task) void task.destroy().catch(() => {});
  }

  async function serializePdfBytes(): Promise<Uint8Array | null> {
    const doc = pdfDoc;
    if (!doc || disposed) return null;
    return doc.saveDocument();
  }

  function markFormsSaved() {
    if (pdfDoc) {
      try {
        pdfDoc.annotationStorage.resetModified();
      } catch {
        // ignore
      }
    }
    state.formDirty = false;
  }

  function refreshAnnotationLayers() {
    if (!pdfDoc) return;
    for (const page of state.pages) {
      const proxy = pageProxies.get(page.pageNum);
      if (!proxy || !page.rendered) continue;
      clearAnnotationLayer(page.pageNum);
      void renderAnnotationLayer(proxy, page);
    }
  }

  function discardFormChanges() {
    const doc = pdfDoc;
    if (!doc || disposed) return;
    const all = doc.annotationStorage.getAll();
    if (all) {
      for (const key of Object.keys(all)) {
        doc.annotationStorage.remove(key);
      }
    }
    doc.annotationStorage.resetModified();
    state.formDirty = false;
    refreshAnnotationLayers();
  }

  function startRedaction() {
    if (state.encrypted) return;
    state.redactActive = true;
    state.redactions = [];
    state.redactionConfirmOpen = false;
  }

  function cancelRedaction() {
    state.redactActive = false;
    state.redactions = [];
    state.redactionConfirmOpen = false;
  }

  function requestRedactionConfirm() {
    if (state.redactions.length > 0) state.redactionConfirmOpen = true;
  }

  function setRedactionConfirmOpen(open: boolean) {
    state.redactionConfirmOpen = open;
  }

  function undoRedaction() {
    state.redactions = state.redactions.slice(0, -1);
    if (state.redactions.length === 0) state.redactionConfirmOpen = false;
  }

  function openSignaturePad() {
    if (state.encrypted) return;
    state.redactionConfirmOpen = false;
    state.redactActive = false;
    state.redactions = [];
    state.signatureOpen = true;
  }

  function closeSignaturePad() {
    state.signatureOpen = false;
  }

  function addRedaction(
    pageNum: number,
    rect: { x: number; y: number; width: number; height: number },
  ) {
    if (rect.width <= 0.002 || rect.height <= 0.002) return;
    const x = Math.max(0, Math.min(1, rect.x));
    const y = Math.max(0, Math.min(1, rect.y));
    state.redactions.push({
      id: ++redactionId,
      pageNum,
      x,
      y,
      width: Math.min(1 - x, Math.abs(rect.width)),
      height: Math.min(1 - y, Math.abs(rect.height)),
    });
  }

  function removeRedaction(id: number) {
    state.redactions = state.redactions.filter((item) => item.id !== id);
  }

  function moveRedaction(id: number, x: number, y: number) {
    const rect = state.redactions.find((item) => item.id === id);
    if (!rect) return;
    const nextX = Math.max(0, Math.min(1 - rect.width, x));
    const nextY = Math.max(0, Math.min(1 - rect.height, y));
    state.redactions = state.redactions.map((item) =>
      item.id === id ? { ...item, x: nextX, y: nextY } : item,
    );
  }

  function clearRedactions() {
    state.redactions = [];
  }

  async function renderRedactionPages(): Promise<PdfRedactionPageImage[]> {
    const doc = pdfDoc;
    if (!doc || disposed) return [];
    const byPage = new Map<number, PdfRedactionRect[]>();
    for (const rect of state.redactions) {
      const existing = byPage.get(rect.pageNum);
      if (existing) existing.push(rect);
      else byPage.set(rect.pageNum, [rect]);
    }

    const MAX_PIXELS = 16_000_000;
    const images: PdfRedactionPageImage[] = [];
    for (const [pageNum, rects] of byPage) {
      if (disposed || pdfDoc !== doc) return [];
      const pdfPage = await ensurePageLoaded(pageNum);
      // Skipping a page would report success while its content stays readable.
      if (!pdfPage) throw new Error(`Page ${pageNum} could not be loaded`);
      const pointViewport = pdfPage.getViewport({
        scale: 1,
        rotation: pageRotation(pdfPage),
      });
      const targetScale = Math.min(
        300 / 72,
        Math.sqrt(
          MAX_PIXELS / Math.max(1, pointViewport.width * pointViewport.height),
        ),
      );
      const viewport = pdfPage.getViewport({
        scale: Math.max(1, targetScale),
        rotation: pageRotation(pdfPage),
      });
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.floor(viewport.width));
      canvas.height = Math.max(1, Math.floor(viewport.height));
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error(`Page ${pageNum} could not be rendered`);
      await pdfPage.render({
        canvasContext: ctx,
        viewport,
        annotationMode: pdfjsLib?.AnnotationMode.ENABLE_STORAGE,
      }).promise;
      if (disposed || pdfDoc !== doc) return [];
      ctx.fillStyle = "#000";
      for (const rect of rects) {
        ctx.fillRect(
          rect.x * canvas.width,
          rect.y * canvas.height,
          rect.width * canvas.width,
          rect.height * canvas.height,
        );
      }
      const dataUrl = canvas.toDataURL("image/jpeg", 0.92);
      const comma = dataUrl.indexOf(",");
      images.push({
        pageNum,
        dataBase64: comma >= 0 ? dataUrl.slice(comma + 1) : dataUrl,
        width: canvas.width,
        height: canvas.height,
        widthPt: pointViewport.width,
        heightPt: pointViewport.height,
      });
    }
    return images;
  }

  interface FindTextItem {
    str: string;
    fontFamily: string;
    vertical: boolean;
    rtl: boolean;
    x: number;
    y: number;
    ux: number;
    uy: number;
    vx: number;
    vy: number;
    advance: number;
    fontSize: number;
    ascent: number;
    descent: number;
  }

  let findItemsCache: Map<number, FindTextItem[]> = new Map();
  let findMatchRects: {
    pageNum: number;
    left: number;
    top: number;
    height: number;
  }[] = [];
  let findRunId = 0;
  let findMeasureCtx: CanvasRenderingContext2D | null = null;

  function measureFindTextWidth(
    text: string,
    fontFamily: string,
    fontSize: number,
  ): number {
    if (!text || fontSize <= 0) return 0;
    findMeasureCtx ??= document.createElement("canvas").getContext("2d");
    if (!findMeasureCtx) return 0;
    // Match the font the PDF.js text layer uses for its scaleX correction so
    // the highlight lands on the same glyphs the user sees and selects.
    findMeasureCtx.font = `${fontSize}px ${fontFamily || "sans-serif"}`;
    return findMeasureCtx.measureText(text).width;
  }

  function clampFindMetric(
    value: number | undefined,
    min: number,
    max: number,
    fallback: number,
  ): number {
    return typeof value === "number" && Number.isFinite(value)
      ? Math.max(min, Math.min(max, value))
      : fallback;
  }

  function findRectForRange(
    item: FindTextItem,
    index: number,
    length: number,
    viewport: ReturnType<PDFPageProxy["getViewport"]>,
  ): { left: number; top: number; width: number; height: number } {
    const textLength = item.str.length;
    let startRatio = textLength > 0 ? index / textLength : 0;
    let endRatio = textLength > 0 ? (index + length) / textLength : 0;

    // Character counts ignore kerning and ligatures, which is what made the
    // old highlight drift away from the word. Measure real advances instead.
    if (!item.vertical) {
      const fullWidth = measureFindTextWidth(
        item.str,
        item.fontFamily,
        item.fontSize,
      );
      if (fullWidth > 0) {
        startRatio =
          measureFindTextWidth(
            item.str.slice(0, index),
            item.fontFamily,
            item.fontSize,
          ) / fullWidth;
        endRatio =
          measureFindTextWidth(
            item.str.slice(0, index + length),
            item.fontFamily,
            item.fontSize,
          ) / fullWidth;
      }
    }
    startRatio = Math.max(0, Math.min(1, startRatio));
    endRatio = Math.max(startRatio, Math.min(1, endRatio));
    if (item.rtl) {
      // PDF.js returns RTL text in logical order, while the text layer lays it
      // out from the right; mirror the range so it matches the visible glyphs.
      const rtlStart = 1 - endRatio;
      const rtlEnd = 1 - startRatio;
      startRatio = rtlStart;
      endRatio = rtlEnd;
    }

    // Advance along the item's own baseline and build the box from all four
    // corners so rotated text keeps its highlight aligned too.
    const start = item.advance * startRatio;
    const end = item.advance * endRatio;
    const startX = item.x + item.ux * start;
    const startY = item.y + item.uy * start;
    const endX = item.x + item.ux * end;
    const endY = item.y + item.uy * end;
    const above = item.fontSize * item.ascent;
    const below = item.fontSize * item.descent;
    const [x1, y1] = viewport.convertToViewportPoint(
      startX + item.vx * above,
      startY + item.vy * above,
    );
    const [x2, y2] = viewport.convertToViewportPoint(
      endX + item.vx * above,
      endY + item.vy * above,
    );
    const [x3, y3] = viewport.convertToViewportPoint(
      endX - item.vx * below,
      endY - item.vy * below,
    );
    const [x4, y4] = viewport.convertToViewportPoint(
      startX - item.vx * below,
      startY - item.vy * below,
    );
    const left = Math.min(x1, x2, x3, x4);
    const top = Math.min(y1, y2, y3, y4);
    return {
      left,
      top,
      width: Math.max(2, Math.max(x1, x2, x3, x4) - left),
      height: Math.max(2, Math.max(y1, y2, y3, y4) - top),
    };
  }

  function scrollToFindMatch(match: {
    pageNum: number;
    left: number;
    top: number;
    height: number;
  }) {
    if (!pdfContainerEl) return;
    state.currentPage = match.pageNum;
    const centerMatch = () => {
      if (!pdfContainerEl) return;
      const container = pdfContainerEl;
      const viewH = container.clientHeight;
      let pageTop = 0;
      let pageHeight = 0;
      if (state.singlePage) {
        const page = state.pages.find((item) => item.pageNum === match.pageNum);
        pageHeight = (page?.height ?? 0) * state.scale;
      } else {
        const FALLBACK = 800;
        for (const row of layoutRows()) {
          if (row.pages.some((page) => page.pageNum === match.pageNum)) {
            pageHeight = row.height > 0 ? row.height * state.scale : FALLBACK;
            break;
          }
          pageTop +=
            (row.height > 0 ? row.height * state.scale : FALLBACK) + PAGE_SEP;
        }
      }
      // Keep search navigation on a single page: clamp the viewport to the
      // target page's bounds so it never lands between two pages.
      let top = pageTop + match.top + match.height / 2 - viewH / 2;
      const pageEnd = pageTop + pageHeight;
      if (pageHeight > 0) {
        if (pageHeight > viewH) {
          top = Math.max(pageTop, Math.min(pageEnd - viewH, top));
        } else {
          // Page fits: center it the same way a page click does.
          top = pageTop - (viewH - pageHeight) / 2;
        }
      }
      container.scrollTo({
        top: Math.max(0, top),
        behavior: "instant",
      });
    };
    if (state.singlePage) {
      // The active page is swapped in after state updates.
      requestAnimationFrame(centerMatch);
    } else {
      centerMatch();
    }
  }

  function toggleFind() {
    state.findOpen = !state.findOpen;
    if (!state.findOpen) {
      findRunId++;
      state.findQuery = "";
      state.findResults = 0;
      state.findCurrentIdx = 0;
      state.findMatchPages = [];
      state.findHighlights = [];
      findMatchRects = [];
      findItemsCache.clear();
    }
  }

  async function findText(query: string) {
    const runId = ++findRunId;
    const doc = pdfDoc;
    const previousQuery = state.findQuery;
    const previousIndex = state.findCurrentIdx;
    const keepCurrent = previousQuery === query && previousIndex > 0;
    state.findQuery = query;
    state.findResults = 0;
    state.findCurrentIdx = 0;
    state.findMatchPages = [];
    state.findHighlights = [];
    findMatchRects = [];
    if (!query || !doc || disposed) return;

    let regex: RegExp | null = null;
    if (state.findRegex) {
      try {
        regex = new RegExp(query, state.findMatchCase ? "g" : "gi");
      } catch {
        return;
      }
    }
    const needle = state.findMatchCase ? query : query.toLowerCase();
    const isWholeWord = (text: string, index: number, length: number) => {
      if (!state.findWholeWord) return true;
      const before = index > 0 ? text[index - 1] : "";
      const after = index + length < text.length ? text[index + length] : "";
      return (
        !/[\p{L}\p{N}\p{M}_]/u.test(before) &&
        !/[\p{L}\p{N}\p{M}_]/u.test(after)
      );
    };

    for (let i = 1; i <= state.pageCount; i++) {
      try {
        const page = await doc.getPage(i);
        if (runId !== findRunId || disposed || pdfDoc !== doc) return;
        const vp = page.getViewport({
          scale: state.scale,
          rotation: pageRotation(page),
        });
        let items = findItemsCache.get(i);
        if (items === undefined) {
          const content = await getTextContent(i, page);
          if (runId !== findRunId || disposed || pdfDoc !== doc) return;
          if (!content) continue;
          items = [];
          for (const contentItem of content.items) {
            if (!("str" in contentItem)) continue;
            const style = content.styles[contentItem.fontName];
            const transform = contentItem.transform;
            const vertical = !!style?.vertical;
            const advanceX = vertical ? transform[2] : transform[0];
            const advanceY = vertical ? transform[3] : transform[1];
            const upX = vertical ? transform[0] : transform[2];
            const upY = vertical ? transform[1] : transform[3];
            const advanceLength = Math.hypot(advanceX, advanceY);
            const upLength = Math.hypot(upX, upY);
            const styleDescent = style?.descent;
            items.push({
              str: contentItem.str,
              fontFamily: style?.fontFamily ?? "sans-serif",
              vertical,
              rtl: contentItem.dir === "rtl",
              x: transform[4],
              y: transform[5],
              ux: advanceLength > 0 ? advanceX / advanceLength : 1,
              uy: advanceLength > 0 ? advanceY / advanceLength : 0,
              vx: upLength > 0 ? upX / upLength : 0,
              vy: upLength > 0 ? upY / upLength : 1,
              advance: vertical ? contentItem.height : contentItem.width,
              fontSize:
                (vertical ? contentItem.width : contentItem.height) || 12,
              ascent: clampFindMetric(style?.ascent, 0.82, 1.2, 0.82),
              descent: clampFindMetric(
                styleDescent === undefined ? undefined : -styleDescent,
                0.22,
                0.4,
                0.22,
              ),
            });
          }
          findItemsCache.set(i, items);
        }

        const pageMatches: FindHighlight["rects"] = [];
        const addMatchRect = (
          item: FindTextItem,
          index: number,
          length: number,
        ) => {
          pageMatches.push({
            ...findRectForRange(item, index, length, vp),
            index: 0,
          });
        };

        for (const item of items) {
          if (regex) {
            regex.lastIndex = 0;
            let match: RegExpExecArray | null;
            while ((match = regex.exec(item.str)) !== null) {
              const matchLength = match[0].length;
              if (matchLength === 0) {
                regex.lastIndex += 1;
                continue;
              }
              if (!isWholeWord(item.str, match.index, matchLength)) continue;
              addMatchRect(item, match.index, matchLength);
            }
            continue;
          }
          const haystack = state.findMatchCase
            ? item.str
            : item.str.toLowerCase();
          let idx = 0;
          while ((idx = haystack.indexOf(needle, idx)) !== -1) {
            if (!isWholeWord(item.str, idx, needle.length)) {
              idx += 1;
              continue;
            }
            addMatchRect(item, idx, needle.length);
            idx += needle.length;
          }
        }

        if (pageMatches.length > 0) {
          // Content-stream order is not always visual order; walk matches
          // top-to-bottom, left-to-right so Next/Prev never jump backwards.
          pageMatches.sort((a, b) => {
            const aCenter = a.top + a.height / 2;
            const bCenter = b.top + b.height / 2;
            const tolerance = Math.min(a.height, b.height) * 0.75;
            if (Math.abs(aCenter - bCenter) > tolerance) {
              return aCenter - bCenter;
            }
            return a.left - b.left;
          });
          const startIndex = state.findResults;
          pageMatches.forEach((rect, offset) => {
            rect.index = startIndex + offset;
          });
          if (state.findCurrentIdx === 0) state.findCurrentIdx = 1;
          findMatchRects.push(
            ...pageMatches.map((rect) => ({
              pageNum: i,
              left: rect.left,
              top: rect.top,
              height: rect.height,
            })),
          );
          state.findMatchPages.push(i);
          state.findResults += pageMatches.length;
          state.findHighlights.push({ pageNum: i, rects: pageMatches });
        }
      } catch {
        // skip failed pages
      }
    }

    // A newer query (or a page render/rotation change) may have started while
    // this scan was awaiting pages; never touch results it already cleared.
    if (runId !== findRunId || disposed || pdfDoc !== doc) return;
    if (findMatchRects.length === 0) return;
    if (keepCurrent && state.findCurrentIdx <= 1) {
      state.findCurrentIdx = previousIndex;
    }
    const index = Math.max(
      1,
      Math.min(state.findCurrentIdx, findMatchRects.length),
    );
    state.findCurrentIdx = index;
    scrollToFindMatch(findMatchRects[index - 1]);
  }

  async function findNext() {
    const total = findMatchRects.length;
    if (total === 0) return;
    const nextIndex = state.findCurrentIdx >= total ? 0 : state.findCurrentIdx;
    state.findCurrentIdx = nextIndex + 1;
    scrollToFindMatch(findMatchRects[nextIndex]);
  }

  async function findPrev() {
    const total = findMatchRects.length;
    if (total === 0) return;
    const prevIndex =
      state.findCurrentIdx <= 1 ? total - 1 : state.findCurrentIdx - 2;
    state.findCurrentIdx = prevIndex + 1;
    scrollToFindMatch(findMatchRects[prevIndex]);
  }

  function setFindOption(option: "case" | "word" | "regex") {
    if (option === "case") {
      state.findMatchCase = !state.findMatchCase;
    } else if (option === "word") {
      state.findWholeWord = !state.findWholeWord;
    } else {
      state.findRegex = !state.findRegex;
    }
    if (state.findQuery) void findText(state.findQuery);
  }

  return {
    get state() {
      return state;
    },
    setContainer,
    loadFile,
    cleanup,
    setScale,
    fitToScreen,
    fitToWidth,
    fitToPage,
    resetScale,
    clampScale,
    scrollToPage,
    centerPage,
    prevPage,
    nextPage,
    goToPage,
    selectPage,
    rotate,
    toggleDualPage,
    toggleSinglePage,
    bookmarkForPage,
    addBookmark,
    updateBookmark,
    removeBookmark,
    toggleNightMode,
    setPanelTab,
    openLink,
    submitPassword,
    cancelPassword,
    serializePdfBytes,
    markFormsSaved,
    discardFormChanges,
    startRedaction,
    cancelRedaction,
    requestRedactionConfirm,
    setRedactionConfirmOpen,
    undoRedaction,
    openSignaturePad,
    closeSignaturePad,
    addRedaction,
    removeRedaction,
    moveRedaction,
    clearRedactions,
    renderRedactionPages,
    toggleFind,
    findText,
    findNext,
    findPrev,
    setFindOption,
    getPageText,
    renderPagesForPrint,
    togglePagePanel,
    getPageThumbnail,
    preloadAllThumbnails,
  };
}
