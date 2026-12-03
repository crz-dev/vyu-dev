<script lang="ts">
  import { fade } from "svelte/transition";
  import { menuOut } from "$lib/features/menus/menuTransition";
  import { locale } from "$lib/features/i18n/locale.svelte";
  import { getFileName } from "$lib/services/files";
  import {
    listOpticalDrives,
    readOpticalDisc,
    type OpticalDisc,
    type OpticalDrive,
    type OpticalEntry,
  } from "./discApi";

  let {
    open,
    onClose,
    onPlay,
  }: {
    open: boolean;
    onClose: () => void;
    onPlay: (disc: OpticalDisc, entry: OpticalEntry) => void;
  } = $props();

  const t = locale.t;

  let drives = $state<OpticalDrive[]>([]);
  let disc = $state<OpticalDisc | null>(null);
  let activeDrive = $state("");
  let loading = $state(true);
  let error = $state("");
  let requestGen = 0;

  const kindKey: Record<string, string> = {
    "audio-cd": "media.disc.kindAudioCd",
    dvd: "media.disc.kindDvd",
    "blu-ray": "media.disc.kindBluRay",
    data: "media.disc.kindData",
    empty: "media.disc.kindEmpty",
  };

  function entryName(entry: OpticalEntry): string {
    if (!entry.path.startsWith("vyu-disc://")) return getFileName(entry.path);
    return entry.mediaKind === "audio"
      ? t("media.disc.trackN", { n: entry.number })
      : t("media.disc.titleN", { n: entry.number });
  }

  function formatSize(bytes: number | null): string {
    if (bytes == null || bytes <= 0) return "";
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
    if (bytes < 1024 * 1024 * 1024)
      return `${(bytes / (1024 * 1024)).toFixed(0)} MB`;
    return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;
  }

  function formatDuration(seconds: number): string {
    const total = Math.max(0, Math.floor(seconds));
    const hours = Math.floor(total / 3600);
    const minutes = Math.floor((total % 3600) / 60);
    const secs = total % 60;
    return hours > 0
      ? `${hours}:${String(minutes).padStart(2, "0")}:${String(secs).padStart(2, "0")}`
      : `${minutes}:${String(secs).padStart(2, "0")}`;
  }

  async function loadDisc(drive: string) {
    const gen = ++requestGen;
    loading = true;
    error = "";
    disc = null;
    activeDrive = drive;
    try {
      const info = await readOpticalDisc(drive);
      if (gen !== requestGen) return;
      disc = info;
    } catch (e) {
      if (gen !== requestGen) return;
      console.error("Failed to read optical disc:", e);
      error = t("media.disc.readError", { error: String(e) });
    } finally {
      if (gen === requestGen) loading = false;
    }
  }

  async function refresh() {
    const gen = ++requestGen;
    loading = true;
    error = "";
    try {
      const list = await listOpticalDrives();
      if (gen !== requestGen) return;
      drives = list;
      const next =
        list.find((drive) => drive.hasMedia && drive.path === activeDrive) ??
        list.find((drive) => drive.hasMedia);
      if (!next) {
        disc = null;
        activeDrive = "";
        loading = false;
        return;
      }
      activeDrive = next.path;
      loading = false;
      await loadDisc(next.path);
    } catch (e) {
      if (gen !== requestGen) return;
      console.error("Failed to list optical drives:", e);
      drives = [];
      disc = null;
      error = t("media.disc.readError", { error: String(e) });
      loading = false;
    }
  }

  $effect(() => {
    if (!open) {
      requestGen++;
      return;
    }
    void refresh();
  });

  $effect(() => {
    if (!open) return;
    const onKeydown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeydown);
    return () => window.removeEventListener("keydown", onKeydown);
  });
</script>

