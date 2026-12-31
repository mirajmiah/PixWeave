import {
  BorderStyle,
  Document,
  Packer,
  Paragraph,
  Table,
  TableCell,
  TableLayoutType,
  TableRow,
  TextRun,
  WidthType,
} from 'docx';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { ImageRotation, UploadedImage } from '../types/image';
import { loadImageElement } from './imageUtils';
import { sanitizeFilename, triggerBlobDownload, yieldToBrowser } from './format';

export interface OcrLanguageOption {
  code: string;
  label: string;
  nativeName: string;
}

export const OCR_LANGUAGES: OcrLanguageOption[] = [
  { code: 'eng', label: 'English', nativeName: 'English' },
  { code: 'hin', label: 'Hindi', nativeName: 'हिन्दी' },
  { code: 'ben', label: 'Bengali', nativeName: 'বাংলা' },
  { code: 'eng+hin', label: 'English + Hindi', nativeName: 'EN + हिं' },
  { code: 'eng+ben', label: 'English + Bengali', nativeName: 'EN + বাং' },
  { code: 'spa', label: 'Spanish', nativeName: 'Español' },
  { code: 'fra', label: 'French', nativeName: 'Français' },
  { code: 'deu', label: 'German', nativeName: 'Deutsch' },
  { code: 'por', label: 'Portuguese', nativeName: 'Português' },
  { code: 'ara', label: 'Arabic', nativeName: 'العربية' },
  { code: 'rus', label: 'Russian', nativeName: 'Русский' },
  { code: 'chi_sim', label: 'Chinese (Simplified)', nativeName: '简体中文' },
  { code: 'jpn', label: 'Japanese', nativeName: '日本語' },
  { code: 'tam', label: 'Tamil', nativeName: 'தமிழ்' },
  { code: 'tel', label: 'Telugu', nativeName: 'తెలుగు' },
  { code: 'mar', label: 'Marathi', nativeName: 'मराठी' },
];

export type OcrLayoutMode = 'auto' | 'table';

export interface OcrEditSettings {
  rotation: ImageRotation;
  straightenAngle: number; // -45..45 fine tilt degrees
  brightness: number; // 50 to 150 (100 = normal)
  contrast: number; // 50 to 200 (100 = normal)
  grayscale: boolean;
  cleanTableGrid: boolean;
  layoutMode: OcrLayoutMode;
  /** Crop percentages 0..100 */
  cropTop: number;
  cropBottom: number;
  cropLeft: number;
  cropRight: number;
}

export const DEFAULT_OCR_EDIT: OcrEditSettings = {
  rotation: 0,
  straightenAngle: 0,
  brightness: 100,
  contrast: 120,
  grayscale: true,
  cleanTableGrid: true,
  layoutMode: 'auto',
  cropTop: 0,
  cropBottom: 0,
  cropLeft: 0,
  cropRight: 0,
};

export interface OcrImageResult {
  imageId: string;
  filename: string;
  text: string;
  confidence: number;
  tablesDetected: number;
}

interface DetectedImageTable {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  xLines: number[]; // sorted ascending
  yLines: number[]; // sorted ascending
}

type ImageRegion =
  | { kind: 'table'; y1: number; y2: number; table: DetectedImageTable }
  | { kind: 'text'; y1: number; y2: number };

function clusterIndices(vals: number[], tol = 10): number[] {
  if (vals.length === 0) return [];
  const sorted = [...vals].sort((a, b) => a - b);
  const groups: number[][] = [[sorted[0]]];
  for (let i = 1; i < sorted.length; i++) {
    const last = groups[groups.length - 1];
    if (sorted[i] - last[last.length - 1] <= tol) {
      last.push(sorted[i]);
    } else {
      groups.push([sorted[i]]);
    }
  }
  return groups.map((g) => Math.round(g.reduce((a, b) => a + b, 0) / g.length));
}

function enhanceLuminance(canvas: HTMLCanvasElement): Uint8ClampedArray {
  const ctx = canvas.getContext('2d')!;
  const w = canvas.width;
  const h = canvas.height;
  const imgData = ctx.getImageData(0, 0, w, h);
  const d = imgData.data;

  // Convert to crisp luminance & whiten light-gray shaded cell fills (e.g. table headers > 188 -> 255)
  const gray = new Uint8ClampedArray(w * h);
  for (let i = 0, p = 0; i < w * h; i++, p += 4) {
    const lum = 0.2126 * d[p] + 0.7152 * d[p + 1] + 0.0722 * d[p + 2];
    let val: number;
    if (lum >= 188) {
      val = 255;
    } else if (lum <= 50) {
      val = Math.round(lum * 0.5);
    } else {
      val = Math.round(25 + ((lum - 50) / 138) * 220);
    }
    gray[i] = val;
  }

  // Light unsharp-style edge sharpening so upscaled letters stay crisp
  const sharp = new Uint8ClampedArray(gray);
  for (let y = 1; y < h - 1; y++) {
    const row = y * w;
    for (let x = 1; x < w - 1; x++) {
      const idx = row + x;
      const c = gray[idx];
      if (c === 255) continue;
      const avg = (gray[idx - 1] + gray[idx + 1] + gray[idx - w] + gray[idx + w]) * 0.25;
      sharp[idx] = Math.max(0, Math.min(255, Math.round(c + (c - avg) * 0.45)));
    }
  }

  for (let i = 0, p = 0; i < w * h; i++, p += 4) {
    const v = sharp[i];
    d[p] = v;
    d[p + 1] = v;
    d[p + 2] = v;
    d[p + 3] = 255;
  }
  ctx.putImageData(imgData, 0, 0);
  return sharp;
}

