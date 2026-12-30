import { SupportedOutputFormat, UploadedImage } from '../types/image';
import { loadImageElement } from './imageUtils';

export interface CollageCellRect {
  /** Normalized coordinates 0..1 */
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface CollageLayout {
  id: string;
  name: string;
  category: '2' | '3' | '4' | '5' | '6' | '8' | '9' | 'custom';
  orientation: 'horizontal' | 'vertical' | 'square' | 'grid';
  cells: CollageCellRect[];
}

export interface CollageCanvasPreset {
  id: string;
  label: string;
  width: number;
  height: number;
  ratioLabel: string;
}

export interface CellTransform {
  zoom: number; // 1 to 3
  offsetX: number; // -1 to 1 (relative shift)
  offsetY: number; // -1 to 1
}

export type CollageFitMode = 'fill' | 'fit' | 'crop';

export interface CollageSettings {
  canvasWidth: number;
  canvasHeight: number;
  spacing: number; // px between cells
  outerMargin: number; // px outer padding
  borderWidth: number; // px per-cell border
  borderColor: string;
  cornerRadius: number; // px
  backgroundColor: string;
  transparentBg: boolean;
  fitMode: CollageFitMode;
  outputFormat: SupportedOutputFormat;
  quality: number; // 1..100
}

export const COLLAGE_CANVAS_PRESETS: CollageCanvasPreset[] = [
  { id: 'square', label: 'Square (1:1)', width: 1200, height: 1200, ratioLabel: '1:1' },
  { id: 'portrait', label: 'Portrait (4:5)', width: 1080, height: 1350, ratioLabel: '4:5' },
  { id: 'landscape', label: 'Landscape (16:9)', width: 1920, height: 1080, ratioLabel: '16:9' },
  { id: 'ig-post', label: 'Instagram Post', width: 1080, height: 1080, ratioLabel: '1:1' },
  { id: 'ig-story', label: 'Instagram Story', width: 1080, height: 1920, ratioLabel: '9:16' },
  { id: 'fb-post', label: 'Facebook Post', width: 1200, height: 630, ratioLabel: '1.91:1' },
  { id: 'yt-thumb', label: 'YouTube Thumbnail', width: 1280, height: 720, ratioLabel: '16:9' },
  { id: 'a4', label: 'A4 Print', width: 1240, height: 1754, ratioLabel: 'A4' },
  { id: 'custom', label: 'Custom Size', width: 1200, height: 1200, ratioLabel: 'Custom' },
];

export function buildGridCells(cols: number, rows: number): CollageCellRect[] {
  const safeCols = Math.max(1, Math.min(8, Math.round(cols)));
  const safeRows = Math.max(1, Math.min(8, Math.round(rows)));
  const cells: CollageCellRect[] = [];
  const w = 1 / safeCols;
  const h = 1 / safeRows;
  for (let r = 0; r < safeRows; r++) {
    for (let c = 0; c < safeCols; c++) {
      cells.push({ x: c * w, y: r * h, w, h });
    }
  }
  return cells;
}

export const COLLAGE_LAYOUTS: CollageLayout[] = [
  // 2-image layouts
  {
    id: '2-horiz',
    name: 'Side by Side',
    category: '2',
    orientation: 'horizontal',
    cells: buildGridCells(2, 1),
  },
  {
    id: '2-vert',
    name: 'Top & Bottom',
    category: '2',
    orientation: 'vertical',
    cells: buildGridCells(1, 2),
  },
  // 3-image layouts
  {
    id: '3-horiz',
    name: '3 Columns',
    category: '3',
    orientation: 'horizontal',
    cells: buildGridCells(3, 1),
  },
  {
    id: '3-vert',
    name: '3 Rows',
    category: '3',
    orientation: 'vertical',
    cells: buildGridCells(1, 3),
  },
  {
    id: '3-hero-left',
    name: '1 Large Left + 2 Right',
    category: '3',
    orientation: 'grid',
    cells: [
      { x: 0, y: 0, w: 0.58, h: 1 },
      { x: 0.58, y: 0, w: 0.42, h: 0.5 },
      { x: 0.58, y: 0.5, w: 0.42, h: 0.5 },
    ],
  },
  {
    id: '3-hero-top',
    name: '1 Top + 2 Bottom',
    category: '3',
    orientation: 'grid',
    cells: [
      { x: 0, y: 0, w: 1, h: 0.56 },
      { x: 0, y: 0.56, w: 0.5, h: 0.44 },
      { x: 0.5, y: 0.56, w: 0.5, h: 0.44 },
    ],
  },
  // 4-image layouts
  {
    id: '4-grid',
    name: '2×2 Grid',
    category: '4',
    orientation: 'square',
    cells: buildGridCells(2, 2),
  },
  {
    id: '4-horiz',
    name: '4 Columns',
    category: '4',
    orientation: 'horizontal',
    cells: buildGridCells(4, 1),
  },
  {
    id: '4-vert',
    name: '4 Rows',
    category: '4',
    orientation: 'vertical',
    cells: buildGridCells(1, 4),
  },
  {
    id: '4-hero-top',
    name: '1 Top + 3 Bottom',
    category: '4',
    orientation: 'grid',
    cells: [
      { x: 0, y: 0, w: 1, h: 0.6 },
      { x: 0, y: 0.6, w: 1 / 3, h: 0.4 },
      { x: 1 / 3, y: 0.6, w: 1 / 3, h: 0.4 },
      { x: 2 / 3, y: 0.6, w: 1 / 3, h: 0.4 },
    ],
  },
  // 5-image layouts
  {
    id: '5-feature',
    name: '2 Top + 3 Bottom',
    category: '5',
    orientation: 'grid',
    cells: [
      { x: 0, y: 0, w: 0.5, h: 0.54 },
      { x: 0.5, y: 0, w: 0.5, h: 0.54 },
      { x: 0, y: 0.54, w: 1 / 3, h: 0.46 },
      { x: 1 / 3, y: 0.54, w: 1 / 3, h: 0.46 },
      { x: 2 / 3, y: 0.54, w: 1 / 3, h: 0.46 },
    ],
  },
  {
    id: '5-hero-left',
    name: '1 Large + 4 Side',
    category: '5',
    orientation: 'grid',
    cells: [
      { x: 0, y: 0, w: 0.52, h: 1 },
      { x: 0.52, y: 0, w: 0.24, h: 0.5 },
      { x: 0.76, y: 0, w: 0.24, h: 0.5 },
      { x: 0.52, y: 0.5, w: 0.24, h: 0.5 },
      { x: 0.76, y: 0.5, w: 0.24, h: 0.5 },
    ],
  },
  // 6-image layouts
  {
    id: '6-3x2',
    name: '3×2 Grid',
    category: '6',
    orientation: 'horizontal',
    cells: buildGridCells(3, 2),
  },
  {
    id: '6-2x3',
    name: '2×3 Grid',
    category: '6',
    orientation: 'vertical',
    cells: buildGridCells(2, 3),
  },
  // 8-image layouts
  {
    id: '8-4x2',
    name: '4×2 Grid',
    category: '8',
    orientation: 'horizontal',
    cells: buildGridCells(4, 2),
  },
  {
    id: '8-2x4',
    name: '2×4 Grid',
    category: '8',
    orientation: 'vertical',
    cells: buildGridCells(2, 4),
  },
  // 9-image layouts
  {
    id: '9-3x3',
    name: '3×3 Square Grid',
    category: '9',
    orientation: 'square',
    cells: buildGridCells(3, 3),
  },
];

function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  radius: number
): void {
  const r = Math.min(radius, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

export async function renderCollageToCanvas(
  canvas: HTMLCanvasElement,
  cells: CollageCellRect[],
  cellImageIds: (string | null)[],
  imagesById: Map<string, UploadedImage>,
  transforms: Record<string, CellTransform>,
  settings: CollageSettings
): Promise<void> {
  const W = Math.max(100, Math.round(settings.canvasWidth));
  const H = Math.max(100, Math.round(settings.canvasHeight));
  canvas.width = W;
  canvas.height = H;

  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Could not initialize collage canvas.');

  const useTransparent = settings.transparentBg && settings.outputFormat !== 'image/jpeg';
  if (useTransparent) {
    ctx.clearRect(0, 0, W, H);
  } else {
    ctx.fillStyle = settings.backgroundColor || '#ffffff';
    ctx.fillRect(0, 0, W, H);
  }

  const margin = Math.max(0, settings.outerMargin);
  const gap = Math.max(0, settings.spacing);
  const innerW = Math.max(10, W - margin * 2);
  const innerH = Math.max(10, H - margin * 2);

  for (let i = 0; i < cells.length; i++) {
    const cell = cells[i];
    const halfGap = gap / 2;

    const rawX = margin + cell.x * innerW + (cell.x > 0.001 ? halfGap : 0);
    const rawY = margin + cell.y * innerH + (cell.y > 0.001 ? halfGap : 0);
    const rawRight =
      margin + (cell.x + cell.w) * innerW - (cell.x + cell.w < 0.999 ? halfGap : 0);
    const rawBottom =
      margin + (cell.y + cell.h) * innerH - (cell.y + cell.h < 0.999 ? halfGap : 0);

    const cx = rawX;
    const cy = rawY;
    const cw = Math.max(1, rawRight - rawX);
    const ch = Math.max(1, rawBottom - rawY);

    ctx.save();
    drawRoundedRectPath(ctx, cx, cy, cw, ch, settings.cornerRadius);
    ctx.clip();

    const imgId = cellImageIds[i];
    const imgItem = imgId ? imagesById.get(imgId) : undefined;

    if (imgItem) {
      try {
        const el = await loadImageElement(imgItem.previewUrl);
        const tr = transforms[String(i)] ?? { zoom: 1, offsetX: 0, offsetY: 0 };
        const zoom = Math.max(1, Math.min(3, tr.zoom || 1));

        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';

        const imgAspect = el.naturalWidth / Math.max(1, el.naturalHeight);
        const cellAspect = cw / Math.max(1, ch);

        let drawW = cw;
        let drawH = ch;

        if (settings.fitMode === 'fit') {
          // Contain inside cell without cropping
          if (imgAspect > cellAspect) {
            drawW = cw;
            drawH = cw / imgAspect;
          } else {
            drawH = ch;
            drawW = ch * imgAspect;
          }
          drawW *= zoom;
          drawH *= zoom;
        } else {
          // 'fill' and 'crop' cover the entire cell cleanly
          if (imgAspect > cellAspect) {
            drawH = ch;
            drawW = ch * imgAspect;
          } else {
            drawW = cw;
            drawH = cw / imgAspect;
          }
          drawW *= zoom;
          drawH *= zoom;
        }

        const extraX = Math.max(0, (drawW - cw) / 2);
        const extraY = Math.max(0, (drawH - ch) / 2);
        const shiftX =
          settings.fitMode === 'fit'
            ? (tr.offsetX || 0) * cw * 0.35
            : (tr.offsetX || 0) * extraX;
        const shiftY =
          settings.fitMode === 'fit'
            ? (tr.offsetY || 0) * ch * 0.35
            : (tr.offsetY || 0) * extraY;

        const drawX = cx + (cw - drawW) / 2 + shiftX;
        const drawY = cy + (ch - drawH) / 2 + shiftY;

        ctx.drawImage(el, drawX, drawY, drawW, drawH);
      } catch {
        ctx.fillStyle = '#e2e8f0';
        ctx.fillRect(cx, cy, cw, ch);
      }
    } else {
      // Empty cell placeholder for exported canvas only if not transparent
      if (!useTransparent) {
        ctx.fillStyle = '#f1f5f9';
        ctx.fillRect(cx, cy, cw, ch);
      }
    }
    ctx.restore();

    // Draw border on top of clipped image
    if (settings.borderWidth > 0) {
      ctx.save();
      drawRoundedRectPath(
        ctx,
        cx + settings.borderWidth / 2,
        cy + settings.borderWidth / 2,
        Math.max(1, cw - settings.borderWidth),
        Math.max(1, ch - settings.borderWidth),
        Math.max(0, settings.cornerRadius - settings.borderWidth / 2)
      );
      ctx.strokeStyle = settings.borderColor || '#ffffff';
      ctx.lineWidth = settings.borderWidth;
      ctx.stroke();
      ctx.restore();
    }
  }
}

export async function exportCollageBlob(
  cells: CollageCellRect[],
  cellImageIds: (string | null)[],
  imagesById: Map<string, UploadedImage>,
  transforms: Record<string, CellTransform>,
  settings: CollageSettings
): Promise<Blob> {
  const canvas = document.createElement('canvas');
  await renderCollageToCanvas(canvas, cells, cellImageIds, imagesById, transforms, settings);

  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error('Failed to export collage image.'))),
      settings.outputFormat,
      settings.outputFormat === 'image/png' ? undefined : Math.min(1, Math.max(0.1, settings.quality / 100))
    );
  });

  canvas.width = 0;
  canvas.height = 0;
  return blob;
}
