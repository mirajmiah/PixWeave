import { PDFDocument } from 'pdf-lib';
import { ImageRotation } from '../types/image';
import { loadImageElement } from './imageUtils';
import { MM_TO_PT, PAGE_SIZE_DIMENSIONS_MM } from './pdfUtils';
import { yieldToBrowser } from './format';

export interface QuadPoint {
  x: number; // normalized 0..1
  y: number; // normalized 0..1
}

/** Order: [topLeft, topRight, bottomRight, bottomLeft] */
export type DocumentCorners = [QuadPoint, QuadPoint, QuadPoint, QuadPoint];

export type ScanFilter =
  | 'original'
  | 'enhance'
  | 'grayscale'
  | 'bw'
  | 'document'
  | 'contrast';

export interface ScanAdjustments {
  brightness: number; // -50 to 50
  contrast: number; // -50 to 100
  sharpness: number; // 0 to 100
}

export const DEFAULT_CORNERS: DocumentCorners = [
  { x: 0.05, y: 0.05 },
  { x: 0.95, y: 0.05 },
  { x: 0.95, y: 0.95 },
  { x: 0.05, y: 0.95 },
];

export const FULL_IMAGE_CORNERS: DocumentCorners = [
  { x: 0, y: 0 },
  { x: 1, y: 0 },
  { x: 1, y: 1 },
  { x: 0, y: 1 },
];

export const DEFAULT_SCAN_ADJUSTMENTS: ScanAdjustments = {
  brightness: 0,
  contrast: 15,
  sharpness: 25,
};

export const SCAN_FILTER_OPTIONS: { id: ScanFilter; label: string }[] = [
  { id: 'original', label: 'Original Color' },
  { id: 'enhance', label: 'Color Enhance' },
  { id: 'document', label: 'Document Mode' },
  { id: 'grayscale', label: 'Grayscale' },
  { id: 'bw', label: 'Black & White' },
  { id: 'contrast', label: 'High Contrast' },
];

/**
 * Automatic document edge detector using downscaled Sobel gradient energy.
 * Finds the strong rectangular boundary around the document inside the photo.
 */
