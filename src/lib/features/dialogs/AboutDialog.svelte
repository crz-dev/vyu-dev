<script lang="ts">
  import { fade } from "svelte/transition";
  import { openUrl } from "@tauri-apps/plugin-opener";
  import { SUPPORT_URL } from "$lib/shared/constants";
  import { menuOut } from "$lib/features/menus/menuTransition";
  import { showToast } from "$lib/components/toast.svelte";
  import { locale } from "$lib/features/i18n/locale.svelte";
  import { appearance } from "$lib/features/theme/appearance.svelte";
  import { copyTextToClipboard } from "$lib/services/clipboard";

  let {
    aboutOpen,
    closeAbout,
    onReportIssue,
  }: {
    aboutOpen: boolean;
    closeAbout: () => void;
    onReportIssue: () => void;
  } = $props();

  const t = locale.t;

  const GITHUB_URL = "https://github.com/vyumedia/vyu";

  interface FormatGroup {
    id: "images" | "videos" | "audio" | "other";
    labelKey: string;
    formats: string[];
  }

  const FORMAT_GROUPS: FormatGroup[] = [
    {
      id: "images",
      labelKey: "dialogs.about.formats.images",
      formats: [
        "JPG",
        "JPEG",
        "JFIF",
        "PNG",
        "GIF",
        "WebP",
        "BMP",
        "ICO",
        "SVG",
        "AVIF",
        "TIFF",
        "TIF",
        "PSD",
        "JXL",
        "HEIC",
        "HEIF",
        "RAW",
        "TGA",
        "DDS",
        "EXR",
        "HDR",
        "QOI",
        "JP2",
        "PCX",
        "PPM",
        "PGM",
        "PBM",
      ],
    },
    {
      id: "videos",
      labelKey: "dialogs.about.formats.videos",
      formats: [
        "MP4",
        "WebM",
        "MKV",
        "AVI",
        "MOV",
        "WMV",
        "MPEG",
        "MPG",
        "TS",
        "M2TS",
        "M4V",
        "VOB",
        "MTS",
        "FLV",
        "3GP",
        "OGV",
        "MXF",
        "RM",
        "RMVB",
        "ASF",
        "DivX",
      ],
    },
    {
      id: "audio",
      labelKey: "dialogs.about.formats.audio",
      formats: [
        "MP3",
        "AAC",
        "WAV",
        "FLAC",
        "OGG",
        "WMA",
        "M4A",
        "M4B",
        "Opus",
        "AIFF",
        "ALAC",
        "OGA",
        "AIF",
        "APE",
        "WV",
        "AC3",
        "DTS",
        "AMR",
        "CAF",
        "AU",
        "MPC",
        "TTA",
        "DSF",
      ],
    },
    {
      id: "other",
      labelKey: "dialogs.about.formats.other",
      formats: [
        "PDF",
        "CBZ",
        "CBR",
        "M3U",
        "M3U8",
        "PLS",
        "SRT",
        "VTT",
        "ASS",
        "SSA",
        "SUP",
        "IDX",
        "SUB",
      ],
    },
  ];

  function formatLine(formats: string[]): string {
    return formats.join("\u00A0· ");
  }

  async function copyFormats(group: FormatGroup) {
    try {
      await copyTextToClipboard(group.formats.join(", "));
      showToast({ message: t("dialogs.dialog.toast.copied"), color: "green" });
    } catch {
      showToast({
        message: t("dialogs.dialog.toast.copyFailed"),
        color: "red",
      });
    }
  }

  async function openLink(url: string) {
    try {
      await openUrl(url);
    } catch (error) {
      showToast({
        message: t("dialogs.about.toast.openFailed", {
          error: String(error),
        }),
        color: "red",
      });
    }
  }
</script>