/**
 * Finds the exact horizontal span [x1..x2] covered by a row's dark horizontal border line.
 */
function findRowHorizontalSpan(
  gray: Uint8ClampedArray,
  w: number,
  y: number,
  darkThresh: number
): { x1: number; x2: number; runLen: number } | null {
  const rowOff = y * w;
  let bestLen = 0;
  let bestX1 = 0;
  let bestX2 = 0;

  let x = 0;
  while (x < w) {
    // Allow tiny 1-2px JPEG breaks inside a solid line
    if (gray[rowOff + x] < darkThresh) {
      const start = x;
      let gap = 0;
      while (x < w) {
        if (gray[rowOff + x] < darkThresh) {
          gap = 0;
          x++;
        } else if (gap < 3) {
          gap++;
          x++;
        } else {
          break;
        }
      }
      const end = x - gap - 1;
      const len = end - start + 1;
      if (len > bestLen) {
        bestLen = len;
        bestX1 = start;
        bestX2 = end;
      }
    } else {
      x++;
    }
  }

  if (bestLen < w * 0.42) return null;
  return { x1: bestX1, x2: bestX2, runLen: bestLen };
}

/**
 * Detects one or multiple distinct bordered table grids inside an image,
 * plus the free-text vertical strips above/between/below them (e.g. "Page 21 of 38", headings).
 */