export async function detectDocumentCorners(previewUrl: string): Promise<DocumentCorners> {
  const img = await loadImageElement(previewUrl);
  const maxSide = 220;
  const scale = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight, 1));
  const w = Math.max(20, Math.round(img.naturalWidth * scale));
  const h = Math.max(20, Math.round(img.naturalHeight * scale));

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return DEFAULT_CORNERS;

  ctx.drawImage(img, 0, 0, w, h);
  const rgba = ctx.getImageData(0, 0, w, h).data;
  canvas.width = 0;
  canvas.height = 0;

  // Compute grayscale luminance
  const gray = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) {
    gray[i] = 0.299 * rgba[i * 4] + 0.587 * rgba[i * 4 + 1] + 0.114 * rgba[i * 4 + 2];
  }

  // Sobel edge magnitude
  const edges = new Float32Array(w * h);
  let maxEdge = 0;
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const gx =
        -gray[(y - 1) * w + (x - 1)] +
        gray[(y - 1) * w + (x + 1)] -
        2 * gray[y * w + (x - 1)] +
        2 * gray[y * w + (x + 1)] -
        gray[(y + 1) * w + (x - 1)] +
        gray[(y + 1) * w + (x + 1)];
      const gy =
        -gray[(y - 1) * w + (x - 1)] -
        2 * gray[(y - 1) * w + x] -
        gray[(y - 1) * w + (x + 1)] +
        gray[(y + 1) * w + (x - 1)] +
        2 * gray[(y + 1) * w + x] +
        gray[(y + 1) * w + (x + 1)];
      const mag = Math.hypot(gx, gy);
      edges[y * w + x] = mag;
      if (mag > maxEdge) maxEdge = mag;
    }
  }

  if (maxEdge < 40) return DEFAULT_CORNERS;

  // Threshold strong edges
  const thresh = maxEdge * 0.22;
  let minX = w;
  let maxX = 0;
  let minY = h;
  let maxY = 0;
  let hitCount = 0;

  // Corner candidate scores for extreme quad vertices
  let tlScore = Infinity;
  let trScore = -Infinity;
  let brScore = -Infinity;
  let blScore = Infinity;
  let tl: QuadPoint = { x: 0.05, y: 0.05 };
  let tr: QuadPoint = { x: 0.95, y: 0.05 };
  let br: QuadPoint = { x: 0.95, y: 0.95 };
  let bl: QuadPoint = { x: 0.05, y: 0.95 };

  // Ignore very outermost 2% border noise
  const padX = Math.max(2, Math.floor(w * 0.02));
  const padY = Math.max(2, Math.floor(h * 0.02));

  for (let y = padY; y < h - padY; y++) {
    for (let x = padX; x < w - padX; x++) {
      if (edges[y * w + x] >= thresh) {
        hitCount++;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;

        const sum = x + y;
        const diff = x - y;
        if (sum < tlScore) {
          tlScore = sum;
          tl = { x: x / w, y: y / h };
        }
        if (diff > trScore) {
          trScore = diff;
          tr = { x: x / w, y: y / h };
        }
        if (sum > brScore) {
          brScore = sum;
          br = { x: x / w, y: y / h };
        }
        if (diff < blScore) {
          blScore = diff;
          bl = { x: x / w, y: y / h };
        }
      }
    }
  }

  // Sanity check that detected quad covers a reasonable area of the frame
  const bboxArea = ((maxX - minX) / w) * ((maxY - minY) / h);
  if (hitCount < 40 || bboxArea < 0.15) {
    return DEFAULT_CORNERS;
  }

  const clampPt = (p: QuadPoint): QuadPoint => ({
    x: Math.min(0.99, Math.max(0.01, p.x)),
    y: Math.min(0.99, Math.max(0.01, p.y)),
  });

  return [clampPt(tl), clampPt(tr), clampPt(br), clampPt(bl)];
}

/**
 * Solves an 8x8 linear system (Gaussian elimination) to compute the 3x3 homography
 * mapping destination rectangle (0..w, 0..h) back to source quadrilateral corners.
 */
function computeHomography(
  src: [number, number][],
  dst: [number, number][]
): number[] {
  const A: number[][] = [];
  const b: number[] = [];

  for (let i = 0; i < 4; i++) {
    const [x, y] = dst[i];
    const [u, v] = src[i];
    A.push([x, y, 1, 0, 0, 0, -x * u, -y * u]);
    b.push(u);
    A.push([0, 0, 0, x, y, 1, -x * v, -y * v]);
    b.push(v);
  }

  const n = 8;
  for (let i = 0; i < n; i++) {
    let maxRow = i;
    for (let r = i + 1; r < n; r++) {
      if (Math.abs(A[r][i]) > Math.abs(A[maxRow][i])) maxRow = r;
    }
    [A[i], A[maxRow]] = [A[maxRow], A[i]];
    [b[i], b[maxRow]] = [b[maxRow], b[i]];

    const pivot = A[i][i] || 1e-10;
    for (let j = i; j < n; j++) A[i][j] /= pivot;
    b[i] /= pivot;

    for (let r = 0; r < n; r++) {
      if (r === i) continue;
      const factor = A[r][i];
      for (let j = i; j < n; j++) A[r][j] -= factor * A[i][j];
      b[r] -= factor * b[i];
    }
  }

  return [...b, 1];
}

