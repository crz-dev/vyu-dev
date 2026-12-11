<script lang="ts">
  import { library } from "$lib/features/library/library.svelte";
  import { fade } from "svelte/transition";
  import { locale } from "$lib/features/i18n/locale.svelte";
  import { formatByteSize, formatMetaDate } from "$lib/shared/fileMeta";
  import { bouncePropRows } from "./propRows";
  import Marquee from "$lib/components/Marquee.svelte";
  import LibraryToolPanel from "./LibraryToolPanel.svelte";
  import type { LibraryToolMode } from "$lib/features/library/libraryTools";
  import type { LibraryViewInfo } from "$lib/shared/types";

  const t = locale.t;

  let {
    open,
    openMode = "properties",
    viewInfo,
    files,
    onClose,
    onOpenFolder,
    onCopyPath,
    onCopyAll,
    onStartCollagePick,
    copyPropValue,
  }: {
    open: boolean;
    openMode?: LibraryToolMode;
    viewInfo: LibraryViewInfo | null;
    files: string[];
    onClose: () => void;
    onOpenFolder: () => void;
    onCopyPath: () => void;
    onCopyAll: () => void;
    onStartCollagePick: () => void;
    copyPropValue: (value: string) => void;
  } = $props();

  let mode = $state<LibraryToolMode>("properties");
  let lastViewKey = "";

  $effect(() => {
    if (!open) {
      lastViewKey = "";
      return;
    }
    const key = `${viewInfo?.kind ?? ""}\0${viewInfo?.path ?? ""}`;
    if (key !== lastViewKey) {
      lastViewKey = key;
      mode = openMode;
    }
  });

  const ICONS = {
    files: `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/></svg>`,
    folders: `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7a2 2 0 012-2h4l2 2h8a2 2 0 012 2v9a2 2 0 01-2 2H5a2 2 0 01-2-2V7z"/></svg>`,
    size: `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>`,
    images: `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/></svg>`,
    videos: `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="3" width="20" height="14" rx="2"/><line x1="8" y1="21" x2="16" y2="21"/><line x1="12" y1="17" x2="12" y2="21"/></svg>`,
    audio: `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg>`,
    documents: `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/></svg>`,
    calendar: `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>`,
    parent: `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7a2 2 0 012-2h4l2 2h8a2 2 0 012 2v9a2 2 0 01-2 2H5a2 2 0 01-2-2V7z"/></svg>`,
    path: `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/></svg>`,
  };

  function subtitle(): string {
    if (!viewInfo) return "";
    if (viewInfo.kind === "folder") {
      return viewInfo.name
        ? nameValue(viewInfo.name)
        : pathValue(viewInfo.path);
    }
    if (viewInfo.kind === "recents") return t("library.tabs.recents");
    if (viewInfo.kind === "favorites") return t("library.tabs.favorites");
    return t("library.tabs.collections");
  }

  function sizeValue(): string {
    if (!viewInfo) return "";
    if (viewInfo.loading) return t("dialogs.dialog.properties.loading");
    return formatByteSize(viewInfo.totalSize);
  }

  function toolTitle(): string {
    if (mode === "health") {
      return t("dialogs.dialog.properties.health.title");
    }
    if (mode === "duplicates") {
      return t("dialogs.dialog.properties.duplicates.title");
    }
    if (mode === "collage") {
      return t("dialogs.dialog.properties.collage.title");
    }
    return t("dialogs.dialog.properties.title");
  }

  function dateValue(ms: number | null): string {
    if (!viewInfo) return "";
    if (viewInfo.loading) return t("dialogs.dialog.properties.loading");
    if (library.privacyMode && library.privacyHideMetadata) {
      return "••••••••••••••••••";
    }
    return ms ? formatMetaDate(ms) : t("dialogs.dialog.properties.unknown");
  }

  function pathValue(path: string | null): string {
    if (!path) return t("dialogs.dialog.properties.unknown");
    return library.displayPath(path);
  }

  function nameValue(name: string | null): string {
    if (!name) return t("dialogs.dialog.properties.unknown");
    return library.displayFolderName(name);
  }

  function copyRow(value: string) {
    copyPropValue(value);
  }
</script>