{#if aboutOpen}
  <div
    class="delete-overlay"
    role="presentation"
    out:fade={{ duration: appearance.reducedMotion ? 0 : 140 }}
    onmousedown={(e) => {
      if (e.target === e.currentTarget) closeAbout();
    }}
  >
    <div
      class="delete-dialog about-dialog"
      role="dialog"
      aria-modal="true"
      out:menuOut={{ y: 10, scale: 0.92, duration: 180 }}
    >
      <div class="settings-header-bar">
        <p class="delete-title">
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
            ><circle cx="12" cy="12" r="10" /><line
              x1="12"
              y1="16"
              x2="12"
              y2="12"
            /><line x1="12" y1="8" x2="12.01" y2="8" /></svg
          >
          {t("dialogs.about.title")}
        </p>
        <p class="delete-subtitle">
          {t("dialogs.about.version", { version: __APP_VERSION__ })}
        </p>
        <button
          class="dialog-close-x"
          onclick={closeAbout}
          aria-label={t("dialogs.about.close")}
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

      <div class="about-content">
        <div class="about-brand">
          <div class="about-logo-wrap">
            <div class="about-logo-border"></div>
            <img class="about-logo" src="/favicon.png" alt="vyu" />
          </div>
        </div>

        <h2 class="about-title">
          <span class="about-title-faded"
            >{t("dialogs.about.tagline.before")}</span
          >
          <span
            class="about-title-highlight"
            data-text={t("dialogs.about.tagline.highlight")}
            >{t("dialogs.about.tagline.highlight")}</span
          >
          <span class="about-title-faded"
            >{t("dialogs.about.tagline.after")}</span
          >
        </h2>

        <p class="about-desc">
          {t("dialogs.about.description")}
        </p>

        <div class="about-panel">
          <div class="about-panel-header about-panel-header-yellow">
            <svg
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              stroke-linejoin="round"
              ><path
                d="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8z"
              /><polyline points="14 2 14 8 20 8" /></svg
            >
            {t("dialogs.about.formats.title")}
          </div>
          <div class="about-panel-body">
            {#each FORMAT_GROUPS as group, index (group.id)}
              <div class="about-format-row">
                <button
                  type="button"
                  class="about-format-badge"
                  title={t("dialogs.about.formats.copy", {
                    category: t(group.labelKey),
                  })}
                  aria-label={t("dialogs.about.formats.copy", {
                    category: t(group.labelKey),
                  })}
                  onclick={() => copyFormats(group)}
                >
                  {t(group.labelKey)}
                </button>
                <span class="about-format-items"
                  >{formatLine(group.formats)}</span
                >
              </div>
              {#if index < FORMAT_GROUPS.length - 1}
                <div class="about-sep"></div>
              {/if}
            {/each}
          </div>
        </div>

        <div class="about-panel">
          <div class="about-panel-header">
            <svg
              width="14"
              height="14"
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
            {t("dialogs.about.links.title")}
          </div>
          <div class="about-panel-body about-panel-body-center">
            <button
              class="about-link-btn"
              onclick={() => void openLink(GITHUB_URL)}
            >
              <svg
                width="12"
                height="12"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
                stroke-linejoin="round"
                style="color: var(--green)"
                ><path
                  d="M9 19c-5 1.5-5-2.5-7-3m14 6v-3.87a3.37 3.37 0 0 0-.94-2.61c3.14-.35 6.44-1.54 6.44-7A5.44 5.44 0 0 0 20 4.77 5.07 5.07 0 0 0 19.91 1S18.73.65 16 2.48a13.38 13.38 0 0 0-7 0C6.27.65 5.09 1 5.09 1A5.07 5.07 0 0 0 5 4.77a5.44 5.44 0 0 0-1.5 3.78c0 5.42 3.3 6.61 6.44 7A3.37 3.37 0 0 0 9 18.13V22"
                /></svg
              >
              GitHub
            </button>
            <button class="about-link-btn" onclick={onReportIssue}>
              <svg
                width="12"
                height="12"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
                stroke-linejoin="round"
                style="color: var(--yellow-soft)"
                ><path
                  d="M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z"
                /><line x1="12" y1="9" x2="12" y2="13" /><line
                  x1="12"
                  y1="17"
                  x2="12.01"
                  y2="17"
                /></svg
              >
              {t("dialogs.about.links.reportIssue")}
            </button>
            <button
              class="about-link-btn"
              onclick={() => void openLink(SUPPORT_URL)}
            >
              <svg
                width="12"
                height="12"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
                stroke-linejoin="round"
                style="color: var(--red)"
                ><path
                  d="M20.84 4.61a5.5 5.5 0 00-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 00-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 000-7.78z"
                /></svg
              >
              {t("dialogs.about.links.support")}
            </button>
          </div>
        </div>

        <div class="about-credits">
          <span
            >{t("dialogs.about.credits.madeBy")}
            <strong>crz-dev</strong></span
          >
          <span class="about-credits-sep">|</span>
          <span
            >{t("dialogs.about.credits.iconDesign")}
            <strong>wamu</strong></span
          >
        </div>
      </div>
    </div>
  </div>
{/if}
