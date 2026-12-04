<script lang="ts">
  import Marquee from "$lib/components/Marquee.svelte";
  import { TS_DROP_ANIM_DELAYS_MS } from "$lib/features/menus/dropAnimations";
  import { menuOut } from "$lib/features/menus/menuTransition";
  import { audioOutput } from "$lib/features/media/audioOutput.svelte";
  import type { MediaTrack } from "$lib/shared/types";
  import { locale } from "$lib/features/i18n/locale.svelte";

  const t = locale.t;
  const tp = locale.tp;

  let {
    open,
    tracks,
    selectedIndex,
    loading,
    catalogLoading,
    error,
    onSelect,
  }: {
    open: boolean;
    tracks: MediaTrack[];
    selectedIndex: number | null;
    loading: boolean;
    catalogLoading: boolean;
    error: string;
    onSelect: (index: number) => Promise<void>;
  } = $props();

  function trackTitle(track: MediaTrack, position: number): string {
    return (
      track.title ||
      track.language?.toUpperCase() ||
      t("media.tracks.trackN", { n: position + 1 })
    );
  }

  function trackDetails(track: MediaTrack): string {
    return [
      track.title && track.language ? track.language.toUpperCase() : "",
      track.channelLayout ||
        (track.channels ? tp("media.tracks.channels", track.channels) : ""),
      track.codec?.toUpperCase() ?? "",
      track.isDefault ? t("media.tracks.default") : "",
    ]
      .filter(Boolean)
      .join(" · ");
  }

  async function select(index: number) {
    await onSelect(index);
  }

  function animStyle(index: number): string {
    const delay =
      TS_DROP_ANIM_DELAYS_MS[
        Math.min(index, TS_DROP_ANIM_DELAYS_MS.length - 1)
      ];
    return `animation: tsDropItemPopIn 200ms cubic-bezier(0.22, 0.8, 0.3, 1) backwards; animation-delay: ${delay}ms`;
  }

  let outputPanelOpen = $state(false);

  const outputOptions = $derived([
    {
      value: "",
      label: t("settings.playback.outputDevice.default"),
    },
    ...audioOutput.devices.map((device, index) => ({
      value: device.deviceId,
      label:
        device.label ||
        t("settings.playback.outputDevice.unnamed", { count: index + 1 }),
    })),
  ]);

  const selectedOutputLabel = $derived(
    outputOptions.find(
      (option) => option.value === audioOutput.selectedDeviceId,
    )?.label ?? outputOptions[0].label,
  );

  $effect(() => {
    if (!open) outputPanelOpen = false;
  });

  function toggleOutputPanel() {
    outputPanelOpen = !outputPanelOpen;
  }

  function chooseOutputDevice(value: string) {
    audioOutput.setDevice(value);
    outputPanelOpen = false;
  }
</script>

