<script lang="ts">
  import { fly } from "svelte/transition";
  import CdColorPicker from "$lib/features/media/CdColorPicker.svelte";
  import AudioRetroLayout from "$lib/features/media/AudioRetroLayout.svelte";
  import AudioModernLayout from "$lib/features/media/AudioModernLayout.svelte";
  import AudioOutputMenu from "$lib/features/media/AudioOutputMenu.svelte";
  import { CD_COLORS, type LoopMode } from "$lib/shared/constants";
  import type { VideoMarker, ClipBoundary } from "$lib/shared/types";
  import { saveAudioLayoutMode, saveCdColor } from "$lib/services/storage";
  import { saveCdColor as dbSaveCdColor } from "$lib/services/database";
  import { playbackPrefs } from "$lib/features/media/playbackPrefs.svelte";
  import { audioTags } from "$lib/features/media/audioTags.svelte";
  import { locale } from "$lib/features/i18n/locale.svelte";

  const t = locale.t;

  let {
    fileSrc,
    filePath,
    fileName,
    isRemote,
    cdColor = $bindable(),
    cdColorIndex = $bindable(),
    showCdColorPicker = $bindable(),
    coverArtSrc,
    audioEl = $bindable(),
    onAudioLoad,
    onAudioError,
    onAudioEnded,
    playing = $bindable(),
    loopMode,
    setLoopMode,
    muted,
    volume,
    setVolume,
    toggleMute,
    togglePlay,
    handlePrevClick,
    handleNextClick,
    toggleTimer,
    currentTimeDisplay,
    durationDisplay,
    timerTooltip,
    progress,
    rawCurrentSecs,
    rawDurationSecs,
    isScrubbing,
    startDiscScrubbing,
    discScrubHandlers,
    startScrubbing,
    clips,
    timestamps,
    chapters = [],
    loopStart,
    loopEnd,
    resumePoint,
    tsEditMenuVisible,
    tsMenuOpen,
    loopMenuOpen,
    onTsMenuChange,
    onLoopMenuChange,
    addTimestamp,
    addTimestampAndEdit,
    addLoopStart,
    addLoopEnd,
    getDropOffset,
    addClipBoundary,
    addCutBoundary,
    canCut,
    fileList,
    currentIndex = $bindable(),
    setMediaState,
    navigate,
    slideshowActive,
    volumeSegments,
    playbackUI,
    pickAudioFile,
    volumeTrackEl = $bindable(),
    speedTrackEl = $bindable(),
    toggleVolumeSliderMode,
    toggleSpeedSliderMode,
    audioLayoutMode = $bindable(),
    cassetteFilenameOverflow = $bindable(),
    cassetteInfoRowEl = $bindable(),
    audioMarkerProps,
  }: {
    fileSrc: string;
    filePath: string;
    fileName: string;
    isRemote: boolean;
    cdColor: string;
    cdColorIndex: number;
    showCdColorPicker: boolean;
    coverArtSrc: string;
    audioEl: HTMLAudioElement | null;
    onAudioLoad: () => void;
    onAudioError: () => void;
    onAudioEnded: () => void;
    playing: boolean;
    loopMode: LoopMode;
    setLoopMode: (mode: LoopMode) => void;
    muted: boolean;
    volume: number;
    setVolume: (v: number) => void;
    toggleMute: () => void;
    togglePlay: () => void;
    handlePrevClick: () => void;
    handleNextClick: () => void;
    toggleTimer: () => void;
    currentTimeDisplay: () => string;
    durationDisplay: string;
    timerTooltip: string;
    progress: number;
    rawCurrentSecs: number;
    rawDurationSecs: number;
    isScrubbing: boolean;
    startDiscScrubbing: (e: MouseEvent | TouchEvent) => void;
    discScrubHandlers: {
      onScrubMove: (e: MouseEvent | TouchEvent, newProgress: number) => void;
      onScrubEnd: () => void;
    };
    startScrubbing: (e: MouseEvent) => void;
    clips: {
      clipBoundaries: ClipBoundary[];
      cutStart: number | null;
      cutEnd: number | null;
    };
    timestamps: VideoMarker[];
    chapters?: import("$lib/shared/types").MediaChapter[];
    loopStart: number | null;
    loopEnd: number | null;
    resumePoint: number | null;
    tsEditMenuVisible: boolean;
    tsMenuOpen: boolean;
    loopMenuOpen: boolean;
    onTsMenuChange: (v: boolean) => void;
    onLoopMenuChange: (v: boolean) => void;
    addTimestamp: (offsetSeconds?: number) => void;
    addTimestampAndEdit: () => void;
    addLoopStart: (offsetSeconds?: number) => void;
    addLoopEnd: (offsetSeconds?: number) => void;
    getDropOffset: (clientX: number, clientY: number) => number | null;
    addClipBoundary: (kind: "start" | "end", offsetSeconds?: number) => void;
    addCutBoundary: (kind: "start" | "end", offsetSeconds?: number) => void;
    canCut: boolean;
    fileList: string[];
    currentIndex: number;
    setMediaState: (state: {
      currentIndex: number;
      filePath: string;
      fileSrc: string;
      fileName: string;
    }) => void;
    navigate: (delta: number) => void;
    slideshowActive: boolean;
    volumeSegments: number;
    playbackUI: {
      showVolumeOverlay: () => void;
      handleVolumeAreaLeave: () => void;
      handleVolumeScroll: (e: WheelEvent) => void;
      startVolumeDrag: (e: MouseEvent, isVertical?: boolean) => void;
      handleVolumeDiamondHover: (e: MouseEvent, isVertical?: boolean) => void;
      volumeSliderMode: boolean;
      volumeHovered: boolean;
      volumeDragging: boolean;
      volumeSliderValue: number;
      startVolumeSliderDrag: (
        e: PointerEvent,
        el: HTMLDivElement,
        isVertical?: boolean,
      ) => void;
      handleVolumeSliderChange: (v: number) => void;
      showVolumeSliderTooltip: (
        el: HTMLDivElement | null,
        isVertical?: boolean,
      ) => void;
      hideVolumeSliderTooltip: () => void;
      showSpeedOverlay: () => void;
      handleSpeedAreaLeave: () => void;
      handleSpeedScroll: (e: WheelEvent) => void;
      startSpeedDrag: (e: MouseEvent, isVertical?: boolean) => void;
      handleSpeedDiamondHover: (e: MouseEvent, isVertical?: boolean) => void;
      playbackSpeed: number;
      speedSliderMode: boolean;
      speedHovered: boolean;
      speedDragging: boolean;
      speedSliderValue: number;
      setPlaybackSpeed: (v: number) => void;
      startSpeedSliderDrag: (
        e: PointerEvent,
        el: HTMLDivElement,
        isVertical?: boolean,
      ) => void;
      showSpeedSliderTooltip: (
        el: HTMLDivElement | null,
        isVertical?: boolean,
      ) => void;
      hideSpeedSliderTooltip: () => void;
    };
    pickAudioFile: () => void;
    volumeTrackEl: HTMLDivElement | null;
    speedTrackEl: HTMLDivElement | null;
    toggleVolumeSliderMode: () => void;
    toggleSpeedSliderMode: () => void;
    audioLayoutMode: "retro" | "modern";
    cassetteFilenameOverflow: boolean;
    cassetteInfoRowEl: HTMLElement | null;
    audioMarkerProps: Record<string, unknown>;
  } = $props();