function applyScanFilter(
  data: Uint8ClampedArray,
  filter: ScanFilter,
  adj: ScanAdjustments
): void {
  const brightOffset = adj.brightness * 2.2;
  const contrastFactor = (259 * (adj.contrast + 255)) / (255 * (259 - adj.contrast));

  for (let i = 0; i < data.length; i += 4) {
    let r = data[i];
    let g = data[i + 1];
    let b = data[i + 2];

    if (filter === 'grayscale') {
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      r = g = b = lum;
    } else if (filter === 'bw') {
      const lum = 0.299 * r + 0.587 * g + 0.114 * b + brightOffset;
      const v = lum > 138 - adj.contrast * 0.4 ? 255 : 0;
      data[i] = data[i + 1] = data[i + 2] = v;
      continue;
    } else if (filter === 'document') {
      // Brighten paper whites aggressively while keeping ink crisp and dark
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      if (lum > 180) {
        r = g = b = 255;
      } else {
        const stretch = Math.max(0, (lum - 40) * 1.45);
        r = g = b = stretch;
      }
    } else if (filter === 'enhance') {
      // Slight saturation + clarity boost for color documents/receipts
      const avg = (r + g + b) / 3;
      r = avg + (r - avg) * 1.3;
      g = avg + (g - avg) * 1.3;
      b = avg + (b - avg) * 1.3;
      if (avg > 205) {
        r = Math.min(255, r * 1.08);
        g = Math.min(255, g * 1.08);
        b = Math.min(255, b * 1.08);
      }
    } else if (filter === 'contrast') {
      r = (r - 128) * 1.45 + 128;
      g = (g - 128) * 1.45 + 128;
      b = (b - 128) * 1.45 + 128;
    }

    // Apply user brightness & contrast adjustments
    r = contrastFactor * (r + brightOffset - 128) + 128;
    g = contrastFactor * (g + brightOffset - 128) + 128;
    b = contrastFactor * (b + brightOffset - 128) + 128;

    data[i] = Math.min(255, Math.max(0, r));
    data[i + 1] = Math.min(255, Math.max(0, g));
    data[i + 2] = Math.min(255, Math.max(0, b));
  }
}

function applySharpness(
  imageData: ImageData,
  amount: number
): void {
  if (amount <= 0) return;
  const { width, height, data } = imageData;
  const copy = new Uint8ClampedArray(data);
  const k = (amount / 100) * 0.7;

  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const idx = (y * width + x) * 4;
      for (let c = 0; c < 3; c++) {
        const center = copy[idx + c];
        const neighbors =
          copy[((y - 1) * width + x) * 4 + c] +
          copy[((y + 1) * width + x) * 4 + c] +
          copy[(y * width + (x - 1)) * 4 + c] +
          copy[(y * width + (x + 1)) * 4 + c];
        const sharpened = center + k * (4 * center - neighbors);
        data[idx + c] = Math.min(255, Math.max(0, sharpened));
      }
    }
  }
}

/**
 * Performs exact 4-corner perspective warp, rotation, filter, and sharpness rendering.
 */
