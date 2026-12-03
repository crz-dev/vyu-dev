<script lang="ts">
  import { untrack } from "svelte";
  import { fade, fly } from "svelte/transition";
  import { stat } from "@tauri-apps/plugin-fs";
  import { menuOut } from "$lib/features/menus/menuTransition";
  import { locale } from "$lib/features/i18n/locale.svelte";
  import { appearance } from "$lib/features/theme/appearance.svelte";
  import { ALL_EXTS_SET } from "$lib/shared/constants";
  import { normalizeNetworkAddress } from "$lib/shared/mediaKind";
  import { listNetworkDirectory, type NetworkEntry } from "./api";

  type LinkType = "web" | "smb" | "ftp" | "camera" | "file";

  const LINK_TYPES: LinkType[] = ["web", "camera", "smb", "ftp", "file"];

  const TYPE_LABEL_KEYS: Record<LinkType, string> = {
    web: "network.typeWeb",
    smb: "network.typeSmb",
    ftp: "network.typeFtp",
    camera: "network.typeCamera",
    file: "network.typeFile",
  };

  const PLACEHOLDER_KEYS: Record<LinkType, string> = {
    web: "network.placeholderWeb",
    smb: "network.placeholderSmb",
    ftp: "network.placeholderFtp",
    camera: "network.placeholderCamera",
    file: "network.placeholderFile",
  };

  const HINT_KEYS: Record<LinkType, string> = {
    web: "network.hintWeb",
    smb: "network.hintSmb",
    ftp: "network.hintFtp",
    camera: "network.hintCamera",
    file: "network.hintFile",
  };

  let {
    open,
    initialAddress = "",
    onClose,
    onOpen,
  }: {
    open: boolean;
    initialAddress?: string;
    onClose: () => void;
    onOpen: (url: string) => Promise<boolean>;
  } = $props();

  const t = locale.t;

  let address = $state("");
  let linkType = $state<LinkType>("web");
  let typeMenuOpen = $state(false);
  let typeSelectEl = $state<HTMLDivElement | null>(null);
  let typeWidth = $state(0);
  let currentUrl = $state("");
  let entries = $state<NetworkEntry[]>([]);
  let history = $state<string[]>([]);
  let loading = $state(false);
  let showBrowser = $state(false);
  let error = $state("");
  let inputEl = $state<HTMLInputElement | null>(null);
  let requestGen = 0;

  const typeLabel = $derived(t(TYPE_LABEL_KEYS[linkType]));
  const placeholder = $derived(t(PLACEHOLDER_KEYS[linkType]));
  const hint = $derived(t(HINT_KEYS[linkType]));

  function detectLinkType(value: string): LinkType | null {
    const trimmed = value.trim().toLowerCase();
    if (!trimmed) return null;
    if (trimmed.startsWith("http://") || trimmed.startsWith("https://")) {
      return "web";
    }
    if (
      trimmed.startsWith("smb://") ||
      trimmed.startsWith("\\\\") ||
      trimmed.startsWith("//")
    ) {
      return "smb";
    }
    if (trimmed.startsWith("ftp://")) return "ftp";
    if (/^(rtsp|rtsps|rtmp|rtmps|udp|rtp):\/\//.test(trimmed)) {
      return "camera";
    }
    if (/^[a-z]:[\\/]/.test(trimmed)) return "file";
    // A bare dotted filename such as movie.mkv stays undetected so it is not
    // mistaken for a website.
    if (/^(www\.)?[a-z0-9-]+(\.[a-z0-9-]+)+(\/|$)/i.test(trimmed)) {
      if (trimmed.includes("/")) return "web";
      const ext = trimmed.split(".").pop() ?? "";
      if (!ALL_EXTS_SET.has(ext)) return "web";
    }
    if (isDirectMedia(trimmed)) return "file";
    return null;
  }

  function resetBrowseState() {
    requestGen++;
    entries = [];
    currentUrl = "";
    history = [];
    loading = false;
    showBrowser = false;
    error = "";
  }

  function selectLinkType(type: LinkType) {
    typeMenuOpen = false;
    if (type !== linkType) {
      linkType = type;
      resetBrowseState();
    }
    setTimeout(() => inputEl?.focus(), 0);
  }

  // Pasting a recognizable scheme switches to the matching type.
  function handleAddressInput(e: Event) {
    error = "";
    const value =
      (e.currentTarget as HTMLInputElement | null)?.value ?? address;
    const detected = detectLinkType(value);
    if (detected && detected !== linkType) {
      linkType = detected;
      typeMenuOpen = false;
      resetBrowseState();
    }
  }

  function ensureWebScheme(value: string): string {
    return /^[a-z][a-z0-9+.-]*:\/\//i.test(value) ? value : `https://${value}`;
  }

  function isPlayableEntry(entry: NetworkEntry): boolean {
    if (entry.isDir) return true;
    const dot = entry.name.lastIndexOf(".");
    const ext = dot > 0 ? entry.name.slice(dot + 1).toLowerCase() : "";
    if (!ALL_EXTS_SET.has(ext)) return false;
    // Documents and comics are local-path features; the FTP relay only plays
    // video, audio, and images.
    if (
      entry.url.toLowerCase().startsWith("ftp://") &&
      (ext === "pdf" || ext === "cbz" || ext === "cbr")
    ) {
      return false;
    }
    return true;
  }

  function isDirectMedia(target: string): boolean {
    const cleaned = target.split("?")[0].split("#")[0];
    const name = cleaned.replace(/\/+$/, "").split("/").pop() ?? "";
    const dot = name.lastIndexOf(".");
    const ext = dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
    return ALL_EXTS_SET.has(ext) || ext === "m3u8";
  }

  async function browse(target: string, push = true) {
    const gen = ++requestGen;
    loading = true;
    showBrowser = true;
    error = "";
    address = target;
    try {
      const list = await listNetworkDirectory(target);
      if (gen !== requestGen) return;
      entries = list;
      currentUrl = target;
      address = target;
      if (push) history = [...history, target];
    } catch (e) {
      if (gen !== requestGen) return;
      console.error("Failed to list network directory:", e);
      entries = [];
      currentUrl = "";
      error = t("network.listFailed");
    } finally {
      if (gen === requestGen) loading = false;
    }
  }

  async function openTarget(target: string) {
    loading = true;
    error = "";
    typeMenuOpen = false;
    try {
      const ok = await onOpen(target);
      if (ok) onClose();
    } catch (e) {
      console.error("Failed to open link:", e);
      error = t("network.listFailed");
    } finally {
      loading = false;
    }
  }

  async function openAsType(type: LinkType, value: string) {
    if (type === "smb") {
      const target = normalizeNetworkAddress(value);
      if (target !== value) address = target;
      if (isDirectMedia(target)) {
        showBrowser = false;
        await openTarget(target);
      } else {
        await browse(target);
      }
      return;
    }
    if (type === "ftp") {
      if (isDirectMedia(value)) {
        showBrowser = false;
        await openTarget(value);
      } else {
        await browse(value);
      }
      return;
    }
    if (type === "web") {
      showBrowser = false;
      await openTarget(ensureWebScheme(value));
      return;
    }
    if (type === "file") {
      showBrowser = false;
      const info = await stat(value).catch(() => null);
      if (!info || info.isDirectory) {
        error = t("network.fileNotFound");
        return;
      }
      await openTarget(value);
      return;
    }
    showBrowser = false;
    await openTarget(value);
  }

  async function openAddress() {
    const value = address.trim();
    if (!value) return;
    await openAsType(linkType, value);
  }

  async function openEntry(entry: NetworkEntry) {
    if (entry.isDir) {
      await browse(entry.url);
    } else {
      await openTarget(entry.url);
    }
  }

  async function goUp() {
    if (history.length <= 1) return;
    const next = history.slice(0, -1);
    history = next;
    await browse(next[next.length - 1], false);
  }

  function formatSize(size: number | null): string {
    if (size == null) return "";
    if (size < 1024) return `${size} B`;
    if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
    if (size < 1024 * 1024 * 1024)
      return `${(size / (1024 * 1024)).toFixed(1)} MB`;
    return `${(size / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  }

  $effect(() => {
    if (!open) return;
    const requested = initialAddress;
    let pendingBrowse: string | null = null;
    untrack(() => {
      entries = [];
      error = "";
      history = [];
      typeMenuOpen = false;
      showBrowser = false;
      const detected = requested ? detectLinkType(requested) : null;
      if (detected) linkType = detected;
      if (requested) {
        address = requested;
        if (detected === "smb" || detected === "ftp") pendingBrowse = requested;
      } else if (!address && currentUrl) {
        address = currentUrl;
      }
      if (!requested && currentUrl) pendingBrowse = currentUrl;
    });
    if (pendingBrowse) void browse(pendingBrowse);
    setTimeout(() => inputEl?.focus(), 30);
  });

  $effect(() => {
    // Keep the trigger width tied to the selected label so it can animate
    // smoothly when the type changes or the locale switches.
    typeLabel;
    const el = typeSelectEl;
    if (!el) return;
    const measure = () => {
      const label = el.querySelector<HTMLElement>(".network-type-measure");
      if (!label) return;
      const labelWidth = label.getBoundingClientRect().width;
      const next = Math.min(180, Math.max(82, Math.ceil(labelWidth) + 47));
      typeWidth = next;
    };
    measure();
    const raf =
      typeof requestAnimationFrame === "function"
        ? requestAnimationFrame(measure)
        : 0;
    let disposed = false;
    document.fonts?.ready
      .then(() => {
        if (!disposed) measure();
      })
      .catch(() => {});
    return () => {
      disposed = true;
      if (raf) cancelAnimationFrame(raf);
    };
  });

  $effect(() => {
    if (!typeMenuOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (typeSelectEl && !typeSelectEl.contains(e.target as Node)) {
        typeMenuOpen = false;
      }
    };
    const onFocusIn = (e: FocusEvent) => {
      if (typeSelectEl && !typeSelectEl.contains(e.target as Node)) {
        typeMenuOpen = false;
      }
    };
    document.addEventListener("mousedown", onPointerDown, true);
    document.addEventListener("focusin", onFocusIn, true);
    return () => {
      document.removeEventListener("mousedown", onPointerDown, true);
      document.removeEventListener("focusin", onFocusIn, true);
    };
  });

  $effect(() => {
    if (!open) return;
    const onKeydown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      if (typeMenuOpen) {
        typeMenuOpen = false;
        return;
      }
      onClose();
    };
    window.addEventListener("keydown", onKeydown);
    return () => window.removeEventListener("keydown", onKeydown);
  });
</script>

{#if open}
  <div
    class="delete-overlay"
    role="presentation"
    out:fade={{ duration: appearance.reducedMotion ? 0 : 140 }}
    onmousedown={(e) => {
      if (e.target === e.currentTarget) onClose();
    }}
  >
    <div
      class="delete-dialog network-dialog"
      role="dialog"
      aria-modal="true"
      aria-labelledby="network-dialog-title"
      out:menuOut={{ y: 10, scale: 0.94, duration: 180 }}
    >
      <div class="settings-header-bar">
        <p class="delete-title" id="network-dialog-title">
          <svg
            class="header-icon"
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
            ><path
              d="M10 13a5 5 0 007.54.54l3-3a5 5 0 00-7.07-7.07l-1.72 1.71"
            /><path
              d="M14 11a5 5 0 00-7.54-.54l-3 3a5 5 0 007.07 7.07l1.71-1.71"
            /></svg
          >
          {t("network.title")}
        </p>
        <p class="delete-subtitle">{t("network.subtitle")}</p>
        <button
          class="dialog-close-x"
          onclick={onClose}
          aria-label={t("network.close")}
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

      <div class="network-body">
        <form
          class="network-address-row"
          onsubmit={(e) => {
            e.preventDefault();
            void openAddress();
          }}
        >
          <div
            class="type-select"
            bind:this={typeSelectEl}
            style:width={typeWidth ? `${typeWidth}px` : null}
          >
            <button
              type="button"
              class="network-type-trigger"
              aria-expanded={typeMenuOpen}
              aria-label={`${t("network.linkType")}: ${typeLabel}`}
              onclick={() => (typeMenuOpen = !typeMenuOpen)}
            >
              <span class="network-type-label">{typeLabel}</span>
              <span class="network-type-measure" aria-hidden="true"
                >{typeLabel}</span
              >
              <svg
                class="chevron"
                class:open={typeMenuOpen}
                width="12"
                height="12"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
                stroke-linejoin="round"
                aria-hidden="true"><path d="M6 9l6 6 6-6" /></svg
              >
            </button>
            {#if typeMenuOpen}
              <div
                class="app-dropdown-menu link-type-menu"
                transition:fly={{
                  y: -4,
                  duration: appearance.reducedMotion ? 0 : 140,
                  opacity: 0.08,
                }}
              >
                {#each LINK_TYPES as type (type)}
                  <button
                    type="button"
                    class="app-dropdown-item link-type-option"
                    class:active={type === linkType}
                    aria-pressed={type === linkType}
                    onclick={() => selectLinkType(type)}
                  >
                    <span class="link-type-icon" aria-hidden="true">
                      {#if type === "web"}
                        <svg
                          width="14"
                          height="14"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          stroke-width="1.8"
                          stroke-linecap="round"
                          stroke-linejoin="round"
                          ><circle cx="12" cy="12" r="10" /><line
                            x1="2"
                            y1="12"
                            x2="22"
                            y2="12"
                          /><path
                            d="M12 2a15.3 15.3 0 014 10 15.3 15.3 0 01-4 10 15.3 15.3 0 01-4-10 15.3 15.3 0 014-10z"
                          /></svg
                        >
                      {:else if type === "camera"}
                        <svg
                          width="14"
                          height="14"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          stroke-width="1.8"
                          stroke-linecap="round"
                          stroke-linejoin="round"
                          ><path d="M23 7l-7 5 7 5V7z" /><rect
                            x="1"
                            y="5"
                            width="15"
                            height="14"
                            rx="2"
                            ry="2"
                          /></svg
                        >
                      {:else if type === "smb"}
                        <svg
                          width="14"
                          height="14"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          stroke-width="1.8"
                          stroke-linecap="round"
                          stroke-linejoin="round"
                          ><rect
                            x="2"
                            y="3"
                            width="20"
                            height="7"
                            rx="2"
                          /><rect
                            x="2"
                            y="14"
                            width="20"
                            height="7"
                            rx="2"
                          /><line x1="6" y1="6.5" x2="6.01" y2="6.5" /><line
                            x1="6"
                            y1="17.5"
                            x2="6.01"
                            y2="17.5"
                          /></svg
                        >
                      {:else if type === "ftp"}
                        <svg
                          width="14"
                          height="14"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          stroke-width="1.8"
                          stroke-linecap="round"
                          stroke-linejoin="round"
                          ><path
                            d="M3 7a2 2 0 012-2h4l2 2h8a2 2 0 012 2v8a2 2 0 01-2 2H5a2 2 0 01-2-2z"
                          /></svg
                        >
                      {:else}
                        <svg
                          width="14"
                          height="14"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          stroke-width="1.8"
                          stroke-linecap="round"
                          stroke-linejoin="round"
                          ><path
                            d="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8z"
                          /><polyline points="14 2 14 8 20 8" /></svg
                        >
                      {/if}
                    </span>
                    <span class="link-type-label"
                      >{t(TYPE_LABEL_KEYS[type])}</span
                    >
                    {#if type === "web"}
                      <span
                        class="link-type-internet tooltip-below"
                        role="img"
                        data-tooltip={t("network.internetRequired")}
                        aria-label={t("network.internetRequired")}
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
                          ><path d="M5 12.55a11 11 0 0114.08 0" /><path
                            d="M1.42 9a16 16 0 0121.16 0"
                          /><path d="M8.53 16.11a6 6 0 016.95 0" /><line
                            x1="12"
                            y1="20"
                            x2="12.01"
                            y2="20"
                          /></svg
                        >
                      </span>
                    {/if}
                  </button>
                {/each}
              </div>
            {/if}
          </div>
          <div class="network-address-wrap">
            <input
              bind:this={inputEl}
              bind:value={address}
              class="network-address"
              type="text"
              spellcheck="false"
              autocomplete="off"
              data-type={linkType}
              aria-label={t("network.address")}
              oninput={handleAddressInput}
            />
            {#if !address}
              {#key linkType}
                <span
                  class="network-address-placeholder"
                  aria-hidden="true"
                  in:fly={{
                    y: 3,
                    duration: appearance.reducedMotion ? 0 : 110,
                    delay: appearance.reducedMotion ? 0 : 60,
                  }}
                  out:fade={{ duration: appearance.reducedMotion ? 0 : 70 }}
                >
                  {placeholder}
                </span>
              {/key}
            {/if}
          </div>
          <button
            type="submit"
            class="network-open-btn"
            disabled={loading || !address.trim()}
          >
            {loading ? t("network.loadingShort") : t("network.open")}
          </button>
        </form>

        {#if error}
          <p class="network-error">{error}</p>
        {/if}

        {#if showBrowser && (loading || entries.length > 0 || currentUrl)}
          <div class="network-browser">
            <div class="network-browser-bar">
              <button
                type="button"
                class="network-icon-btn"
                onclick={goUp}
                disabled={history.length <= 1 || loading}
                title={t("network.up")}
                aria-label={t("network.up")}
              >
                <svg
                  width="14"
                  height="14"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  ><path d="M19 12H5" /><path d="M12 19l-7-7 7-7" /></svg
                >
              </button>
              <span class="network-browser-path"
                >{loading ? address.trim() : currentUrl || address.trim()}</span
              >
            </div>
            <div class="network-list">
              {#if loading && entries.length === 0}
                <p class="network-state">{t("network.loading")}</p>
              {:else if entries.length === 0}
                <p class="network-state">{t("network.empty")}</p>
              {:else}
                {#each entries as entry (entry.url)}
                  {@const playable = isPlayableEntry(entry)}
                  <button
                    class="network-entry"
                    class:is-dir={entry.isDir}
                    class:is-disabled={!playable}
                    disabled={!playable}
                    onclick={() => void openEntry(entry)}
                  >
                    <span class="network-entry-icon" aria-hidden="true">
                      {#if entry.isDir}
                        <svg
                          width="15"
                          height="15"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          stroke-width="1.8"
                          stroke-linecap="round"
                          stroke-linejoin="round"
                          ><path
                            d="M3 7a2 2 0 012-2h4l2 2h8a2 2 0 012 2v8a2 2 0 01-2 2H5a2 2 0 01-2-2z"
                          /></svg
                        >
                      {:else}
                        <svg
                          width="15"
                          height="15"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          stroke-width="1.8"
                          stroke-linecap="round"
                          stroke-linejoin="round"
                          ><path
                            d="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8z"
                          /><polyline points="14 2 14 8 20 8" /></svg
                        >
                      {/if}
                    </span>
                    <span class="network-entry-name">{entry.name}</span>
                    <span class="network-entry-size">
                      {entry.isDir ? "" : formatSize(entry.size)}
                    </span>
                  </button>
                {/each}
              {/if}
            </div>
          </div>
        {/if}

        <div class="network-hint-wrap">
          {#key linkType}
            <p
              class="network-hint"
              in:fly={{
                y: 2,
                duration: appearance.reducedMotion ? 0 : 110,
                delay: appearance.reducedMotion ? 0 : 70,
              }}
              out:fade={{ duration: appearance.reducedMotion ? 0 : 70 }}
            >
              {hint}
            </p>
          {/key}
        </div>
      </div>
    </div>
  </div>
{/if}

<style>
  .network-dialog {
    width: min(640px, calc(100vw - 48px));
    max-height: min(640px, calc(100vh - 64px));
    padding: 0;
    gap: 0;
    /* Visible so the type menu can extend past the dialog body. */
    overflow: visible;
  }

  .network-body {
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 16px 20px 18px;
    min-height: 0;
  }

  .network-address-row {
    display: flex;
    align-items: center;
    gap: 6px;
  }

  .type-select {
    position: relative;
    flex: 0 0 auto;
    max-width: 180px;
    box-sizing: border-box;
    transition: width 0.18s cubic-bezier(0.22, 0.9, 0.3, 1);
  }

  .network-type-trigger {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    width: 100%;
    height: 34px;
    padding: 0 10px;
    border-radius: 8px;
    border: 0.5px solid var(--bg-border);
    box-sizing: border-box;
    background: color-mix(in srgb, var(--bg-elevated) 70%, transparent);
    color: var(--text-secondary);
    font-family: var(--font-family);
    font-size: 12px;
    cursor: pointer;
    transition:
      background 0.15s,
      color 0.15s;
  }

  .network-type-trigger:hover {
    background: var(--bg-elevated);
    color: var(--text-primary);
  }

  .network-type-label {
    min-width: 0;
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
  }

  .network-type-measure {
    position: absolute;
    left: 0;
    top: 0;
    width: max-content;
    visibility: hidden;
    pointer-events: none;
    white-space: nowrap;
  }

  .network-type-trigger .chevron {
    flex-shrink: 0;
    color: var(--text-muted);
    transition: transform 0.15s;
  }

  .network-type-trigger .chevron.open {
    transform: rotate(180deg);
  }

  .network-dialog .link-type-menu {
    left: 0;
    top: calc(100% + 6px);
    min-width: 170px;
    width: max-content;
    max-width: 210px;
  }

  .link-type-option {
    justify-content: flex-start;
    gap: 8px;
    padding: 6px 9px;
  }

  .network-dialog .link-type-option.active {
    font-weight: 400;
  }

  .link-type-icon {
    display: inline-flex;
    flex-shrink: 0;
    color: var(--text-muted);
  }

  .link-type-option.active .link-type-icon {
    color: var(--text-primary);
  }

  .link-type-label {
    flex: 1;
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
  }

  .link-type-internet {
    display: inline-flex;
    flex-shrink: 0;
    margin: -3px;
    padding: 3px;
    color: var(--text-muted);
  }

  .network-address-wrap {
    position: relative;
    flex: 1;
    min-width: 0;
    display: flex;
  }

  .network-address {
    flex: 1;
    min-width: 0;
    height: 34px;
    padding: 0 11px;
    border-radius: 8px;
    border: 0.5px solid var(--bg-border);
    background: color-mix(in srgb, var(--bg-primary) 80%, transparent);
    color: var(--text-primary);
    font-family: var(--font-mono);
    font-size: 12px;
    outline: none;
  }

  .network-address[data-type="web"],
  .network-address[data-type="camera"] {
    --link-border: var(--blue-border);
    --link-shadow: var(--blue-border-subtle);
  }

  .network-address[data-type="smb"],
  .network-address[data-type="ftp"] {
    --link-border: var(--green-border);
    --link-shadow: var(--green-border-subtle);
  }

  .network-address[data-type="file"] {
    --link-border: var(--yellow-border);
    --link-shadow: var(--yellow-border-subtle);
  }

  .network-address-placeholder {
    position: absolute;
    left: 11px;
    right: 11px;
    top: 0;
    height: 34px;
    line-height: 34px;
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
    color: var(--text-hint);
    font-family: var(--font-mono);
    font-size: 12px;
    pointer-events: none;
  }

  .network-address:focus-visible {
    border-color: var(--link-border, var(--green-border));
    box-shadow: 0 0 0 1px var(--link-shadow, var(--green-border-subtle));
  }

  .network-icon-btn,
  .network-open-btn {
    height: 34px;
    border-radius: 8px;
    border: 0.5px solid var(--bg-border);
    background: color-mix(in srgb, var(--bg-elevated) 70%, transparent);
    color: var(--text-secondary);
    cursor: pointer;
    transition:
      background 0.15s,
      color 0.15s,
      border-color 0.15s;
  }

  .network-icon-btn {
    width: 34px;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 0;
    flex-shrink: 0;
  }

  .network-open-btn {
    padding: 0 14px;
    font-family: var(--font-family);
    font-size: 12px;
    font-weight: 600;
    color: var(--text-primary);
    flex-shrink: 0;
  }

  .network-icon-btn:hover:not(:disabled),
  .network-open-btn:hover:not(:disabled) {
    background: var(--bg-elevated);
    color: var(--text-primary);
    border-color: var(--bg-border);
  }

  .network-icon-btn:disabled,
  .network-open-btn:disabled {
    opacity: 0.45;
    cursor: default;
  }

  .network-error {
    margin: 0;
    color: var(--red);
    font-size: 12px;
    line-height: 16px;
  }

  .network-browser {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .network-browser-bar {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
  }

  .network-browser-bar .network-icon-btn {
    width: 26px;
    height: 26px;
    border-radius: 7px;
  }

  .network-browser-path {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
    font-family: var(--font-mono);
    font-size: 10px;
    color: var(--text-hint);
  }

  .network-list {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-height: 140px;
    max-height: min(320px, 42vh);
    overflow-y: auto;
    padding: 6px;
    border-radius: 10px;
    border: 0.5px solid var(--bg-border);
    background: color-mix(in srgb, var(--bg-primary) 72%, transparent);
  }

  .network-entry {
    display: flex;
    align-items: center;
    gap: 9px;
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

  .network-entry:hover:not(:disabled) {
    background: var(--bg-elevated);
    color: var(--text-primary);
  }

  .network-entry.is-dir {
    color: var(--text-primary);
  }

  .network-entry.is-disabled {
    opacity: 0.4;
    cursor: default;
  }

  .network-entry-icon {
    display: inline-flex;
    color: var(--text-muted);
    flex-shrink: 0;
  }

  .network-entry.is-dir .network-entry-icon {
    color: var(--yellow-soft);
  }

  .network-entry-name {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
  }

  .network-entry-size {
    color: var(--text-hint);
    font-family: var(--font-mono);
    font-size: 10px;
    flex-shrink: 0;
  }

  .network-state {
    margin: 0;
    padding: 32px 12px;
    text-align: center;
    color: var(--text-muted);
    font-size: 12px;
  }

  .network-hint-wrap {
    display: grid;
    min-height: 30px;
  }

  .network-hint {
    grid-area: 1 / 1;
    margin: 0;
    color: var(--text-hint);
    font-size: 11px;
    line-height: 15px;
  }
</style>
