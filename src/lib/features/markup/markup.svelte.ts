export const DRAW_COLORS = [
  "#000000",
  "#f87171",
  "#f97316",
  "#f5c518",
  "#4ade80",
  "#06b6d4",
  "#3b82f6",
  "#a855f7",
  "#ec4899",
  "#888888",
  "#ffffff",
];

// Highlighter colors
export const HIGHLIGHT_COLORS = [
  "#f5c518",
  "#4ade80",
  "#06b6d4",
  "#3b82f6",
  "#ec4899",
  "#f97316",
  "#a855f7",
  "#f87171",
];

import {
  loadMarkupCustomColors,
  saveMarkupCustomColors,
  loadHighlightCustomColors,
  saveHighlightCustomColors,
  loadTextCustomColors,
  saveTextCustomColors,
} from "$lib/services/storage";
import { replacePathPrefix, samePath } from "$lib/services/files";
import { showToast } from "$lib/components/toast.svelte";
import { locale } from "$lib/features/i18n/locale.svelte";

export interface DrawPoint {
  x: number;
  y: number;
}

export interface FreehandStroke {
  type: "freehand";
  points: DrawPoint[];
  color: string;
  thickness: number;
  opacity: number;
  groupId?: string;
}

// DrawStroke alias
export type DrawStroke = FreehandStroke;

export type ShapeKind = "square" | "circle" | "triangle";
export type LineKind = "line" | "arrow" | "bidirectional-arrow";
export type MarkupTool = "freehand" | ShapeKind | LineKind;

export interface PlacedShape {
  type: "shape";
  shape: ShapeKind;
  cx: number;
  cy: number;
  width: number;
  height: number;
  rotation: number;
  fill: boolean;
  color: string;
  thickness: number;
  opacity: number;
}

export interface PlacedLine {
  type: "line";
  lineType: LineKind;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  isPath: boolean;
  points: DrawPoint[];
  color: string;
  thickness: number;
  opacity: number;
}

export interface HighlightFreehand {
  type: "highlight";
  mode: "free";
  points: DrawPoint[];
  color: string;
  thickness: number;
  opacity: number;
}

export interface HighlightStraight {
  type: "highlight";
  mode: "straight";
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  color: string;
  thickness: number;
  opacity: number;
}

export interface PlacedText {
  type: "text";
  x: number;
  y: number;
  text: string;
  color: string;
  fontFamily: string;
  fontSize: number;
  rotation: number;
  boxExtraWidth: number;
  bold: boolean;
  italic: boolean;
  underline: boolean;
  strikethrough: boolean;
  align: "left" | "center" | "right" | "justify";
  bgColor: string;
  bgEnabled: boolean;
}

export type HighlightStroke = HighlightFreehand | HighlightStraight;
export type MarkupStroke =
  | FreehandStroke
  | PlacedShape
  | PlacedLine
  | HighlightStroke
  | PlacedText;

export interface SignatureBounds {
  minX: number;
  minY: number;
  width: number;
  height: number;
}

export function getSignatureBounds(paths: DrawPoint[][]): SignatureBounds {
  let minX = 1;
  let minY = 1;
  let maxX = 0;
  let maxY = 0;
  for (const path of paths) {
    for (const point of path) {
      minX = Math.min(minX, point.x);
      minY = Math.min(minY, point.y);
      maxX = Math.max(maxX, point.x);
      maxY = Math.max(maxY, point.y);
    }
  }
  return {
    minX,
    minY,
    width: Math.max(0.001, maxX - minX),
    height: Math.max(0.001, maxY - minY),
  };
}

