<script lang="ts">
  import { fade } from "svelte/transition";
  import { showToast } from "$lib/components/toast.svelte";
  import { locale } from "$lib/features/i18n/locale.svelte";
  import { appearance } from "$lib/features/theme/appearance.svelte";
  import { copyTextToClipboard } from "$lib/services/clipboard";

  let {
    open,
    name,
    onCancel,
    onConfirm,
  }: {
    open: boolean;
    name: string;
    onCancel: () => void;
    onConfirm: () => void;
  } = $props();

  const t = locale.t;
  const overlayFadeMs = $derived(appearance.reducedMotion ? 0 : 120);
  const searchUrl = $derived(
    `https://www.opensubtitles.com/en/search?q=${encodeURIComponent(name)}`,
  );

  async function copySearchLink() {
    try {
      await copyTextToClipboard(searchUrl);
      showToast({
        message: t("dialogs.dialog.toast.copied"),
        color: "green",
      });
    } catch (error) {
      console.error("Failed to copy the subtitle search link:", error);
      showToast({
        message: t("dialogs.dialog.toast.copyFailed"),
        color: "red",
      });
    }
  }

  $effect(() => {
    if (!open) return;
    const onKeydown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      onCancel();
    };
    window.addEventListener("keydown", onKeydown);
    return () => window.removeEventListener("keydown", onKeydown);
  });
</script>

{#if open}
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div
    class="delete-overlay subtitle-search-confirm"
    out:fade={{ duration: overlayFadeMs }}
    role="presentation"
    onmousedown={(e) => {
      e.stopPropagation();
      if (e.target === e.currentTarget) onCancel();
    }}
  >
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div
      class="delete-dialog edit-confirm-dialog"
      role="dialog"
      aria-modal="true"
      tabindex="-1"
      onmousedown={(e) => e.stopPropagation()}
    >
      <div class="edit-confirm-header">
        <div class="edit-confirm-header-left">
          <svg
            width="18"
            height="18"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
            style="color: var(--blue)"
          >
            <circle cx="11" cy="11" r="7" />
            <path d="m20 20-3.5-3.5" />
          </svg>
          <div>
            <p class="delete-title">
              {t("media.subtitles.searchOnlineConfirmTitle")}
            </p>
          </div>
        </div>
        <button
          class="edit-confirm-header-close"
          onclick={onCancel}
          aria-label={t("common.cancel")}
        >
          <svg
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
          >
            <path d="M18 6L6 18M6 6l12 12" />
          </svg>
        </button>
      </div>
      <div class="edit-confirm-body-box subtitle-search-confirm-body">
        <p class="subtitle-search-message">
          {t("media.subtitles.searchOnlineConfirmBody", { name })}
        </p>
        <button
          type="button"
          class="subtitle-search-url"
          onclick={copySearchLink}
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
            aria-hidden="true"
          >
            <rect x="9" y="9" width="13" height="13" rx="2" />
            <path d="M5 15H4a2 2 0 01-2-2V4a2 2 0 012-2h9a2 2 0 012 2v1" />
          </svg>
          <span>{searchUrl}</span>
        </button>
      </div>
      <div class="edit-confirm-actions edit-confirm-actions-horizontal">
        <button class="delete-cancel" onclick={onCancel}>
          {t("common.cancel")}
        </button>
        <button class="edit-confirm-btn-blue" onclick={onConfirm}>
          {t("media.subtitles.searchOnlineConfirm")}
        </button>
      </div>
    </div>
  </div>
{/if}
