import { Channel, invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type {
  MediaProperties,
  ClipJobResult,
  CutResult,
  BatchStatItem,
  MediaTrackCatalog,
  AudioLoudnessInfo,
  SubtitleDocument,
  ComicInfo,
  ComicOcrPage,
} from "$lib/shared/types";
import { getFileExt } from "$lib/services/files";
export { allowMediaPath, allowMediaPathSafe } from "$lib/services/files";
import { arrayBufferToBase64 } from "$lib/shared/base64";
import {
  isBrowserUnsupportedImage,
  needsAudioTranscode,
  needsRemux,
  needsVideoTranscode,
} from "$lib/shared/mediaKind";
import type { EditSnapshot } from "$lib/features/editing/editing.svelte";
import type {
  DrawStroke,
  MarkupStroke,
  PlacedShape,
  PlacedLine,
  PlacedText,
  FreehandStroke,
  HighlightFreehand,
  HighlightStraight,
} from "$lib/features/markup/markup.svelte";

interface LoadedImage {
  img: HTMLImageElement;
  url: string;
}

async function loadImageAsElement(filePath: string): Promise<LoadedImage> {
  const { readFile } = await import("@tauri-apps/plugin-fs");
  const bytes = await readFile(filePath);
  const blob = new Blob([bytes]);
  const url = URL.createObjectURL(blob);

  const img = new Image();
  img.src = url;
  await new Promise<void>((resolve, reject) => {
    img.onload = () => resolve();
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("Failed to load image"));
    };
  });
  return { img, url };
}

const CANVAS_OUTPUT_MIME: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
};

function canvasMimeForPath(outputPath: string): string {
  const ext = getFileExt(outputPath);
  if (!ext) return "image/png";
  const mimeType = CANVAS_OUTPUT_MIME[ext];
  if (!mimeType) {
    throw new Error(
      `Edits can only be saved as PNG, JPG or WebP, not .${ext}. Export to a supported format instead.`,
    );
  }
  return mimeType;
}

async function saveCanvasToFile(
  canvas: HTMLCanvasElement,
  outputPath: string,
  quality?: number,
): Promise<void> {
  const mimeType = canvasMimeForPath(outputPath);
  const normalizedQuality =
    quality === undefined ? 0.92 : Math.min(1, Math.max(0, quality));
  const encodedQuality =
    mimeType === "image/png"
      ? undefined
      : mimeType === "image/jpeg"
        ? Math.min(0.95, normalizedQuality)
        : normalizedQuality;

  let encodedCanvas = canvas;
  if (mimeType === "image/jpeg") {
    // JPEG has no alpha channel; flatten transparency onto white.
    const flattened = document.createElement("canvas");
    flattened.width = canvas.width;
    flattened.height = canvas.height;
    const ctx = flattened.getContext("2d");
    if (ctx) {
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, flattened.width, flattened.height);
      ctx.drawImage(canvas, 0, 0);
      encodedCanvas = flattened;
    }
  }

  const outBlob = await new Promise<Blob>((resolve, reject) => {
    encodedCanvas.toBlob(
      (b) => {
        if (b) resolve(b);
        else reject(new Error("Canvas toBlob returned null"));
      },
      mimeType,
      encodedQuality,
    );
  });
  const arrayBuffer = await outBlob.arrayBuffer();
  await invokeWriteFileAtomic(outputPath, arrayBufferToBase64(arrayBuffer));
}

export async function writeBlobToFileAtomic(
  path: string,
  blob: Blob,
): Promise<void> {
  const buffer = await blob.arrayBuffer();
  await invokeWriteFileAtomic(path, arrayBufferToBase64(buffer));
}

export async function writeFrameBlobToTemp(blob: Blob): Promise<string> {
  const buffer = await blob.arrayBuffer();
  return invokeWriteTempFile(arrayBufferToBase64(buffer), "png");
}

export async function invokeWriteFileAtomic(
  path: string,
  dataBase64: string,
): Promise<void> {
  return invoke("write_file_atomic", { path, dataBase64 });
}

export async function invokeWritePdfAtomic(
  path: string,
  dataBase64: string,
): Promise<void> {
  return invoke("write_pdf_atomic", { path, dataBase64 });
}

export interface RedactPdfPageImage {
  pageNum: number;
  dataBase64: string;
  width: number;
  height: number;
  widthPt: number;
  heightPt: number;
}

export async function invokeRedactPdf(request: {
  filePath: string;
  clearMetadata: boolean;
  pages: RedactPdfPageImage[];
}): Promise<void> {
  return invoke("redact_pdf", { request });
}

export async function invokeWriteTempFile(
  dataBase64: string,
  ext: string,
): Promise<string> {
  return invoke("write_temp_file", { dataBase64, ext });
}

// ── File operations ──

export async function invokeBatchStat(
  paths: string[],
): Promise<BatchStatItem[]> {
  return invoke("batch_stat", { paths });
}

// ── Thumbnails ──

