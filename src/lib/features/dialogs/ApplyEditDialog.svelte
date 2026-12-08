<script lang="ts">
  import { locale } from "$lib/features/i18n/locale.svelte";
  import { library } from "$lib/features/library/library.svelte";
  import Marquee from "$lib/components/Marquee.svelte";
  import type { EditBackupMode } from "$lib/services/storage";

  let {
    open,
    fileName,
    applyNoAsk,
    backupMode,
    keepBackup,
    onClose,
    onConfirm,
    onExportInstead,
    onUpdateApplyNoAsk,
    onUpdateKeepBackup,
  }: {
    open: boolean;
    fileName: string;
    applyNoAsk: boolean;
    backupMode: EditBackupMode;
    keepBackup: boolean;
    onClose: () => void;
    onConfirm: () => void;
    onExportInstead: () => void;
    onUpdateApplyNoAsk: (v: boolean) => void;
    onUpdateKeepBackup: (v: boolean) => void;
  } = $props();

  const t = locale.t;
</script>

{#if open}
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div
    class="delete-overlay"
    role="presentation"
    onmousedown={(e) => e.stopPropagation()}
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
            <path
              d="M12 20h9M16.5 3.5a2.121 2.121 0 013 3L7 19l-4 1 1-4L16.5 3.5z"
            />
          </svg>
          <div>
            <p class="delete-title">{t("dialogs.apply.title")}</p>
            <Marquee
              class="delete-subtitle"
              text={library.displayFileName(fileName)}
              scrollOnHover
            />
          </div>
        </div>
        <button
          class="edit-confirm-header-close"
          onclick={onClose}
          aria-label={t("dialogs.apply.cancel")}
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
      <div class="edit-confirm-body-box">
        {t("dialogs.apply.body.overwrite")}
        {#if backupMode === "always"}
          {t("dialogs.apply.body.backupKept")}
        {:else if backupMode === "off"}
          {t("dialogs.apply.body.noBackup")}
        {:else}
          {t("dialogs.apply.body.chooseBackup")}
        {/if}
      </div>
      {#if backupMode === "ask"}
        <div class="delete-toggles">
          <label class="toggle-row">
            <span class="toggle-label"
              ><svg
                width="12"
                height="12"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
                stroke-linejoin="round"
                ><rect x="9" y="9" width="13" height="13" rx="2" ry="2" /><path
                  d="M5 15H4a2 2 0 01-2-2V4a2 2 0 012-2h9a2 2 0 012 2v1"
                /></svg
              >
              {t("dialogs.apply.keepBackup")}</span
            >
            <input
              type="checkbox"
              checked={keepBackup}
              onchange={(e) => onUpdateKeepBackup(e.currentTarget.checked)}
            />
            <span class="toggle-track green-toggle" class:on={keepBackup}
              ><span class="toggle-thumb"></span></span
            >
          </label>
        </div>
      {/if}
      <div class="delete-toggles">
        <label class="toggle-row">
          <span class="toggle-label"
            ><svg
              width="12"
              height="12"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              stroke-linejoin="round"
              ><path
                d="M17.94 17.94A10.07 10.07 0 0112 20c-7 0-11-8-11-8a18.45 18.45 0 015.06-5.94"
              /><path
                d="M9.9 4.24A9.12 9.12 0 0112 4c7 0 11 8 11 8a18.5 18.5 0 01-2.16 3.19"
              /><line x1="1" y1="1" x2="23" y2="23" /></svg
            >
            {t("dialogs.apply.alwaysApply")}</span
          >
          <input
            type="checkbox"
            checked={applyNoAsk}
            onchange={(e) => onUpdateApplyNoAsk(e.currentTarget.checked)}
          />
          <span class="toggle-track green-toggle" class:on={applyNoAsk}
            ><span class="toggle-thumb"></span></span
          >
        </label>
      </div>
      <div class="edit-confirm-actions edit-confirm-actions-horizontal">
        <button class="edit-confirm-btn-export" onclick={onExportInstead}>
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
            <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
            <polyline points="17,8 12,3 7,8" />
            <line x1="12" y1="3" x2="12" y2="15" />
          </svg>
          {t("dialogs.apply.exportInstead")}
        </button>
        <button class="edit-confirm-btn-primary" onclick={onConfirm}>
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
            <path d="M20 6L9 17l-5-5" />
          </svg>
          {t("dialogs.apply.confirm")}
        </button>
      </div>
    </div>
  </div>
{/if}