{#if open}
  <div
    class="track-menu audio-track-menu"
    role="menu"
    aria-label={t("media.tracks.audio.menuAria")}
    out:menuOut={{ y: 8, scale: 0.9, duration: 220 }}
  >
    <div class="track-menu-heading" style={animStyle(0)}>
      <svg width="12" height="12" viewBox="0 0 24 24" fill="none">
        <path
          d="M5 10v4M9 7v10M15 7v10M19 10v4"
          stroke="currentColor"
          stroke-width="1.8"
          stroke-linecap="round"
        />
      </svg>
      <span>{t("media.tracks.audio.heading")}</span>
      <svg width="12" height="12" viewBox="0 0 24 24" fill="none">
        <path
          d="M5 10v4M9 7v10M15 7v10M19 10v4"
          stroke="currentColor"
          stroke-width="1.8"
          stroke-linecap="round"
        />
      </svg>
    </div>
    {#if loading}
      <div class="track-menu-message" style={animStyle(1)} role="status">
        {t("media.tracks.preparing")}
      </div>
    {:else if catalogLoading}
      <div class="track-menu-message" style={animStyle(1)} role="status">
        {t("media.tracks.reading")}
      </div>
    {:else if error}
      <div class="track-menu-error" style={animStyle(1)} role="status">
        {error}
      </div>
    {:else}
      <div class="edit-menu-card" style={animStyle(1)}>
        <div class="track-menu-options">
          {#if tracks.length === 0}
            <div
              class="track-menu-option selected track-menu-option-static"
              role="presentation"
              style={animStyle(2)}
            >
              <span class="track-menu-check" aria-hidden="true">
                <svg width="12" height="12" viewBox="0 0 16 16" fill="none">
                  <path
                    d="m3 8 3.2 3.2L13 4.8"
                    stroke="currentColor"
                    stroke-width="2"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                  />
                </svg>
              </span>
              <span class="track-menu-option-copy">
                <span class="track-menu-option-title"
                  >{t("media.tracks.original")}</span
                >
                <span class="track-menu-option-detail"
                  >{t("media.tracks.audio.none")}</span
                >
              </span>
            </div>
          {:else}
            {#each tracks as track, i (track.index)}
              <button
                type="button"
                class="track-menu-option"
                style={animStyle(i + 2)}
                class:selected={selectedIndex === track.index}
                role="menuitemradio"
                aria-checked={selectedIndex === track.index}
                disabled={loading}
                onclick={() => void select(track.index)}
              >
                <span class="track-menu-check" aria-hidden="true">
                  {#if selectedIndex === track.index}
                    <svg width="12" height="12" viewBox="0 0 16 16" fill="none">
                      <path
                        d="m3 8 3.2 3.2L13 4.8"
                        stroke="currentColor"
                        stroke-width="2"
                        stroke-linecap="round"
                        stroke-linejoin="round"
                      />
                    </svg>
                  {/if}
                </span>
                <span class="track-menu-option-copy">
                  <Marquee
                    text={trackTitle(track, i)}
                    scrollOnHover
                    class="track-menu-marquee"
                  />
                  {#if trackDetails(track)}
                    <span class="track-menu-option-detail"
                      >{trackDetails(track)}</span
                    >
                  {/if}
                </span>
              </button>
            {/each}
          {/if}
        </div>
      </div>
    {/if}

    {#if audioOutput.supported}
      <div
        class="track-menu-divider"
        style={animStyle(tracks.length + 2)}
      ></div>
      <button
        type="button"
        class="audio-output-trigger"
        class:active={outputPanelOpen}
        aria-expanded={outputPanelOpen}
        style={animStyle(tracks.length + 2)}
        onclick={toggleOutputPanel}
      >
        <svg
          class="audio-output-trigger-icon"
          width="14"
          height="14"
          viewBox="0 0 24 24"
          fill="none"
          aria-hidden="true"
        >
          <rect
            x="2.5"
            y="4.5"
            width="13"
            height="9"
            rx="1.5"
            stroke="currentColor"
            stroke-width="1.6"
          />
          <path
            d="M6 17.5h6M9 13.5v4"
            stroke="currentColor"
            stroke-width="1.6"
            stroke-linecap="round"
          />
          <rect
            x="16.5"
            y="8.5"
            width="5"
            height="9"
            rx="1.2"
            stroke="currentColor"
            stroke-width="1.6"
          />
          <path
            d="M18.2 15.4h1.6"
            stroke="currentColor"
            stroke-width="1.6"
            stroke-linecap="round"
          />
        </svg>
        <span class="audio-output-trigger-copy">
          <span class="audio-output-trigger-label"
            >{t("media.playback.outputDevice")}</span
          >
          <span class="audio-output-trigger-value">{selectedOutputLabel}</span>
        </span>
        <svg
          class="audio-output-chevron"
          class:open={outputPanelOpen}
          width="10"
          height="10"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
        >
          <polyline points="6 9 12 15 18 9" />
        </svg>
      </button>

      <div
        class="audio-output-panel-shell"
        class:open={outputPanelOpen}
        inert={!outputPanelOpen}
      >
        <div class="audio-output-panel-clip">
          <div
            class="track-menu-subpanel audio-output-panel"
            role="group"
            aria-label={t("media.playback.outputDevice")}
          >
            <div class="track-menu-setting audio-output-setting">
              <div class="track-menu-card audio-output-card">
                {#if audioOutput.loading && outputOptions.length <= 1}
                  <div class="track-menu-message" role="status">
                    {t("settings.playback.outputDevice.loading")}
                  </div>
                {:else}
                  <div class="track-menu-options audio-output-options">
                    {#each outputOptions as option, index (option.value)}
                      <button
                        type="button"
                        class="track-menu-option"
                        class:selected={option.value ===
                          audioOutput.selectedDeviceId}
                        role="menuitemradio"
                        aria-checked={option.value ===
                          audioOutput.selectedDeviceId}
                        style={animStyle(index + 1)}
                        onclick={() => chooseOutputDevice(option.value)}
                      >
                        <span class="track-menu-check" aria-hidden="true">
                          {#if option.value === audioOutput.selectedDeviceId}
                            <svg
                              width="12"
                              height="12"
                              viewBox="0 0 16 16"
                              fill="none"
                            >
                              <path
                                d="m3 8 3.2 3.2L13 4.8"
                                stroke="currentColor"
                                stroke-width="2"
                                stroke-linecap="round"
                                stroke-linejoin="round"
                              />
                            </svg>
                          {/if}
                        </span>
                        <span class="track-menu-option-copy">
                          <span class="track-menu-option-title"
                            >{option.label}</span
                          >
                        </span>
                      </button>
                    {/each}
                  </div>
                {/if}
              </div>

              {#if audioOutput.error === "permission"}
                <div class="audio-output-note">
                  {t("settings.playback.outputDevice.permissionDenied")}
                </div>
              {:else if audioOutput.error === "unavailable"}
                <div class="audio-output-note">
                  {t("settings.playback.outputDevice.unavailable")}
                </div>
              {:else if audioOutput.savedDeviceMissing}
                <div class="audio-output-note">
                  {t("settings.playback.outputDevice.missing")}
                </div>
              {:else if audioOutput.restricted}
                <div class="audio-output-note">
                  {t("settings.playback.outputDevice.restricted")}
                </div>
                <button
                  type="button"
                  class="audio-output-load"
                  disabled={audioOutput.loading}
                  onclick={() => void audioOutput.loadAllDevices()}
                >
                  {audioOutput.loading
                    ? t("settings.playback.outputDevice.loading")
                    : t("settings.playback.outputDevice.loadAll")}
                </button>
              {/if}
            </div>
          </div>
        </div>
      </div>
    {/if}
  </div>
{/if}