export type ThumbStreamItem = {
  path: string;
  thumb: string;
};

export async function invokeGetThumbnails(
  paths: string[],
  size?: number,
): Promise<Record<string, string>> {
  return invoke("get_thumbnails", { paths, size: size ?? null });
}

export async function invokeStreamThumbnails(
  paths: string[],
  size: number | undefined,
  onItem: (item: ThumbStreamItem) => void,
): Promise<void> {
  const onEvent = new Channel<ThumbStreamItem>();
  onEvent.onmessage = onItem;
  return invoke("stream_thumbnails", { paths, size: size ?? null, onEvent });
}

export async function invokeStoreThumbnail(
  path: string,
  size: number,
  dataUrl: string,
): Promise<void> {
  return invoke("store_thumbnail", { path, size, dataUrl });
}

/** Remove every cached thumbnail for a source path. */
export async function invokeRemoveThumbnail(path: string): Promise<number> {
  return invoke("remove_thumbnail", { path });
}

export async function invokeGetVideoPreview(
  path: string,
  bucket: number,
  timeSecs: number,
  width?: number,
  fast?: boolean,
): Promise<string> {
  return invoke("get_video_preview", {
    path,
    bucket,
    timeSecs,
    width: width ?? null,
    fast: fast ?? null,
  });
}

// ── Media properties ──

export async function invokeGetMediaProperties(
  path: string,
): Promise<MediaProperties> {
  return invoke("get_media_properties", { path });
}

export async function invokeGetMediaTracks(
  path: string,
): Promise<MediaTrackCatalog> {
  return invoke("get_media_tracks", { path });
}

export async function invokeGetAudioTags(
  path: string,
): Promise<import("$lib/shared/types").AudioTags> {
  return invoke("get_audio_tags", { path });
}

export async function invokeGetMediaChapters(
  path: string,
): Promise<import("$lib/shared/types").MediaChapter[]> {
  return invoke("get_media_chapters", { path });
}

export async function invokeGetAudioLoudness(
  path: string,
  allowScan: boolean,
): Promise<AudioLoudnessInfo | null> {
  return invoke("get_audio_loudness", { path, allowScan });
}

export async function invokePrepareAudioTrack(
  path: string,
  streamIndex: number,
): Promise<string> {
  return invoke("prepare_audio_track", { path, streamIndex });
}

export async function invokeReleaseAudioTrack(path: string): Promise<void> {
  return invoke("release_audio_track", { path });
}

export async function invokePrepareSubtitleTrack(
  path: string,
  streamIndex: number,
): Promise<SubtitleDocument> {
  return invoke("prepare_subtitle_track", { path, streamIndex });
}

export async function invokePrepareExternalSubtitle(
  path: string,
): Promise<SubtitleDocument> {
  return invoke("prepare_external_subtitle", { path });
}

export async function invokeReleaseBitmapSubtitle(
  paths: string[],
): Promise<void> {
  return invoke("release_bitmap_subtitle", { paths });
}

// ── FFmpeg ──

export async function invokeProcessVideoClips(
  path: string,
  outputDir: string,
  segments: { start: number; end: number }[],
  mode: "separate" | "merge",
  deleteOriginal: boolean,
): Promise<ClipJobResult> {
  return invoke("process_video_clips", {
    path,
    outputDir,
    segments,
    mode,
    deleteOriginal,
  });
}

export async function invokeCutMedia(
  path: string,
  start: number,
  end: number,
  replaceOriginal: boolean,
): Promise<CutResult> {
  return invoke("cut_media", { path, start, end, replaceOriginal });
}

export async function invokeDeleteFile(path: string): Promise<void> {
  return invoke("delete_file", { path });
}

export async function invokeTrashFile(path: string): Promise<void> {
  return invoke("trash_file", { path });
}

export async function invokeShowInExplorer(path: string): Promise<void> {
  return invoke("show_in_explorer", { path });
}

export async function invokeOpenDirectory(path: string): Promise<void> {
  return invoke("open_directory", { path });
}

export async function invokeRenameFile(
  oldPath: string,
  newPath: string,
): Promise<void> {
  return invoke("rename_file", { oldPath, newPath });
}

export async function invokeCopyFile(
  source: string,
  destination: string,
): Promise<void> {
  return invoke("copy_file", { source, destination });
}

export async function invokeCopyFileUnique(
  source: string,
  outputDir: string,
): Promise<string> {
  return invoke("copy_file_unique", { source, outputDir });
}

export async function invokeMoveFileUnique(
  source: string,
  outputDir: string,
): Promise<string> {
  return invoke("move_file_unique", { source, outputDir });
}

// ── Clipboard ──

export async function invokeCopyImageToClipboard(path: string): Promise<void> {
  return invoke("copy_image_to_clipboard", { path });
}

export async function invokeCopyFileToClipboard(path: string): Promise<void> {
  return invoke("copy_file_to_clipboard", { path });
}

