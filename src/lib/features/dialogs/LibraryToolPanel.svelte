<script lang="ts">
  import { save } from "@tauri-apps/plugin-dialog";
  import { onDestroy, untrack } from "svelte";
  import { locale } from "$lib/features/i18n/locale.svelte";
  import { library } from "$lib/features/library/library.svelte";
  import {
    scanFolderDuplicates,
    scanFolderHealth,
  } from "$lib/features/library/libraryTools";
  import type { LibraryToolMode } from "$lib/features/library/libraryTools";
  import {
    invokeFixMedia,
    invokeOpenDefaultApp,
    invokeShowInExplorer,
    invokeTrashFile,
    writeBlobToFileAtomic,
  } from "$lib/features/media/api";
  import {
    awaitThumbnails,
    getCached,
    requestThumbnails,
  } from "$lib/services/thumbnailCache.svelte";
  import { getFileExt, getFileName, joinPath } from "$lib/services/files";
  import { formatByteSize, formatMetaDate } from "$lib/shared/fileMeta";
  import {
    AUDIO_EXTS,
    COMIC_EXTS,
    DOCUMENT_EXTS,
    IMAGE_EXTS,
    VIDEO_EXTS,
  } from "$lib/shared/constants";
  import type {
    LibraryDuplicateGroup,
    LibraryHealthIssue,
    LibraryHealthReport,
  } from "$lib/shared/types";
  import { showToast } from "$lib/components/toast.svelte";

  const t = locale.t;
  const tp = locale.tp;

  let {
    mode,
    path,
    files,
    onPickFiles,
  }: {
    mode: LibraryToolMode;
    path: string;
    files: string[];
    onPickFiles: () => void;
  } = $props();

  type DuplicateGroupState = LibraryDuplicateGroup & { keeper: string };

  let healthLoading = $state(false);
  let healthError = $state(false);
  let healthReport = $state<LibraryHealthReport | null>(null);
  let fixingPath = $state<string | null>(null);
  let fixingAll = $state(false);
  let fixDone = $state(0);
  let fixTotal = $state(0);

  let duplicateLoading = $state(false);
  let duplicateError = $state(false);
  let duplicateGroups = $state<DuplicateGroupState[]>([]);
  let fusing = $state(false);

  let collageLoading = $state(false);
  let collageError = $state(false);
  let collageFiles = $state<string[]>([]);
  let collageColumns = $state(4);
  let collageLayout = $state<CollageLayout>("grid");
  let collageFormat = $state<CollageFormat>("jpeg");
  let collageLimit = $state(24);
  let collageBuilding = $state(false);
  let collageDialogOpen = $state(false);
  let collageDone = $state(0);
  let collageTotal = $state(0);
  let collageOutput = $state("");
  let collagePreview = $state("");

  let requestId = 0;
  let disposed = false;

  onDestroy(() => {
    disposed = true;
    if (collagePreview) URL.revokeObjectURL(collagePreview);
  });

  type CollageLayout = "grid" | "masonry" | "scattered";
  type CollageFormat = "jpeg" | "png" | "webp";

  const MAX_COLLAGE_TILES = 240;
  const COLLAGE_LAYOUTS: { id: CollageLayout; key: string }[] = [
    { id: "grid", key: "dialogs.dialog.properties.collage.layoutGrid" },
    { id: "masonry", key: "dialogs.dialog.properties.collage.layoutMasonry" },
    {
      id: "scattered",
      key: "dialogs.dialog.properties.collage.layoutScattered",
    },
  ];
  const COLLAGE_FORMATS: {
    id: CollageFormat;
    label: string;
    ext: string;
    mime: string;
    filterKey: string;
  }[] = [
    {
      id: "png",
      label: "PNG",
      ext: "png",
      mime: "image/png",
      filterKey: "dialogs.dialog.properties.collage.pngFilter",
    },
    {
      id: "jpeg",
      label: "JPG",
      ext: "jpg",
      mime: "image/jpeg",
      filterKey: "dialogs.dialog.properties.collage.jpegFilter",
    },
    {
      id: "webp",
      label: "WebP",
      ext: "webp",
      mime: "image/webp",
      filterKey: "dialogs.dialog.properties.collage.webpFilter",
    },
  ];
  const COLLAGE_EXTS = new Set([
    ...IMAGE_EXTS,
    ...VIDEO_EXTS,
    ...AUDIO_EXTS,
    ...DOCUMENT_EXTS,
    ...COMIC_EXTS,
  ]);

  const healthFixable = $derived(
    healthReport?.issues.filter((issue) => issue.fixable).length ?? 0,
  );
  const healthOk = $derived(!!healthReport && healthReport.issues.length === 0);
  const duplicateReclaim = $derived(
    duplicateGroups.reduce(
      (total, group) => total + group.size * (group.files.length - 1),
      0,
    ),
  );
  const duplicateCount = $derived(
    duplicateGroups.reduce((total, group) => total + group.files.length - 1, 0),
  );
  const collageTiles = $derived(
    Math.min(
      collageLimit === 0 ? collageFiles.length : collageLimit,
      collageFiles.length,
      MAX_COLLAGE_TILES,
    ),
  );
  const collageProgress = $derived(
    collageTotal > 0 ? Math.round((collageDone / collageTotal) * 100) : 0,
  );
  const collageLayoutKey = $derived(
    COLLAGE_LAYOUTS.find((layout) => layout.id === collageLayout)?.key ??
      COLLAGE_LAYOUTS[0].key,
  );
  const collageFormatInfo = $derived(
    COLLAGE_FORMATS.find((format) => format.id === collageFormat) ??
      COLLAGE_FORMATS[0],
  );
  const toolActionsVisible = $derived(
    mode === "health"
      ? !healthLoading
      : mode === "duplicates"
        ? !duplicateLoading
        : mode === "collage"
          ? !collageLoading
          : false,
  );
  const keeperMode = $derived.by(() => {
    if (duplicateGroups.length === 0) return "";
    if (
      duplicateGroups.every((group) => group.keeper === oldestKeeper(group))
    ) {
      return "oldest";
    }
    if (
      duplicateGroups.every((group) => group.keeper === newestKeeper(group))
    ) {
      return "newest";
    }
    return "";
  });

  $effect(() => {
    const folder = path;
    const current = mode;
    const picks = library.collagePicks;
    if (!folder && picks.length === 0) return;
    if (current === "health") void runHealthScan(folder);
    else if (current === "duplicates") void runDuplicateScan(folder);
    else if (current === "collage") void runCollageScan(folder);
    return () => {
      requestId++;
    };
  });

  $effect(() => {
    if (mode !== "duplicates" || duplicateGroups.length === 0) return;
    requestThumbnails(
      duplicateGroups.flatMap((group) => group.files.map((file) => file.path)),
      160,
    );
  });

  function oldestKeeper(group: LibraryDuplicateGroup): string {
    return [...group.files].sort(
      (a, b) =>
        a.modifiedMs - b.modifiedMs ||
        a.path.localeCompare(b.path, undefined, { sensitivity: "base" }),
    )[0]!.path;
  }

  function newestKeeper(group: LibraryDuplicateGroup): string {
    return [...group.files].sort(
      (a, b) =>
        b.modifiedMs - a.modifiedMs ||
        a.path.localeCompare(b.path, undefined, { sensitivity: "base" }),
    )[0]!.path;
  }

  function shownDate(ms: number): string {
    if (library.privacyMode && library.privacyHideMetadata) {
      return "••••••••••••••••••";
    }
    return formatMetaDate(ms);
  }

  async function runHealthScan(folder: string) {
    const id = ++requestId;
    healthLoading = true;
    healthError = false;
    healthReport = null;
    try {
      const report = await scanFolderHealth(folder);
      if (id !== requestId) return;
      healthReport = report;
    } catch (error) {
      if (id !== requestId) return;
      console.error("Folder health scan failed:", error);
      healthError = true;
    } finally {
      if (id === requestId) healthLoading = false;
    }
  }

  async function runDuplicateScan(folder: string) {
    const id = ++requestId;
    duplicateLoading = true;
    duplicateError = false;
    duplicateGroups = [];
    try {
      const report = await scanFolderDuplicates(folder);
      if (id !== requestId) return;
      duplicateGroups = report.groups.map((group) => ({
        ...group,
        keeper: oldestKeeper(group),
      }));
    } catch (error) {
      if (id !== requestId) return;
      console.error("Duplicate scan failed:", error);
      duplicateError = true;
    } finally {
      if (id === requestId) duplicateLoading = false;
    }
  }

  function clearCollagePreview() {
    untrack(() => {
      if (collagePreview) URL.revokeObjectURL(collagePreview);
      collagePreview = "";
    });
  }

  async function runCollageScan(folder: string) {
    const id = ++requestId;
    collageLoading = true;
    collageError = false;
    collageFiles = [];
    collageOutput = "";
    clearCollagePreview();
    try {
      const picks = library.collagePicks;
      const source =
        picks.length > 0 ? picks : folder ? untrack(() => files) : [];
      if (id !== requestId) return;
      collageFiles = source.filter((file) =>
        COLLAGE_EXTS.has(getFileExt(file)),
      );
      if (collageFiles.length === 0) collageError = true;
    } catch (error) {
      if (id !== requestId) return;
      console.error("Collage file scan failed:", error);
      collageError = true;
    } finally {
      if (id === requestId) collageLoading = false;
    }
  }

  function useWholeFolder() {
    library.clearCollagePicks();
  }

  function setKeeper(hash: string, keeper: string) {
    duplicateGroups = duplicateGroups.map((group) =>
      group.hash === hash ? { ...group, keeper } : group,
    );
  }

  function keepOldest() {
    duplicateGroups = duplicateGroups.map((group) => ({
      ...group,
      keeper: oldestKeeper(group),
    }));
  }

  function keepNewest() {
    duplicateGroups = duplicateGroups.map((group) => ({
      ...group,
      keeper: newestKeeper(group),
    }));
  }

  async function fixIssue(issue: LibraryHealthIssue) {
    if (fixingPath) return;
    fixingPath = issue.path;
    try {
      const result = await invokeFixMedia(issue.path, "replace");
      if (!result.success) throw new Error(result.error);
      library.triggerRescan();
      await runHealthScan(path);
      showToast({
        message: t("dialogs.dialog.properties.health.fixedOne"),
        color: "green",
      });
    } catch (error) {
      console.error("Failed to repair media:", error);
      showToast({
        message: t("dialogs.dialog.properties.health.fixFailed"),
        color: "red",
      });
    } finally {
      fixingPath = null;
    }
  }

  async function fixAll() {
    if (!healthReport || fixingAll) return;
    const targets = healthReport.issues.filter((issue) => issue.fixable);
    if (targets.length === 0) return;
    fixingAll = true;
    fixDone = 0;
    fixTotal = targets.length;
    let fixed = 0;
    for (const issue of targets) {
      try {
        const result = await invokeFixMedia(issue.path, "replace");
        if (result.success) fixed++;
      } catch (error) {
        console.error("Failed to repair media:", error);
      }
      fixDone++;
    }
    fixingAll = false;
    fixingPath = null;
    library.triggerRescan();
    await runHealthScan(path);
    showToast({
      message: tp("dialogs.dialog.properties.health.fixedCount", fixed),
      color: fixed > 0 ? "green" : "red",
    });
  }

  async function fuseDuplicates() {
    if (fusing || duplicateGroups.length === 0) return;
    fusing = true;
    let removed = 0;
    let failed = 0;
    for (const group of duplicateGroups) {
      for (const file of group.files) {
        if (file.path === group.keeper) continue;
        try {
          await invokeTrashFile(file.path);
          library.removeRecent(file.path);
          removed++;
        } catch (error) {
          console.error("Failed to remove duplicate:", error);
          failed++;
        }
      }
    }
    fusing = false;
    if (removed > 0) {
      library.triggerRescan();
      showToast({
        message: tp("dialogs.dialog.properties.duplicates.fused", removed),
        color: "blue",
      });
      await runDuplicateScan(path);
    }
    if (failed > 0) {
      showToast({
        message: t("dialogs.dialog.properties.duplicates.fuseFailed"),
        color: "red",
      });
    }
  }

  function loadImage(dataUrl: string): Promise<HTMLImageElement> {
    return new Promise((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error("Failed to load thumbnail"));
      image.src = dataUrl;
    });
  }

  /// Decode with a bounded number of concurrent images so a large selection
  /// does not allocate every decoded bitmap at once.
  async function loadImages(urls: string[]): Promise<HTMLImageElement[]> {
    const results = new Array<HTMLImageElement | null>(urls.length);
    let next = 0;
    const workers = Array.from(
      { length: Math.min(6, urls.length) },
      async () => {
        while (next < urls.length) {
          const index = next++;
          try {
            results[index] = await loadImage(urls[index]);
          } catch {
            results[index] = null;
          }
        }
      },
    );
    await Promise.all(workers);
    return results.filter((image): image is HTMLImageElement => image !== null);
  }

  function canvasToBlob(
    canvas: HTMLCanvasElement,
    mime: string,
    quality: number,
  ): Promise<Blob> {
    return new Promise((resolve, reject) => {
      canvas.toBlob(
        (value) => {
          if (value) resolve(value);
          else reject(new Error("Failed to encode image"));
        },
        mime,
        quality,
      );
    });
  }

  function withTimeout<T>(
    promise: Promise<T>,
    ms: number,
    message: string,
  ): Promise<T> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(message)), ms);
      promise.then(
        (value) => {
          clearTimeout(timer);
          resolve(value);
        },
        (error) => {
          clearTimeout(timer);
          reject(error);
        },
      );
    });
  }

  /// A small object URL keeps the in-dialog preview cheap; the returned data
  /// URL from a full-size collage can be tens of megabytes.
  async function createPreviewUrl(canvas: HTMLCanvasElement): Promise<string> {
    const max = 560;
    const scale = Math.min(1, max / Math.max(canvas.width, canvas.height));
    const preview = document.createElement("canvas");
    preview.width = Math.max(1, Math.round(canvas.width * scale));
    preview.height = Math.max(1, Math.round(canvas.height * scale));
    const ctx = preview.getContext("2d");
    if (!ctx) return "";
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(canvas, 0, 0, preview.width, preview.height);
    const blob = await canvasToBlob(preview, "image/jpeg", 0.8);
    return URL.createObjectURL(blob);
  }

  function drawCover(
    ctx: CanvasRenderingContext2D,
    image: HTMLImageElement,
    x: number,
    y: number,
    width: number,
    height: number,
  ) {
    const scale = Math.max(width / image.width, height / image.height);
    const drawWidth = image.width * scale;
    const drawHeight = image.height * scale;
    ctx.drawImage(
      image,
      x + (width - drawWidth) / 2,
      y + (height - drawHeight) / 2,
      drawWidth,
      drawHeight,
    );
  }

  function collageContext(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas is unavailable");
    ctx.imageSmoothingQuality = "high";
    return ctx;
  }

  function paintCanvas(
    ctx: CanvasRenderingContext2D,
    canvas: HTMLCanvasElement,
    color: string,
  ) {
    ctx.fillStyle = color;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }

  function renderGridCollage(
    canvas: HTMLCanvasElement,
    images: HTMLImageElement[],
  ) {
    const columns = collageColumns;
    const tile = 240;
    const gap = 6;
    const pad = 12;
    const rows = Math.ceil(images.length / columns);
    canvas.width = pad * 2 + columns * tile + Math.max(0, columns - 1) * gap;
    canvas.height = pad * 2 + rows * tile + Math.max(0, rows - 1) * gap;
    const ctx = collageContext(canvas);
    paintCanvas(ctx, canvas, "#0b0b0c");
    images.forEach((image, index) => {
      const col = index % columns;
      const row = Math.floor(index / columns);
      drawCover(
        ctx,
        image,
        pad + col * (tile + gap),
        pad + row * (tile + gap),
        tile,
        tile,
      );
    });
  }

  function renderMasonryCollage(
    canvas: HTMLCanvasElement,
    images: HTMLImageElement[],
  ) {
    const columns = collageColumns;
    const tile = 240;
    const gap = 6;
    const pad = 12;
    const heights = new Array<number>(columns).fill(pad);
    const placements = images.map((image) => {
      let column = 0;
      for (let index = 1; index < columns; index++) {
        if (heights[index] < heights[column]) column = index;
      }
      const ratio = image.width > 0 ? image.height / image.width : 1;
      const height = Math.round(tile * Math.min(1.4, Math.max(0.6, ratio)));
      const x = pad + column * (tile + gap);
      const y = heights[column];
      heights[column] = y + height + gap;
      return { image, x, y, width: tile, height };
    });
    canvas.width = pad * 2 + columns * tile + Math.max(0, columns - 1) * gap;
    canvas.height = Math.max(...heights) - gap + pad;
    const ctx = collageContext(canvas);
    paintCanvas(ctx, canvas, "#0b0b0c");
    for (const placement of placements) {
      drawCover(
        ctx,
        placement.image,
        placement.x,
        placement.y,
        placement.width,
        placement.height,
      );
    }
  }

  function renderScatteredCollage(
    canvas: HTMLCanvasElement,
    images: HTMLImageElement[],
  ) {
    const columns = collageColumns;
    const tile = 200;
    const gap = 26;
    const pad = 48;
    const frame = 10;
    const rows = Math.ceil(images.length / columns);
    const cellW = tile + gap;
    const cellH = tile + gap;
    canvas.width = pad * 2 + columns * cellW;
    canvas.height = pad * 2 + rows * cellH;
    const ctx = collageContext(canvas);
    paintCanvas(ctx, canvas, "#141416");

    const jitter = (index: number, seed: number) => {
      const value =
        Math.sin((index + 1) * 12.9898 + seed * 78.233) * 43758.5453;
      return value - Math.floor(value);
    };

    images.forEach((image, index) => {
      const col = index % columns;
      const row = Math.floor(index / columns);
      const centerX = pad + col * cellW + cellW / 2;
      const centerY = pad + row * cellH + cellH / 2;
      const rotation = (jitter(index, 1) - 0.5) * 0.14;
      ctx.save();
      ctx.translate(
        centerX + (jitter(index, 2) - 0.5) * 10,
        centerY + (jitter(index, 3) - 0.5) * 10,
      );
      ctx.rotate(rotation);
      ctx.shadowColor = "rgba(0, 0, 0, 0.45)";
      ctx.shadowBlur = 18;
      ctx.shadowOffsetY = 6;
      const frameW = tile;
      const frameH = tile + frame / 2;
      ctx.fillStyle = "#f4f1ea";
      ctx.fillRect(-frameW / 2, -frameH / 2, frameW, frameH);
      ctx.shadowColor = "transparent";
      ctx.shadowBlur = 0;
      ctx.shadowOffsetY = 0;
      const inner = tile - frame * 2;
      drawCover(ctx, image, -inner / 2, -frameH / 2 + frame, inner, inner);
      ctx.restore();
    });
  }

  function renderCollage(
    canvas: HTMLCanvasElement,
    images: HTMLImageElement[],
  ) {
    if (collageLayout === "masonry") renderMasonryCollage(canvas, images);
    else if (collageLayout === "scattered")
      renderScatteredCollage(canvas, images);
    else renderGridCollage(canvas, images);
  }

  /// A 240-tile collage can be tens of thousands of pixels tall. Capping the
  /// long side keeps encoding, IPC and memory bounded for PNG/WebP too.
  function clampCollageCanvas(canvas: HTMLCanvasElement): HTMLCanvasElement {
    const max = 6000;
    if (canvas.width <= max && canvas.height <= max) return canvas;
    const scale = Math.min(max / canvas.width, max / canvas.height);
    const scaled = document.createElement("canvas");
    scaled.width = Math.max(1, Math.round(canvas.width * scale));
    scaled.height = Math.max(1, Math.round(canvas.height * scale));
    const ctx = scaled.getContext("2d");
    if (!ctx) return canvas;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(canvas, 0, 0, scaled.width, scaled.height);
    return scaled;
  }

  async function createCollage() {
    if (collageBuilding || collageDialogOpen || collageTiles === 0) return;
    const folderName = getFileName(path) || "folder";
    const format = collageFormatInfo;
    let outputPath: string | null = null;
    collageDialogOpen = true;
    try {
      outputPath = await save({
        defaultPath: joinPath(path, `${folderName}-collage.${format.ext}`),
        filters: [
          {
            name: t(format.filterKey),
            extensions: format.id === "jpeg" ? ["jpg", "jpeg"] : [format.ext],
          },
        ],
      });
    } catch (error) {
      console.error("Collage save dialog failed:", error);
      return;
    } finally {
      collageDialogOpen = false;
    }
    if (!outputPath) return;

    const target = `${outputPath.replace(/\.[^.\\/]+$/, "")}.${format.ext}`;
    const files = collageFiles.slice(0, collageTiles);
    collageBuilding = true;
    collageError = false;
    collageDone = 0;
    collageTotal = files.length;
    collageOutput = "";
    clearCollagePreview();
    try {
      const urls = await awaitThumbnails(files, 240, (done, total) => {
        collageDone = done;
        collageTotal = total;
      });
      const dataUrls = files
        .map((file) => urls[file])
        .filter((url): url is string => !!url && url.startsWith("data:"));
      if (dataUrls.length === 0) throw new Error("No thumbnails available");

      const loaded = await loadImages(dataUrls);
      if (loaded.length === 0) throw new Error("No thumbnails could be loaded");

      const canvas = document.createElement("canvas");
      renderCollage(canvas, loaded);
      const output = clampCollageCanvas(canvas);

      const blob = await withTimeout(
        canvasToBlob(output, format.mime, 0.92),
        30_000,
        "Collage encoding timed out",
      );
      await withTimeout(
        writeBlobToFileAtomic(target, blob),
        30_000,
        "Collage save timed out",
      );
      collageOutput = target;
      try {
        const previewUrl = await createPreviewUrl(output);
        if (previewUrl) {
          if (disposed) {
            URL.revokeObjectURL(previewUrl);
          } else {
            clearCollagePreview();
            collagePreview = previewUrl;
          }
        }
      } catch (error) {
        console.error("Failed to build collage preview:", error);
      }
      showToast({
        message: t("dialogs.dialog.properties.collage.saved"),
        color: "green",
      });
      library.triggerRescan();
    } catch (error) {
      console.error("Failed to create collage:", error);
      collageError = true;
      showToast({
        message: t("dialogs.dialog.properties.collage.failed"),
        color: "red",
      });
    } finally {
      collageBuilding = false;
    }
  }

  async function reveal(filePath: string) {
    try {
      await invokeShowInExplorer(filePath);
    } catch {}
  }

  async function openCollage() {
    if (!collageOutput) return;
    try {
      await invokeOpenDefaultApp(collageOutput);
    } catch {}
  }