export async function renderScannedPage(
  previewUrl: string,
  corners: DocumentCorners,
  rotation: ImageRotation,
  filter: ScanFilter,
  adjustments: ScanAdjustments,
  maxOutputSide = 1600
): Promise<{ blob: Blob; url: string; width: number; height: number }> {
  const img = await loadImageElement(previewUrl);
  const srcW = img.naturalWidth;
  const srcH = img.naturalHeight;

  // Draw source to offscreen canvas (capped for speed)
  const srcScale = Math.min(1, maxOutputSide / Math.max(srcW, srcH, 1));
  const sw = Math.max(10, Math.round(srcW * srcScale));
  const sh = Math.max(10, Math.round(srcH * srcScale));

  const srcCanvas = document.createElement('canvas');
  srcCanvas.width = sw;
  srcCanvas.height = sh;
  const sctx = srcCanvas.getContext('2d', { willReadFrequently: true });
  if (!sctx) throw new Error('Could not initialize source canvas.');
  sctx.drawImage(img, 0, 0, sw, sh);
  const srcPixels = sctx.getImageData(0, 0, sw, sh).data;
  srcCanvas.width = 0;
  srcCanvas.height = 0;

  // Convert normalized corners to exact pixel coordinates (0..sw-1, 0..sh-1)
  const [tl, tr, br, bl] = corners;
  const maxX = Math.max(1, sw - 1);
  const maxY = Math.max(1, sh - 1);
  const srcPts: [number, number][] = [
    [tl.x * maxX, tl.y * maxY],
    [tr.x * maxX, tr.y * maxY],
    [br.x * maxX, br.y * maxY],
    [bl.x * maxX, bl.y * maxY],
  ];

  // Determine natural output rectangle dimensions from average edge lengths
  const topW = Math.hypot(srcPts[1][0] - srcPts[0][0], srcPts[1][1] - srcPts[0][1]);
  const botW = Math.hypot(srcPts[2][0] - srcPts[3][0], srcPts[2][1] - srcPts[3][1]);
  const leftH = Math.hypot(srcPts[3][0] - srcPts[0][0], srcPts[3][1] - srcPts[0][1]);
  const rightH = Math.hypot(srcPts[2][0] - srcPts[1][0], srcPts[2][1] - srcPts[1][1]);

  let outW = Math.max(40, Math.round(Math.max(topW, botW)));
  let outH = Math.max(40, Math.round(Math.max(leftH, rightH)));
  const outScale = Math.min(1, maxOutputSide / Math.max(outW, outH, 1));
  outW = Math.max(40, Math.round(outW * outScale));
  outH = Math.max(40, Math.round(outH * outScale));

  const dstPts: [number, number][] = [
    [0, 0],
    [outW - 1, 0],
    [outW - 1, outH - 1],
    [0, outH - 1],
  ];

  const H = computeHomography(srcPts, dstPts);

  const warpCanvas = document.createElement('canvas');
  warpCanvas.width = outW;
  warpCanvas.height = outH;
  const wctx = warpCanvas.getContext('2d');
  if (!wctx) throw new Error('Could not initialize warp canvas.');

  const outData = wctx.createImageData(outW, outH);
  const dst = outData.data;

  // Inverse perspective mapping with bilinear interpolation
  for (let y = 0; y < outH; y++) {
    for (let x = 0; x < outW; x++) {
      const denom = H[6] * x + H[7] * y + H[8];
      const u = (H[0] * x + H[1] * y + H[2]) / denom;
      const v = (H[3] * x + H[4] * y + H[5]) / denom;

      const di = (y * outW + x) * 4;
      if (u >= 0 && u <= sw - 1 && v >= 0 && v <= sh - 1) {
        const u0 = Math.floor(u);
        const v0 = Math.floor(v);
        const u1 = Math.min(sw - 1, u0 + 1);
        const v1 = Math.min(sh - 1, v0 + 1);
        const du = u - u0;
        const dv = v - v0;

        const i00 = (v0 * sw + u0) * 4;
        const i10 = (v0 * sw + u1) * 4;
        const i01 = (v1 * sw + u0) * 4;
        const i11 = (v1 * sw + u1) * 4;

        for (let c = 0; c < 3; c++) {
          const val =
            srcPixels[i00 + c] * (1 - du) * (1 - dv) +
            srcPixels[i10 + c] * du * (1 - dv) +
            srcPixels[i01 + c] * (1 - du) * dv +
            srcPixels[i11 + c] * du * dv;
          dst[di + c] = val;
        }
        dst[di + 3] = 255;
      } else {
        dst[di] = dst[di + 1] = dst[di + 2] = 255;
        dst[di + 3] = 255;
      }
    }
  }

  applyScanFilter(dst, filter, adjustments);
  applySharpness(outData, adjustments.sharpness);
  wctx.putImageData(outData, 0, 0);

  // Apply rotation if needed
  let finalCanvas = warpCanvas;
  if (rotation !== 0) {
    const rotCanvas = document.createElement('canvas');
    const swapped = rotation === 90 || rotation === 270;
    rotCanvas.width = swapped ? outH : outW;
    rotCanvas.height = swapped ? outW : outH;
    const rctx = rotCanvas.getContext('2d')!;
    rctx.fillStyle = '#ffffff';
    rctx.fillRect(0, 0, rotCanvas.width, rotCanvas.height);
    rctx.translate(rotCanvas.width / 2, rotCanvas.height / 2);
    rctx.rotate((rotation * Math.PI) / 180);
    rctx.drawImage(warpCanvas, -outW / 2, -outH / 2);
    warpCanvas.width = 0;
    warpCanvas.height = 0;
    finalCanvas = rotCanvas;
  }

  const finalW = finalCanvas.width;
  const finalH = finalCanvas.height;

  const blob = await new Promise<Blob>((resolve, reject) => {
    finalCanvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error('Failed to encode scanned page.'))),
      'image/jpeg',
      0.9
    );
  });
  finalCanvas.width = 0;
  finalCanvas.height = 0;

  return {
    blob,
    url: URL.createObjectURL(blob),
    width: finalW,
    height: finalH,
  };
}