export async function invokeCleanupTempFolder(): Promise<void> {
  return invoke("cleanup_temp_folder");
}

export async function invokeFixMedia(
  path: string,
  mode: "copy" | "replace",
): Promise<{ success: boolean; output_path: string; error: string }> {
  return invoke("fix_media", { path, mode });
}

export async function invokeGetClipboardFilePath(): Promise<string | null> {
  return invoke("get_clipboard_file_path");
}

export async function invokeGetClipboardImagePath(): Promise<string | null> {
  return invoke("get_clipboard_image_path");
}

export async function invokeGetClipboardText(): Promise<string | null> {
  return invoke("get_clipboard_text");
}

// ── Conversion ──

export interface ConversionOptions {
  preserveMetadata?: boolean;
  scrubMetadata?: boolean;
  overwrite?: boolean;
  gpuEncoding?: boolean;
  coverArtMode?: string;
  preset?: string;
  subtitlePath?: string;
}

export interface FfmpegInfo {
  ffmpegPath: string;
  ffmpegVersion: string;
  ffprobePath: string;
  ffprobeVersion: string;
  hardwareEncoders: string[];
}

export async function invokeConvertMedia(
  path: string,
  outputDir: string,
  format: string,
  preset: string,
  customOutput?: string,
  options: ConversionOptions = {},
): Promise<string> {
  return invoke("convert_media", {
    path,
    outputDir,
    format,
    preset,
    customOutput: customOutput ?? null,
    audioBitrate: 192,
    preserveMetadata: options.preserveMetadata ?? true,
    scrubMetadata: options.scrubMetadata ?? false,
    overwrite: options.overwrite ?? false,
    gpuEncoding: options.gpuEncoding ?? false,
    hardwareEncoder: "auto",
    subtitlePath: options.subtitlePath ?? null,
  });
}

export async function invokeConvertAudioToWaveformVideo(
  path: string,
  outputDir: string,
  customOutput?: string,
  options: ConversionOptions = {},
): Promise<string> {
  return invoke("convert_audio_to_waveform_video", {
    path,
    outputDir,
    customOutput: customOutput ?? null,
    audioBitrate: 192,
    overwrite: options.overwrite ?? false,
    coverArtMode: options.coverArtMode ?? "auto",
    preset: options.preset ?? "Balanced",
    scrubMetadata: options.scrubMetadata ?? false,
  });
}

export async function invokeConvertImageToPdf(
  path: string,
  outputDir: string,
  customOutput?: string,
  overwrite = false,
): Promise<string> {
  return invoke("convert_image_to_pdf", {
    path,
    outputDir,
    customOutput: customOutput ?? null,
    overwrite,
  });
}

export async function invokeGetFfmpegInfo(): Promise<FfmpegInfo> {
  return invoke("get_ffmpeg_info");
}

export async function invokeExtractCoverArt(
  path: string,
): Promise<string | null> {
  return invoke("extract_cover_art", { path });
}

export async function invokeSaveCoverArt(
  path: string,
  outputPath: string,
): Promise<void> {
  return invoke("save_cover_art", { path, outputPath });
}

// ── Windows media session ──

export interface MediaSessionUpdate {
  sessionId: number;
  generation: number;
  title: string;
  artist: string;
  album: string;
  mediaType: "audio" | "video";
  playing: boolean;
  position: number;
  duration: number;
  playbackRate: number;
  canNext: boolean;
  canPrevious: boolean;
  thumbnailPath: string | null;
}

export function invokeUpdateMediaSession(
  update: MediaSessionUpdate,
): Promise<void> {
  return invoke("update_media_session", { update });
}

export function invokeClearMediaSession(
  sessionId: number,
  generation: number,
): Promise<void> {
  return invoke("clear_media_session", { sessionId, generation });
}

// ── Editing ──