{#if open}
  <div
    class="delete-overlay"
    role="presentation"
    out:fade={{ duration: 140 }}
    onmousedown={(event) => {
      if (event.target === event.currentTarget) onClose();
    }}
  >
    <div
      class="delete-dialog disc-dialog"
      role="dialog"
      aria-modal="true"
      aria-labelledby="disc-dialog-title"
      out:menuOut={{ y: 10, scale: 0.94, duration: 180 }}
    >
      <div class="settings-header-bar">
        <p class="delete-title" id="disc-dialog-title">
          <svg
            class="header-icon"
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="1.8"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
            ><circle cx="12" cy="12" r="9" /><circle
              cx="12"
              cy="12"
              r="2.4"
            /><path d="M12 3a9 9 0 0 1 8.5 6" /></svg
          >
          {t("media.disc.title")}
        </p>
        <button
          class="dialog-close-x"
          onclick={onClose}
          aria-label={t("media.disc.close")}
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

      <div class="disc-body">
        {#if drives.length > 1}
          <div
            class="disc-drives"
            role="group"
            aria-label={t("media.disc.title")}
          >
            {#each drives as drive (drive.path)}
              <button
                type="button"
                class="disc-drive"
                class:active={drive.path === activeDrive}
                disabled={!drive.hasMedia || loading}
                onclick={() => void loadDisc(drive.path)}
              >
                <span class="disc-drive-letter">{drive.letter}:</span>
                <span class="disc-drive-label">
                  {drive.label ||
                    t(kindKey[drive.kind] ?? "media.disc.kindData")}
                </span>
              </button>
            {/each}
          </div>
        {/if}

        {#if loading}
          <p class="disc-state">{t("media.disc.loading")}</p>
        {:else if error}
          <p class="disc-error">{error}</p>
        {:else if drives.length === 0}
          <p class="disc-state">{t("media.disc.noDrive")}</p>
        {:else if !disc}
          <p class="disc-state">{t("media.disc.noDisc")}</p>
        {:else}
          <div class="disc-summary">
            <span class="disc-summary-label">
              {disc.label || t(kindKey[disc.kind] ?? "media.disc.kindData")}
            </span>
            {#if disc.label}
              <span class="disc-summary-kind">
                {t(kindKey[disc.kind] ?? "media.disc.kindData")}
              </span>
            {/if}
          </div>

          {#if disc.encrypted}
            <p class="disc-warning">{t("media.disc.encrypted")}</p>
          {/if}

          {#if disc.entries.length === 0}
            <p class="disc-state">{t("media.disc.empty")}</p>
          {:else}
            <div class="disc-list">
              {#each disc.entries as entry, index (entry.path)}
                <button
                  type="button"
                  class="disc-entry"
                  onclick={() => disc && onPlay(disc, entry)}
                >
                  <span class="disc-entry-number">
                    {entry.mediaKind === "audio"
                      ? String(entry.number).padStart(2, "0")
                      : index + 1}
                  </span>
                  <span class="disc-entry-copy">
                    <span class="disc-entry-name">{entryName(entry)}</span>
                    {#if entry.label && entry.path.startsWith("vyu-disc://")}
                      <span class="disc-entry-label">{entry.label}</span>
                    {/if}
                  </span>
                  <span class="disc-entry-meta">
                    {#if entry.durationSecs != null}
                      {formatDuration(entry.durationSecs)}
                    {:else if entry.sizeBytes != null}
                      {formatSize(entry.sizeBytes)}
                    {/if}
                  </span>
                  <span class="disc-entry-play" aria-hidden="true">
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none">
                      <path
                        d="M8 5v14l11-7z"
                        fill="currentColor"
                        stroke="currentColor"
                        stroke-width="1.5"
                        stroke-linejoin="round"
                      />
                    </svg>
                  </span>
                </button>
              {/each}
            </div>
          {/if}
        {/if}

        <div class="disc-footer">
          <button
            type="button"
            class="disc-refresh"
            onclick={() => void refresh()}
          >
            {t("media.disc.refresh")}
          </button>
        </div>
      </div>
    </div>
  </div>
{/if}

<style>
  .disc-dialog {
    width: min(560px, calc(100vw - 48px));
    max-height: min(620px, calc(100vh - 64px));
    padding: 0;
    gap: 0;
    overflow: hidden;
  }

  .disc-body {
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 14px 20px 16px;
    min-height: 0;
  }

  .disc-drives {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }

  .disc-drive {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 5px 9px;
    border-radius: 7px;
    border: 0.5px solid var(--bg-border);
    background: color-mix(in srgb, var(--bg-elevated) 65%, transparent);
    color: var(--text-secondary);
    font-family: var(--font-family);
    font-size: 11px;
    cursor: pointer;
  }

  .disc-drive:hover:not(:disabled),
  .disc-drive.active {
    background: var(--bg-elevated);
    color: var(--text-primary);
  }

  .disc-drive:disabled {
    opacity: 0.45;
    cursor: default;
  }

  .disc-drive-letter {
    font-family: var(--font-mono);
    color: var(--text-muted);
  }

  .disc-summary {
    display: flex;
    align-items: baseline;
    gap: 8px;
    min-width: 0;
  }

  .disc-summary-label {
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
    color: var(--text-primary);
    font-size: 13px;
    font-weight: 600;
  }

  .disc-summary-kind {
    flex-shrink: 0;
    color: var(--text-muted);
    font-size: 11px;
  }

  .disc-list {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-height: 120px;
    max-height: min(360px, 48vh);
    overflow-y: auto;
    padding: 5px;
    border-radius: 10px;
    border: 0.5px solid var(--bg-border);
    background: color-mix(in srgb, var(--bg-primary) 72%, transparent);
  }

  .disc-entry {
    display: flex;
    align-items: center;
    gap: 10px;
    width: 100%;
    padding: 7px 8px;
    border: none;
    border-radius: 7px;
    background: transparent;
    color: var(--text-secondary);
    font-family: var(--font-family);
    font-size: 12px;
    text-align: left;
    cursor: pointer;
  }

  .disc-entry:hover,
  .disc-entry:focus-visible {
    background: var(--bg-elevated);
    color: var(--text-primary);
    outline: none;
  }

  .disc-entry-number {
    width: 22px;
    flex-shrink: 0;
    color: var(--text-hint);
    font-family: var(--font-mono);
    font-size: 10px;
    text-align: right;
  }

  .disc-entry-copy {
    display: flex;
    flex-direction: column;
    gap: 1px;
    flex: 1;
    min-width: 0;
  }

  .disc-entry-name {
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
  }

  .disc-entry-label {
    color: var(--text-hint);
    font-family: var(--font-mono);
    font-size: 10px;
  }

  .disc-entry-meta {
    flex-shrink: 0;
    color: var(--text-hint);
    font-family: var(--font-mono);
    font-size: 10px;
  }

  .disc-entry-play {
    display: inline-flex;
    flex-shrink: 0;
    color: var(--text-muted);
  }

  .disc-state,
  .disc-error,
  .disc-warning {
    margin: 0;
    padding: 24px 8px;
    text-align: center;
    color: var(--text-muted);
    font-size: 12px;
  }

  .disc-error {
    color: var(--red);
    padding: 10px 8px;
    text-align: left;
  }

  .disc-warning {
    padding: 0;
    text-align: left;
    color: var(--yellow-soft);
    font-size: 11px;
    line-height: 15px;
  }

  .disc-footer {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: 10px;
    min-height: 28px;
  }

  .disc-refresh {
    padding: 4px 10px;
    border-radius: 7px;
    border: 0.5px solid var(--bg-border);
    background: color-mix(in srgb, var(--bg-elevated) 65%, transparent);
    color: var(--text-secondary);
    font-family: var(--font-family);
    font-size: 11px;
    cursor: pointer;
  }

  .disc-refresh:hover {
    background: var(--bg-elevated);
    color: var(--text-primary);
  }
</style>
