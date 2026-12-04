<script lang="ts">
  import SettingsGroup from "$lib/components/SettingsGroup.svelte";
  import SettingsRow from "$lib/components/SettingsRow.svelte";
  import { accessibility } from "$lib/features/menus/accessibility.svelte";
  import { appearance } from "$lib/features/theme/appearance.svelte";
  import { locale } from "$lib/features/i18n/locale.svelte";
  let { flash = false }: { flash?: boolean } = $props();

  const t = locale.t;
</script>

<div id="accessibility-section-cognitive" class="settings-section" class:flash>
  <p class="settings-section-header">
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
      ><path d="M12 2a10 10 0 100 20 10 10 0 000-20z" /><path
        d="M12 6v6l4 2"
      /></svg
    >
    {t("settings.accessibility.section.cognitive")}
  </p>

  <SettingsGroup
    label={t("settings.accessibility.cognitive.group.focus")}
    icon="eye"
  >
    <SettingsRow
      label={t("settings.accessibility.cognitive.reduceUi.label")}
      hint={t("settings.accessibility.cognitive.reduceUi.hint")}
    >
      {#snippet control()}
        <label class="toggle-row">
          <input
            type="checkbox"
            aria-label={t("settings.accessibility.cognitive.reduceUi.aria")}
            checked={accessibility.reduceUi}
            onchange={(e) => accessibility.setReduceUi(e.currentTarget.checked)}
          />
          <span class="toggle-track" class:on={accessibility.reduceUi}
            ><span class="toggle-thumb"></span></span
          >
        </label>
      {/snippet}
    </SettingsRow>
  </SettingsGroup>

  <SettingsGroup
    label={t("settings.accessibility.cognitive.group.interface")}
    icon="window"
  >
    <SettingsRow
      label={t("settings.accessibility.app.rememberLastTab.label")}
      hint={t("settings.accessibility.app.rememberLastTab.hint")}
    >
      {#snippet control()}
        <label class="toggle-row">
          <input
            type="checkbox"
            aria-label={t("settings.accessibility.app.rememberLastTab.aria")}
            checked={appearance.rememberLastTab}
            onchange={(e) =>
              appearance.setRememberLastTab(e.currentTarget.checked)}
          />
          <span class="toggle-track" class:on={appearance.rememberLastTab}
            ><span class="toggle-thumb"></span></span
          >
        </label>
      {/snippet}
    </SettingsRow>

    <SettingsRow
      label={t("settings.accessibility.app.hideDangerZone.label")}
      hint={t("settings.accessibility.app.hideDangerZone.hint")}
    >
      {#snippet control()}
        <label class="toggle-row">
          <input
            type="checkbox"
            aria-label={t("settings.accessibility.app.hideDangerZone.aria")}
            checked={appearance.hideDangerZone}
            onchange={(e) =>
              appearance.setHideDangerZone(e.currentTarget.checked)}
          />
          <span class="toggle-track" class:on={appearance.hideDangerZone}
            ><span class="toggle-thumb"></span></span
          >
        </label>
      {/snippet}
    </SettingsRow>
  </SettingsGroup>
</div>