export async function exportEditedImage(
  filePath: string,
  snapshot: EditSnapshot,
  outputPath: string,
  quality?: number,
) {
  const { img, url } = await loadImageAsElement(filePath);
  const canvas = document.createElement("canvas");
  try {
    const w = img.naturalWidth;
    const h = img.naturalHeight;

    const isQuarterTurn = Math.abs(snapshot.rotation % 180) === 90;
    let b = snapshot.cropBounds;

    // Crop bounds are set relative to the displayed (rotated) image.
    // For quarter-turn rotations, swap the bounds to match natural coordinates.
    if (isQuarterTurn) {
      const normRot = ((snapshot.rotation % 360) + 360) % 360;
      if (normRot === 90) {
        // 90° CW: displayed width = natural height, displayed height = natural width
        b = {
          left: snapshot.cropBounds.top,
          top: snapshot.cropBounds.right,
          right: snapshot.cropBounds.bottom,
          bottom: snapshot.cropBounds.left,
        };
      } else {
        // 270° CW (= -90°): displayed width = natural height, displayed height = natural width
        b = {
          left: snapshot.cropBounds.bottom,
          top: snapshot.cropBounds.left,
          right: snapshot.cropBounds.top,
          bottom: snapshot.cropBounds.right,
        };
      }
    }

    const cropW = Math.round(w * (1 - b.left - b.right));
    const cropH = Math.round(h * (1 - b.top - b.bottom));
    const cropX = Math.round(b.left * w);
    const cropY = Math.round(b.top * h);

    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Could not create canvas context");

    if (isQuarterTurn) {
      canvas.width = Math.max(1, cropH);
      canvas.height = Math.max(1, cropW);
    } else if (snapshot.rotation !== 0) {
      // Arbitrary rotation — expand canvas to fit the full rotated image
      const cos = Math.abs(Math.cos((snapshot.rotation * Math.PI) / 180));
      const sin = Math.abs(Math.sin((snapshot.rotation * Math.PI) / 180));
      canvas.width = Math.max(1, Math.round(cropW * cos + cropH * sin));
      canvas.height = Math.max(1, Math.round(cropW * sin + cropH * cos));
    } else {
      canvas.width = Math.max(1, cropW);
      canvas.height = Math.max(1, cropH);
    }

    // Ensure the expanded canvas is transparent, not black
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    const filterParts: string[] = [];
    if (snapshot.brightness !== 1)
      filterParts.push(`brightness(${snapshot.brightness})`);
    if (snapshot.contrast !== 1)
      filterParts.push(`contrast(${snapshot.contrast})`);
    if (snapshot.saturation !== 1)
      filterParts.push(`saturate(${snapshot.saturation})`);
    if (snapshot.hue !== 0) filterParts.push(`hue-rotate(${snapshot.hue}deg)`);
    if (filterParts.length > 0) {
      ctx.filter = filterParts.join(" ");
    }

    ctx.save();
    ctx.translate(canvas.width / 2, canvas.height / 2);

    if (snapshot.rotation !== 0) {
      ctx.rotate((snapshot.rotation * Math.PI) / 180);
    }

    if (snapshot.flipped || snapshot.flippedVertical) {
      ctx.scale(snapshot.flipped ? -1 : 1, snapshot.flippedVertical ? -1 : 1);
    }

    ctx.drawImage(
      img,
      cropX,
      cropY,
      cropW,
      cropH,
      -cropW / 2,
      -cropH / 2,
      cropW,
      cropH,
    );

    ctx.restore();
  } finally {
    URL.revokeObjectURL(url);
  }

  await saveCanvasToFile(canvas, outputPath, quality);
}

export async function renderMarkupOnImage(
  filePath: string,
  strokes: MarkupStroke[],
  outputPath: string,
  displayWidth: number,
  displayHeight: number,
) {
  const { img, url } = await loadImageAsElement(filePath);
  let w: number;
  let h: number;
  let scale: number;
  const canvas = document.createElement("canvas");
  let ctx: CanvasRenderingContext2D;
  try {
    w = img.naturalWidth;
    h = img.naturalHeight;
    scale =
      displayWidth > 0 && displayHeight > 0
        ? Math.min(w / displayWidth, h / displayHeight)
        : 1;

    canvas.width = w;
    canvas.height = h;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Could not create canvas context");
    ctx = context;

    ctx.drawImage(img, 0, 0, w, h);
  } finally {
    URL.revokeObjectURL(url);
  }

  for (const stroke of strokes) {
    if (stroke.type === "freehand") {
      renderFreehand(ctx, stroke, w, h, scale);
    } else if (stroke.type === "shape") {
      renderShape(ctx, stroke, w, h, scale);
    } else if (stroke.type === "line") {
      renderLine(ctx, stroke, w, h, scale);
    } else if (stroke.type === "highlight") {
      if (stroke.mode === "free") {
        renderHighlightFreehand(ctx, stroke, w, h, scale);
      } else {
        renderHighlightStraightBar(
          ctx,
          stroke.x1,
          stroke.y1,
          stroke.x2,
          stroke.y2,
          w,
          h,
          stroke.color,
          stroke.thickness,
          stroke.opacity,
          scale,
        );
      }
    } else if (stroke.type === "text") {
      renderText(ctx, stroke, w, h, scale);
    }
  }
  ctx.globalAlpha = 1;

  await saveCanvasToFile(canvas, outputPath);
}