function createMarkupStore() {
  let drawActive = $state(false);
  let drawColor = $state("#000000");
  let drawThickness = $state(3);
  let drawOpacity = $state(1);
  let strokes = $state<MarkupStroke[]>([]);
  let currentStroke = $state<FreehandStroke | null>(null);
  let filePath = "";
  let sessionStrokes = new Map<string, MarkupStroke[]>();
  const sessionStrokesOrder: string[] = [];
  const SESSION_STROKES_MAX = 100;
  let sessionHasStrokes = $state(false);
  let displayWidth = $state(0);
  let displayHeight = $state(0);

  // Page-aware mode (PDFs)
  let currentPage = $state(0);
  let pageMax = $state(0);
  let pageDimensions = new Map<number, { width: number; height: number }>();

  // Precomputed AABBs
  interface BBox {
    minX: number;
    maxX: number;
    minY: number;
    maxY: number;
  }
  function strokeBBox(s: MarkupStroke): BBox {
    if (
      s.type === "freehand" ||
      (s.type === "highlight" && s.mode === "free")
    ) {
      const pts = s.points;
      let minX = Infinity,
        maxX = -Infinity,
        minY = Infinity,
        maxY = -Infinity;
      for (const p of pts) {
        if (p.x < minX) minX = p.x;
        if (p.x > maxX) maxX = p.x;
        if (p.y < minY) minY = p.y;
        if (p.y > maxY) maxY = p.y;
      }
      return {
        minX: isFinite(minX) ? minX : 0,
        maxX: isFinite(maxX) ? maxX : 0,
        minY: isFinite(minY) ? minY : 0,
        maxY: isFinite(maxY) ? maxY : 0,
      };
    }
    if (s.type === "shape") {
      const halfW = s.width / 2;
      const halfH = s.height / 2;
      // Use conservative bounding circle for rotated shapes
      const r = Math.sqrt(halfW * halfW + halfH * halfH);
      return { minX: s.cx - r, maxX: s.cx + r, minY: s.cy - r, maxY: s.cy + r };
    }
    if (s.type === "text") {
      const estH = (s.fontSize * 1.2) / 1000;
      const estW =
        ((s.text || "").length * s.fontSize * 0.6 +
          s.fontSize * 1.5 +
          (s.boxExtraWidth || 0) +
          12 * (s.fontSize / 16)) /
        1000;
      const halfW = estW / 2;
      const halfH = estH / 2;
      const r = Math.sqrt(halfW * halfW + halfH * halfH);
      return { minX: s.x - r, maxX: s.x + r, minY: s.y - r, maxY: s.y + r };
    }
    if (s.type === "line") {
      let minX = Math.min(s.x1, s.x2),
        maxX = Math.max(s.x1, s.x2);
      let minY = Math.min(s.y1, s.y2),
        maxY = Math.max(s.y1, s.y2);
      if (s.isPath && s.points.length > 0) {
        for (const p of s.points) {
          if (p.x < minX) minX = p.x;
          if (p.x > maxX) maxX = p.x;
          if (p.y < minY) minY = p.y;
          if (p.y > maxY) maxY = p.y;
        }
      }
      return { minX, maxX, minY, maxY };
    }
    if (s.type === "highlight" && s.mode === "straight") {
      return {
        minX: Math.min(s.x1, s.x2),
        maxX: Math.max(s.x1, s.x2),
        minY: Math.min(s.y1, s.y2),
        maxY: Math.max(s.y1, s.y2),
      };
    }
    return { minX: 0, maxX: 0, minY: 0, maxY: 0 };
  }
  const strokeBboxes = $derived(strokes.map(strokeBBox));
  let customColors = $state<string[]>(loadMarkupCustomColors());

  // Shape tools state
  let activeTool = $state<MarkupTool>("freehand");
  let fillShapes = $state(false);
  let pathMode = $state(false);

  // Selection state
  let selectedIndex = $state<number | null>(null);
  let selectedIndices = $state<number[]>([]);

  // Highlight state
  let highlightActive = $state(false);
  let highlightColor = $state("#f5c518");
  let highlightThickness = $state(20);
  let highlightOpacity = $state(0.4);
  let highlightMode = $state<"free" | "straight">("free");
  let highlightCustomColors = $state<string[]>(loadHighlightCustomColors());
  let currentHighlight = $state<HighlightFreehand | null>(null);

  // Text state
  let textActive = $state(false);
  let textColor = $state("#000000");
  let textBgColor = $state("#ffffff");
  let textBgEnabled = $state(false);
  let textCustomColors = $state<string[]>(loadTextCustomColors());
  let textFontFamily = $state("Arial");
  let textFontSize = $state(16);
  let textBold = $state(false);
  let textItalic = $state(false);
  let textUnderline = $state(false);
  let textStrikethrough = $state(false);
  let textAlign = $state<"left" | "center" | "right" | "justify">("left");

  // Erase submenu states
  let selectActive = $state(false);
  let removeActive = $state(false);
  let strokesHidden = $state(false);

  let shapesPickerActive = $state(false);
  let signatureGroupCounter = 0;

  function setActiveTool(tool: MarkupTool) {
    activeTool = activeTool === tool ? "freehand" : tool;
  }

  function setFillShapes(v: boolean) {
    fillShapes = v;
  }

  function setPathMode(v: boolean) {
    pathMode = v;
  }

  function selectShape(index: number | null) {
    selectedIndex = index;
    selectedIndices = index !== null ? [index] : [];
    // Sync shape defaults
    if (index !== null) {
      const s = strokes[index];
      if (s && s.type === "shape") {
        drawColor = s.color;
        drawThickness = s.thickness;
        drawOpacity = s.opacity;
      }
      if (s && s.type === "text") {
        textColor = s.color;
        textFontFamily = s.fontFamily;
        textFontSize = s.fontSize;
        textBold = s.bold;
        textItalic = s.italic;
        textUnderline = s.underline;
        textStrikethrough = s.strikethrough;
        textAlign = s.align;
        textBgColor = s.bgColor;
        textBgEnabled = s.bgEnabled;
      }
    }
  }

  function selectShapes(indices: number[]) {
    selectedIndices = indices;
    selectedIndex = indices.length > 0 ? indices[indices.length - 1] : null;
    if (selectedIndex !== null) {
      const s = strokes[selectedIndex];
      if (s && s.type === "shape") {
        drawColor = s.color;
        drawThickness = s.thickness;
        drawOpacity = s.opacity;
      }
      if (s && s.type === "text") {
        textColor = s.color;
        textFontFamily = s.fontFamily;
        textFontSize = s.fontSize;
        textBold = s.bold;
        textItalic = s.italic;
        textUnderline = s.underline;
        textStrikethrough = s.strikethrough;
        textAlign = s.align;
        textBgColor = s.bgColor;
        textBgEnabled = s.bgEnabled;
      }
    }
  }

  function updateShape(index: number, props: Partial<PlacedShape>) {
    const s = strokes[index];
    if (!s || s.type !== "shape") return;
    const next = [...strokes];
    next[index] = { ...s, ...props };
    strokes = next;
  }

  function updateText(index: number, props: Partial<PlacedText>) {
    const s = strokes[index];
    if (!s || s.type !== "text") return;
    const next = [...strokes];
    next[index] = { ...s, ...props };
    strokes = next;
  }

  function toggleSelectedShapeFill() {
    const newVal = !fillShapes;
    fillShapes = newVal;
    if (selectedIndex !== null) {
      const s = strokes[selectedIndex];
      if (s && s.type === "shape") {
        updateShape(selectedIndex, { fill: newVal });
      }
    }
  }

  function toggleDraw() {
    drawActive = !drawActive;
  }

  function deactivateTools() {
    drawActive = false;
    highlightActive = false;
    textActive = false;
    selectActive = false;
    removeActive = false;
    shapesPickerActive = false;
  }

  function setDrawColor(color: string) {
    drawColor = color;
    if (selectedIndex !== null) {
      updateShape(selectedIndex, { color });
    }
  }

  function setDrawThickness(v: number) {
    drawThickness = v;
    if (selectedIndex !== null) {
      updateShape(selectedIndex, { thickness: v });
    }
  }

  function setDrawOpacity(v: number) {
    drawOpacity = v;
    if (selectedIndex !== null) {
      updateShape(selectedIndex, { opacity: v });
    }
  }

  function setCustomColor(index: number, color: string) {
    const next = [...customColors];
    next[index] = color;
    customColors = next;
    saveMarkupCustomColors(next);
    drawColor = color;
    if (selectedIndex !== null) {
      updateShape(selectedIndex, { color });
    }
  }

  function startStroke(x: number, y: number) {
    currentStroke = {
      type: "freehand",
      points: [{ x, y }],
      color: drawColor,
      thickness: drawThickness,
      opacity: drawOpacity,
    };
  }

  function addPoint(x: number, y: number) {
    if (currentStroke) {
      currentStroke.points.push({ x, y });
    }
  }

  function endStroke() {
    if (currentStroke && currentStroke.points.length > 0) {
      strokes = [...strokes, currentStroke];
    }
    currentStroke = null;
  }

  function placeShape(cx: number, cy: number) {
    placeShapeSized(cx, cy, 0.08, 0.08);
  }

  function placeShapeSized(
    cx: number,
    cy: number,
    width: number,
    height: number,
  ) {
    const stroke: PlacedShape = {
      type: "shape",
      shape: activeTool as ShapeKind,
      cx,
      cy,
      width: Math.max(0.005, width),
      height: Math.max(0.005, height),
      rotation: 0,
      fill: fillShapes,
      color: drawColor,
      thickness: drawThickness,
      opacity: drawOpacity,
    };
    strokes = [...strokes, stroke];
    selectedIndex = strokes.length - 1;
    selectedIndices = [selectedIndex];
  }

  function placeTextSized(
    x: number,
    y: number,
    fontSize: number,
    boxExtraWidth: number,
  ) {
    const stroke: PlacedText = {
      type: "text",
      x,
      y,
      text: "",
      color: textColor,
      fontFamily: textFontFamily,
      fontSize,
      rotation: 0,
      boxExtraWidth,
      bold: textBold,
      italic: textItalic,
      underline: textUnderline,
      strikethrough: textStrikethrough,
      align: textAlign,
      bgColor: textBgColor,
      bgEnabled: textBgEnabled,
    };
    strokes = [...strokes, stroke];
    selectedIndex = strokes.length - 1;
    selectedIndices = [selectedIndex];
  }

  function placeText(x: number, y: number) {
    const stroke: PlacedText = {
      type: "text",
      x,
      y,
      text: "",
      color: textColor,
      fontFamily: textFontFamily,
      fontSize: textFontSize,
      rotation: 0,
      boxExtraWidth: 0,
      bold: textBold,
      italic: textItalic,
      underline: textUnderline,
      strikethrough: textStrikethrough,
      align: textAlign,
      bgColor: textBgColor,
      bgEnabled: textBgEnabled,
    };
    strokes = [...strokes, stroke];
    selectedIndex = strokes.length - 1;
    selectedIndices = [selectedIndex];
  }

  function placeLine(
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    lineType: LineKind,
  ) {
    const stroke: PlacedLine = {
      type: "line",
      lineType,
      x1,
      y1,
      x2,
      y2,
      isPath: false,
      points: [],
      color: drawColor,
      thickness: drawThickness,
      opacity: drawOpacity,
    };
    strokes = [...strokes, stroke];
  }

  function endPathLine(lineType: LineKind) {
    if (!currentStroke || currentStroke.points.length === 0) {
      currentStroke = null;
      return;
    }
    const pts = currentStroke.points;
    const stroke: PlacedLine = {
      type: "line",
      lineType,
      x1: pts[0].x,
      y1: pts[0].y,
      x2: pts[pts.length - 1].x,
      y2: pts[pts.length - 1].y,
      isPath: true,
      points: pts,
      color: currentStroke.color,
      thickness: currentStroke.thickness,
      opacity: currentStroke.opacity,
    };
    strokes = [...strokes, stroke];
    currentStroke = null;
  }

  function toggleHighlight() {
    highlightActive = !highlightActive;
  }

  function setHighlightColor(color: string) {
    highlightColor = color;
  }

  function setHighlightThickness(v: number) {
    highlightThickness = v;
  }

  function setHighlightOpacity(v: number) {
    highlightOpacity = v;
  }

  function setHighlightMode(mode: "free" | "straight") {
    highlightMode = mode;
  }

  function setHighlightCustomColor(index: number, color: string) {
    const next = [...highlightCustomColors];
    next[index] = color;
    highlightCustomColors = next;
    saveHighlightCustomColors(next);
    highlightColor = color;
  }

  function setTextColor(color: string) {
    textColor = color;
    if (selectedIndex !== null) {
      const s = strokes[selectedIndex];
      if (s && s.type === "text") updateText(selectedIndex, { color });
    }
  }

  function setTextBgColor(color: string) {
    textBgColor = color;
    if (selectedIndex !== null) {
      const s = strokes[selectedIndex];
      if (s && s.type === "text") updateText(selectedIndex, { bgColor: color });
    }
  }

  function setTextBgEnabled(v: boolean) {
    textBgEnabled = v;
    if (selectedIndex !== null) {
      const s = strokes[selectedIndex];
      if (s && s.type === "text") updateText(selectedIndex, { bgEnabled: v });
    }
  }

  function setTextCustomColor(index: number, color: string) {
    const next = [...textCustomColors];
    next[index] = color;
    textCustomColors = next;
    saveTextCustomColors(next);
  }

  function setTextFontFamily(family: string) {
    textFontFamily = family;
    if (selectedIndex !== null) {
      const s = strokes[selectedIndex];
      if (s && s.type === "text")
        updateText(selectedIndex, { fontFamily: family });
    }
  }

  function setTextFontSize(size: number) {
    textFontSize = Math.max(6, Math.min(200, Math.round(size)));
    if (selectedIndex !== null) {
      const s = strokes[selectedIndex];
      if (s && s.type === "text")
        updateText(selectedIndex, { fontSize: textFontSize });
    }
  }

  function setTextBold(v: boolean) {
    textBold = v;
    if (selectedIndex !== null) {
      const s = strokes[selectedIndex];
      if (s && s.type === "text") updateText(selectedIndex, { bold: v });
    }
  }

  function setTextItalic(v: boolean) {
    textItalic = v;
    if (selectedIndex !== null) {
      const s = strokes[selectedIndex];
      if (s && s.type === "text") updateText(selectedIndex, { italic: v });
    }
  }

  function setTextUnderline(v: boolean) {
    textUnderline = v;
    if (selectedIndex !== null) {
      const s = strokes[selectedIndex];
      if (s && s.type === "text") updateText(selectedIndex, { underline: v });
    }
  }

  function setTextStrikethrough(v: boolean) {
    textStrikethrough = v;
    if (selectedIndex !== null) {
      const s = strokes[selectedIndex];
      if (s && s.type === "text")
        updateText(selectedIndex, { strikethrough: v });
    }
  }

  function setTextAlign(align: "left" | "center" | "right" | "justify") {
    textAlign = align;
    if (selectedIndex !== null) {
      const s = strokes[selectedIndex];
      if (s && s.type === "text") updateText(selectedIndex, { align });
    }
  }

  function startHighlightStroke(x: number, y: number) {
    if (highlightMode === "free") {
      currentHighlight = {
        type: "highlight",
        mode: "free",
        points: [{ x, y }],
        color: highlightColor,
        thickness: highlightThickness,
        opacity: highlightOpacity,
      };
    }
  }

  function addHighlightPoint(x: number, y: number) {
    if (currentHighlight && currentHighlight.mode === "free") {
      currentHighlight.points = [...currentHighlight.points, { x, y }];
    }
  }

  function endHighlightStroke() {
    if (currentHighlight && currentHighlight.mode === "free") {
      if (currentHighlight.points.length > 0) {
        strokes = [...strokes, currentHighlight];
      }
    }
    currentHighlight = null;
  }

  function placeHighlightLine(x1: number, y1: number, x2: number, y2: number) {
    const stroke: HighlightStraight = {
      type: "highlight",
      mode: "straight",
      x1,
      y1,
      x2,
      y2,
      color: highlightColor,
      thickness: highlightThickness,
      opacity: highlightOpacity,
    };
    strokes = [...strokes, stroke];
  }

  function insertSignature(
    paths: DrawPoint[][],
    center?: { x: number; y: number },
    pageSize?: { width: number; height: number },
  ) {
    if (paths.length === 0 || currentPage < 1) return;
    const bounds = getSignatureBounds(paths);
    const sigW = bounds.width;
    const sigH = bounds.height;

    const pageW =
      pageSize && pageSize.width > 0
        ? pageSize.width
        : displayWidth > 0
          ? displayWidth
          : 600;
    const pageH =
      pageSize && pageSize.height > 0
        ? pageSize.height
        : displayHeight > 0
          ? displayHeight
          : 800;
    let targetWidth = 0.3;
    let targetHeight = (targetWidth * pageW * (sigH / sigW)) / pageH;
    if (targetHeight > 0.2) {
      targetWidth *= 0.2 / targetHeight;
      targetHeight = 0.2;
    }
    const cx = center?.x ?? 0.65;
    const cy = center?.y ?? 0.82;
    const left = Math.max(
      0.02,
      Math.min(1 - targetWidth - 0.02, cx - targetWidth / 2),
    );
    const top = Math.max(
      0.02,
      Math.min(1 - targetHeight - 0.02, cy - targetHeight / 2),
    );

    const groupId = `signature-${Date.now()}-${++signatureGroupCounter}`;
    const signatureStrokes: FreehandStroke[] = paths
      .filter((path) => path.length >= 2)
      .map((path) => ({
        type: "freehand",
        points: path.map((point) => ({
          x: left + ((point.x - bounds.minX) / sigW) * targetWidth,
          y: top + ((point.y - bounds.minY) / sigH) * targetHeight,
        })),
        color: "#111111",
        thickness: 2,
        opacity: 1,
        groupId,
      }));
    if (signatureStrokes.length === 0) return;
    strokes = [...strokes, ...signatureStrokes];
    selectedIndex = null;
    selectedIndices = [];
  }

  function undoLastStroke() {
    if (strokes.length === 0) {
      showToast({
        message: locale.t("editing.markup.toast.nothingToUndo"),
        color: "yellow",
      });
      return;
    }
    const last = strokes[strokes.length - 1];
    const groupId = last.type === "freehand" ? last.groupId : undefined;
    let removeCount = 1;
    if (groupId) {
      while (
        removeCount < strokes.length &&
        strokes[strokes.length - 1 - removeCount].type === "freehand" &&
        (strokes[strokes.length - 1 - removeCount] as FreehandStroke)
          .groupId === groupId
      ) {
        removeCount++;
      }
    }
    const firstRemoved = strokes.length - removeCount;
    strokes = strokes.slice(0, -removeCount);
    selectedIndices = selectedIndices.filter((i) => i < firstRemoved);
    if (
      selectedIndex !== null &&
      (selectedIndex >= strokes.length || selectedIndex >= firstRemoved)
    ) {
      selectedIndex = null;
    }
    showToast({
      message: locale.t("editing.markup.toast.undone"),
      color: "blue",
    });
  }

  function deleteSelectedShape() {
    if (selectedIndices.length === 0) return;
    const idxSet = new Set(selectedIndices);
    const next = strokes.filter((_, i) => !idxSet.has(i));
    strokes = next;
    selectedIndex = null;
    selectedIndices = [];
  }

  function clearAllStrokes() {
    strokes = [];
    currentStroke = null;
    selectedIndex = null;
    selectedIndices = [];
    discardFileStrokes(filePath);
  }

  /** Drop the stored strokes of a file, which may no longer be the open one. */
  function discardFileStrokes(path: string) {
    if (path) {
      const prefix = `${path}#page=`;
      for (const key of [...sessionStrokes.keys()]) {
        if (samePath(key, path) || key.startsWith(prefix)) {
          sessionStrokes.delete(key);
        }
      }
      for (let i = sessionStrokesOrder.length - 1; i >= 0; i--) {
        const key = sessionStrokesOrder[i];
        if (samePath(key, path) || key.startsWith(prefix)) {
          sessionStrokesOrder.splice(i, 1);
        }
      }
    }
    refreshSessionHasStrokes();
  }

  function distToSegment(
    px: number,
    py: number,
    x1: number,
    y1: number,
    x2: number,
    y2: number,
  ): number {
    const dx = x2 - x1;
    const dy = y2 - y1;
    const lenSq = dx * dx + dy * dy;
    if (lenSq === 0) return Math.sqrt((px - x1) ** 2 + (py - y1) ** 2);
    let t = ((px - x1) * dx + (py - y1) * dy) / lenSq;
    t = Math.max(0, Math.min(1, t));
    const projX = x1 + t * dx;
    const projY = y1 + t * dy;
    return Math.sqrt((px - projX) ** 2 + (py - projY) ** 2);
  }

  function findStrokeAt(
    nx: number,
    ny: number,
    w: number,
    h: number,
  ): number | null {
    const px = nx * w;
    const py = ny * h;
    for (let i = strokes.length - 1; i >= 0; i--) {
      const s = strokes[i];
      // BBox rejection
      const bb = strokeBboxes[i];
      if (nx < bb.minX || nx > bb.maxX || ny < bb.minY || ny > bb.maxY)
        continue;
      if (s.type === "shape") {
        const halfW = s.width / 2;
        const halfH = s.height / 2;
        const dx = nx - s.cx;
        const dy = ny - s.cy;
        const cos = Math.cos(-s.rotation);
        const sin = Math.sin(-s.rotation);
        const localX = cos * dx - sin * dy;
        const localY = sin * dx + cos * dy;
        if (
          localX >= -halfW &&
          localX <= halfW &&
          localY >= -halfH &&
          localY <= halfH
        )
          return i;
      } else if (s.type === "text") {
        // Inline bbox check
        const fontSize = s.fontSize;
        const estCharW = fontSize * 0.6;
        const textW = Math.max(
          (s.text || "").length * estCharW,
          fontSize * 1.5,
        );
        const pad = 6 * (fontSize / 16);
        const boxW = textW + pad * 2 + (s.boxExtraWidth || 0);
        const boxH = fontSize * 1.2 + pad;
        const left = s.x * w - boxW / 2;
        const top = s.y * h - boxH / 2;
        if (px >= left && px <= left + boxW && py >= top && py <= top + boxH)
          return i;
      } else if (s.type === "freehand") {
        const pts = s.points;
        const halfThick = s.thickness / 2;
        for (let j = 1; j < pts.length; j++) {
          const x1 = pts[j - 1].x * w,
            y1 = pts[j - 1].y * h;
          const x2 = pts[j].x * w,
            y2 = pts[j].y * h;
          if (distToSegment(px, py, x1, y1, x2, y2) <= halfThick) return i;
        }
        if (pts.length === 1) {
          const dx = px - pts[0].x * w;
          const dy = py - pts[0].y * h;
          if (Math.sqrt(dx * dx + dy * dy) <= halfThick) return i;
        }
      } else if (s.type === "line") {
        const halfThick = s.thickness / 2;
        if (s.isPath && s.points.length > 0) {
          const pts = s.points;
          for (let j = 1; j < pts.length; j++) {
            const x1 = pts[j - 1].x * w,
              y1 = pts[j - 1].y * h;
            const x2 = pts[j].x * w,
              y2 = pts[j].y * h;
            if (distToSegment(px, py, x1, y1, x2, y2) <= halfThick) return i;
          }
        } else {
          const x1 = s.x1 * w,
            y1 = s.y1 * h;
          const x2 = s.x2 * w,
            y2 = s.y2 * h;
          if (distToSegment(px, py, x1, y1, x2, y2) <= halfThick) return i;
        }
      } else if (s.type === "highlight") {
        const halfThick = s.thickness / 2;
        if (s.mode === "free") {
          const pts = s.points;
          for (let j = 1; j < pts.length; j++) {
            const x1 = pts[j - 1].x * w,
              y1 = pts[j - 1].y * h;
            const x2 = pts[j].x * w,
              y2 = pts[j].y * h;
            if (distToSegment(px, py, x1, y1, x2, y2) <= halfThick) return i;
          }
          if (pts.length === 1) {
            const dx = px - pts[0].x * w;
            const dy = py - pts[0].y * h;
            if (Math.sqrt(dx * dx + dy * dy) <= halfThick) return i;
          }
        } else {
          const x1 = s.x1 * w,
            y1 = s.y1 * h;
          const x2 = s.x2 * w,
            y2 = s.y2 * h;
          if (distToSegment(px, py, x1, y1, x2, y2) <= halfThick) return i;
        }
      }
    }
    return null;
  }

  function deleteStrokeAt(
    nx: number,
    ny: number,
    w: number,
    h: number,
  ): boolean {
    const idx = findStrokeAt(nx, ny, w, h);
    if (idx === null) return false;
    strokes = strokes.filter((_, i) => i !== idx);
    if (selectedIndex !== null) {
      if (selectedIndex === idx || selectedIndex >= strokes.length) {
        selectedIndex = null;
      } else if (selectedIndex > idx) {
        selectedIndex = selectedIndex - 1;
      }
    }
    return true;
  }

  function moveStrokeBy(idx: number, dx: number, dy: number) {
    const s = strokes[idx];
    if (!s) return;
    const next = [...strokes];
    switch (s.type) {
      case "shape":
        next[idx] = { ...s, cx: s.cx + dx, cy: s.cy + dy };
        break;
      case "text":
        next[idx] = { ...s, x: s.x + dx, y: s.y + dy };
        break;
      case "freehand":
        next[idx] = {
          ...s,
          points: s.points.map((p) => ({ x: p.x + dx, y: p.y + dy })),
        };
        break;
      case "line":
        if (s.isPath) {
          next[idx] = {
            ...s,
            points: s.points.map((p) => ({ x: p.x + dx, y: p.y + dy })),
            x1: s.x1 + dx,
            y1: s.y1 + dy,
            x2: s.x2 + dx,
            y2: s.y2 + dy,
          };
        } else {
          next[idx] = {
            ...s,
            x1: s.x1 + dx,
            y1: s.y1 + dy,
            x2: s.x2 + dx,
            y2: s.y2 + dy,
          };
        }
        break;
      case "highlight":
        if (s.mode === "free") {
          next[idx] = {
            ...s,
            points: s.points.map((p) => ({ x: p.x + dx, y: p.y + dy })),
          };
        } else {
          next[idx] = {
            ...s,
            x1: s.x1 + dx,
            y1: s.y1 + dy,
            x2: s.x2 + dx,
            y2: s.y2 + dy,
          };
        }
        break;
    }
    strokes = next;
  }

  function moveSelectedStrokesBy(dx: number, dy: number) {
    if (selectedIndices.length === 0) return;
    let next = [...strokes];
    for (const idx of selectedIndices) {
      const s = next[idx];
      if (!s) continue;
      switch (s.type) {
        case "shape":
          next[idx] = { ...s, cx: s.cx + dx, cy: s.cy + dy };
          break;
        case "text":
          next[idx] = { ...s, x: s.x + dx, y: s.y + dy };
          break;
        case "freehand":
          next[idx] = {
            ...s,
            points: s.points.map((p) => ({ x: p.x + dx, y: p.y + dy })),
          };
          break;
        case "line":
          if (s.isPath) {
            next[idx] = {
              ...s,
              points: s.points.map((p) => ({ x: p.x + dx, y: p.y + dy })),
              x1: s.x1 + dx,
              y1: s.y1 + dy,
              x2: s.x2 + dx,
              y2: s.y2 + dy,
            };
          } else {
            next[idx] = {
              ...s,
              x1: s.x1 + dx,
              y1: s.y1 + dy,
              x2: s.x2 + dx,
              y2: s.y2 + dy,
            };
          }
          break;
        case "highlight":
          if (s.mode === "free") {
            next[idx] = {
              ...s,
              points: s.points.map((p) => ({ x: p.x + dx, y: p.y + dy })),
            };
          } else {
            next[idx] = {
              ...s,
              x1: s.x1 + dx,
              y1: s.y1 + dy,
              x2: s.x2 + dx,
              y2: s.y2 + dy,
            };
          }
          break;
      }
    }
    strokes = next;
  }

  function rectsOverlap(
    ax1: number,
    ay1: number,
    ax2: number,
    ay2: number,
    bx1: number,
    by1: number,
    bx2: number,
    by2: number,
  ): boolean {
    return ax1 < bx2 && ax2 > bx1 && ay1 < by2 && ay2 > by1;
  }

  function findStrokesInRect(
    nx1: number,
    ny1: number,
    nx2: number,
    ny2: number,
    w: number,
    h: number,
  ): number[] {
    const left = Math.min(nx1, nx2) * w;
    const right = Math.max(nx1, nx2) * w;
    const top = Math.min(ny1, ny2) * h;
    const bottom = Math.max(ny1, ny2) * h;
    const hits: number[] = [];
    const selLeft = Math.min(nx1, nx2);
    const selRight = Math.max(nx1, nx2);
    const selTop = Math.min(ny1, ny2);
    const selBottom = Math.max(ny1, ny2);
    for (let i = 0; i < strokes.length; i++) {
      const s = strokes[i];
      // BBox rejection
      const bb = strokeBboxes[i];
      if (
        bb.maxX < selLeft ||
        bb.minX > selRight ||
        bb.maxY < selTop ||
        bb.minY > selBottom
      )
        continue;
      let sl: number, sr: number, st: number, sb: number;
      if (s.type === "shape") {
        const hw = (s.width * w) / 2;
        const hh = (s.height * h) / 2;
        const cx = s.cx * w;
        const cy = s.cy * h;
        sl = cx - hw;
        sr = cx + hw;
        st = cy - hh;
        sb = cy + hh;
      } else if (s.type === "text") {
        const fontSize = s.fontSize;
        const estCharW = fontSize * 0.6;
        const textW = Math.max(
          (s.text || "").length * estCharW,
          fontSize * 1.5,
        );
        const pad = 6 * (fontSize / 16);
        const boxW = textW + pad * 2 + (s.boxExtraWidth || 0);
        const boxH = fontSize * 1.2 + pad;
        sl = s.x * w - boxW / 2;
        st = s.y * h - boxH / 2;
        sr = sl + boxW;
        sb = st + boxH;
      } else if (s.type === "freehand") {
        if (s.points.length === 0) continue;
        let minX = Infinity,
          maxX = -Infinity,
          minY = Infinity,
          maxY = -Infinity;
        for (const p of s.points) {
          const px = p.x * w,
            py = p.y * h;
          if (px < minX) minX = px;
          if (px > maxX) maxX = px;
          if (py < minY) minY = py;
          if (py > maxY) maxY = py;
        }
        sl = minX;
        sr = maxX;
        st = minY;
        sb = maxY;
      } else if (s.type === "line") {
        let minX = Infinity,
          maxX = -Infinity,
          minY = Infinity,
          maxY = -Infinity;
        if (s.isPath && s.points.length > 0) {
          for (const p of s.points) {
            const px = p.x * w,
              py = p.y * h;
            if (px < minX) minX = px;
            if (px > maxX) maxX = px;
            if (py < minY) minY = py;
            if (py > maxY) maxY = py;
          }
        } else {
          const x1 = s.x1 * w,
            y1 = s.y1 * h;
          const x2 = s.x2 * w,
            y2 = s.y2 * h;
          minX = Math.min(x1, x2);
          maxX = Math.max(x1, x2);
          minY = Math.min(y1, y2);
          maxY = Math.max(y1, y2);
        }
        sl = minX;
        sr = maxX;
        st = minY;
        sb = maxY;
      } else if (s.type === "highlight") {
        let minX = Infinity,
          maxX = -Infinity,
          minY = Infinity,
          maxY = -Infinity;
        if (s.mode === "free") {
          if (s.points.length === 0) continue;
          for (const p of s.points) {
            const px = p.x * w,
              py = p.y * h;
            if (px < minX) minX = px;
            if (px > maxX) maxX = px;
            if (py < minY) minY = py;
            if (py > maxY) maxY = py;
          }
        } else {
          minX = Math.min(s.x1, s.x2) * w;
          maxX = Math.max(s.x1, s.x2) * w;
          minY = Math.min(s.y1, s.y2) * h;
          maxY = Math.max(s.y1, s.y2) * h;
        }
        sl = minX;
        sr = maxX;
        st = minY;
        sb = maxY;
      } else {
        continue;
      }
      if (rectsOverlap(sl, st, sr, sb, left, top, right, bottom)) {
        hits.push(i);
      }
    }
    return hits;
  }

  function sessionKey(path: string, page: number): string {
    return page > 0 ? `${path}#page=${page}` : path;
  }

  function refreshSessionHasStrokes() {
    if (!filePath) {
      sessionHasStrokes = false;
      return;
    }
    const prefix = `${filePath}#page=`;
    const currentKey = sessionKey(filePath, currentPage);
    sessionHasStrokes = [...sessionStrokes.entries()].some(
      ([key, saved]) =>
        key !== currentKey && key.startsWith(prefix) && saved.length > 0,
    );
  }

  function saveToSession() {
    if (!filePath) return;
    const key = sessionKey(filePath, currentPage);
    const existing = sessionStrokesOrder.indexOf(key);
    if (existing !== -1) sessionStrokesOrder.splice(existing, 1);
    // Storing empty pages would push pages with real markup out of the cap.
    if (strokes.length === 0) {
      sessionStrokes.delete(key);
      refreshSessionHasStrokes();
      return;
    }
    sessionStrokes.set(key, [...strokes]);
    sessionStrokesOrder.push(key);
    if (sessionStrokesOrder.length > SESSION_STROKES_MAX) {
      const oldest = sessionStrokesOrder.shift();
      if (oldest !== undefined) sessionStrokes.delete(oldest);
    }
    refreshSessionHasStrokes();
  }

  function moveSessionKey(oldKey: string, newKey: string) {
    const saved = sessionStrokes.get(oldKey);
    if (!saved) return;
    sessionStrokes.delete(oldKey);
    sessionStrokes.set(newKey, saved);
    const oldIndex = sessionStrokesOrder.indexOf(oldKey);
    if (oldIndex !== -1) sessionStrokesOrder.splice(oldIndex, 1);
    const newIndex = sessionStrokesOrder.indexOf(newKey);
    if (newIndex !== -1) sessionStrokesOrder.splice(newIndex, 1);
    sessionStrokesOrder.push(newKey);
  }

  function remapSessionKey(
    key: string,
    oldPath: string,
    newPath: string,
  ): string | null {
    const marker = key.indexOf("#page=");
    const pathPart = marker === -1 ? key : key.slice(0, marker);
    const suffix = marker === -1 ? "" : key.slice(marker);
    const mapped = replacePathPrefix(pathPart, oldPath, newPath);
    return mapped ? `${mapped}${suffix}` : null;
  }

  function migratePath(oldPath: string, newPath: string) {
    if (!oldPath || !newPath || oldPath === newPath) return;
    for (const key of [...sessionStrokes.keys()]) {
      const next = remapSessionKey(key, oldPath, newPath);
      if (next) moveSessionKey(key, next);
    }
    const nextFile = replacePathPrefix(filePath, oldPath, newPath);
    if (nextFile) filePath = nextFile;
    refreshSessionHasStrokes();
  }

  function migrateFolderPath(oldFolder: string, newFolder: string) {
    if (!oldFolder || !newFolder || oldFolder === newFolder) return;
    for (const key of [...sessionStrokes.keys()]) {
      const next = remapSessionKey(key, oldFolder, newFolder);
      if (next) moveSessionKey(key, next);
    }
    const nextFile = replacePathPrefix(filePath, oldFolder, newFolder);
    if (nextFile) filePath = nextFile;
    refreshSessionHasStrokes();
  }

  function switchFile(newPath: string) {
    saveToSession();
    filePath = newPath;
    currentPage = 0;
    pageMax = 0;
    const saved = sessionStrokes.get(newPath);
    strokes = saved ? [...saved] : [];
    selectedIndex = null;
    selectedIndices = [];
    refreshSessionHasStrokes();
  }

  function initPages(
    pageCount: number,
    dims?: { width: number; height: number }[],
  ) {
    pageMax = pageCount;
    currentPage = pageCount > 0 ? 1 : 0;
    pageDimensions = new Map();
    if (dims) {
      for (let i = 0; i < dims.length; i++) {
        pageDimensions.set(i + 1, dims[i]);
      }
    }
    strokes = [];
    if (currentPage > 0) {
      const key = sessionKey(filePath, currentPage);
      const saved = sessionStrokes.get(key);
      if (saved) strokes = [...saved];
    }
    selectedIndex = null;
    selectedIndices = [];
    refreshSessionHasStrokes();
  }

  function updatePageDimensions(dims: { width: number; height: number }[]) {
    const map = new Map<number, { width: number; height: number }>();
    for (let i = 0; i < dims.length; i++) {
      map.set(i + 1, dims[i]);
    }
    pageDimensions = map;
  }

  function switchPage(pageNum: number) {
    if (pageNum === currentPage || pageNum < 1 || pageNum > pageMax) return;
    saveToSession();
    currentPage = pageNum;
    const key = sessionKey(filePath, currentPage);
    const saved = sessionStrokes.get(key);
    strokes = saved ? [...saved] : [];
    selectedIndex = null;
    selectedIndices = [];
    refreshSessionHasStrokes();
  }

  function collectAllPageStrokes(): {
    pageNum: number;
    width: number;
    height: number;
    strokes: MarkupStroke[];
  }[] {
    // Save current page first
    saveToSession();
    const result: {
      pageNum: number;
      width: number;
      height: number;
      strokes: MarkupStroke[];
    }[] = [];
    for (let p = 1; p <= pageMax; p++) {
      const key = sessionKey(filePath, p);
      const saved = sessionStrokes.get(key);
      const dim = pageDimensions.get(p);
      result.push({
        pageNum: p,
        width: dim?.width ?? 0,
        height: dim?.height ?? 0,
        strokes: saved ? [...saved] : [],
      });
    }
    // Restore current page
    const curKey = sessionKey(filePath, currentPage);
    const curSaved = sessionStrokes.get(curKey);
    strokes = curSaved ? [...curSaved] : [];
    return result;
  }

  function cleanup() {
    drawActive = false;
    drawColor = "#000000";
    drawThickness = 3;
    drawOpacity = 1;
    strokes = [];
    currentStroke = null;
    activeTool = "freehand";
    fillShapes = false;
    pathMode = false;
    selectedIndex = null;
    selectedIndices = [];
    highlightActive = false;
    highlightColor = "#f5c518";
    highlightThickness = 20;
    highlightOpacity = 0.4;
    highlightMode = "free";
    currentHighlight = null;
    textActive = false;
    textColor = "#000000";
    textBgColor = "#ffffff";
    textBgEnabled = false;
    textFontFamily = "Arial";
    textFontSize = 16;
    textBold = false;
    textItalic = false;
    textUnderline = false;
    textStrikethrough = false;
    textAlign = "left";
    selectActive = false;
    removeActive = false;
    strokesHidden = false;
    shapesPickerActive = false;
    filePath = "";
    currentPage = 0;
    pageMax = 0;
    pageDimensions = new Map();
    sessionStrokes.clear();
    sessionStrokesOrder.length = 0;
    sessionHasStrokes = false;
  }

  return {
    get drawActive() {
      return drawActive;
    },
    set drawActive(v: boolean) {
      drawActive = v;
    },
    get drawColor() {
      return drawColor;
    },
    get drawThickness() {
      return drawThickness;
    },
    get drawOpacity() {
      return drawOpacity;
    },
    get strokes() {
      return strokes;
    },
    get currentStroke() {
      return currentStroke;
    },
    get customColors() {
      return customColors;
    },
    get activeTool() {
      return activeTool;
    },
    get fillShapes() {
      return fillShapes;
    },
    get pathMode() {
      return pathMode;
    },
    get selectedIndex() {
      return selectedIndex;
    },
    get selectedIndices() {
      return selectedIndices;
    },
    set selectedIndices(v: number[]) {
      selectedIndices = v;
    },
    get highlightActive() {
      return highlightActive;
    },
    set highlightActive(v: boolean) {
      highlightActive = v;
    },
    get highlightColor() {
      return highlightColor;
    },
    get highlightThickness() {
      return highlightThickness;
    },
    get highlightOpacity() {
      return highlightOpacity;
    },
    get highlightMode() {
      return highlightMode;
    },
    get highlightCustomColors() {
      return highlightCustomColors;
    },
    get currentHighlight() {
      return currentHighlight;
    },
    get textColor() {
      return textColor;
    },
    get textBgColor() {
      return textBgColor;
    },
    get textBgEnabled() {
      return textBgEnabled;
    },
    get textCustomColors() {
      return textCustomColors;
    },
    get textFontFamily() {
      return textFontFamily;
    },
    get textFontSize() {
      return textFontSize;
    },
    set textFontSize(v: number) {
      textFontSize = v;
    },
    get textBold() {
      return textBold;
    },
    get textItalic() {
      return textItalic;
    },
    get textUnderline() {
      return textUnderline;
    },
    get textStrikethrough() {
      return textStrikethrough;
    },
    get textAlign() {
      return textAlign;
    },
    get textActive() {
      return textActive;
    },
    set textActive(v: boolean) {
      textActive = v;
    },
    get cursorStyle(): string {
      if (textActive) return "text";
      if (selectActive) return "default";
      if (removeActive) return "crosshair";
      if (!drawActive && !highlightActive) return "default";
      if (highlightActive) return "crosshair";
      if (shapesPickerActive) return "default";
      if (activeTool === "freehand") return "crosshair";

      const svgs: Record<string, string> = {
        square:
          "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='24' height='24'%3E%3Crect x='4' y='4' width='16' height='16' rx='2' fill='none' stroke='black' stroke-width='2'/%3E%3C/svg%3E",
        circle:
          "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='24' height='24'%3E%3Ccircle cx='12' cy='12' r='8' fill='none' stroke='black' stroke-width='2'/%3E%3C/svg%3E",
        triangle:
          "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='24' height='24'%3E%3Cpolygon points='12,4 20,20 4,20' fill='none' stroke='black' stroke-width='2'/%3E%3C/svg%3E",
        line: "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='24' height='24'%3E%3Cline x1='4' y1='12' x2='20' y2='12' stroke='black' stroke-width='2'/%3E%3C/svg%3E",
        arrow:
          "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='24' height='24'%3E%3Cline x1='4' y1='12' x2='20' y2='12' stroke='black' stroke-width='2'/%3E%3Cpolyline points='14,6 20,12 14,18' fill='none' stroke='black' stroke-width='2'/%3E%3C/svg%3E",
        "bidirectional-arrow":
          "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='24' height='24'%3E%3Cpolyline points='7,6 1,12 7,18' fill='none' stroke='black' stroke-width='2'/%3E%3Cline x1='1' y1='12' x2='23' y2='12' stroke='black' stroke-width='2'/%3E%3Cpolyline points='17,6 23,12 17,18' fill='none' stroke='black' stroke-width='2'/%3E%3C/svg%3E",
      };
      const svg = svgs[activeTool];
      if (svg) return `url('${svg}') 12 12, crosshair`;
      return "crosshair";
    },
    get selectActive() {
      return selectActive;
    },
    set selectActive(v: boolean) {
      selectActive = v;
    },
    get removeActive() {
      return removeActive;
    },
    set removeActive(v: boolean) {
      removeActive = v;
    },
    get strokesHidden() {
      return strokesHidden;
    },
    set strokesHidden(v: boolean) {
      strokesHidden = v;
    },
    get shapesPickerActive() {
      return shapesPickerActive;
    },
    set shapesPickerActive(v: boolean) {
      shapesPickerActive = v;
    },
    get displayWidth() {
      return displayWidth;
    },
    set displayWidth(v: number) {
      displayWidth = v;
    },
    get displayHeight() {
      return displayHeight;
    },
    set displayHeight(v: number) {
      displayHeight = v;
    },
    get currentPage() {
      return currentPage;
    },
    get pageMax() {
      return pageMax;
    },
    get hasUnapplied() {
      return strokes.length > 0 || sessionHasStrokes;
    },
    toggleDraw,
    initPages,
    switchPage,
    collectAllPageStrokes,
    updatePageDimensions,
    migratePath,
    migrateFolderPath,
    setDrawColor,
    setCustomColor,
    setDrawThickness,
    setDrawOpacity,
    startStroke,
    addPoint,
    endStroke,
    undoLastStroke,
    deleteSelectedShape,
    clearAllStrokes,
    discardFileStrokes,
    insertSignature,
    findStrokeAt,
    deleteStrokeAt,
    moveStrokeBy,
    moveSelectedStrokesBy,
    findStrokesInRect,
    selectShapes,
    switchFile,
    cleanup,
    setActiveTool,
    deactivateTools,
    setFillShapes,
    setPathMode,
    selectShape,
    updateShape,
    updateText,
    placeText,
    placeTextSized,
    toggleSelectedShapeFill,
    placeShape,
    placeShapeSized,
    placeLine,
    endPathLine,
    toggleHighlight,
    setHighlightColor,
    setHighlightCustomColor,
    setHighlightThickness,
    setHighlightOpacity,
    setHighlightMode,
    startHighlightStroke,
    addHighlightPoint,
    endHighlightStroke,
    placeHighlightLine,
    setTextColor,
    setTextBgColor,
    setTextBgEnabled,
    setTextCustomColor,
    setTextFontFamily,
    setTextFontSize,
    setTextBold,
    setTextItalic,
    setTextUnderline,
    setTextStrikethrough,
    setTextAlign,
  };
}

export type MarkupStore = typeof markup;
export const markup = createMarkupStore();
