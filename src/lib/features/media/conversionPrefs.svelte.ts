import {
  loadProcessCoverArtMode,
  loadProcessDeleteOriginal,
  loadProcessGpuEncoding,
  loadProcessKeepOriginalDate,
  loadProcessOpenOutputFolder,
  loadProcessOutputDir,
  loadProcessOverwrite,
  loadProcessPreserveMetadata,
  loadProcessQuality,
  loadProcessScrubMetadata,
  saveProcessCoverArtMode,
  saveProcessDeleteOriginal,
  saveProcessGpuEncoding,
  saveProcessKeepOriginalDate,
  saveProcessOpenOutputFolder,
  saveProcessOutputDir,
  saveProcessOverwrite,
  saveProcessPreserveMetadata,
  saveProcessQuality,
  saveProcessScrubMetadata,
  type CoverArtMode,
  type ProcessQuality,
} from "$lib/services/storage";

function createConversionPrefs() {
  let quality = $state<ProcessQuality>(loadProcessQuality());
  let deleteOriginal = $state(loadProcessDeleteOriginal());
  let overwriteExisting = $state(loadProcessOverwrite());
  let gpuEncoding = $state(loadProcessGpuEncoding());
  let preserveMetadata = $state(loadProcessPreserveMetadata());
  let scrubMetadata = $state(loadProcessScrubMetadata());
  let coverArtMode = $state<CoverArtMode>(loadProcessCoverArtMode());
  let outputDir = $state(loadProcessOutputDir());
  let openOutputFolder = $state(loadProcessOpenOutputFolder());
  let keepOriginalDate = $state(loadProcessKeepOriginalDate());

  function setQuality(value: ProcessQuality) {
    quality = value;
    saveProcessQuality(value);
  }

  function setDeleteOriginal(enabled: boolean) {
    deleteOriginal = enabled;
    saveProcessDeleteOriginal(enabled);
  }

  function setOverwriteExisting(enabled: boolean) {
    overwriteExisting = enabled;
    saveProcessOverwrite(enabled);
  }

  function setGpuEncoding(enabled: boolean) {
    gpuEncoding = enabled;
    saveProcessGpuEncoding(enabled);
  }

  function setPreserveMetadata(enabled: boolean) {
    preserveMetadata = enabled;
    saveProcessPreserveMetadata(enabled);
  }

  function setScrubMetadata(enabled: boolean) {
    scrubMetadata = enabled;
    saveProcessScrubMetadata(enabled);
  }

  function setCoverArtMode(mode: CoverArtMode) {
    coverArtMode = mode;
    saveProcessCoverArtMode(mode);
  }

  function setOutputDir(dir: string) {
    outputDir = dir;
    saveProcessOutputDir(dir);
  }

  function setOpenOutputFolder(enabled: boolean) {
    openOutputFolder = enabled;
    saveProcessOpenOutputFolder(enabled);
  }

  function setKeepOriginalDate(enabled: boolean) {
    keepOriginalDate = enabled;
    saveProcessKeepOriginalDate(enabled);
  }

  return {
    get quality() {
      return quality;
    },
    get deleteOriginal() {
      return deleteOriginal;
    },
    get overwriteExisting() {
      return overwriteExisting;
    },
    get gpuEncoding() {
      return gpuEncoding;
    },
    get preserveMetadata() {
      return preserveMetadata;
    },
    get scrubMetadata() {
      return scrubMetadata;
    },
    get coverArtMode() {
      return coverArtMode;
    },
    get outputDir() {
      return outputDir;
    },
    get openOutputFolder() {
      return openOutputFolder;
    },
    get keepOriginalDate() {
      return keepOriginalDate;
    },
    setQuality,
    setDeleteOriginal,
    setOverwriteExisting,
    setGpuEncoding,
    setPreserveMetadata,
    setScrubMetadata,
    setCoverArtMode,
    setOutputDir,
    setOpenOutputFolder,
    setKeepOriginalDate,
  };
}

export const conversionPrefs = createConversionPrefs();
