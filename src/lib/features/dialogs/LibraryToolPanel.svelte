<script lang="ts">
  import { save } from "@tauri-apps/plugin-dialog";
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
  import { awaitThumbnails } from "$lib/services/thumbnailCache.svelte";
  import {
    getFileExt,
    getFileName,
    joinPath,
    rescanFolder,
  } from "$lib/services/files";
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
    onBack,
    onNavigate,
  }: {
    mode: LibraryToolMode;
    path: string;
    onBack: () => void;
    onNavigate: (mode: LibraryToolMode) => void;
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
  let collageLimit = $state(24);
  let collageBuilding = $state(false);
  let collageDone = $state(0);
  let collageTotal = $state(0);
  let collageOutput = $state("");
  let collagePreview = $state("");

  let requestId = 0;

  const MAX_COLLAGE_TILES = 240;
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
  const healthWasted = $derived(healthReport?.duplicateWasted ?? 0);
  const healthOk = $derived(
    !!healthReport &&
      healthReport.issues.length === 0 &&
      healthReport.duplicateGroups === 0,
  );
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
    if (!folder) return;
    if (current === "health") void runHealthScan(folder);
    else if (current === "duplicates") void runDuplicateScan(folder);
    else if (current === "collage") void runCollageScan(folder);
    return () => {
      requestId++;
    };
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

  async function runCollageScan(folder: string) {
    const id = ++requestId;
    collageLoading = true;
    collageError = false;
    collageFiles = [];
    collageOutput = "";
    collagePreview = "";
    try {
      const files = await rescanFolder(folder);
      if (id !== requestId) return;
      collageFiles = files.filter((file) => COLLAGE_EXTS.has(getFileExt(file)));
      if (collageFiles.length === 0) collageError = true;
    } catch (error) {
      if (id !== requestId) return;
      console.error("Collage file scan failed:", error);
      collageError = true;
    } finally {
      if (id === requestId) collageLoading = false;
    }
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
      message: tp("dialogs.dialog.properties.health.fixedCount_other", fixed),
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
        message: tp(
          "dialogs.dialog.properties.duplicates.fused_other",
          removed,
        ),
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

  async function createCollage() {
    if (collageBuilding || collageTiles === 0) return;
    const folderName = getFileName(path) || "folder";
    const outputPath = await save({
      defaultPath: joinPath(path, `${folderName}-collage.jpg`),
      filters: [
        {
          name: t("dialogs.dialog.properties.collage.jpegFilter"),
          extensions: ["jpg", "jpeg"],
        },
      ],
    });
    if (!outputPath) return;

    const files = collageFiles.slice(0, collageTiles);
    collageBuilding = true;
    collageError = false;
    collageDone = 0;
    collageTotal = files.length;
    collageOutput = "";
    collagePreview = "";
    try {
      const urls = await awaitThumbnails(files, 320, (done, total) => {
        collageDone = done;
        collageTotal = total;
      });
      const dataUrls = files
        .map((file) => urls[file])
        .filter((url): url is string => !!url && url.startsWith("data:"));
      if (dataUrls.length === 0) throw new Error("No thumbnails available");

      const loaded = (
        await Promise.allSettled(dataUrls.map((url) => loadImage(url)))
      )
        .filter(
          (result): result is PromiseFulfilledResult<HTMLImageElement> =>
            result.status === "fulfilled",
        )
        .map((result) => result.value);
      if (loaded.length === 0) throw new Error("No thumbnails could be loaded");

      const columns = collageColumns;
      const tile = 240;
      const gap = 6;
      const pad = 12;
      const rows = Math.ceil(loaded.length / columns);
      const canvas = document.createElement("canvas");
      canvas.width = pad * 2 + columns * tile + Math.max(0, columns - 1) * gap;
      canvas.height = pad * 2 + rows * tile + Math.max(0, rows - 1) * gap;
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("Canvas is unavailable");
      ctx.imageSmoothingQuality = "high";
      ctx.fillStyle = "#0b0b0c";
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      loaded.forEach((image, index) => {
        const col = index % columns;
        const row = Math.floor(index / columns);
        const x = pad + col * (tile + gap);
        const y = pad + row * (tile + gap);
        const scale = Math.max(tile / image.width, tile / image.height);
        const drawWidth = image.width * scale;
        const drawHeight = image.height * scale;
        ctx.drawImage(
          image,
          x + (tile - drawWidth) / 2,
          y + (tile - drawHeight) / 2,
          drawWidth,
          drawHeight,
        );
      });

      const blob = await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob(
          (value) => {
            if (value) resolve(value);
            else reject(new Error("Failed to encode collage"));
          },
          "image/jpeg",
          0.9,
        );
      });
      await writeBlobToFileAtomic(outputPath, blob);
      collageOutput = outputPath;
      collagePreview = canvas.toDataURL("image/jpeg", 0.82);
      library.triggerRescan();
      showToast({
        message: t("dialogs.dialog.properties.collage.saved"),
        color: "green",
      });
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
  <div class="library-tool-body">
    {#if mode === "health"}
      {#if healthLoading}
        <div class="library-tool-loading">
          <span class="library-tool-spinner"></span>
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
            {#if healthOk}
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
            {:else}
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
                <path
                  d="M14.7 6.3a1 1 0 000 1.4l1.6 1.6a1 1 0 001.4 0l3.77-3.77a6 6 0 01-7.94 7.94l-6.91 6.91a2.12 2.12 0 01-3-3l6.91-6.91a6 6 0 017.94-7.94l-3.76 3.76z"
                />
              </svg>
            {/if}
          </span>
          <div>
            <p class="library-tool-hero-title">
              {#if healthOk}
                {t("dialogs.dialog.properties.health.healthyTitle")}
              {:else if healthReport.issues.length > 0}
                {t("dialogs.dialog.properties.health.issuesTitle")}
              {:else}
                {t("dialogs.dialog.properties.health.wastedTitle")}
              {/if}
            </p>
            <p class="library-tool-hero-sub">
              {#if healthOk}
                {t("dialogs.dialog.properties.health.healthySubtitle")}
              {:else if healthReport.issues.length > 0}
                {t("dialogs.dialog.properties.health.issuesSubtitle")}
              {:else}
                {t("dialogs.dialog.properties.health.wastedSubtitle")}
              {/if}
            </p>
          </div>
        </div>

        <div class="library-tool-card">
          <p class="library-tool-label">
            {t("dialogs.dialog.properties.health.report")}
          </p>
          <div class="library-tool-stats">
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
            <div class="library-tool-stat">
              <span class="library-tool-stat-value">
                {formatByteSize(healthWasted)}
              </span>
              <span class="library-tool-stat-label">
                {t("dialogs.dialog.properties.health.wasted")}
              </span>
            </div>
          </div>
          {#if healthWasted > 0}
            <p class="library-tool-note">
              {t("dialogs.dialog.properties.health.wastedHint", {
                size: formatByteSize(healthWasted),
              })}
            </p>
          {/if}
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
        <div class="library-tool-card library-tool-hero blue">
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
              <polygon points="12 2 2 7 12 12 22 7 12 2" />
              <polyline points="2 17 12 22 22 17" />
              <polyline points="2 12 12 17 22 12" />
            </svg>
          </span>
          <div>
            <p class="library-tool-hero-title">
              {tp(
                "dialogs.dialog.properties.duplicates.groupCount_other",
                duplicateGroups.length,
              )}
            </p>
            <p class="library-tool-hero-sub">
              {t("dialogs.dialog.properties.duplicates.description")}
            </p>
          </div>
        </div>

        <div class="library-tool-card">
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

        <div class="library-tool-card">
          <p class="library-tool-label">
            {t("dialogs.dialog.properties.duplicates.groups")}
          </p>
          <div class="library-tool-list">
            {#each duplicateGroups as group (group.hash)}
              <div class="library-dup-group">
                <div class="library-dup-head">
                  <span class="library-dup-title">
                    {tp(
                      "dialogs.dialog.properties.duplicates.copyCount_other",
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
                {#each group.files as file (file.path)}
                  <button
                    class="library-dup-file"
                    class:is-keeper={group.keeper === file.path}
                    onclick={() => setKeeper(group.hash, file.path)}
                    aria-pressed={group.keeper === file.path}
                    title={t("dialogs.dialog.properties.duplicates.keepThis")}
                  >
                    <span class="library-dup-radio"></span>
                    <span class="library-dup-file-info">
                      <span
                        class="library-dup-name"
                        title={library.displayPath(file.path)}
                      >
                        {library.displayFileName(file.name)}
                      </span>
                      <span class="library-dup-meta">
                        {shownDate(file.modifiedMs)}
                      </span>
                    </span>
                    <span class="library-dup-size">
                      {formatByteSize(file.size)}
                    </span>
                  </button>
                {/each}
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
              <rect x="3" y="3" width="7" height="7" rx="1" />
              <rect x="14" y="3" width="7" height="7" rx="1" />
              <rect x="3" y="14" width="7" height="7" rx="1" />
              <rect x="14" y="14" width="7" height="7" rx="1" />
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
          <p class="library-tool-label">
            {t("dialogs.dialog.properties.collage.previewLabel")}
          </p>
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
                {collageColumns}×{Math.ceil(collageTiles / collageColumns)}
              </span>
              <span class="library-tool-stat-label">
                {t("dialogs.dialog.properties.collage.grid")}
              </span>
            </div>
          </div>
        </div>

        <div class="library-tool-card">
          <div class="library-option-row">
            <span class="library-option-label">
              {t("dialogs.dialog.properties.collage.columns")}
            </span>
            <div class="library-segment green">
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
              {t("dialogs.dialog.properties.collage.images")}
            </span>
            <div class="library-segment green">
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

  <div class="props-actions-card">
    <div class="props-actions library-tool-actions">
      <button class="props-btn props-btn-secondary" onclick={onBack}>
        {t("dialogs.dialog.properties.tools.back")}
      </button>

      {#if mode === "health" && !healthLoading && healthReport}
        {#if healthReport.duplicateGroups > 0}
          <button
            class="props-btn tool-duplicates"
            onclick={() => onNavigate("duplicates")}
            title={t("dialogs.dialog.properties.health.reviewDuplicatesTip")}
          >
            {t("dialogs.dialog.properties.health.reviewDuplicates")}
          </button>
        {/if}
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
                "dialogs.dialog.properties.duplicates.fuse_other",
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
            disabled={collageBuilding || collageTiles === 0}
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
</div>