function detectImageTablesAndRegions(
  gray: Uint8ClampedArray,
  w: number,
  h: number
): { regions: ImageRegion[]; tableCount: number } {
  const darkThresh = 168;

  // 1. Find all strong horizontal border rows
  const hCandidates: { y: number; x1: number; x2: number }[] = [];
  for (let y = 0; y < h; y++) {
    const span = findRowHorizontalSpan(gray, w, y, darkThresh);
    if (span) hCandidates.push({ y, x1: span.x1, x2: span.x2 });
  }

  if (hCandidates.length < 3) {
    return { regions: [{ kind: 'text', y1: 0, y2: h }], tableCount: 0 };
  }

  // Cluster adjacent pixel rows belonging to the same border stroke (within 10px)
  const hLineClusters: { y: number; x1: number; x2: number }[][] = [[hCandidates[0]]];
  for (let i = 1; i < hCandidates.length; i++) {
    const last = hLineClusters[hLineClusters.length - 1];
    if (hCandidates[i].y - last[last.length - 1].y <= 10) {
      last.push(hCandidates[i]);
    } else {
      hLineClusters.push([hCandidates[i]]);
    }
  }

  const hLines = hLineClusters.map((grp) => ({
    y: Math.round(grp.reduce((s, r) => s + r.y, 0) / grp.length),
    x1: Math.min(...grp.map((r) => r.x1)),
    x2: Math.max(...grp.map((r) => r.x2)),
  }));

  // 2. Helper: find vertical border X-positions that are continuously dark across [y1..y2]
  const findVerticalDividers = (y1: number, y2: number, minX: number, maxX: number): number[] => {
    const spanH = y2 - y1;
    if (spanH < 18) return [];
    const hitCols: number[] = [];
    for (let x = Math.max(0, minX - 4); x <= Math.min(w - 1, maxX + 4); x++) {
      let dark = 0;
      for (let y = y1; y <= y2; y++) {
        // Check 3px window horizontally to tolerate tiny anti-aliasing shifts
        if (
          gray[y * w + x] < darkThresh ||
          (x > 0 && gray[y * w + x - 1] < darkThresh) ||
          (x + 1 < w && gray[y * w + x + 1] < darkThresh)
        ) {
          dark++;
        }
      }
      if (dark >= spanH * 0.78) {
        hitCols.push(x);
      }
    }
    return clusterIndices(hitCols, 14);
  };

  // 3. Group consecutive connected horizontal rows into distinct tables
  const tables: DetectedImageTable[] = [];
  let segStart = 0;

  while (segStart < hLines.length - 1) {
    // Check if the band [hLines[segStart]..hLines[segStart+1]] has vertical table dividers
    const firstBandCols = findVerticalDividers(
      hLines[segStart].y + 2,
      hLines[segStart + 1].y - 2,
      Math.min(hLines[segStart].x1, hLines[segStart + 1].x1),
      Math.max(hLines[segStart].x2, hLines[segStart + 1].x2)
    );

    if (firstBandCols.length < 3 || hLines[segStart + 1].y - hLines[segStart].y < 18) {
      segStart++;
      continue;
    }

    let segEnd = segStart + 1;
    while (segEnd < hLines.length - 1) {
      const gap = hLines[segEnd + 1].y - hLines[segEnd].y;
      if (gap < 18 || gap > Math.max(220, h * 0.25)) break;
      const nextCols = findVerticalDividers(
        hLines[segEnd].y + 2,
        hLines[segEnd + 1].y - 2,
        Math.min(hLines[segEnd].x1, hLines[segEnd + 1].x1),
        Math.max(hLines[segEnd].x2, hLines[segEnd + 1].x2)
      );
      if (nextCols.length < 3) break;
      segEnd++;
    }

    const rowCount = segEnd - segStart;
    if (rowCount >= 2) {
      const tLines = hLines.slice(segStart, segEnd + 1);
      const minY = tLines[0].y;
      const maxY = tLines[tLines.length - 1].y;
      const minX = Math.min(...tLines.map((l) => l.x1));
      const maxX = Math.max(...tLines.map((l) => l.x2));

      // Collect consensus vertical column dividers across the entire table
      const allVHits: number[] = [];
      for (let r = 0; r < tLines.length - 1; r++) {
        const cols = findVerticalDividers(tLines[r].y + 2, tLines[r + 1].y - 2, minX, maxX);
        allVHits.push(...cols);
      }
      const xClusters = clusterIndices(allVHits, 16);
      // Keep only vertical dividers present in at least 50% of rows
      const xLines = xClusters.filter((xc) => {
        let count = 0;
        for (let r = 0; r < tLines.length - 1; r++) {
          const y1 = tLines[r].y + 3;
          const y2 = tLines[r + 1].y - 3;
          const spanH = Math.max(1, y2 - y1);
          let dark = 0;
          for (let y = y1; y <= y2; y++) {
            let hit = false;
            for (let dx = -5; dx <= 5; dx++) {
              const xx = xc + dx;
              if (xx >= 0 && xx < w && gray[y * w + xx] < darkThresh) {
                hit = true;
                break;
              }
            }
            if (hit) dark++;
          }
          if (dark >= spanH * 0.72) count++;
        }
        return count >= Math.max(2, Math.floor((tLines.length - 1) * 0.5));
      });

      if (xLines.length >= 3) {
        tables.push({
          minX: xLines[0],
          maxX: xLines[xLines.length - 1],
          minY,
          maxY,
          xLines,
          yLines: tLines.map((l) => l.y),
        });
      }
    }

    segStart = segEnd + 1;
  }

  if (tables.length === 0) {
    return { regions: [{ kind: 'text', y1: 0, y2: h }], tableCount: 0 };
  }

  // Build ordered vertical regions: free-text strips + detected tables
  const regions: ImageRegion[] = [];
  let cursorY = 0;
  for (const tbl of tables) {
    if (tbl.minY - cursorY > 18) {
      regions.push({ kind: 'text', y1: cursorY, y2: tbl.minY - 2 });
    }
    regions.push({ kind: 'table', y1: tbl.minY, y2: tbl.maxY, table: tbl });
    cursorY = tbl.maxY + 2;
  }
  if (h - cursorY > 18) {
    regions.push({ kind: 'text', y1: cursorY, y2: h });
  }

  return { regions, tableCount: tables.length };
}

function hasSignificantInk(
  gray: Uint8ClampedArray,
  w: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number
): boolean {
  let dark = 0;
  const minDark = 10;
  for (let y = y1; y < y2; y++) {
    const off = y * w;
    for (let x = x1; x < x2; x++) {
      if (gray[off + x] < 175) {
        dark++;
        if (dark >= minDark) return true;
      }
    }
  }
  return false;
}

/**
 * Removes residual long horizontal/vertical lines inside non-table regions only.
 */
