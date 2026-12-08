<script lang="ts">
  import RangeSlider from "$lib/components/RangeSlider.svelte";
  import SettingsGroup from "$lib/components/SettingsGroup.svelte";
  import SettingsRow from "$lib/components/SettingsRow.svelte";
  import SettingsSelect from "$lib/components/SettingsSelect.svelte";
  import { playbackPrefs } from "$lib/features/media/playbackPrefs.svelte";
  import { COMMON_LANGUAGES } from "$lib/shared/languages";
  import { audioOutput } from "$lib/features/media/audioOutput.svelte";
  import OutputDeviceSelect from "$lib/features/media/OutputDeviceSelect.svelte";
  import { sleepTimer } from "$lib/features/media/sleepTimer.svelte";
  import { locale } from "$lib/features/i18n/locale.svelte";
  import { RESUME_MIN_SECONDS } from "$lib/shared/constants";

  let { flash = false }: { flash?: boolean } = $props();

  const t = locale.t;

  let sleepEnabled = $state(sleepTimer.active);
  let sleepMinutesPreview = $state(sleepTimer.minutes);

  function toggleSleepTimer(enabled: boolean) {
    sleepEnabled = enabled;
    if (!enabled) sleepTimer.clear();
  }

  function handleSleepMinutes(value: number) {
    sleepMinutesPreview = value;
    if (sleepTimer.active) sleepTimer.start(value);
  }

  function toggleSleepRunning() {
    if (sleepTimer.active) sleepTimer.clear();
    else sleepTimer.start(sleepMinutesPreview);
  }

  let thresholdPreview = $state(playbackPrefs.resumeThreshold);
  let speedPreview = $state(playbackPrefs.defaultSpeed);
  let volumePreview = $state(playbackPrefs.defaultVolume);
  let seekPreview = $state(playbackPrefs.seekStep);
  let relativeSeekPreview = $state(playbackPrefs.relativeSeekStep);
  let delayPreview = $state(playbackPrefs.audioDelayMs);

  const hdrSupported =
    typeof CSS !== "undefined" &&
    CSS.supports("dynamic-range-limit", "standard");

  let hdrDisplay = $state(
    typeof window !== "undefined" &&
      window.matchMedia?.("(video-dynamic-range: high)").matches === true,
  );

  $effect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const query = window.matchMedia("(video-dynamic-range: high)");
    const update = () => (hdrDisplay = query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  });

  function hdrHint(): string {
    if (!hdrSupported) return t("settings.playback.hdr.unsupported");
    if (!hdrDisplay) return t("settings.playback.hdr.displaySdr");
    return t("settings.playback.hdr.hint");
  }

  $effect(() => {
    thresholdPreview = playbackPrefs.resumeThreshold;
  });
  $effect(() => {
    speedPreview = playbackPrefs.defaultSpeed;
  });
  $effect(() => {
    volumePreview = playbackPrefs.defaultVolume;
  });
  $effect(() => {
    seekPreview = playbackPrefs.seekStep;
  });
  $effect(() => {
    relativeSeekPreview = playbackPrefs.relativeSeekStep;
  });
  $effect(() => {
    delayPreview = playbackPrefs.audioDelayMs;
  });
  $effect(() => {
    sleepMinutesPreview = sleepTimer.minutes;
  });

  function outputDeviceHint(): string {
    if (audioOutput.error === "unavailable") {
      return t("settings.playback.outputDevice.unavailable");
    }
    if (audioOutput.error === "permission") {
      return t("settings.playback.outputDevice.permissionDenied");
    }
    if (audioOutput.savedDeviceMissing) {
      return t("settings.playback.outputDevice.missing");
    }
    if (audioOutput.restricted) {
      return t("settings.playback.outputDevice.restricted");
    }
    return t("settings.playback.outputDevice.hint");
  }

  function replayGainHint(): string {
    const mode = playbackPrefs.replayGainMode;
    if (mode === "tags") return t("settings.playback.replayGain.hint.tags");
    if (mode === "normalize") {
      return t("settings.playback.replayGain.hint.normalize");
    }
    return t("settings.playback.replayGain.hint.off");
  }

  const outputOptions = $derived([
    {
      value: "",
      label: t("settings.playback.outputDevice.default"),
    },
    ...audioOutput.devices.map((device, index) => ({
      value: device.deviceId,
      label:
        device.label ||
        t("settings.playback.outputDevice.unnamed", {
          count: index + 1,
        }),
    })),
  ]);

  const languageOptions = $derived([
    { value: "", label: t("settings.playback.language.auto") },
    ...COMMON_LANGUAGES.map((language) => ({
      value: language.code,
      label: language.label,
    })),
  ]);

  function formatResumeThreshold(seconds: number): string {
    const clamped = Math.max(RESUME_MIN_SECONDS, seconds);
    const mins = Math.floor(clamped / 60);
    const secs = clamped % 60;
    if (mins === 0) return `${secs}s`;
    return secs === 0 ? `${mins}m` : `${mins}m ${secs}s`;
  }

  function formatSpeed(speed: number): string {
    return `${Number(speed.toFixed(2))}x`;
  }

  function formatVolume(value: number): string {
    return `${Math.round(value * 100)}%`;
  }