</script>

<div class="library-tool-shell">
  <div
    class="library-tool-body library-tool-scroll"
    class:fixed-body={mode === "duplicates"}
  >
    {#if mode === "health"}
      {#if healthLoading}
        <div class="library-tool-loading">
          <span class="library-tool-scan-icon" aria-hidden="true">
            <svg
              width="30"
              height="30"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              stroke-linejoin="round"
            >
              <path d="M21 12a9 9 0 11-2.64-6.36" />
              <polyline points="21 3 21 9 15 9" />
            </svg>
          </span>
          <p class="library-tool-loading-title">
            {t("dialogs.dialog.properties.health.scanning")}
          </p>
          <p class="library-tool-loading-hint">
            {t("dialogs.dialog.properties.health.scanningHint")}
          </p>
        </div>
      {:else if healthError}
        <div class="library-tool-loading">
          <span class="library-tool-error-icon">!</span>
          <p class="library-tool-loading-title">
            {t("dialogs.dialog.properties.tools.error")}
          </p>
        </div>
      {:else if healthReport}
        <div class="library-tool-card library-tool-hero" class:good={healthOk}>
          <span class="library-tool-hero-icon">
            <svg
              width="18"
              height="18"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              stroke-linejoin="round"
            >
              <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
              {#if healthOk}
                <path d="M9 12l2 2 4-4" />
              {:else}
                <line x1="12" y1="8" x2="12" y2="12" />
                <line x1="12" y1="16" x2="12.01" y2="16" />
              {/if}
            </svg>
          </span>
          <div>
            <p class="library-tool-hero-title">
              {#if healthOk}
                {t("dialogs.dialog.properties.health.healthyTitle")}
              {:else}
                {t("dialogs.dialog.properties.health.issuesTitle")}
              {/if}
            </p>
            <p class="library-tool-hero-sub">
              {#if healthOk}
                {t("dialogs.dialog.properties.health.healthySubtitle")}
              {:else}
                {t("dialogs.dialog.properties.health.issuesSubtitle")}
              {/if}
            </p>
          </div>
        </div>

        <div class="library-tool-card">
          <p class="library-tool-label">
            {t("dialogs.dialog.properties.health.report")}
          </p>
          <div class="library-tool-stats three">
            <div class="library-tool-stat">
              <span class="library-tool-stat-value">
                {healthReport.scanned}
              </span>
              <span class="library-tool-stat-label">
                {t("dialogs.dialog.properties.health.scanned")}
              </span>
            </div>
            <div class="library-tool-stat">
              <span class="library-tool-stat-value">
                {healthReport.healthy}
              </span>
              <span class="library-tool-stat-label">
                {t("dialogs.dialog.properties.health.healthy")}
              </span>
            </div>
            <div class="library-tool-stat">
              <span class="library-tool-stat-value">
                {healthReport.issues.length}
              </span>
              <span class="library-tool-stat-label">
                {t("dialogs.dialog.properties.health.issues")}
              </span>
            </div>
          </div>
        </div>

        {#if healthReport.issues.length > 0}
          <div class="library-tool-card">
            <p class="library-tool-label">
              {t("dialogs.dialog.properties.health.issuesFound")}
            </p>
            <div class="library-tool-list">
              {#each healthReport.issues as issue (issue.path)}
                <div class="library-health-item">
                  <span class="library-health-icon">
                    <svg
                      width="12"
                      height="12"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      stroke-width="2"
                      stroke-linecap="round"
                      stroke-linejoin="round"
                    >
                      <path
                        d="M10.3 3.9L1.8 18a2 2 0 001.7 3h17a2 2 0 001.7-3L13.7 3.9a2 2 0 00-3.4 0z"
                      />
                      <line x1="12" y1="9" x2="12" y2="13" />
                      <line x1="12" y1="17" x2="12.01" y2="17" />
                    </svg>
                  </span>
                  <div class="library-health-main">
                    <span
                      class="library-health-name"
                      title={library.displayPath(issue.path)}
                    >
                      {library.displayFileName(issue.name)}
                    </span>
                    <span class="library-health-reason">
                      {issue.reason === "empty"
                        ? t("dialogs.dialog.properties.health.empty")
                        : t("dialogs.dialog.properties.health.corrupt")}
                      · {formatByteSize(issue.size)}
                    </span>
                  </div>
                  <div class="library-health-actions">
                    <button
                      class="props-btn props-btn-secondary library-mini-btn"
                      onclick={() => reveal(issue.path)}
                      title={t("dialogs.dialog.properties.health.reveal")}
                    >
                      {t("dialogs.dialog.properties.health.revealShort")}
                    </button>
                    {#if issue.fixable}
                      <button
                        class="props-btn tool-health library-mini-btn"
                        onclick={() => fixIssue(issue)}
                        disabled={fixingPath !== null || fixingAll}
                      >
                        {fixingPath === issue.path
                          ? t("dialogs.dialog.properties.health.fixingOne")
                          : t("dialogs.dialog.properties.health.fix")}
                      </button>
                    {/if}
                  </div>
                </div>
              {/each}
            </div>
          </div>
        {/if}
      {/if}
    {:else if mode === "duplicates"}
      {#if duplicateLoading}
        <div class="library-tool-loading">
          <span class="library-tool-spinner"></span>
          <p class="library-tool-loading-title">
            {t("dialogs.dialog.properties.duplicates.scanning")}
          </p>
          <p class="library-tool-loading-hint">
            {t("dialogs.dialog.properties.duplicates.scanningHint")}
          </p>
        </div>
      {:else if duplicateError}
        <div class="library-tool-loading">
          <span class="library-tool-error-icon">!</span>
          <p class="library-tool-loading-title">
            {t("dialogs.dialog.properties.tools.error")}
          </p>
        </div>
      {:else if duplicateGroups.length === 0}
        <div class="library-tool-card library-tool-hero good">
          <span class="library-tool-hero-icon">
            <svg
              width="18"
              height="18"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              stroke-linejoin="round"
            >
              <path d="M20 6L9 17l-5-5" />
            </svg>
          </span>
          <div>
            <p class="library-tool-hero-title">
              {t("dialogs.dialog.properties.duplicates.noneTitle")}
            </p>
            <p class="library-tool-hero-sub">
              {t("dialogs.dialog.properties.duplicates.noneSubtitle")}
            </p>
          </div>
        </div>
      {:else}
        <div class="library-tool-card library-dup-overview">
          <div class="library-dup-headline">
            <span class="library-tool-hero-icon blue">
              <svg
                width="18"
                height="18"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
                stroke-linejoin="round"
              >
                <rect x="9" y="9" width="12" height="12" rx="2" />
                <path d="M5 15V5a2 2 0 012-2h10" />
              </svg>
            </span>
            <div>
              <p class="library-tool-hero-title">
                {tp(
                  "dialogs.dialog.properties.duplicates.groupCount",
                  duplicateGroups.length,
                )}
              </p>
              <p class="library-tool-hero-sub">
                {t("dialogs.dialog.properties.duplicates.description")}
              </p>
            </div>
          </div>
          <div class="library-tool-stats three">
            <div class="library-tool-stat">
              <span class="library-tool-stat-value">
                {duplicateGroups.reduce(
                  (total, group) => total + group.files.length,
                  0,
                )}
              </span>
              <span class="library-tool-stat-label">
                {t("dialogs.dialog.properties.duplicates.copies")}
              </span>
            </div>
            <div class="library-tool-stat">
              <span class="library-tool-stat-value">
                {formatByteSize(duplicateReclaim)}
              </span>
              <span class="library-tool-stat-label">
                {t("dialogs.dialog.properties.duplicates.reclaimable")}
              </span>
            </div>
            <div class="library-tool-stat">
              <span class="library-tool-stat-value">{duplicateCount}</span>
              <span class="library-tool-stat-label">
                {t("dialogs.dialog.properties.duplicates.toFuse")}
              </span>
            </div>
          </div>
          <div class="library-option-row">
            <span class="library-option-label">
              {t("dialogs.dialog.properties.duplicates.keepRule")}
            </span>
            <div class="library-segment">
              <button
                class:active={keeperMode === "oldest"}
                onclick={keepOldest}
                disabled={fusing}
              >
                {t("dialogs.dialog.properties.duplicates.keepOldest")}
              </button>
              <button
                class:active={keeperMode === "newest"}
                onclick={keepNewest}
                disabled={fusing}
              >
                {t("dialogs.dialog.properties.duplicates.keepNewest")}
              </button>
            </div>
          </div>
        </div>

        <div class="library-tool-card library-dup-groups">
          <p class="library-tool-label">
            {t("dialogs.dialog.properties.duplicates.groups")}
          </p>
          <div class="library-tool-scroll library-dup-scroll">
            {#each duplicateGroups as group (group.hash)}
              <div class="library-dup-group">
                <div class="library-dup-head">
                  <span class="library-dup-title">
                    {tp(
                      "dialogs.dialog.properties.duplicates.copyCount",
                      group.files.length,
                      { size: formatByteSize(group.size) },
                    )}
                  </span>
                  <span class="library-dup-reclaim">
                    {t("dialogs.dialog.properties.duplicates.perGroup", {
                      size: formatByteSize(
                        group.size * (group.files.length - 1),
                      ),
                    })}
                  </span>
                </div>
                <div class="library-dup-compare">
                  {#each group.files as file (file.path)}
                    {@const thumb = getCached(file.path, 160)}
                    <button
                      class="library-dup-tile"
                      class:is-keeper={group.keeper === file.path}
                      onclick={() => setKeeper(group.hash, file.path)}
                      aria-pressed={group.keeper === file.path}
                      title={t("dialogs.dialog.properties.duplicates.keepThis")}
                    >
                      <span class="library-dup-thumb">
                        {#if thumb}
                          <img src={thumb} alt="" />
                        {:else}
                          <span class="library-dup-thumb-empty">
                            <svg
                              width="16"
                              height="16"
                              viewBox="0 0 24 24"
                              fill="none"
                              stroke="currentColor"
                              stroke-width="1.7"
                              stroke-linecap="round"
                              stroke-linejoin="round"
                            >
                              <rect x="3" y="3" width="18" height="18" rx="2" />
                              <circle cx="8.5" cy="8.5" r="1.5" />
                              <polyline points="21 15 16 10 5 21" />
                            </svg>
                          </span>
                        {/if}
                        <span class="library-dup-check">
                          {#if group.keeper === file.path}
                            <svg
                              width="10"
                              height="10"
                              viewBox="0 0 24 24"
                              fill="none"
                              stroke="currentColor"
                              stroke-width="3"
                              stroke-linecap="round"
                              stroke-linejoin="round"
                            >
                              <path d="M20 6L9 17l-5-5" />
                            </svg>
                          {:else}
                            <span class="library-dup-dot"></span>
                          {/if}
                        </span>
                      </span>
                      <span
                        class="library-dup-name"
                        title={library.displayPath(file.path)}
                      >
                        {library.displayFileName(file.name)}
                      </span>
                      <span class="library-dup-meta">
                        {shownDate(file.modifiedMs)} · {formatByteSize(
                          file.size,
                        )}
                      </span>
                    </button>
                  {/each}
                </div>
              </div>
            {/each}
          </div>
        </div>
      {/if}
    {:else if mode === "collage"}
      {#if collageLoading}
        <div class="library-tool-loading">
          <span class="library-tool-spinner"></span>
          <p class="library-tool-loading-title">
            {t("dialogs.dialog.properties.collage.scanning")}
          </p>
        </div>
      {:else if collageError && collageFiles.length === 0}
        <div class="library-tool-loading">
          <span class="library-tool-error-icon">!</span>
          <p class="library-tool-loading-title">
            {t("dialogs.dialog.properties.collage.noMedia")}
          </p>
        </div>
      {:else}
        <div class="library-tool-card library-tool-hero green">
          <span class="library-tool-hero-icon">
            <svg
              width="18"
              height="18"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              stroke-linejoin="round"
            >
              <path d="M7 3h11a3 3 0 013 3v11" />
              <rect x="3" y="7" width="14" height="14" rx="2" />
              <circle cx="7" cy="11" r="1.2" />
              <path d="M3 17l4-4 3 3 2-2 5 5" />
            </svg>
          </span>
          <div>
            <p class="library-tool-hero-title">
              {t("dialogs.dialog.properties.collage.title")}
            </p>
            <p class="library-tool-hero-sub">
              {t("dialogs.dialog.properties.collage.description")}
            </p>
          </div>
        </div>

        <div class="library-tool-card">
          <div class="library-tool-stats three">
            <div class="library-tool-stat">
              <span class="library-tool-stat-value">
                {collageFiles.length}
              </span>
              <span class="library-tool-stat-label">
                {t("dialogs.dialog.properties.collage.mediaFiles")}
              </span>
            </div>
            <div class="library-tool-stat">
              <span class="library-tool-stat-value">{collageTiles}</span>
              <span class="library-tool-stat-label">
                {t("dialogs.dialog.properties.collage.tiles")}
              </span>
            </div>
            <div class="library-tool-stat">
              <span class="library-tool-stat-value">
                {#if collageLayout === "grid"}
                  {collageColumns}×{Math.ceil(collageTiles / collageColumns)}
                {:else}
                  {t(collageLayoutKey)}
                {/if}
              </span>
              <span class="library-tool-stat-label">
                {#if collageLayout === "grid"}
                  {t("dialogs.dialog.properties.collage.grid")}
                {:else}
                  {t("dialogs.dialog.properties.collage.layout")}
                {/if}
              </span>
            </div>
          </div>
        </div>

        <div class="library-tool-card">
          <div class="library-option-row">
            <span class="library-option-label">
              <span class="library-option-icon" aria-hidden="true">
                <svg
                  width="12"
                  height="12"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                >
                  <rect x="3" y="3" width="18" height="18" rx="2" />
                  <line x1="3" y1="9" x2="21" y2="9" />
                  <line x1="9" y1="21" x2="9" y2="9" />
                </svg>
              </span>
              {t("dialogs.dialog.properties.collage.layout")}
            </span>
            <div class="library-segment green library-segment-equal">
              {#each COLLAGE_LAYOUTS as layout (layout.id)}
                <button
                  class:active={collageLayout === layout.id}
                  onclick={() => (collageLayout = layout.id)}
                  disabled={collageBuilding}
                >
                  {t(layout.key)}
                </button>
              {/each}
            </div>
          </div>
          <div class="library-option-row">
            <span class="library-option-label">
              <span class="library-option-icon" aria-hidden="true">
                <svg
                  width="12"
                  height="12"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                >
                  <rect x="3" y="4" width="18" height="16" rx="2" />
                  <line x1="9" y1="4" x2="9" y2="20" />
                  <line x1="15" y1="4" x2="15" y2="20" />
                </svg>
              </span>
              {t("dialogs.dialog.properties.collage.columns")}
            </span>
            <div class="library-segment green library-segment-equal">
              {#each [3, 4, 5, 6] as columns (columns)}
                <button
                  class:active={collageColumns === columns}
                  onclick={() => (collageColumns = columns)}
                  disabled={collageBuilding}
                >
                  {columns}
                </button>
              {/each}
            </div>
          </div>
          <div class="library-option-row">
            <span class="library-option-label">
              <span class="library-option-icon" aria-hidden="true">
                <svg
                  width="12"
                  height="12"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                >
                  <rect x="3" y="3" width="18" height="18" rx="2" />
                  <circle cx="8.5" cy="8.5" r="1.5" />
                  <polyline points="21 15 16 10 5 21" />
                </svg>
              </span>
              {t("dialogs.dialog.properties.collage.images")}
            </span>
            <div class="library-segment green library-segment-equal">
              {#each [12, 24, 48] as limit (limit)}
                <button
                  class:active={collageLimit === limit}
                  onclick={() => (collageLimit = limit)}
                  disabled={collageBuilding}
                >
                  {limit}
                </button>
              {/each}
              <button
                class:active={collageLimit === 0}
                onclick={() => (collageLimit = 0)}
                disabled={collageBuilding}
              >
                {t("dialogs.dialog.properties.collage.all")}
              </button>
            </div>
          </div>
          <div class="library-option-row">
            <span class="library-option-label">
              <span class="library-option-icon" aria-hidden="true">
                <svg
                  width="12"
                  height="12"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                >
                  <path
                    d="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8z"
                  />
                  <polyline points="14 2 14 8 20 8" />
                  <path d="M12 18v-6" />
                  <path d="M9 15l3 3 3-3" />
                </svg>
              </span>
              {t("dialogs.dialog.properties.collage.format")}
            </span>
            <div class="library-segment green library-segment-equal">
              {#each COLLAGE_FORMATS as format (format.id)}
                <button
                  class:active={collageFormat === format.id}
                  onclick={() => (collageFormat = format.id)}
                  disabled={collageBuilding}
                >
                  {format.label}
                </button>
              {/each}
            </div>
          </div>
        </div>

        {#if collageError && !collageBuilding && !collageOutput}
          <div class="library-tool-card">
            <p class="library-tool-note">
              {t("dialogs.dialog.properties.collage.failed")}
            </p>
          </div>
        {/if}

        {#if collageBuilding}
          <div class="library-tool-card">
            <div class="library-tool-progress">
              <div class="library-tool-progress-head">
                <span>{t("dialogs.dialog.properties.collage.generating")}</span>
                <span>{collageProgress}%</span>
              </div>
              <div class="library-tool-progress-bar">
                <span style={`width:${collageProgress}%`}></span>
              </div>
              <p class="library-tool-note">
                {t("dialogs.dialog.properties.collage.generatingHint", {
                  done: collageDone,
                  total: collageTotal,
                })}
              </p>
            </div>
          </div>
        {:else if collageOutput}
          <div class="library-tool-card">
            <p class="library-tool-label">
              {t("dialogs.dialog.properties.collage.saved")}
            </p>
            {#if collagePreview}
              <img
                class="library-tool-preview"
                src={collagePreview}
                alt={t("dialogs.dialog.properties.collage.title")}
              />
            {/if}
          </div>
        {/if}
      {/if}
    {/if}
  </div>

  {#if toolActionsVisible}
    <div class="props-actions-card">
      <div class="props-actions library-tool-actions">
        {#if mode === "health" && !healthLoading && healthReport}
          {#if healthFixable > 0}
            <button
              class="props-btn tool-health"
              onclick={fixAll}
              disabled={fixingAll || fixingPath !== null}
            >
              {#if fixingAll}
                <span class="library-inline-spinner"></span>
                {t("dialogs.dialog.properties.health.fixing", {
                  done: fixDone,
                  total: fixTotal,
                })}
              {:else}
                {t("dialogs.dialog.properties.health.fixAll", {
                  count: healthFixable,
                })}
              {/if}
            </button>
          {/if}
          <button
            class="props-btn props-btn-secondary"
            onclick={() => runHealthScan(path)}
            disabled={fixingAll || fixingPath !== null}
          >
            {t("dialogs.dialog.properties.tools.scanAgain")}
          </button>
        {:else if mode === "health" && !healthLoading}
          <button
            class="props-btn props-btn-secondary"
            onclick={() => runHealthScan(path)}
          >
            {t("dialogs.dialog.properties.tools.scanAgain")}
          </button>
        {:else if mode === "duplicates" && !duplicateLoading && !duplicateError}
          {#if duplicateGroups.length > 0}
            <button
              class="props-btn tool-duplicates"
              onclick={fuseDuplicates}
              disabled={fusing || duplicateCount === 0}
            >
              {#if fusing}
                <span class="library-inline-spinner"></span>
                {t("dialogs.dialog.properties.duplicates.fusing")}
              {:else}
                {tp(
                  "dialogs.dialog.properties.duplicates.fuse",
                  duplicateCount,
                )}
              {/if}
            </button>
          {:else}
            <button
              class="props-btn props-btn-secondary"
              onclick={() => runDuplicateScan(path)}
            >
              {t("dialogs.dialog.properties.tools.scanAgain")}
            </button>
          {/if}
        {:else if mode === "duplicates" && !duplicateLoading}
          <button
            class="props-btn props-btn-secondary"
            onclick={() => runDuplicateScan(path)}
          >
            {t("dialogs.dialog.properties.tools.scanAgain")}
          </button>
        {:else if mode === "collage" && !collageLoading}
          <button class="props-btn props-btn-secondary" onclick={onPickFiles}>
            {t("dialogs.dialog.properties.collage.selectFiles")}
          </button>
          {#if library.collagePicks.length > 0}
            <button
              class="props-btn props-btn-secondary"
              onclick={useWholeFolder}
              disabled={collageBuilding}
            >
              {t("dialogs.dialog.properties.collage.useFolder")}
            </button>
          {/if}
          {#if collageOutput}
            <button class="props-btn tool-collage" onclick={openCollage}>
              {t("dialogs.dialog.properties.collage.open")}
            </button>
          {/if}
          {#if collageFiles.length === 0}
            <button
              class="props-btn props-btn-secondary"
              onclick={() => runCollageScan(path)}
            >
              {t("dialogs.dialog.properties.tools.scanAgain")}
            </button>
          {:else}
            <button
              class="props-btn tool-collage"
              onclick={createCollage}
              disabled={collageBuilding ||
                collageDialogOpen ||
                collageTiles === 0}
            >
              {#if collageBuilding}
                <span class="library-inline-spinner"></span>
                {t("dialogs.dialog.properties.collage.generating")}
              {:else if collageOutput}
                {t("dialogs.dialog.properties.collage.again")}
              {:else}
                {t("dialogs.dialog.properties.collage.create")}
              {/if}
            </button>
          {/if}
        {/if}
      </div>
    </div>
  {/if}
</div>