function stripResidualStraightLines(canvas: HTMLCanvasElement): void {
  const ctx = canvas.getContext('2d')!;
  const w = canvas.width;
  const h = canvas.height;
  const imgData = ctx.getImageData(0, 0, w, h);
  const d = imgData.data;
  const darkThresh = 165;
  const minHRun = Math.max(120, Math.round(w * 0.2));
  const minVRun = Math.max(100, Math.round(h * 0.2));

  const erase = new Uint8Array(w * h);

  for (let y = 0; y < h; y++) {
    let x = 0;
    while (x < w) {
      if (d[(y * w + x) * 4] < darkThresh) {
        const s = x;
        while (x < w && d[(y * w + x) * 4] < darkThresh) x++;
        if (x - s >= minHRun) {
          for (let rx = s; rx < x; rx++) {
            for (let ey = Math.max(0, y - 1); ey <= Math.min(h - 1, y + 1); ey++) {
              erase[ey * w + rx] = 1;
            }
          }
        }
      } else {
        x++;
      }
    }
  }

  for (let x = 0; x < w; x++) {
    let y = 0;
    while (y < h) {
      if (d[(y * w + x) * 4] < darkThresh) {
        const s = y;
        while (y < h && d[(y * w + x) * 4] < darkThresh) y++;
        if (y - s >= minVRun) {
          for (let ry = s; ry < y; ry++) {
            for (let ex = Math.max(0, x - 1); ex <= Math.min(w - 1, x + 1); ex++) {
              erase[ry * w + ex] = 1;
            }
          }
        }
      } else {
        y++;
      }
    }
  }

  for (let i = 0, p = 0; i < w * h; i++, p += 4) {
    if (erase[i]) {
      d[p] = 255;
      d[p + 1] = 255;
      d[p + 2] = 255;
    }
  }
  ctx.putImageData(imgData, 0, 0);
}

/**
 * Crops a rectangular region strictly inside borders and wraps it with a pure white margin
 * so Tesseract LSTM recognizes single words, numbers, codes, and headings accurately.
 */
async function cropRegionToPngBlob(
  srcCanvas: HTMLCanvasElement,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  whitePadding = 22,
  minHeightPx = 0
): Promise<Blob | null> {
  const cw = Math.max(1, Math.round(x2 - x1));
  const ch = Math.max(1, Math.round(y2 - y1));
  if (cw < 4 || ch < 4) return null;

  const scale = minHeightPx > 0 && ch < minHeightPx ? Math.min(2.0, minHeightPx / ch) : 1;
  const dw = Math.round(cw * scale);
  const dh = Math.round(ch * scale);

  const c = document.createElement('canvas');
  c.width = dw + whitePadding * 2;
  c.height = dh + whitePadding * 2;
  const ctx = c.getContext('2d');
  if (!ctx) return null;

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(srcCanvas, x1, y1, cw, ch, whitePadding, whitePadding, dw, dh);

  const blob = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/png'));
  c.width = 0;
  c.height = 0;
  return blob;
}

/**
 * Formats a 2D array of OCR cell strings into a cleanly padded, ruler-straight pipe table.
 */
function formatAlignedPipeTable(rows: string[][]): string {
  if (rows.length === 0) return '';
  const colCount = Math.max(...rows.map((r) => r.length));
  const colWidths = new Array<number>(colCount).fill(1);
  for (const row of rows) {
    for (let c = 0; c < colCount; c++) {
      const len = (row[c] ?? '').length;
      if (len > colWidths[c]) colWidths[c] = len;
    }
  }
  return rows
    .map(
      (row) =>
        '| ' +
        Array.from({ length: colCount }, (_, c) => (row[c] ?? '').padEnd(colWidths[c], ' ')).join(
          ' | '
        ) +
        ' |'
    )
    .join('\n');
}