export async function renderMarkupOnCanvas(
  sourceCanvas: HTMLCanvasElement,
  strokes: MarkupStroke[],
  outputPath: string,
  displayWidth: number,
  displayHeight: number,
) {
  const w = sourceCanvas.width;
  const h = sourceCanvas.height;
  const scale =
    displayWidth > 0 && displayHeight > 0
      ? Math.min(w / displayWidth, h / displayHeight)
      : 1;

  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Could not create canvas context");

  ctx.drawImage(sourceCanvas, 0, 0, w, h);

  for (const stroke of strokes) {
    if (stroke.type === "freehand") {
      renderFreehand(ctx, stroke, w, h, scale);
    } else if (stroke.type === "shape") {
      renderShape(ctx, stroke, w, h, scale);
    } else if (stroke.type === "line") {
      renderLine(ctx, stroke, w, h, scale);
    } else if (stroke.type === "highlight") {
      if (stroke.mode === "free") {
        renderHighlightFreehand(ctx, stroke, w, h, scale);
      } else {
        renderHighlightStraightBar(
          ctx,
          stroke.x1,
          stroke.y1,
          stroke.x2,
          stroke.y2,
          w,
          h,
          stroke.color,
          stroke.thickness,
          stroke.opacity,
          scale,
        );
      }
    } else if (stroke.type === "text") {
      renderText(ctx, stroke, w, h, scale);
    }
  }
  ctx.globalAlpha = 1;

  await saveCanvasToFile(canvas, outputPath);
}

// PDF annotation apply
export interface ApplyMarkupPageData {
  pageNum: number;
  width: number;
  height: number;
  strokes: MarkupStroke[];
}

export interface ApplyMarkupRequest {
  filePath: string;
  /** Viewer rotation in degrees, on top of each page's own /Rotate. */
  viewRotation: number;
  pages: ApplyMarkupPageData[];
}

export async function invokeApplyMarkupToPdf(
  request: ApplyMarkupRequest,
): Promise<void> {
  return invoke("apply_markup_to_pdf", { request });
}

function arrowSize(thickness: number) {
  return Math.max(10, thickness * 4);
}

function drawArrowhead(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  angle: number,
  size: number,
) {
  const a = Math.PI / 6;
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x - size * Math.cos(angle - a), y - size * Math.sin(angle - a));
  ctx.lineTo(x - size * Math.cos(angle + a), y - size * Math.sin(angle + a));
  ctx.closePath();
  ctx.fill();
}

