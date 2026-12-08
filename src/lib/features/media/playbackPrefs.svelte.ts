import { RESUME_MIN_SECONDS } from "$lib/shared/constants";
import {
  loadAudioDelayMs,
  loadAutoplay,
  loadDefaultSpeed,
  loadDefaultVolume,
  loadHdrLimit,
  loadKeepAudio,
  loadPreferredAudioLanguage,
  loadPreferredSubtitleLanguage,
  loadRelativeSeek,
  loadRelativeSeekStep,
  loadReplayGainMode,
  loadResumeMode,
  loadResumeThreshold,
  loadSeekStep,
  loadVolumeBoost,
  saveAudioDelayMs,
  saveAutoplay,
  saveDefaultSpeed,
  saveDefaultVolume,
  saveHdrLimit,
  saveKeepAudio,
  savePreferredAudioLanguage,
  savePreferredSubtitleLanguage,
  saveRelativeSeek,
  saveRelativeSeekStep,
  saveReplayGainMode,
  saveResumeMode,
  saveResumeThreshold,
  saveSeekStep,
  saveVolumeBoost,
  type HdrLimit,
  type ReplayGainMode,
  type ResumeMode,
} from "$lib/services/storage";

export type { HdrLimit, ReplayGainMode, ResumeMode };

const SPEED_MIN = 0.1;
const SPEED_MAX = 3;

function clampSpeed(value: number): number {
  return Math.min(
    SPEED_MAX,
    Math.max(SPEED_MIN, Math.round(value / 0.05) * 0.05),
  );
}

function clampVolume(value: number): number {
  return Math.min(1, Math.max(0, Math.round(value * 100) / 100));
}

function createPlaybackPrefs() {
  let resumeMode = $state<ResumeMode>(loadResumeMode());
  let resumeThreshold = $state<number>(loadResumeThreshold());
  let autoplay = $state(loadAutoplay());
  let defaultSpeed = $state(clampSpeed(loadDefaultSpeed()));
  let defaultVolume = $state(clampVolume(loadDefaultVolume()));
  let volumeBoost = $state(loadVolumeBoost());
  let seekStep = $state(loadSeekStep());
  let relativeSeek = $state(loadRelativeSeek());
  let relativeSeekStep = $state(loadRelativeSeekStep());
  let keepAudio = $state(loadKeepAudio());
  let replayGainMode = $state<ReplayGainMode>(loadReplayGainMode());
  let audioDelayMs = $state(loadAudioDelayMs());
  let hdrLimit = $state<HdrLimit>(loadHdrLimit());
  let preferredAudioLanguage = $state(loadPreferredAudioLanguage());
  let preferredSubtitleLanguage = $state(loadPreferredSubtitleLanguage());

  function setResumeMode(mode: ResumeMode) {
    resumeMode = mode;
    saveResumeMode(mode);
  }

  function setResumeThreshold(seconds: number) {
    const clamped = Math.min(900, Math.max(RESUME_MIN_SECONDS, seconds));
    resumeThreshold = clamped;
    saveResumeThreshold(clamped);
  }

  function setAutoplay(enabled: boolean) {
    autoplay = enabled;
    saveAutoplay(enabled);
  }

  function setDefaultSpeed(speed: number) {
    defaultSpeed = clampSpeed(speed);
    saveDefaultSpeed(defaultSpeed);
  }

  function setDefaultVolume(value: number) {
    defaultVolume = clampVolume(value);
    saveDefaultVolume(defaultVolume);
  }

  function setVolumeBoost(enabled: boolean) {
    volumeBoost = enabled;
    saveVolumeBoost(enabled);
  }

  function setSeekStep(seconds: number) {
    seekStep = seconds;
    saveSeekStep(seconds);
  }

  function setRelativeSeek(enabled: boolean) {
    relativeSeek = enabled;
    saveRelativeSeek(enabled);
  }

  function setRelativeSeekStep(percent: number) {
    relativeSeekStep = Math.min(100, Math.max(1, Math.round(percent)));
    saveRelativeSeekStep(relativeSeekStep);
  }

  function setKeepAudio(enabled: boolean) {
    keepAudio = enabled;
    saveKeepAudio(enabled);
  }

  function setReplayGainMode(mode: ReplayGainMode) {
    replayGainMode = mode;
    saveReplayGainMode(mode);
  }

  function seekDistance(duration: number): number {
    if (relativeSeek && Number.isFinite(duration) && duration > 0) {
      return (duration * relativeSeekStep) / 100;
    }
    return seekStep;
  }

  function setAudioDelayMs(ms: number) {
    audioDelayMs = Math.min(2000, Math.max(0, Math.round(ms / 5) * 5));
    saveAudioDelayMs(audioDelayMs);
  }

  function setHdrLimit(limit: HdrLimit) {
    hdrLimit = limit;
    saveHdrLimit(limit);
  }

  function setPreferredAudioLanguage(code: string) {
    preferredAudioLanguage = code;
    savePreferredAudioLanguage(code);
  }

  function setPreferredSubtitleLanguage(code: string) {
    preferredSubtitleLanguage = code;
    savePreferredSubtitleLanguage(code);
  }

  return {
    get resumeMode() {
      return resumeMode;
    },
    get resumeThreshold() {
      return resumeThreshold;
    },
    get autoplay() {
      return autoplay;
    },
    get defaultSpeed() {
      return defaultSpeed;
    },
    get defaultVolume() {
      return defaultVolume;
    },
    get volumeBoost() {
      return volumeBoost;
    },
    get seekStep() {
      return seekStep;
    },
    get relativeSeek() {
      return relativeSeek;
    },
    get relativeSeekStep() {
      return relativeSeekStep;
    },
    get keepAudio() {
      return keepAudio;
    },
    get replayGainMode() {
      return replayGainMode;
    },
    get audioDelayMs() {
      return audioDelayMs;
    },
    get hdrLimit() {
      return hdrLimit;
    },
    get preferredAudioLanguage() {
      return preferredAudioLanguage;
    },
    get preferredSubtitleLanguage() {
      return preferredSubtitleLanguage;
    },
    setResumeMode,
    setResumeThreshold,
    setAutoplay,
    setDefaultSpeed,
    setDefaultVolume,
    setVolumeBoost,
    setSeekStep,
    setRelativeSeek,
    setRelativeSeekStep,
    setKeepAudio,
    setReplayGainMode,
    setAudioDelayMs,
    setHdrLimit,
    setPreferredAudioLanguage,
    setPreferredSubtitleLanguage,
    seekDistance,
  };
}

export const playbackPrefs = createPlaybackPrefs();