function cleanCellText(raw: string): string {
  return raw
    .replace(/\r?\n+/g, ' ')
    .replace(/^[\s|\[\]•]+/, '')
    .replace(/[\s|\[\]]+$/, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

async function prepareEnhancedCanvas(
  previewUrl: string,
  edit: OcrEditSettings
): Promise<{ canvas: HTMLCanvasElement; gray: Uint8ClampedArray }> {
  const img = await loadImageElement(previewUrl);
  const srcW = img.naturalWidth;
  const srcH = img.naturalHeight;

  const isSwapped = edit.rotation === 90 || edit.rotation === 270;
  const rotW = isSwapped ? srcH : srcW;
  const rotH = isSwapped ? srcW : srcH;

  const rotCanvas = document.createElement('canvas');
  rotCanvas.width = rotW;
  rotCanvas.height = rotH;
  const rctx = rotCanvas.getContext('2d');
  if (!rctx) throw new Error('Could not initialize canvas context.');

  rctx.fillStyle = '#ffffff';
  rctx.fillRect(0, 0, rotW, rotH);
  rctx.save();
  rctx.translate(rotW / 2, rotH / 2);
  rctx.rotate(((edit.rotation + (edit.straightenAngle || 0)) * Math.PI) / 180);
  rctx.drawImage(img, -srcW / 2, -srcH / 2);
  rctx.restore();

  const leftPx = Math.round((Math.min(90, Math.max(0, edit.cropLeft)) / 100) * rotW);
  const rightPx = Math.round((Math.min(90, Math.max(0, edit.cropRight)) / 100) * rotW);
  const topPx = Math.round((Math.min(90, Math.max(0, edit.cropTop)) / 100) * rotH);
  const bottomPx = Math.round((Math.min(90, Math.max(0, edit.cropBottom)) / 100) * rotH);

  const cropW = Math.max(10, rotW - leftPx - rightPx);
  const cropH = Math.max(10, rotH - topPx - bottomPx);

  // Upscale low/medium resolution screenshots & tables so small text reaches crisp LSTM cap-height
  const longestSide = Math.max(cropW, cropH);
  let upscale = 1;
  if (longestSide < 1200) upscale = 2.5;
  else if (longestSide < 2200) upscale = Math.min(2.2, 2600 / longestSide);

  const outW = Math.max(10, Math.round(cropW * upscale));
  const outH = Math.max(10, Math.round(cropH * upscale));

  const outCanvas = document.createElement('canvas');
  outCanvas.width = outW;
  outCanvas.height = outH;
  const ctx = outCanvas.getContext('2d');
  if (!ctx) throw new Error('Could not initialize canvas context.');

  const filters = [
    `brightness(${edit.brightness}%)`,
    `contrast(${edit.contrast}%)`,
    edit.grayscale ? 'grayscale(100%)' : '',
  ]
    .filter(Boolean)
    .join(' ');
  ctx.filter = filters;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, outW, outH);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(rotCanvas, leftPx, topPx, cropW, cropH, 0, 0, outW, outH);

  rotCanvas.width = 0;
  rotCanvas.height = 0;
  ctx.filter = 'none';

  const gray = enhanceLuminance(outCanvas);
  return { canvas: outCanvas, gray };
}

export async function runOcrOnImages(
  images: UploadedImage[],
  language: string,
  editsById: Record<string, OcrEditSettings>,
  onProgress?: (state: {
    currentImage: number;
    totalImages: number;
    status: string;
    pct: number;
  }) => void
): Promise<OcrImageResult[]> {
  if (images.length === 0) {
    throw new Error('Please upload at least one image first.');
  }

  onProgress?.({
    currentImage: 0,
    totalImages: images.length,
    status: `Loading OCR engine (${language})...`,
    pct: 5,
  });

  const Tesseract = await import('tesseract.js');
  const PSM = Tesseract.PSM;
  let suppressWorkerLogger = false;
  let currentIdx = 0;

  const worker = await Tesseract.createWorker(language, 1, {
    logger: (m) => {
      if (suppressWorkerLogger) return;
      if (m.status === 'recognizing text') {
        const pct = Math.round((m.progress || 0) * 100);
        onProgress?.({
          currentImage: currentIdx + 1,
          totalImages: images.length,
          status: `Recognizing text (${pct}%)...`,
          pct,
        });
      } else if (m.status) {
        const pct = Math.round((m.progress || 0) * 100);
        onProgress?.({
          currentImage: currentIdx + 1,
          totalImages: images.length,
          status: `${m.status} (${pct}%)...`,
          pct,
        });
      }
    },
  });

  const results: OcrImageResult[] = [];

  try {
    for (let i = 0; i < images.length; i++) {
      currentIdx = i;
      const img = images[i];
      const edit = editsById[img.id] ?? DEFAULT_OCR_EDIT;

      onProgress?.({
        currentImage: i + 1,
        totalImages: images.length,
        status: `Enhancing & analyzing "${img.name}"...`,
        pct: 8,
      });

      const { canvas, gray } = await prepareEnhancedCanvas(img.previewUrl, edit);
      const w = canvas.width;
      const h = canvas.height;

      const { regions, tableCount } = edit.cleanTableGrid
        ? detectImageTablesAndRegions(gray, w, h)
        : { regions: [{ kind: 'text' as const, y1: 0, y2: h }], tableCount: 0 };

      let finalText = '';
      let avgConfidence = 0;

      if (tableCount > 0) {
        // REAL CELL-BY-CELL TABLE OCR: zero `[` / `|` border artifacts, exact rows & columns!
        suppressWorkerLogger = true;
        const outputBlocks: string[] = [];
        const confSamples: number[] = [];

        // Count total work items (cells + text strips) for smooth progress bar
        let totalUnits = 0;
        for (const r of regions) {
          if (r.kind === 'table') {
            totalUnits += (r.table.yLines.length - 1) * (r.table.xLines.length - 1);
          } else {
            totalUnits += 1;
          }
        }
        let doneUnits = 0;

        for (const region of regions) {
          if (region.kind === 'text') {
            doneUnits++;
            if (hasSignificantInk(gray, w, 0, region.y1, w, region.y2)) {
              const stripBlob = await cropRegionToPngBlob(canvas, 0, region.y1, w, region.y2, 24);
              if (stripBlob) {
                await worker.setParameters({
                  tessedit_pageseg_mode: PSM.AUTO,
                  preserve_interword_spaces: '1',
                  user_defined_dpi: '300',
                });
                const { data } = await worker.recognize(stripBlob);
                const txt = (data.text || '')
                  .replace(/[ \t]+\n/g, '\n')
                  .replace(/\n{3,}/g, '\n\n')
                  .trim();
                if (txt) {
                  outputBlocks.push(txt);
                  if (data.confidence > 0) confSamples.push(data.confidence);
                }
              }
            }
            onProgress?.({
              currentImage: i + 1,
              totalImages: images.length,
              status: `Extracting table & headings (${doneUnits}/${totalUnits})...`,
              pct: Math.min(98, Math.round(10 + (doneUnits / Math.max(1, totalUnits)) * 88)),
            });
          } else {
            const tbl = region.table;
            const tableRows: string[][] = [];

            for (let r = 0; r < tbl.yLines.length - 1; r++) {
              const rowCells: string[] = [];
              // Trim strictly inside border lines so zero black border pixels survive!
              const insetY = 6;
              const y1 = Math.min(h - 1, tbl.yLines[r] + insetY);
              const y2 = Math.max(y1 + 1, tbl.yLines[r + 1] - insetY);
              const isMultiLineHeight = y2 - y1 > 105;

              await worker.setParameters({
                tessedit_pageseg_mode: isMultiLineHeight ? PSM.SINGLE_BLOCK : PSM.SINGLE_LINE,
                preserve_interword_spaces: '1',
                user_defined_dpi: '300',
              });

              for (let c = 0; c < tbl.xLines.length - 1; c++) {
                doneUnits++;
                const insetX = 6;
                const x1 = Math.min(w - 1, tbl.xLines[c] + insetX);
                const x2 = Math.max(x1 + 1, tbl.xLines[c + 1] - insetX);

                if (!hasSignificantInk(gray, w, x1, y1, x2, y2)) {
                  rowCells.push('');
                  continue;
                }

                const cellBlob = await cropRegionToPngBlob(canvas, x1, y1, x2, y2, 22, 56);
                if (!cellBlob) {
                  rowCells.push('');
                  continue;
                }

                const { data } = await worker.recognize(cellBlob);
                rowCells.push(cleanCellText(data.text || ''));
                if (data.confidence > 0) confSamples.push(data.confidence);
              }

              if (rowCells.some((cell) => cell.length > 0)) {
                tableRows.push(rowCells);
              }

              onProgress?.({
                currentImage: i + 1,
                totalImages: images.length,
                status: `Reading table row ${r + 1}/${tbl.yLines.length - 1}...`,
                pct: Math.min(98, Math.round(10 + (doneUnits / Math.max(1, totalUnits)) * 88)),
              });
              await yieldToBrowser();
            }

            if (tableRows.length > 0) {
              outputBlocks.push(formatAlignedPipeTable(tableRows));
            }
          }
        }

        suppressWorkerLogger = false;
        finalText = outputBlocks.join('\n\n');
        avgConfidence =
          confSamples.length > 0
            ? Math.round(confSamples.reduce((a, b) => a + b, 0) / confSamples.length)
            : 0;
      } else {
        // Standard full-page OCR (prose, notes, screenshots, Hindi/Bengali)
        if (edit.cleanTableGrid) stripResidualStraightLines(canvas);
        const preparedBlob = await new Promise<Blob>((resolve, reject) => {
          canvas.toBlob(
            (b) => (b ? resolve(b) : reject(new Error('Failed to prepare image for OCR.'))),
            'image/png'
          );
        });

        await worker.setParameters({
          tessedit_pageseg_mode: edit.layoutMode === 'table' ? PSM.SINGLE_BLOCK : PSM.AUTO,
          preserve_interword_spaces: '1',
          user_defined_dpi: '300',
        });

        const { data } = await worker.recognize(preparedBlob);
        finalText = (data.text || '')
          .replace(/[ \t]+\n/g, '\n')
          .replace(/\n{3,}/g, '\n\n')
          .trim();
        avgConfidence = Math.round(data.confidence || 0);
      }

      canvas.width = 0;
      canvas.height = 0;

      results.push({
        imageId: img.id,
        filename: img.name,
        text: finalText,
        confidence: avgConfidence,
        tablesDetected: tableCount,
      });

      await yieldToBrowser();
    }
  } finally {
    await worker.terminate();
  }

  return results;
}

export function combineOcrResults(results: OcrImageResult[]): string {
  if (results.length === 0) return '';
  if (results.length === 1) return results[0].text;
  return results
    .map(
      (res, idx) =>
        `--- Page ${idx + 1}: ${res.filename} ---\n\n${res.text || '(No readable text detected)'}`
    )
    .join('\n\n\n');
}

/**
 * Converts aligned pipe-table text (`| A | B |`) into TSV so users can paste directly into Excel / Sheets.
 */
export function convertPipeTablesToTsv(text: string): string {
  return text
    .split(/\r?\n/)
    .map((line) => {
      const trimmed = line.trim();
      if (trimmed.startsWith('|') && trimmed.endsWith('|') && trimmed.length > 2) {
        return trimmed
          .slice(1, -1)
          .split('|')
          .map((cell) => cell.trim())
          .join('\t');
      }
      return line;
    })
    .join('\n');
}

export function exportTextAsTxt(text: string, filenameBase = 'extracted-text'): void {
  const safe = sanitizeFilename(filenameBase, 'extracted-text');
  const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
  triggerBlobDownload(blob, `${safe}.txt`);
}

function isPipeTableLine(line: string): boolean {
  const t = line.trim();
  return t.startsWith('|') && t.endsWith('|') && t.includes(' | ');
}

function parsePipeCells(line: string): string[] {
  return line
    .trim()
    .slice(1, -1)
    .split('|')
    .map((c) => c.trim());
}

/**
 * Exports extracted text as a real Microsoft Word `.DOCX`.
 * Any aligned pipe-table blocks (`| col | col |`) become real bordered Word tables!
 */
export async function exportTextAsDocx(
  text: string,
  filenameBase = 'extracted-text'
): Promise<void> {
  const safe = sanitizeFilename(filenameBase, 'extracted-text');
  const lines = text.split(/\r?\n/);
  const children: (Paragraph | Table)[] = [];

  let i = 0;
  while (i < lines.length) {
    if (isPipeTableLine(lines[i])) {
      const rowsData: string[][] = [];
      while (i < lines.length && isPipeTableLine(lines[i])) {
        rowsData.push(parsePipeCells(lines[i]));
        i++;
      }
      const colCount = Math.max(...rowsData.map((r) => r.length));
      // Weight column widths by max text length so Paper Name gets wider space than Day/UPID
      const weights = Array.from({ length: colCount }, (_, c) =>
        Math.max(4, ...rowsData.map((r) => (r[c] ?? '').length))
      );
      const totalW = weights.reduce((a, b) => a + b, 0);
      const pcts = weights.map((w) => Math.max(6, Math.round((w / totalW) * 100)));
      const diff = 100 - pcts.reduce((a, b) => a + b, 0);
      if (pcts.length > 0 && diff !== 0) pcts[0] = Math.max(5, pcts[0] + diff);

      children.push(
        new Table({
          layout: TableLayoutType.FIXED,
          width: { size: 100, type: WidthType.PERCENTAGE },
          rows: rowsData.map(
            (r) =>
              new TableRow({
                children: Array.from({ length: colCount }, (_, c) =>
                  new TableCell({
                    width: { size: pcts[c], type: WidthType.PERCENTAGE },
                    margins: { top: 40, bottom: 40, left: 60, right: 60 },
                    borders: {
                      top: { style: BorderStyle.SINGLE, size: 4, color: '1E293B' },
                      bottom: { style: BorderStyle.SINGLE, size: 4, color: '1E293B' },
                      left: { style: BorderStyle.SINGLE, size: 4, color: '1E293B' },
                      right: { style: BorderStyle.SINGLE, size: 4, color: '1E293B' },
                    },
                    children: [
                      new Paragraph({
                        spacing: { before: 0, after: 0 },
                        children: [new TextRun({ text: r[c] ?? '', size: 18, font: 'Calibri' })],
                      }),
                    ],
                  })
                ),
              })
          ),
        })
      );
      children.push(new Paragraph({ spacing: { after: 120 } }));
    } else {
      children.push(
        new Paragraph({
          spacing: { after: 60 },
          children: [new TextRun({ text: lines[i], size: 20, font: 'Calibri' })],
        })
      );
      i++;
    }
  }

  const doc = new Document({
    sections: [
      {
        properties: {
          page: { margin: { top: 540, bottom: 540, left: 540, right: 540 } },
        },
        children,
      },
    ],
  });

  const blob = await Packer.toBlob(doc);
  triggerBlobDownload(blob, `${safe}.docx`);
}

function hasNonAsciiChars(text: string): boolean {
  return /[^\x00-\x7F]/.test(text);
}

export async function buildTextPdf(
  text: string,
  filenameBase = 'extracted-text'
): Promise<{ blob: Blob; filename: string }> {
  const safe = sanitizeFilename(filenameBase, 'extracted-text');
  const pdfDoc = await PDFDocument.create();
  const hasTables = text.split(/\r?\n/).some(isPipeTableLine);
  const pageW = hasTables ? 841.89 : 595.28; // Landscape A4 when wide tables exist!
  const pageH = hasTables ? 595.28 : 841.89;
  const margin = 36;

  if (!hasNonAsciiChars(text)) {
    const font = await pdfDoc.embedFont(hasTables ? StandardFonts.Courier : StandardFonts.Helvetica);
    const fontSize = hasTables ? 8.2 : 11;
    const lineHeight = hasTables ? 12.5 : 16;
    const maxWidth = pageW - margin * 2;

    const rawLines = text.split(/\r?\n/);
    const wrappedLines: string[] = [];

    for (const rawLine of rawLines) {
      if (!rawLine.trim()) {
        wrappedLines.push('');
        continue;
      }
      if (isPipeTableLine(rawLine) && font.widthOfTextAtSize(rawLine, fontSize) <= maxWidth) {
        wrappedLines.push(rawLine);
        continue;
      }
      const words = rawLine.split(' ');
      let current = '';
      for (const word of words) {
        const test = current ? `${current} ${word}` : word;
        if (font.widthOfTextAtSize(test, fontSize) <= maxWidth) {
          current = test;
        } else {
          if (current) wrappedLines.push(current);
          current = word;
        }
      }
      if (current) wrappedLines.push(current);
    }

    let page = pdfDoc.addPage([pageW, pageH]);
    let y = pageH - margin;

    for (const line of wrappedLines) {
      if (y < margin + lineHeight) {
        page = pdfDoc.addPage([pageW, pageH]);
        y = pageH - margin;
      }
      if (line) {
        page.drawText(line, {
          x: margin,
          y,
          size: fontSize,
          font,
          color: rgb(0.08, 0.1, 0.16),
        });
      }
      y -= lineHeight;
    }
  } else {
    // Unicode-safe Canvas rendering (supports Hindi, Bengali, Arabic, Chinese, Japanese, etc.)
    const scale = 2;
    const cW = Math.round(pageW * scale);
    const cH = Math.round(pageH * scale);
    const pad = Math.round(margin * scale);
    const fontSize = (hasTables ? 9 : 12) * scale;
    const lineH = (hasTables ? 14 : 19) * scale;
    const maxW = cW - pad * 2;
    const fontSpec = hasTables
      ? `${fontSize}px "Cascadia Mono", "Consolas", "Noto Sans", monospace`
      : `${fontSize}px "Noto Sans", "Segoe UI", "Inter", sans-serif`;

    const measureCanvas = document.createElement('canvas');
    const mctx = measureCanvas.getContext('2d');
    if (!mctx) throw new Error('Could not initialize canvas for Unicode PDF export.');
    mctx.font = fontSpec;

    const wrapped: string[] = [];
    for (const rawLine of text.split(/\r?\n/)) {
      if (!rawLine.trim()) {
        wrapped.push('');
        continue;
      }
      if (isPipeTableLine(rawLine) && mctx.measureText(rawLine).width <= maxW) {
        wrapped.push(rawLine);
        continue;
      }
      const words = rawLine.split(' ');
      let cur = '';
      for (const word of words) {
        const test = cur ? `${cur} ${word}` : word;
        if (mctx.measureText(test).width <= maxW) {
          cur = test;
        } else {
          if (cur) wrapped.push(cur);
          cur = word;
        }
      }
      if (cur) wrapped.push(cur);
    }

    const linesPerPage = Math.floor((cH - pad * 2) / lineH);
    for (let i = 0; i < Math.max(1, wrapped.length); i += linesPerPage) {
      const slice = wrapped.slice(i, i + linesPerPage);
      const canvas = document.createElement('canvas');
      canvas.width = cW;
      canvas.height = cH;
      const ctx = canvas.getContext('2d')!;
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, cW, cH);
      ctx.fillStyle = '#0f172a';
      ctx.font = fontSpec;
      ctx.textBaseline = 'top';

      slice.forEach((line, idx) => {
        if (line) ctx.fillText(line, pad, pad + idx * lineH);
      });

      const blob = await new Promise<Blob>((resolve, reject) =>
        canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('PDF render failed.'))), 'image/jpeg', 0.92)
      );
      canvas.width = 0;
      canvas.height = 0;

      const bytes = new Uint8Array(await blob.arrayBuffer());
      const embedded = await pdfDoc.embedJpg(bytes);
      const page = pdfDoc.addPage([pageW, pageH]);
      page.drawImage(embedded, { x: 0, y: 0, width: pageW, height: pageH });
    }
  }

  const pdfBytes = await pdfDoc.save();
  const blob = new Blob([pdfBytes.slice().buffer as ArrayBuffer], { type: 'application/pdf' });
  return { blob, filename: `${safe}.pdf` };
}

export async function exportTextAsPdf(
  text: string,
  filenameBase = 'extracted-text'
): Promise<void> {
  const { blob, filename } = await buildTextPdf(text, filenameBase);
  triggerBlobDownload(blob, filename);
}