export async function exportScannedPagesToPdf(
  renderedBlobs: { blob: Blob; width: number; height: number }[],
  settings: {
    pageSize: 'fit' | 'A4' | 'A3' | 'Letter' | 'Legal';
    orientation: 'auto' | 'portrait' | 'landscape';
    marginMm: number;
  }
): Promise<{ blob: Blob; pageCount: number }> {
  const pdfDoc = await PDFDocument.create();
  const marginPt = Math.max(0, settings.marginMm) * MM_TO_PT;

  for (let i = 0; i < renderedBlobs.length; i++) {
    const item = renderedBlobs[i];
    const bytes = new Uint8Array(await item.blob.arrayBuffer());
    const img = await pdfDoc.embedJpg(bytes);

    let pageW: number;
    let pageH: number;
    if (settings.pageSize === 'fit') {
      // Match exact image aspect ratio so there are zero white letterbox bars!
      const pxToPt = 72 / 96;
      pageW = Math.max(36, item.width * pxToPt) + marginPt * 2;
      pageH = Math.max(36, item.height * pxToPt) + marginPt * 2;
      if (settings.orientation === 'landscape' && pageH > pageW) {
        [pageW, pageH] = [pageH, pageW];
      } else if (settings.orientation === 'portrait' && pageW > pageH) {
        [pageW, pageH] = [pageH, pageW];
      }
    } else {
      const dim = PAGE_SIZE_DIMENSIONS_MM[settings.pageSize];
      const shortPt = Math.min(dim.width, dim.height) * MM_TO_PT;
      const longPt = Math.max(dim.width, dim.height) * MM_TO_PT;
      const isLandscape =
        settings.orientation === 'auto'
          ? item.width > item.height
          : settings.orientation === 'landscape';
      pageW = isLandscape ? longPt : shortPt;
      pageH = isLandscape ? shortPt : longPt;
    }

    const page = pdfDoc.addPage([pageW, pageH]);
    const boxW = Math.max(10, pageW - marginPt * 2);
    const boxH = Math.max(10, pageH - marginPt * 2);
    const scale = Math.min(boxW / item.width, boxH / item.height);
    const drawW = item.width * scale;
    const drawH = item.height * scale;

    page.drawImage(img, {
      x: marginPt + (boxW - drawW) / 2,
      y: marginPt + (boxH - drawH) / 2,
      width: drawW,
      height: drawH,
    });
    await yieldToBrowser();
  }

  const pdfBytes = await pdfDoc.save({ useObjectStreams: true });
  return {
    blob: new Blob([pdfBytes.slice().buffer as ArrayBuffer], { type: 'application/pdf' }),
    pageCount: pdfDoc.getPageCount(),
  };
}