function renderFreehand(
  ctx: CanvasRenderingContext2D,
  stroke: FreehandStroke,
  w: number,
  h: number,
  scale: number,
) {
  const pts = stroke.points;
  if (pts.length < 1) return;
  const thickness = stroke.thickness * scale;
  ctx.beginPath();
  ctx.globalAlpha = stroke.opacity;
  ctx.strokeStyle = stroke.color;
  ctx.lineWidth = thickness;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  if (pts.length === 1) {
    ctx.arc(pts[0].x * w, pts[0].y * h, thickness / 2, 0, Math.PI * 2);
    ctx.fillStyle = stroke.color;
    ctx.fill();
  } else {
    ctx.moveTo(pts[0].x * w, pts[0].y * h);
    for (let i = 1; i < pts.length; i++) {
      ctx.lineTo(pts[i].x * w, pts[i].y * h);
    }
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
}

function renderHighlightFreehand(
  ctx: CanvasRenderingContext2D,
  stroke: HighlightFreehand,
  w: number,
  h: number,
  scale: number,
) {
  const pts = stroke.points;
  if (pts.length < 1) return;
  const thickness = stroke.thickness * scale;
  ctx.beginPath();
  ctx.globalAlpha = stroke.opacity;
  ctx.strokeStyle = stroke.color;
  ctx.lineWidth = thickness;
  ctx.lineCap = "butt";
  ctx.lineJoin = "miter";

  if (pts.length === 1) {
    ctx.arc(pts[0].x * w, pts[0].y * h, thickness / 2, 0, Math.PI * 2);
    ctx.fillStyle = stroke.color;
    ctx.fill();
  } else {
    ctx.moveTo(pts[0].x * w, pts[0].y * h);
    for (let i = 1; i < pts.length; i++) {
      ctx.lineTo(pts[i].x * w, pts[i].y * h);
    }
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
}

function renderHighlightStraightBar(
  ctx: CanvasRenderingContext2D,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  w: number,
  h: number,
  color: string,
  thickness: number,
  opacity: number,
  scale: number,
) {
  const px1 = x1 * w;
  const py1 = y1 * h;
  const px2 = x2 * w;
  const py2 = y2 * h;
  const angle = Math.atan2(py2 - py1, px2 - px1);
  const halfThick = (thickness * scale) / 2;
  const cos = Math.cos(angle + Math.PI / 2);
  const sin = Math.sin(angle + Math.PI / 2);

  ctx.beginPath();
  ctx.globalAlpha = opacity;
  ctx.fillStyle = color;
  ctx.moveTo(px1 + cos * halfThick, py1 + sin * halfThick);
  ctx.lineTo(px2 + cos * halfThick, py2 + sin * halfThick);
  ctx.lineTo(px2 - cos * halfThick, py2 - sin * halfThick);
  ctx.lineTo(px1 - cos * halfThick, py1 - sin * halfThick);
  ctx.closePath();
  ctx.fill();
  ctx.globalAlpha = 1;
}

function renderShape(
  ctx: CanvasRenderingContext2D,
  s: PlacedShape,
  w: number,
  h: number,
  scale: number,
) {
  const cx = s.cx * w;
  const cy = s.cy * h;
  const halfW = (s.width * w) / 2;
  const halfH = (s.height * h) / 2;

  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(s.rotation);
  ctx.globalAlpha = s.opacity;
  ctx.strokeStyle = s.color;
  ctx.lineWidth = s.thickness * scale;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  if (s.shape === "square") {
    ctx.beginPath();
    ctx.rect(-halfW, -halfH, s.width * w, s.height * h);
    ctx.stroke();
    if (s.fill) {
      ctx.fillStyle = s.color;
      ctx.fill();
    }
  } else if (s.shape === "circle") {
    ctx.beginPath();
    ctx.ellipse(0, 0, halfW, halfH, 0, 0, Math.PI * 2);
    ctx.stroke();
    if (s.fill) {
      ctx.fillStyle = s.color;
      ctx.fill();
    }
  } else if (s.shape === "triangle") {
    ctx.beginPath();
    ctx.moveTo(0, -halfH);
    ctx.lineTo(halfW, halfH);
    ctx.lineTo(-halfW, halfH);
    ctx.closePath();
    ctx.stroke();
    if (s.fill) {
      ctx.fillStyle = s.color;
      ctx.fill();
    }
  }
  ctx.restore();
  ctx.globalAlpha = 1;
}

function renderLine(
  ctx: CanvasRenderingContext2D,
  l: PlacedLine,
  w: number,
  h: number,
  scale: number,
) {
  ctx.beginPath();
  ctx.globalAlpha = l.opacity;
  ctx.strokeStyle = l.color;
  ctx.lineWidth = l.thickness * scale;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.fillStyle = l.color;

  if (!l.isPath) {
    const x1 = l.x1 * w,
      y1 = l.y1 * h;
    const x2 = l.x2 * w,
      y2 = l.y2 * h;
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();

    const aSize = arrowSize(l.thickness * scale);
    const angle = Math.atan2(y2 - y1, x2 - x1);
    if (l.lineType === "arrow" || l.lineType === "bidirectional-arrow") {
      drawArrowhead(ctx, x2, y2, angle, aSize);
    }
    if (l.lineType === "bidirectional-arrow") {
      drawArrowhead(ctx, x1, y1, angle + Math.PI, aSize);
    }
  } else {
    const pts = l.points;
    if (pts.length < 1) return;
    ctx.moveTo(pts[0].x * w, pts[0].y * h);
    for (let i = 1; i < pts.length; i++) {
      ctx.lineTo(pts[i].x * w, pts[i].y * h);
    }
    ctx.stroke();

    if (pts.length >= 2) {
      const aSize = arrowSize(l.thickness * scale);
      const last = pts[pts.length - 1];
      const prev = pts[pts.length - 2];
      const endAngle = Math.atan2(last.y - prev.y, last.x - prev.x);
      if (l.lineType === "arrow" || l.lineType === "bidirectional-arrow") {
        drawArrowhead(ctx, last.x * w, last.y * h, endAngle, aSize);
      }
      if (l.lineType === "bidirectional-arrow") {
        const first = pts[0];
        const second = pts.length > 1 ? pts[1] : pts[0];
        const startAngle = Math.atan2(first.y - second.y, first.x - second.x);
        drawArrowhead(ctx, first.x * w, first.y * h, startAngle, aSize);
      }
    }
  }
  ctx.globalAlpha = 1;
}

function renderText(
  ctx: CanvasRenderingContext2D,
  t: PlacedText,
  w: number,
  h: number,
  scale: number,
) {
  const px = t.x * w;
  const py = t.y * h;
  const fontSize = t.fontSize * scale;
  const fontWeight = t.bold ? "bold" : "normal";
  const fontStyle = t.italic ? "italic" : "normal";
  const fontStr = `${fontStyle} ${fontWeight} ${fontSize}px "${t.fontFamily}"`;
  ctx.font = fontStr;
  ctx.textBaseline = "middle";

  const align = t.align === "justify" ? "left" : t.align;
  ctx.textAlign = align;

  const text = t.text || "";
  const metrics = ctx.measureText(text);
  const textWidth = metrics.width;
  const lineHeight = fontSize * 1.2;
  const pad = 6 * (fontSize / 16);
  const boxExtraWidth = (t.boxExtraWidth || 0) * scale;
  const boxW = textWidth + pad * 2 + boxExtraWidth;
  const boxH = lineHeight + pad;

  const boxLeft = px - boxW / 2;
  const boxTop = py - boxH / 2;

  let drawX: number;
  if (align === "left") drawX = boxLeft + pad;
  else if (align === "right") drawX = boxLeft + boxW - pad;
  else drawX = px;

  const drawY = boxTop + pad;

  ctx.save();
  if (t.rotation !== 0) {
    ctx.translate(px, py);
    ctx.rotate(t.rotation);
    ctx.translate(-px, -py);
  }

  if (t.bgEnabled) {
    ctx.fillStyle = t.bgColor;
    ctx.globalAlpha = 0.85;
    ctx.fillRect(boxLeft, boxTop, boxW, boxH);
    ctx.globalAlpha = 1;
  }

  ctx.fillStyle = t.color;
  ctx.fillText(text, drawX, drawY + lineHeight / 2);

  if (t.underline) {
    const underlineY = drawY + lineHeight / 2 + 2;
    ctx.strokeStyle = t.color;
    ctx.lineWidth = Math.max(1, fontSize / 14);
    ctx.beginPath();
    const ulX =
      align === "left"
        ? drawX
        : align === "right"
          ? drawX - textWidth
          : drawX - textWidth / 2;
    ctx.moveTo(ulX, underlineY);
    ctx.lineTo(ulX + textWidth, underlineY);
    ctx.stroke();
  }

  if (t.strikethrough) {
    const strikeY = drawY + lineHeight / 2 - fontSize * 0.3;
    ctx.strokeStyle = t.color;
    ctx.lineWidth = Math.max(1, fontSize / 14);
    ctx.beginPath();
    const stX =
      align === "left"
        ? drawX
        : align === "right"
          ? drawX - textWidth
          : drawX - textWidth / 2;
    ctx.moveTo(stX, strikeY);
    ctx.lineTo(stX + textWidth, strikeY);
    ctx.stroke();
  }

  ctx.restore();
}

export async function invokeExportEditedMedia(
  path: string,
  outputPath: string,
  snapshot: EditSnapshot,
  width: number,
  height: number,
  quality: string,
  gpuEncoding: boolean,
): Promise<void> {
  return invoke("export_edited_media", {
    path,
    outputPath,
    brightness: snapshot.brightness,
    contrast: snapshot.contrast,
    saturation: snapshot.saturation,
    hue: snapshot.hue,
    rotation: snapshot.rotation,
    flipped: snapshot.flipped,
    flippedVertical: snapshot.flippedVertical,
    cropLeft: snapshot.cropBounds.left,
    cropTop: snapshot.cropBounds.top,
    cropRight: snapshot.cropBounds.right,
    cropBottom: snapshot.cropBounds.bottom,
    width,
    height,
    quality,
    gpuEncoding,
    hardwareEncoder: "auto",
  });
}

export async function invokeSetFileModifiedTime(
  path: string,
  timestampMs: number,
): Promise<void> {
  return invoke("set_file_modified_time", { path, timestampMs });
}

export async function invokeBackupFile(
  source: string,
  backupDir?: string,
): Promise<string> {
  return invoke("backup_file", {
    source,
    customBackupDir: backupDir ?? null,
  });
}

export async function invokeGetBackupPath(
  source: string,
  backupDir?: string,
): Promise<string | null> {
  return invoke("get_backup_path", {
    source,
    customBackupDir: backupDir ?? null,
  });
}

export async function invokeRestoreBackup(
  path: string,
  backupDir?: string,
): Promise<boolean> {
  return invoke("restore_backup", {
    path,
    customBackupDir: backupDir ?? null,
  });
}

export async function invokeClearBackups(backupDir?: string): Promise<number> {
  return invoke("clear_backups", {
    customBackupDir: backupDir ?? null,
  });
}

export function onEditApplyProgress(
  callback: (pct: number) => void,
): Promise<() => void> {
  return listen<number>("edit-apply-progress", (event) => {
    callback(event.payload);
  });
}

export async function invokePrintFile(path: string): Promise<void> {
  return invoke("print_file", { path });
}

export async function invokeSendBluetooth(path: string): Promise<void> {
  return invoke("send_bluetooth", { path });
}

export async function invokeSetWallpaper(path: string): Promise<void> {
  return invoke("set_wallpaper", { path });
}

export async function invokeCreateDesktopShortcut(path: string): Promise<void> {
  return invoke("create_desktop_shortcut", { path });
}

export async function invokeOpenDefaultApp(path: string): Promise<void> {
  return invoke("open_in_default_app", { path });
}

export async function invokeShareFile(path: string): Promise<void> {
  return invoke("share_file", { path });
}

export async function invokeSendEmail(path: string): Promise<void> {
  return invoke("send_email", { path });
}

export async function invokeCastFile(path: string): Promise<void> {
  return invoke("cast_file", { path });
}

export async function invokeOpenInPhotos(path: string): Promise<void> {
  return invoke("open_in_photos", { path });
}

export async function invokeOpenInPaint(
  path: string,
  executable?: string,
): Promise<void> {
  return invoke("open_in_paint", { path, executable: executable ?? null });
}

export async function invokeOpenInVlc(
  path: string,
  executable?: string,
): Promise<void> {
  return invoke("open_in_vlc", { path, executable: executable ?? null });
}

export async function invokeOpenInSpotify(
  path: string,
  executable?: string,
): Promise<void> {
  return invoke("open_in_spotify", { path, executable: executable ?? null });
}

export interface ExportAppChoices {
  primary: string | null;
  secondary: string | null;
  mailClient: string | null;
}

export async function invokeDetectExportApps(
  kind: string,
): Promise<ExportAppChoices> {
  return invoke("detect_export_apps", { kind });
}

export async function invokeOpenDocumentApp(
  path: string,
  app: string,
): Promise<void> {
  return invoke("open_in_document_app", { path, app });
}

export async function invokeOpenCustomApp(
  path: string,
  executable: string,
): Promise<void> {
  return invoke("open_in_custom_app", { path, executable });
}

export async function invokeIsVyuExecutable(path: string): Promise<boolean> {
  return invoke("is_vyu_executable", { path });
}

export async function invokeOpenInBrowser(path: string): Promise<void> {
  return invoke("open_in_browser", { path });
}

export async function invokeOpenDefaultBrowser(): Promise<void> {
  return invoke("open_default_browser");
}

export async function invokeExtractVideoFrame(
  path: string,
  timeSecs: number,
): Promise<string> {
  return invoke("extract_video_frame", { path, timeSecs });
}

export async function invokeOpenWithDialog(path: string): Promise<void> {
  return invoke("open_with_dialog", { path });
}

export async function invokeGetFilesTotalSize(
  paths: string[],
): Promise<number> {
  return invoke("get_files_total_size", { paths });
}

export async function invokeCreateCollectionFolder(
  name: string,
): Promise<string> {
  return invoke("create_collection_folder", { name });
}

export async function invokeDeleteCollectionFolder(
  path: string,
): Promise<void> {
  return invoke("delete_collection_folder", { path });
}

export async function invokeMigrateThumbnailCache(
  oldDir: string,
  newDir: string,
): Promise<number> {
  return invoke("migrate_thumbnail_cache", { oldDir, newDir });
}

export async function fetchMediaProperties(
  filePath: string,
): Promise<MediaProperties | null> {
  try {
    return await invokeGetMediaProperties(filePath);
  } catch {
    return null;
  }
}

// ── Display ──

export async function listComicPages(path: string): Promise<ComicInfo> {
  return invoke("list_comic_pages", { path });
}

export async function extractComicPage(
  path: string,
  index: number,
  size?: number,
): Promise<string> {
  return invoke("extract_comic_page", { path, index, size: size ?? null });
}

export async function invokeExportComicForBrowser(
  path: string,
): Promise<string> {
  return invoke("export_comic_for_browser", { path });
}

export async function ocrComicPage(
  path: string,
  index: number,
): Promise<ComicOcrPage> {
  return invoke("ocr_comic_page", { path, index });
}

export async function ocrImage(path: string): Promise<ComicOcrPage> {
  return invoke("ocr_image", { path });
}

/** OCR the displayed video frame after extracting it through FFmpeg. */
export async function ocrVideoFrame(
  path: string,
  timeSecs: number,
): Promise<ComicOcrPage> {
  const framePath = await invokeExtractVideoFrame(path, timeSecs);
  try {
    return await ocrImage(framePath);
  } finally {
    void invokeDeleteFile(framePath).catch(() => {});
  }
}

const pendingDisplayPreparations = new Map<string, Promise<string>>();

function prepareDisplayOnce(
  key: string,
  task: () => Promise<string>,
): Promise<string> {
  const existing = pendingDisplayPreparations.get(key);
  if (existing) return existing;
  const pending = task().finally(() => {
    if (pendingDisplayPreparations.get(key) === pending) {
      pendingDisplayPreparations.delete(key);
    }
  });
  pendingDisplayPreparations.set(key, pending);
  return pending;
}

export async function getWaveformPeaks(
  path: string,
  peakCount: number,
): Promise<number[]> {
  return invoke("get_waveform_peaks", { path, peakCount });
}

export async function prepareDisplayPath(path: string): Promise<string> {
  if (isBrowserUnsupportedImage(path)) {
    return prepareDisplayOnce(`image:${path}`, async () => {
      try {
        const displayPath = await invoke<string | null>(
          "prepare_display_image",
          { path },
        );
        return displayPath ?? path;
      } catch (e) {
        console.error("prepare_display_image failed:", e);
        return path;
      }
    });
  }
  if (needsRemux(path) || needsVideoTranscode(path)) {
    return prepareDisplayOnce(`video:${path}`, async () => {
      try {
        const displayPath = await invoke<string | null>(
          "prepare_video_display",
          { path },
        );
        return displayPath ?? path;
      } catch (e) {
        console.error("prepare_video_display failed:", e);
        return path;
      }
    });
  }
  if (needsAudioTranscode(path)) {
    return prepareDisplayOnce(`audio:${path}`, async () => {
      try {
        const displayPath = await invoke<string | null>(
          "prepare_audio_display",
          { path },
        );
        return displayPath ?? path;
      } catch (e) {
        console.error("prepare_audio_display failed:", e);
        return path;
      }
    });
  }
  return path;
}