{#snippet mediaTile(label: string, value: string, icon: string)}
  <button
    type="button"
    class="library-media-tile"
    data-copyable
    onclick={() => copyRow(value)}
  >
    <span class="library-media-icon">{@html icon}</span>
    <span class="library-media-value">{value}</span>
    <span class="library-media-label">{label}</span>
  </button>
{/snippet}

{#snippet detailRow(label: string, value: string, icon: string)}
  <button type="button" class="library-detail" onclick={() => copyRow(value)}>
    <span class="library-detail-icon">{@html icon}</span>
    <span class="library-detail-label">{label}</span>
    <span class="library-detail-value">{value}</span>
  </button>
{/snippet}

{#snippet pathRow(value: string)}
  <button type="button" class="library-detail" onclick={() => copyRow(value)}>
    <span class="library-detail-icon">{@html ICONS.path}</span>
    <span class="library-detail-label">
      {t("dialogs.dialog.properties.filePath")}
    </span>
    <span class="library-detail-value">
      <Marquee text={value} scrollOnHover truncateMiddle />
    </span>
  </button>
{/snippet}

{#if open && viewInfo}
  <div
    class="delete-overlay"
    role="presentation"
    onmousedown={(event) => {
      if (event.target === event.currentTarget) onClose();
    }}
  >
    <div
      class="delete-dialog props-dialog library-props-dialog"
      role="dialog"
      aria-modal="true"
    >
      <div
        class="props-header-bar"
        class:tool-health-header={mode === "health"}
        class:tool-duplicates-header={mode === "duplicates"}
        class:tool-collage-header={mode === "collage"}
      >
        {#if mode === "health"}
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
        {:else if mode === "duplicates"}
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
        {:else if mode === "collage"}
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
        {:else}
          <svg
            width="18"
            height="18"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
          >
            <circle cx="12" cy="12" r="9" />
            <path d="M12 10.5V16" stroke-linecap="round" />
            <circle cx="12" cy="7.5" r="1" fill="currentColor" />
          </svg>
        {/if}
        <div>
          <p class="delete-title">{toolTitle()}</p>
          <Marquee class="delete-subtitle" text={subtitle()} scrollOnHover />
        </div>
        {#if mode !== "properties"}
          <button
            class="props-back-btn"
            onclick={() => (mode = "properties")}
            aria-label={t("dialogs.dialog.properties.tools.back")}
            title={t("dialogs.dialog.properties.tools.back")}
          >
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              stroke-linejoin="round"
            >
              <path d="M19 12H5M12 19l-7-7 7-7" />
            </svg>
          </button>
        {/if}
        <button
          class="dialog-close-x"
          onclick={onClose}
          aria-label={t("dialogs.dialog.menu.close")}
        >
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"><path d="M18 6L6 18M6 6l12 12" /></svg
          >
        </button>
      </div>

      <div class="library-mode-stage">
        <div class="library-mode">
          {#if mode === "properties"}
            <div
              class="library-props-body"
              use:bouncePropRows
              in:fade={{ duration: 150 }}
            >
              <section class="library-props-card library-contents-card">
                <div class="library-contents-body">
                  {#if viewInfo.kind === "collections"}
                    <div class="library-collection-grid">
                      {@render mediaTile(
                        t("dialogs.dialog.properties.linkedFolders"),
                        String(viewInfo.linkedCollectionCount),
                        ICONS.parent,
                      )}
                      {@render mediaTile(
                        t("dialogs.dialog.properties.customCollections"),
                        String(viewInfo.customCollectionCount),
                        ICONS.folders,
                      )}
                    </div>
                  {:else}
                    <div class="library-media-grid">
                      {@render mediaTile(
                        t("library.sections.type.images"),
                        String(viewInfo.typeCounts.images),
                        ICONS.images,
                      )}
                      {@render mediaTile(
                        t("library.sections.type.videos"),
                        String(viewInfo.typeCounts.videos),
                        ICONS.videos,
                      )}
                      {@render mediaTile(
                        t("library.sections.type.audio"),
                        String(viewInfo.typeCounts.audio),
                        ICONS.audio,
                      )}
                      {@render mediaTile(
                        t("library.sections.type.documents"),
                        String(viewInfo.typeCounts.documents),
                        ICONS.documents,
                      )}
                    </div>
                  {/if}
                </div>

                {#if viewInfo.kind === "folder"}
                  <div
                    class="props-actions library-props-actions library-contents-actions"
                  >
                    <button
                      class="props-btn tool-health tooltip-above-shift-right"
                      onclick={() => (mode = "health")}
                      data-tooltip={t(
                        "dialogs.dialog.properties.healthScanTip",
                      )}
                    >
                      <svg
                        width="13"
                        height="13"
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
                      {t("dialogs.dialog.properties.healthScan")}
                    </button>
                    <button
                      class="props-btn tool-duplicates tooltip-above"
                      onclick={() => (mode = "duplicates")}
                      data-tooltip={t(
                        "dialogs.dialog.properties.fuseDuplicatesTip",
                      )}
                    >
                      <svg
                        width="13"
                        height="13"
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
                      {t("dialogs.dialog.properties.fuseDuplicates")}
                    </button>
                    <button
                      class="props-btn tool-collage tooltip-above-shift-left"
                      onclick={() => (mode = "collage")}
                      data-tooltip={t(
                        "dialogs.dialog.properties.createCollageTip",
                      )}
                    >
                      <svg
                        width="13"
                        height="13"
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
                      {t("dialogs.dialog.properties.createCollage")}
                    </button>
                  </div>
                {/if}
              </section>

              <section class="library-props-card library-details-card">
                <div class="library-meta-rows">
                  {#if viewInfo.kind === "collections"}
                    {@render detailRow(
                      t("dialogs.dialog.properties.collections"),
                      String(viewInfo.collectionCount),
                      ICONS.folders,
                    )}
                  {:else}
                    {@render detailRow(
                      t("dialogs.dialog.properties.size"),
                      sizeValue(),
                      ICONS.size,
                    )}
                    {@render detailRow(
                      t("dialogs.dialog.properties.files"),
                      String(viewInfo.fileCount),
                      ICONS.files,
                    )}
                    {#if viewInfo.kind === "folder"}
                      {@render detailRow(
                        t("dialogs.dialog.properties.folders"),
                        String(viewInfo.folderCount),
                        ICONS.folders,
                      )}
                      {@render detailRow(
                        t("dialogs.dialog.properties.created"),
                        dateValue(viewInfo.createdMs),
                        ICONS.calendar,
                      )}
                      {@render detailRow(
                        t("dialogs.dialog.properties.modified"),
                        dateValue(viewInfo.modifiedMs),
                        ICONS.calendar,
                      )}
                      {@render pathRow(pathValue(viewInfo.path))}
                    {/if}
                  {/if}
                </div>
              </section>
            </div>

            <div class="props-actions-card">
              <div
                class="props-actions library-props-actions"
                class:single={viewInfo.kind !== "folder"}
              >
                {#if viewInfo.kind === "folder"}
                  <button class="props-btn" onclick={onOpenFolder}>
                    <svg
                      width="13"
                      height="13"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      stroke-width="2"
                    >
                      <path
                        d="M3 7a2 2 0 012-2h4l2 2h8a2 2 0 012 2v9a2 2 0 01-2 2H5a2 2 0 01-2-2V7z"
                      />
                    </svg>
                    {t("dialogs.dialog.properties.openFolder")}
                  </button>
                  <button class="props-btn" onclick={onCopyPath}>
                    <svg
                      width="13"
                      height="13"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      stroke-width="2"
                      stroke-linecap="round"
                    >
                      <path
                        d="M10 13a5 5 0 007.54.54l3-3a5 5 0 00-7.07-7.07l-1.72 1.71"
                      />
                      <path
                        d="M14 11a5 5 0 00-7.54-.54l-3 3a5 5 0 007.07 7.07l1.71-1.71"
                      />
                    </svg>
                    {t("dialogs.dialog.properties.copyFolderPath")}
                  </button>
                {/if}
                <button class="props-btn" onclick={onCopyAll}>
                  <svg
                    width="13"
                    height="13"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="2"
                    stroke-linecap="round"
                  >
                    <rect x="8" y="8" width="13" height="13" rx="2" />
                    <path d="M4 16V5a1 1 0 011-1h11" />
                  </svg>
                  {t("dialogs.dialog.properties.copyProperties")}
                </button>
              </div>
            </div>
          {:else}
            <div class="library-tool-wrap" in:fade={{ duration: 150 }}>
              <LibraryToolPanel
                {mode}
                path={viewInfo.path ?? ""}
                {files}
                onPickFiles={onStartCollagePick}
              />
            </div>
          {/if}
        </div>
      </div>
    </div>
  </div>
{/if}

<style>
  .library-props-dialog {
    width: 480px;
    gap: 10px;
    padding: 0 24px 16px;
  }

  .library-props-dialog :global(.props-header-bar) {
    border-bottom: 0.5px solid var(--bg-border);
  }

  .library-mode-stage {
    display: flex;
    flex: 1 1 auto;
    min-width: 0;
    min-height: 0;
  }

  .library-mode {
    display: flex;
    flex-direction: column;
    flex: 1 1 auto;
    gap: 10px;
    min-width: 0;
    min-height: 0;
  }

  .library-props-body {
    display: flex;
    flex-direction: column;
    gap: 6px;
    flex: 1 1 auto;
    min-height: 0;
    overflow-y: auto;
    padding-right: 1px;
  }

  .library-tool-wrap {
    display: flex;
    flex-direction: column;
    flex: 1 1 auto;
    min-height: 0;
  }

  .library-meta-rows {
    display: flex;
    flex-direction: column;
    gap: 2px;
    flex-shrink: 0;
  }

  .library-props-card {
    display: flex;
    flex-direction: column;
    gap: 3px;
    flex: 1 0 auto;
    min-height: 0;
    padding: 6px;
    border: 0.5px solid var(--bg-elevated);
    border-radius: 10px;
    background: color-mix(
      in srgb,
      var(--bg-primary) var(--menu-opacity),
      transparent
    );
    backdrop-filter: blur(var(--menu-blur)) saturate(130%);
  }

  .library-contents-card {
    flex: 1 1 auto;
  }

  .library-contents-actions {
    flex-shrink: 0;
  }

  .library-details-card {
    flex: 0 0 auto;
    justify-content: flex-start;
  }

  .library-media-tile,
  .library-detail {
    border: 0.5px solid transparent;
    background: transparent;
    color: var(--text-secondary);
    font-family: var(--font-family);
    text-align: left;
    cursor: pointer;
    transition:
      background 0.12s,
      border-color 0.12s;
  }

  .library-media-tile {
    background: rgba(255, 255, 255, 0.025);
  }

  .library-media-tile:hover {
    background: rgba(255, 255, 255, 0.06);
    border-color: var(--bg-border);
  }

  .library-detail:hover {
    background: rgba(255, 255, 255, 0.04);
  }

  .library-media-tile:focus-visible,
  .library-detail:focus-visible {
    outline: none;
    box-shadow: 0 0 0 1px var(--text-muted);
  }

  .library-media-icon,
  .library-detail-icon {
    display: inline-flex;
    flex-shrink: 0;
    color: var(--text-hint);
    line-height: 0;
  }

  .library-detail-label {
    width: 82px;
    flex-shrink: 0;
    font-family: var(--font-family);
    font-size: 12px;
    font-weight: 400;
    line-height: 16px;
    color: var(--text-muted);
    white-space: nowrap;
  }

  .library-detail-value {
    min-width: 0;
    flex: 1;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-family: var(--font-mono);
    font-weight: 400;
    font-size: 11.5px;
    line-height: 16px;
    color: var(--text-secondary);
    font-variant-numeric: tabular-nums;
  }

  .library-contents-body {
    display: flex;
    flex-direction: column;
    gap: 4px;
    flex: 1;
    min-height: 0;
  }

  .library-media-grid {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 4px;
    flex: 1;
    min-height: 0;
  }

  .library-collection-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 4px;
    flex: 1;
    min-height: 0;
  }

  .library-media-tile {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 2px;
    min-width: 0;
    min-height: 66px;
    padding: 5px 4px;
    border-radius: 7px;
  }

  .library-media-value {
    font-size: 15px;
    font-weight: 500;
    line-height: 1;
    color: var(--text-primary);
    font-variant-numeric: tabular-nums;
  }

  .library-media-label {
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: 9px;
    color: var(--text-muted);
  }

  .library-detail {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
    padding: 5px 6px;
    border: none;
    border-radius: 6px;
  }

  .library-props-actions {
    flex-wrap: nowrap;
    gap: 6px;
  }

  .library-props-actions :global(.props-btn) {
    flex: 1 1 0;
    min-width: 0;
    padding: 6px 8px;
    font-size: 13px;
    line-height: 16px;
    font-weight: 400;
    white-space: nowrap;
  }

  .library-props-actions.single :global(.props-btn) {
    flex: 0 1 auto;
    padding: 6px 18px;
  }
</style>