</script>

<div class="audio-wrapper" role="presentation">
  <div class="audio-customize-card">
    <button
      class="audio-customize-btn tooltip-ctrl"
      data-tooltip={audioLayoutMode === "retro"
        ? t("media.audio.swap.toCassette")
        : t("media.audio.swap.toVinyl")}
      onclick={() => {
        audioLayoutMode = audioLayoutMode === "retro" ? "modern" : "retro";
        saveAudioLayoutMode(audioLayoutMode);
      }}
      aria-label={audioLayoutMode === "retro"
        ? t("media.audio.swap.toCassetteAria")
        : t("media.audio.swap.toVinylAria")}
    >
      <svg
        width="15"
        height="15"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="2"
        stroke-linecap="round"
        stroke-linejoin="round"
      >
        <rect x="8" y="8" width="14" height="14" rx="2" />
        <rect
          x="2"
          y="2"
          width="14"
          height="14"
          rx="2"
          fill="var(--bg-elevated)"
          stroke="currentColor"
        />
      </svg>
    </button>
  </div>
  <AudioOutputMenu buttonClass="audio-customize-btn" />
  <audio
    bind:this={audioEl}
    src={fileSrc}
    crossorigin={isRemote ? undefined : "anonymous"}
    preload="metadata"
    autoplay={playbackPrefs.autoplay || isRemote}
    onloadedmetadata={onAudioLoad}
    onerror={onAudioError}
    onended={onAudioEnded}
  ></audio>
  <div class="audio-swap-container">
    {#key audioLayoutMode}
      <div
        class="audio-layout-swap"
        in:fly={{
          x: audioLayoutMode === "retro" ? 100 : -100,
          duration: 260,
          delay: 40,
        }}
        out:fly={{
          x: audioLayoutMode === "retro" ? -100 : 100,
          duration: 180,
        }}
      >
        {#if audioLayoutMode === "retro"}
          <AudioRetroLayout
            {fileName}
            {filePath}
            {isRemote}
            {cdColor}
            {coverArtSrc}
            tags={audioTags.current}
            {playing}
            {muted}
            {volume}
            {setVolume}
            {toggleMute}
            {togglePlay}
            {handlePrevClick}
            {handleNextClick}
            {toggleTimer}
            {currentTimeDisplay}
            {durationDisplay}
            {timerTooltip}
            {progress}
            {rawCurrentSecs}
            {rawDurationSecs}
            {isScrubbing}
            {startDiscScrubbing}
            {discScrubHandlers}
            {startScrubbing}
            {clips}
            {timestamps}
            {chapters}
            {loopStart}
            {loopEnd}
            {resumePoint}
            {tsEditMenuVisible}
            {tsMenuOpen}
            {loopMenuOpen}
            {onTsMenuChange}
            {onLoopMenuChange}
            {addTimestamp}
            {addTimestampAndEdit}
            {addLoopStart}
            {addLoopEnd}
            {getDropOffset}
            {addClipBoundary}
            {addCutBoundary}
            {canCut}
            {volumeSegments}
            {playbackUI}
            {pickAudioFile}
            bind:volumeTrackEl
            bind:speedTrackEl
            {toggleVolumeSliderMode}
            {toggleSpeedSliderMode}
            {loopMode}
            {setLoopMode}
            audioEl={() => audioEl}
            onCenterClick={() => (showCdColorPicker = !showCdColorPicker)}
            {audioMarkerProps}
          />
        {:else}
          <AudioModernLayout
            {fileName}
            {filePath}
            {isRemote}
            {cdColor}
            {coverArtSrc}
            tags={audioTags.current}
            {playing}
            {muted}
            {volume}
            {setVolume}
            {toggleMute}
            {togglePlay}
            {handlePrevClick}
            {handleNextClick}
            {toggleTimer}
            {currentTimeDisplay}
            {durationDisplay}
            {timerTooltip}
            {progress}
            {rawCurrentSecs}
            {rawDurationSecs}
            {isScrubbing}
            {startScrubbing}
            {clips}
            {timestamps}
            {chapters}
            {loopStart}
            {loopEnd}
            {resumePoint}
            {tsEditMenuVisible}
            {tsMenuOpen}
            {loopMenuOpen}
            {onTsMenuChange}
            {onLoopMenuChange}
            {addTimestamp}
            {addTimestampAndEdit}
            {addLoopStart}
            {addLoopEnd}
            {getDropOffset}
            {addClipBoundary}
            {addCutBoundary}
            {canCut}
            {volumeSegments}
            {playbackUI}
            {pickAudioFile}
            bind:volumeTrackEl
            bind:speedTrackEl
            {toggleVolumeSliderMode}
            {toggleSpeedSliderMode}
            {loopMode}
            {setLoopMode}
            audioEl={() => audioEl}
            bind:cassetteFilenameOverflow
            bind:cassetteInfoRowEl
            {audioMarkerProps}
          />
        {/if}
      </div>
    {/key}
  </div>
  <CdColorPicker
    visible={showCdColorPicker}
    onClose={() => (showCdColorPicker = false)}
    activeIndex={cdColorIndex}
    onPick={(idx) => {
      cdColorIndex = idx;
      cdColor = CD_COLORS[idx];
      if (filePath) {
        saveCdColor(filePath, idx);
        dbSaveCdColor(filePath, idx);
      }
      showCdColorPicker = false;
    }}
  />
</div>