</script>

<div id="settings-section-playback" class="settings-section" class:flash>
  <p class="settings-section-header">
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"><polygon points="5 3 19 12 5 21 5 3" /></svg
    >
    {t("settings.sections.playback")}
  </p>

  <SettingsGroup label={t("settings.playback.group.general")} icon="sliders">
    <SettingsRow
      label={t("settings.playback.resume.label")}
      hint={t("settings.playback.resume.hint")}
    >
      {#snippet control()}
        <div class="pill-group pill-group-3">
          <button
            class="pill-btn"
            class:active={playbackPrefs.resumeMode === "off"}
            onclick={() => playbackPrefs.setResumeMode("off")}
            >{t("settings.playback.resume.off")}</button
          >
          <button
            class="pill-btn"
            class:active={playbackPrefs.resumeMode === "ask"}
            onclick={() => playbackPrefs.setResumeMode("ask")}
            >{t("settings.playback.resume.ask")}</button
          >
          <button
            class="pill-btn"
            class:active={playbackPrefs.resumeMode === "always"}
            onclick={() => playbackPrefs.setResumeMode("always")}
            >{t("settings.playback.resume.always")}</button
          >
        </div>
      {/snippet}
    </SettingsRow>

    <SettingsRow
      label={t("settings.playback.threshold.label")}
      hint={t("settings.playback.threshold.hint")}
      subrow
      open={playbackPrefs.resumeMode !== "off"}
    >
      {#snippet control()}
        <div class="settings-slider-control">
          <RangeSlider
            min={0}
            max={900 - RESUME_MIN_SECONDS}
            step={30}
            ariaLabel={t("settings.playback.threshold.aria")}
            ariaValueText={formatResumeThreshold(thresholdPreview)}
            formatValue={(v) => formatResumeThreshold(900 - v)}
            value={900 - thresholdPreview}
            presets={[{ value: 870, ariaLabel: t("common.reset") }]}
            oninput={(v) =>
              (thresholdPreview = Math.max(RESUME_MIN_SECONDS, 900 - v))}
            onchange={(v) => playbackPrefs.setResumeThreshold(900 - v)}
          />
          <span class="settings-slider-value" style="min-width: 54px"
            >{formatResumeThreshold(thresholdPreview)}</span
          >
        </div>
      {/snippet}
    </SettingsRow>

    <SettingsRow
      label={t("settings.playback.autoplay.label")}
      hint={t("settings.playback.autoplay.hint")}
    >
      {#snippet control()}
        <label class="toggle-row">
          <input
            type="checkbox"
            checked={playbackPrefs.autoplay}
            onchange={(e) => playbackPrefs.setAutoplay(e.currentTarget.checked)}
          />
          <span class="toggle-track" class:on={playbackPrefs.autoplay}
            ><span class="toggle-thumb"></span></span
          >
        </label>
      {/snippet}
    </SettingsRow>
  </SettingsGroup>

  <SettingsGroup label={t("settings.playback.group.timing")} icon="sliders">
    <SettingsRow
      label={t("settings.playback.sleep.label")}
      hint={sleepTimer.active
        ? t("settings.playback.sleep.active", { time: sleepTimer.label })
        : t("settings.playback.sleep.hint")}
    >
      {#snippet control()}
        <label class="toggle-row">
          <input
            type="checkbox"
            checked={sleepEnabled}
            onchange={(e) => toggleSleepTimer(e.currentTarget.checked)}
          />
          <span class="toggle-track" class:on={sleepEnabled}
            ><span class="toggle-thumb"></span></span
          >
        </label>
      {/snippet}
    </SettingsRow>

    <SettingsRow
      label={t("settings.playback.sleep.length.label")}
      hint={t("settings.playback.sleep.length.hint")}
      subrow
      open={sleepEnabled}
    >
      {#snippet control()}
        <div class="settings-control-inline">
          <div class="settings-slider-control">
            <RangeSlider
              min={5}
              max={120}
              step={5}
              ariaLabel={t("settings.playback.sleep.aria")}
              ariaValueText={t("settings.playback.sleep.minutes", {
                count: sleepMinutesPreview,
              })}
              formatValue={(v) =>
                t("settings.playback.sleep.minutes", { count: v })}
              value={sleepMinutesPreview}
              presets={[{ value: 30, ariaLabel: t("common.reset") }]}
              oninput={(v) => (sleepMinutesPreview = v)}
              onchange={handleSleepMinutes}
            />
            <span class="settings-slider-value" style="min-width: 54px"
              >{t("settings.playback.sleep.minutes", {
                count: sleepMinutesPreview,
              })}</span
            >
          </div>
          <button class="settings-action-btn" onclick={toggleSleepRunning}>
            {sleepTimer.active
              ? t("settings.playback.sleep.pause")
              : t("settings.playback.sleep.start")}
          </button>
        </div>
      {/snippet}
    </SettingsRow>

    <SettingsRow
      label={t("settings.playback.defaultSpeed.label")}
      hint={t("settings.playback.defaultSpeed.hint")}
    >
      {#snippet control()}
        <div class="settings-slider-control">
          <RangeSlider
            min={0.1}
            max={3}
            step={0.05}
            ariaLabel={t("settings.playback.defaultSpeed.aria")}
            ariaValueText={formatSpeed(speedPreview)}
            formatValue={formatSpeed}
            value={speedPreview}
            presets={[{ value: 1, ariaLabel: t("common.reset") }]}
            oninput={(v) => (speedPreview = v)}
            onchange={(v) => playbackPrefs.setDefaultSpeed(v)}
          />
          <span class="settings-slider-value">{formatSpeed(speedPreview)}</span>
        </div>
      {/snippet}
    </SettingsRow>

    <SettingsRow
      label={t("settings.playback.relativeSeek.label")}
      hint={t("settings.playback.relativeSeek.hint")}
    >
      {#snippet control()}
        <label class="toggle-row">
          <input
            type="checkbox"
            aria-label={t("settings.playback.relativeSeek.aria")}
            checked={playbackPrefs.relativeSeek}
            onchange={(e) =>
              playbackPrefs.setRelativeSeek(e.currentTarget.checked)}
          />
          <span class="toggle-track" class:on={playbackPrefs.relativeSeek}
            ><span class="toggle-thumb"></span></span
          >
        </label>
      {/snippet}
    </SettingsRow>

    <SettingsRow
      label={t("settings.playback.seekStep.label")}
      hint={playbackPrefs.relativeSeek
        ? t("settings.playback.seekStep.hint.relative")
        : t("settings.playback.seekStep.hint.absolute")}
      subrow
    >
      {#snippet control()}
        <div class="settings-slider-control">
          <RangeSlider
            min={1}
            max={playbackPrefs.relativeSeek ? 100 : 60}
            step={1}
            ariaLabel={t("settings.playback.seekStep.aria")}
            ariaValueText={playbackPrefs.relativeSeek
              ? `${relativeSeekPreview}%`
              : `${seekPreview}s`}
            formatValue={(v) =>
              playbackPrefs.relativeSeek ? `${v}%` : `${v}s`}
            value={playbackPrefs.relativeSeek
              ? relativeSeekPreview
              : seekPreview}
            presets={[{ value: 5, ariaLabel: t("common.reset") }]}
            oninput={(v) => {
              if (playbackPrefs.relativeSeek) relativeSeekPreview = v;
              else seekPreview = v;
            }}
            onchange={(v) => {
              if (playbackPrefs.relativeSeek)
                playbackPrefs.setRelativeSeekStep(v);
              else playbackPrefs.setSeekStep(v);
            }}
          />
          <span class="settings-slider-value">
            {playbackPrefs.relativeSeek
              ? `${relativeSeekPreview}%`
              : `${seekPreview}s`}
          </span>
        </div>
      {/snippet}
    </SettingsRow>
  </SettingsGroup>

  <SettingsGroup label={t("settings.playback.group.video")} icon="video">
    <SettingsRow label={t("settings.playback.hdr.label")} hint={hdrHint()}>
      {#snippet control()}
        <div class="pill-group pill-group-3">
          <button
            class="pill-btn"
            class:active={playbackPrefs.hdrLimit === "no-limit"}
            disabled={!hdrSupported}
            onclick={() => playbackPrefs.setHdrLimit("no-limit")}
            >{t("settings.playback.hdr.full")}</button
          >
          <button
            class="pill-btn"
            class:active={playbackPrefs.hdrLimit === "constrained"}
            disabled={!hdrSupported}
            onclick={() => playbackPrefs.setHdrLimit("constrained")}
            >{t("settings.playback.hdr.balanced")}</button
          >
          <button
            class="pill-btn"
            class:active={playbackPrefs.hdrLimit === "standard"}
            disabled={!hdrSupported}
            onclick={() => playbackPrefs.setHdrLimit("standard")}
            >{t("settings.playback.hdr.sdr")}</button
          >
        </div>
      {/snippet}
    </SettingsRow>

    <SettingsRow
      label={t("settings.playback.audioDelay.label")}
      hint={t("settings.playback.audioDelay.hint")}
    >
      {#snippet control()}
        <div class="settings-slider-control">
          <RangeSlider
            min={0}
            max={2000}
            step={5}
            ariaLabel={t("settings.playback.audioDelay.aria")}
            ariaValueText={t("settings.playback.audioDelay.value", {
              count: delayPreview,
            })}
            formatValue={(v) =>
              t("settings.playback.audioDelay.value", { count: v })}
            value={delayPreview}
            presets={[{ value: 0, ariaLabel: t("common.reset") }]}
            oninput={(v) => (delayPreview = v)}
            onchange={(v) => playbackPrefs.setAudioDelayMs(v)}
          />
          <span class="settings-slider-value" style="min-width: 64px"
            >{t("settings.playback.audioDelay.value", {
              count: delayPreview,
            })}</span
          >
        </div>
      {/snippet}
    </SettingsRow>
  </SettingsGroup>

  <SettingsGroup label={t("settings.playback.group.audio")} icon="volume">
    <SettingsRow
      label={t("settings.playback.outputDevice.label")}
      hint={outputDeviceHint()}
    >
      {#snippet control()}
        <div class="settings-control-inline settings-control-stack">
          {#if audioOutput.supported}
            <OutputDeviceSelect
              options={outputOptions}
              value={audioOutput.selectedDeviceId}
              ariaLabel={t("settings.playback.outputDevice.aria")}
              onSelect={(deviceId) => audioOutput.setDevice(deviceId)}
            />
            {#if audioOutput.restricted}
              <button
                class="settings-action-btn"
                disabled={audioOutput.loading}
                onclick={() => void audioOutput.loadAllDevices()}
              >
                {audioOutput.loading
                  ? t("settings.playback.outputDevice.loading")
                  : t("settings.playback.outputDevice.loadAll")}
              </button>
            {/if}
          {:else}
            <span class="settings-hint"
              >{t("settings.playback.outputDevice.unsupported")}</span
            >
          {/if}
        </div>
      {/snippet}
    </SettingsRow>

    <SettingsRow
      label={t("settings.playback.replayGain.label")}
      hint={replayGainHint()}
    >
      {#snippet control()}
        <div class="pill-group pill-group-3">
          <button
            class="pill-btn"
            class:active={playbackPrefs.replayGainMode === "off"}
            onclick={() => playbackPrefs.setReplayGainMode("off")}
            >{t("settings.playback.replayGain.off")}</button
          >
          <button
            class="pill-btn"
            class:active={playbackPrefs.replayGainMode === "tags"}
            onclick={() => playbackPrefs.setReplayGainMode("tags")}
            >{t("settings.playback.replayGain.tags")}</button
          >
          <button
            class="pill-btn"
            class:active={playbackPrefs.replayGainMode === "normalize"}
            onclick={() => playbackPrefs.setReplayGainMode("normalize")}
            >{t("settings.playback.replayGain.normalize")}</button
          >
        </div>
      {/snippet}
    </SettingsRow>

    <SettingsRow
      label={t("settings.playback.volumeBoost.label")}
      hint={t("settings.playback.volumeBoost.hint")}
    >
      {#snippet control()}
        <label class="toggle-row">
          <input
            type="checkbox"
            checked={playbackPrefs.volumeBoost}
            onchange={(e) =>
              playbackPrefs.setVolumeBoost(e.currentTarget.checked)}
          />
          <span class="toggle-track" class:on={playbackPrefs.volumeBoost}
            ><span class="toggle-thumb"></span></span
          >
        </label>
      {/snippet}
    </SettingsRow>

    <SettingsRow
      label={t("settings.playback.defaultVolume.label")}
      hint={t("settings.playback.defaultVolume.hint")}
    >
      {#snippet control()}
        <div class="settings-slider-control">
          <RangeSlider
            min={0}
            max={1}
            step={0.05}
            ariaLabel={t("settings.playback.defaultVolume.aria")}
            ariaValueText={formatVolume(volumePreview)}
            formatValue={formatVolume}
            value={volumePreview}
            presets={[{ value: 0.5, ariaLabel: t("common.reset") }]}
            oninput={(v) => (volumePreview = v)}
            onchange={(v) => playbackPrefs.setDefaultVolume(v)}
          />
          <span class="settings-slider-value"
            >{formatVolume(volumePreview)}</span
          >
        </div>
      {/snippet}
    </SettingsRow>

    <SettingsRow
      label={t("settings.playback.audioLanguage.label")}
      hint={t("settings.playback.audioLanguage.hint")}
    >
      {#snippet control()}
        <SettingsSelect
          options={languageOptions}
          value={playbackPrefs.preferredAudioLanguage}
          ariaLabel={t("settings.playback.audioLanguage.aria")}
          onchange={playbackPrefs.setPreferredAudioLanguage}
        />
      {/snippet}
    </SettingsRow>

    <SettingsRow
      label={t("settings.playback.subtitleLanguage.label")}
      hint={t("settings.playback.subtitleLanguage.hint")}
    >
      {#snippet control()}
        <SettingsSelect
          options={languageOptions}
          value={playbackPrefs.preferredSubtitleLanguage}
          ariaLabel={t("settings.playback.subtitleLanguage.aria")}
          onchange={playbackPrefs.setPreferredSubtitleLanguage}
        />
      {/snippet}
    </SettingsRow>

    <SettingsRow
      label={t("settings.playback.backgroundAudio.label")}
      hint={t("settings.playback.backgroundAudio.hint")}
    >
      {#snippet control()}
        <label class="toggle-row">
          <input
            type="checkbox"
            checked={playbackPrefs.keepAudio}
            onchange={(e) =>
              playbackPrefs.setKeepAudio(e.currentTarget.checked)}
          />
          <span class="toggle-track" class:on={playbackPrefs.keepAudio}
            ><span class="toggle-thumb"></span></span
          >
        </label>
      {/snippet}
    </SettingsRow>
  </SettingsGroup>
</div>
