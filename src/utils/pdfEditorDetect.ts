import * as pdfjsLib from 'pdfjs-dist';
import { PDFDict, PDFDocument, PDFName, PDFRef } from 'pdf-lib';
import {
  DetectedAnnotation,
  EditorElement,
  EditorFontFamily,
  ImageRole,
  TableCellData,
  TextRole,
} from '../types/pdfEditor';
import { createId } from './format';

type PdfJsPage = Awaited<ReturnType<Awaited<ReturnType<typeof pdfjsLib.getDocument>['promise']>['getPage']>>;

export interface PageDetectionResult {
  elements: EditorElement[];
  annotations: DetectedAnnotation[];
  isScanned: boolean;
  summary: {
    texts: number;
    images: number;
    shapes: number;
    tables: number;
    annotations: number;
  };
}

function multiplyMat(m1: number[], m2: number[]): number[] {
  return [
    m1[0] * m2[0] + m1[2] * m2[1],
    m1[1] * m2[0] + m1[3] * m2[1],
    m1[0] * m2[2] + m1[2] * m2[3],
    m1[1] * m2[2] + m1[3] * m2[3],
    m1[0] * m2[4] + m1[2] * m2[5] + m1[4],
    m1[1] * m2[4] + m1[3] * m2[5] + m1[5],
  ];
}

function applyMat(m: number[], x: number, y: number): [number, number] {
  return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
}

function clamp01(v: number): number {
  return Math.min(1, Math.max(0, v));
}

function rgbToHex(r: number, g: number, b: number): string {
  const toByte = (v: number) => {
    const n = v <= 1 && (r <= 1 && g <= 1 && b <= 1) ? Math.round(v * 255) : Math.round(v);
    return Math.min(255, Math.max(0, n)).toString(16).padStart(2, '0');
  };
  return `#${toByte(r)}${toByte(g)}${toByte(b)}`;
}

function cmykToHex(c: number, m: number, y: number, k: number): string {
  const r = 1 - Math.min(1, c * (1 - k) + k);
  const g = 1 - Math.min(1, m * (1 - k) + k);
  const b = 1 - Math.min(1, y * (1 - k) + k);
  return rgbToHex(r, g, b);
}

function parseOpColor(fn: number, args: unknown[]): string | null {
  const ops = pdfjsLib.OPS;
  if (!Array.isArray(args) || args.length === 0) return null;

  if (fn === ops.setFillRGBColor || fn === ops.setStrokeRGBColor) {
    if (args.length === 1 && typeof args[0] === 'string' && args[0].startsWith('#')) {
      return args[0].slice(0, 7).toLowerCase();
    }
    if (args.length >= 3 && typeof args[0] === 'number') {
      return rgbToHex(args[0], Number(args[1]), Number(args[2]));
    }
    if (args[0] && typeof (args[0] as Uint8ClampedArray).length === 'number') {
      const arr = args[0] as ArrayLike<number>;
      if (arr.length >= 3) return rgbToHex(arr[0], arr[1], arr[2]);
    }
  }
  if (fn === ops.setFillGray || fn === ops.setStrokeGray) {
    const g = Number(args[0]);
    if (!Number.isNaN(g)) {
      return rgbToHex(g, g, g);
    }
  }
  if (fn === ops.setFillCMYKColor || fn === ops.setStrokeCMYKColor) {
    if (args.length >= 4) {
      return cmykToHex(Number(args[0]), Number(args[1]), Number(args[2]), Number(args[3]));
    }
  }
  return null;
}

function cleanPdfFontName(raw: string): string {
  return (raw || '').replace(/^[A-Z]{6}\+/, '').replace(/^[a-z]{6}\+/, '').trim();
}

function mapPdfFont(
  rawFontName: string,
  fallbackCssFamily: string = '',
  forceBold = false,
  forceItalic = false
): {
  family: EditorFontFamily;
  bold: boolean;
  italic: boolean;
  substituted: boolean;
} {
  const cleaned = cleanPdfFontName(rawFontName);
  const f = `${cleaned} ${fallbackCssFamily}`.toLowerCase();

  // Bold detection: common PDF font weight markers + synthetic renderMode===2
  const bold =
    forceBold ||
    /(^|[\s\-_,+])(bold|bd|black|heavy|demi|semibold|extrabold|ultrabold|medium|b|bi|psb|ps-b|ps-bi|bditalic|boldit)([\s\-_,+]|$)/i.test(
      f
    ) ||
    /bold|black|heavy|demi|semibold|extrabold|ultrabold/.test(f);

  // Italic detection: font name tokens + matrix skew
  const italic =
    forceItalic ||
    /(^|[\s\-_,+])(italic|oblique|slant|it|bi|psi|ps-i|ps-bi|ital)([\s\-_,+]|$)/i.test(f) ||
    /italic|oblique|slant/.test(f);

  let family: EditorFontFamily = 'Helvetica';
  if (
    /courier|mono|consolas|menlo|monaco|fira\s*code|source\s*code|jetbrains|roboto\s*mono|liberation\s*mono|dejavu\s*sans\s*mono|lucida\s*console|fixed/.test(
      f
    )
  ) {
    family = 'Courier';
  } else if (
    /times|georgia|garamond|cambria|palatino|minion|bookman|century|baskerville|liberation\s*serif|noto\s*serif|dejavu\s*serif|merri|lora|playfair|serif/.test(
      f
    ) &&
    !/sans-serif/.test(f)
  ) {
    family = 'TimesRoman';
  }

  // Only exact built-in standard PDF families count as non-substituted
  const isStandard = /^(helvetica|times(-roman)?|courier)(-(bold|italic|oblique|boldoblique|bolditalic))?$/i.test(
    cleaned
  );

  return { family, bold, italic, substituted: !isStandard && cleaned.length > 0 };
}

function clusterValues(vals: number[], tol: number): number[] {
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
  return groups.map((g) => g.reduce((a, b) => a + b, 0) / g.length);
}

function sampleEdgeBgColor(
  ctx: CanvasRenderingContext2D | null,
  cw: number,
  ch: number,
  nx: number,
  ny: number,
  nw: number,
  nh: number
): string {
  if (!ctx || cw < 2 || ch < 2) return '#ffffff';
  const px = Math.max(0, Math.min(cw - 1, Math.round(nx * cw)));
  const py = Math.max(0, Math.min(ch - 1, Math.round(ny * ch)));
  const pw = Math.max(1, Math.min(cw - px, Math.round(nw * cw)));
  const ph = Math.max(1, Math.min(ch - py, Math.round(nh * ch)));

  const samples: [number, number][] = [
    [Math.max(0, px - 2), py + Math.floor(ph / 2)],
    [Math.min(cw - 1, px + pw + 2), py + Math.floor(ph / 2)],
    [px + Math.floor(pw / 2), Math.max(0, py - 2)],
    [px + Math.floor(pw / 2), Math.min(ch - 1, py + ph + 2)],
  ];

  const rs: number[] = [];
  const gs: number[] = [];
  const bs: number[] = [];
  for (const [sx, sy] of samples) {
    try {
      const d = ctx.getImageData(sx, sy, 1, 1).data;
      rs.push(d[0]);
      gs.push(d[1]);
      bs.push(d[2]);
    } catch {
      // ignore tainted read
    }
  }
  if (rs.length === 0) return '#ffffff';
  const med = (arr: number[]) => [...arr].sort((a, b) => a - b)[Math.floor(arr.length / 2)];
  return rgbToHex(med(rs), med(gs), med(bs));
}

function isNearWhite(hex: string): boolean {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return false;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return r >= 247 && g >= 247 && b >= 247;
}

function isHighlightColor(hex: string): boolean {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return false;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  // Bright pastel/fluorescent yellow, lime, cyan, pink
  const brightness = (r + g + b) / 3;
  const sat = Math.max(r, g, b) - Math.min(r, g, b);
  return brightness >= 180 && sat >= 50;
}

function truncateLabel(text: string, maxLen = 28): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, maxLen - 1)}…`;
}

function extractImagePreviewFromObj(imgObj: unknown): string | null {
  if (!imgObj || typeof imgObj !== 'object') return null;
  const o = imgObj as {
    width?: number;
    height?: number;
    data?: Uint8ClampedArray | Uint8Array;
    bitmap?: ImageBitmap;
  };
  try {
    if (o.bitmap && o.bitmap.width > 0 && o.bitmap.height > 0) {
      const c = document.createElement('canvas');
      c.width = o.bitmap.width;
      c.height = o.bitmap.height;
      const ctx = c.getContext('2d');
      if (!ctx) return null;
      ctx.drawImage(o.bitmap, 0, 0);
      return c.toDataURL('image/png');
    }
    if (o.width && o.height && o.data && o.data.length > 0) {
      const c = document.createElement('canvas');
      c.width = o.width;
      c.height = o.height;
      const ctx = c.getContext('2d');
      if (!ctx) return null;
      const expectedRgba = o.width * o.height * 4;
      const expectedRgb = o.width * o.height * 3;
      const imgData = ctx.createImageData(o.width, o.height);
      if (o.data.length === expectedRgba) {
        imgData.data.set(o.data);
      } else if (o.data.length === expectedRgb) {
        for (let i = 0, p = 0; i < o.width * o.height; i++, p += 4) {
          imgData.data[p] = o.data[i * 3];
          imgData.data[p + 1] = o.data[i * 3 + 1];
          imgData.data[p + 2] = o.data[i * 3 + 2];
          imgData.data[p + 3] = 255;
        }
      } else {
        return null;
      }
      ctx.putImageData(imgData, 0, 0);
      return c.toDataURL('image/png');
    }
  } catch {
    return null;
  }
  return null;
}

function cropCanvasRegionToDataUrl(
  srcCanvas: HTMLCanvasElement,
  nx: number,
  ny: number,
  nw: number,
  nh: number
): string | null {
  try {
    const sx = Math.max(0, Math.round(nx * srcCanvas.width));
    const sy = Math.max(0, Math.round(ny * srcCanvas.height));
    const sw = Math.max(1, Math.min(srcCanvas.width - sx, Math.round(nw * srcCanvas.width)));
    const sh = Math.max(1, Math.min(srcCanvas.height - sy, Math.round(nh * srcCanvas.height)));
    const c = document.createElement('canvas');
    c.width = sw;
    c.height = sh;
    const ctx = c.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(srcCanvas, sx, sy, sw, sh, 0, 0, sw, sh);
    return c.toDataURL('image/png');
  } catch {
    return null;
  }
}

interface RawSegment {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  color: string;
  width: number;
}

interface RawRect {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  fillColor: string;
  strokeColor: string;
  strokeWidth: number;
  paintMode: 'fill' | 'stroke' | 'fillStroke';
}

interface RawImageBox {
  objKey: string;
  pdfMinX: number;
  pdfMinY: number;
  pdfMaxX: number;
  pdfMaxY: number;
  opIndex: number;
}

interface RawTextColorMark {
  pdfX: number;
  pdfY: number;
  color: string;
}

/**
 * Automatically detects native PDF elements on a single page:
 * text lines/headings/paragraphs/headers/footers, embedded images, vector shapes,
 * grid tables, links/annotations, and scanned-page detection.
 */
/**
 * Reads exact PDF /BaseFont names from /Resources/Font via pdf-lib because
 * pdfjs-dist v6 anonymizes font objects behind internal keys like `g_d0_f1`.
 */
async function extractPageBaseFonts(
  srcBytes?: Uint8Array,
  srcPageIndex?: number
): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  if (!srcBytes || srcPageIndex === undefined || srcPageIndex < 0) return map;
  try {
    const doc = await PDFDocument.load(srcBytes, { ignoreEncryption: true });
    if (srcPageIndex >= doc.getPageCount()) return map;
    const page = doc.getPage(srcPageIndex);
    const res = page.node.Resources();
    if (!res) return map;
    const fontEntry = res.get(PDFName.of('Font'));
    if (!fontEntry) return map;
    const fontDict = fontEntry instanceof PDFRef ? doc.context.lookup(fontEntry) : fontEntry;
    if (!(fontDict instanceof PDFDict)) return map;

    for (const [k, v] of fontDict.entries()) {
      const fObj = v instanceof PDFRef ? doc.context.lookup(v) : v;
      if (!(fObj instanceof PDFDict)) continue;
      const baseFontObj = fObj.get(PDFName.of('BaseFont'));
      if (baseFontObj instanceof PDFName) {
        const cleaned = cleanPdfFontName(baseFontObj.decodeText());
        const key = k.decodeText();
        map.set(key.toLowerCase(), cleaned);
      }
    }
  } catch {
    // Graceful fallback if encrypted or unreadable
  }
  return map;
}

export async function detectPageElements(
  page: PdfJsPage,
  pageId: string,
  rotation: number = 0,
  srcBytes?: Uint8Array,
  srcPageIndex?: number
): Promise<PageDetectionResult> {
  const ops = pdfjsLib.OPS;
  const vp1 = page.getViewport({ scale: 1, rotation });
  const vpW = Math.max(1, vp1.width);
  const vpH = Math.max(1, vp1.height);

  // Render a clean sampling canvas so we can crop fallback images and sample real background colors
  const sampleScale = Math.min(1.5, 1100 / Math.max(vpW, vpH));
  const sampleVp = page.getViewport({ scale: sampleScale, rotation });
  const sampleCanvas = document.createElement('canvas');
  sampleCanvas.width = Math.max(1, Math.round(sampleVp.width));
  sampleCanvas.height = Math.max(1, Math.round(sampleVp.height));
  const sampleCtx = sampleCanvas.getContext('2d', { willReadFrequently: true });
  if (sampleCtx) {
    sampleCtx.fillStyle = '#ffffff';
    sampleCtx.fillRect(0, 0, sampleCanvas.width, sampleCanvas.height);
    try {
      await page.render({ canvas: sampleCanvas, canvasContext: sampleCtx, viewport: sampleVp }).promise;
    } catch {
      // continue without sample render
    }
  }

  const toNormRect = (pdfMinX: number, pdfMinY: number, pdfMaxX: number, pdfMaxY: number) => {
    const tr = vp1.transform;
    const p0 = applyMat(tr, pdfMinX, pdfMinY);
    const p1 = applyMat(tr, pdfMaxX, pdfMinY);
    const p2 = applyMat(tr, pdfMaxX, pdfMaxY);
    const p3 = applyMat(tr, pdfMinX, pdfMaxY);
    const vx1 = Math.min(p0[0], p1[0], p2[0], p3[0]);
    const vx2 = Math.max(p0[0], p1[0], p2[0], p3[0]);
    const vy1 = Math.min(p0[1], p1[1], p2[1], p3[1]);
    const vy2 = Math.max(p0[1], p1[1], p2[1], p3[1]);
    return {
      x: clamp01(vx1 / vpW),
      y: clamp01(vy1 / vpH),
      w: clamp01((vx2 - vx1) / vpW),
      h: clamp01((vy2 - vy1) / vpH),
    };
  };

  // 1. Walk operator list for images, vector shapes, lines, text colors, and synthetic bold fonts
  const rawImages: RawImageBox[] = [];
  const rawRects: RawRect[] = [];
  const hLines: RawSegment[] = [];
  const vLines: RawSegment[] = [];
  const textColorMarks: RawTextColorMark[] = [];
  const fakeBoldFonts = new Set<string>();

  try {
    const opList = await page.getOperatorList();
    interface GState {
      ctm: number[];
      fillColor: string;
      strokeColor: string;
      lineWidth: number;
    }
    const stack: GState[] = [];
    let state: GState = {
      ctm: [1, 0, 0, 1, 0, 0],
      fillColor: '#0f172a',
      strokeColor: '#334155',
      lineWidth: 1,
    };

    let inText = false;
    let tm = [1, 0, 0, 1, 0, 0];
    let tlm = [1, 0, 0, 1, 0, 0];
    let leading = 0;
    let curFontId = '';
    let curRenderMode = 0;

    const recordSegment = (p1: [number, number], p2: [number, number]) => {
      const dx = Math.abs(p2[0] - p1[0]);
      const dy = Math.abs(p2[1] - p1[1]);
      if (dx >= 12 && dy <= 1.8) {
        hLines.push({
          x1: Math.min(p1[0], p2[0]),
          y1: (p1[1] + p2[1]) / 2,
          x2: Math.max(p1[0], p2[0]),
          y2: (p1[1] + p2[1]) / 2,
          color: state.strokeColor,
          width: Math.max(0.5, state.lineWidth),
        });
      } else if (dy >= 10 && dx <= 1.8) {
        vLines.push({
          x1: (p1[0] + p2[0]) / 2,
          y1: Math.min(p1[1], p2[1]),
          x2: (p1[0] + p2[0]) / 2,
          y2: Math.max(p1[1], p2[1]),
          color: state.strokeColor,
          width: Math.max(0.5, state.lineWidth),
        });
      }
    };

    const recordRectBox = (
      pdfMinX: number,
      pdfMinY: number,
      pdfMaxX: number,
      pdfMaxY: number,
      paintMode: 'fill' | 'stroke' | 'fillStroke'
    ) => {
      const w = pdfMaxX - pdfMinX;
      const h = pdfMaxY - pdfMinY;
      if (w <= 0.5 && h <= 0.5) return;

      // Thin filled rect -> horizontal/vertical table border segment
      if (paintMode === 'fill' || paintMode === 'fillStroke') {
        if (h <= 2.6 && w >= 12) {
          hLines.push({
            x1: pdfMinX,
            y1: (pdfMinY + pdfMaxY) / 2,
            x2: pdfMaxX,
            y2: (pdfMinY + pdfMaxY) / 2,
            color: state.fillColor,
            width: Math.max(0.75, h),
          });
          return;
        }
        if (w <= 2.6 && h >= 10) {
          vLines.push({
            x1: (pdfMinX + pdfMaxX) / 2,
            y1: pdfMinY,
            x2: (pdfMinX + pdfMaxX) / 2,
            y2: pdfMaxY,
            color: state.fillColor,
            width: Math.max(0.75, w),
          });
          return;
        }
      }

      if (w >= 8 && h >= 8) {
        // Ignore full-page white background clear
        if (
          paintMode === 'fill' &&
          isNearWhite(state.fillColor) &&
          w >= vpW * 0.85 &&
          h >= vpH * 0.85
        ) {
          return;
        }
        rawRects.push({
          minX: pdfMinX,
          minY: pdfMinY,
          maxX: pdfMaxX,
          maxY: pdfMaxY,
          fillColor: paintMode === 'stroke' ? '' : state.fillColor,
          strokeColor: paintMode === 'fill' ? '' : state.strokeColor,
          strokeWidth: Math.max(0.75, state.lineWidth),
          paintMode,
        });
      }
    };

    for (let i = 0; i < opList.fnArray.length; i++) {
      const fn = opList.fnArray[i];
      const args = opList.argsArray[i];

      if (fn === ops.save) {
        stack.push({
          ctm: [...state.ctm],
          fillColor: state.fillColor,
          strokeColor: state.strokeColor,
          lineWidth: state.lineWidth,
        });
        continue;
      }
      if (fn === ops.restore) {
        const prev = stack.pop();
        if (prev) state = prev;
        continue;
      }
      if (fn === ops.transform && Array.isArray(args) && args.length >= 6) {
        state.ctm = multiplyMat(state.ctm, args as number[]);
        continue;
      }
      if (fn === ops.setLineWidth && Array.isArray(args) && args.length >= 1) {
        state.lineWidth = Math.max(0.5, Number(args[0]) || 1);
        continue;
      }

      if (
        fn === ops.setFillRGBColor ||
        fn === ops.setFillGray ||
        fn === ops.setFillCMYKColor
      ) {
        const col = parseOpColor(fn, args);
        if (col) state.fillColor = col;
        continue;
      }
      if (
        fn === ops.setStrokeRGBColor ||
        fn === ops.setStrokeGray ||
        fn === ops.setStrokeCMYKColor
      ) {
        const col = parseOpColor(fn, args);
        if (col) state.strokeColor = col;
        continue;
      }

      if (fn === ops.setFont && Array.isArray(args) && args.length >= 1) {
        curFontId = String(args[0] || '');
        continue;
      }
      if (fn === ops.setTextRenderingMode && Array.isArray(args) && args.length >= 1) {
        curRenderMode = Number(args[0]) || 0;
        continue;
      }
      if (fn === ops.beginText) {
        inText = true;
        tm = [1, 0, 0, 1, 0, 0];
        tlm = [1, 0, 0, 1, 0, 0];
        continue;
      }
      if (fn === ops.endText) {
        inText = false;
        continue;
      }
      if (inText) {
        if (fn === ops.setTextMatrix && Array.isArray(args) && args.length >= 6) {
          tm = args as number[];
          tlm = [...tm];
          continue;
        }
        if ((fn === ops.moveText || fn === ops.setLeadingMoveText) && Array.isArray(args) && args.length >= 2) {
          if (fn === ops.setLeadingMoveText) leading = -Number(args[1]);
          tlm = multiplyMat(tlm, [1, 0, 0, 1, Number(args[0]), Number(args[1])]);
          tm = [...tlm];
          continue;
        }
        if (fn === ops.nextLine) {
          tlm = multiplyMat(tlm, [1, 0, 0, 1, 0, -leading]);
          tm = [...tlm];
          continue;
        }
        if (
          fn === ops.showText ||
          fn === ops.showSpacedText ||
          fn === ops.nextLineShowText ||
          fn === ops.nextLineSetSpacingShowText
        ) {
          if (curFontId && curRenderMode === 2) {
            fakeBoldFonts.add(curFontId);
          }
          const full = multiplyMat(state.ctm, tm);
          textColorMarks.push({ pdfX: full[4], pdfY: full[5], color: state.fillColor });
          continue;
        }
      }

      if (fn === ops.paintFormXObjectBegin) {
        stack.push({
          ctm: [...state.ctm],
          fillColor: state.fillColor,
          strokeColor: state.strokeColor,
          lineWidth: state.lineWidth,
        });
        if (Array.isArray(args) && Array.isArray(args[0]) && args[0].length >= 6) {
          state.ctm = multiplyMat(state.ctm, args[0] as number[]);
        }
        continue;
      }
      if (fn === ops.paintFormXObjectEnd) {
        const prev = stack.pop();
        if (prev) state = prev;
        continue;
      }

      if (
        fn === ops.paintImageXObject ||
        fn === ops.paintInlineImageXObject ||
        fn === ops.paintImageMaskXObject
      ) {
        const p0 = applyMat(state.ctm, 0, 0);
        const p1 = applyMat(state.ctm, 1, 0);
        const p2 = applyMat(state.ctm, 1, 1);
        const p3 = applyMat(state.ctm, 0, 1);
        const pdfMinX = Math.min(p0[0], p1[0], p2[0], p3[0]);
        const pdfMaxX = Math.max(p0[0], p1[0], p2[0], p3[0]);
        const pdfMinY = Math.min(p0[1], p1[1], p2[1], p3[1]);
        const pdfMaxY = Math.max(p0[1], p1[1], p2[1], p3[1]);
        if (pdfMaxX - pdfMinX >= 10 && pdfMaxY - pdfMinY >= 10) {
          rawImages.push({
            objKey: Array.isArray(args) && typeof args[0] === 'string' ? args[0] : '',
            pdfMinX,
            pdfMinY,
            pdfMaxX,
            pdfMaxY,
            opIndex: i,
          });
        }
        continue;
      }

      if (fn === ops.constructPath && Array.isArray(args) && args.length >= 2) {
        const pathOp = args[0] as number;
        if (pathOp === ops.endPath) continue;
        const paintMode: 'fill' | 'stroke' | 'fillStroke' =
          pathOp === ops.fill || pathOp === ops.eoFill
            ? 'fill'
            : pathOp === ops.fillStroke || pathOp === ops.eoFillStroke
              ? 'fillStroke'
              : 'stroke';

        const dataArg = args[1];
        const drawOps =
          Array.isArray(dataArg) &&
          dataArg[0] &&
          typeof (dataArg[0] as ArrayLike<number>).length === 'number'
            ? (dataArg[0] as ArrayLike<number>)
            : null;

        let segCount = 0;
        if (drawOps) {
          let px = 0;
          let py = 0;
          let sx = 0;
          let sy = 0;
          let idx = 0;
          while (idx < drawOps.length) {
            const dop = drawOps[idx++];
            if (dop === 0) {
              px = drawOps[idx++];
              py = drawOps[idx++];
              sx = px;
              sy = py;
            } else if (dop === 1) {
              const nx = drawOps[idx++];
              const ny = drawOps[idx++];
              recordSegment(applyMat(state.ctm, px, py), applyMat(state.ctm, nx, ny));
              px = nx;
              py = ny;
              segCount++;
            } else if (dop === 2) {
              idx += 4;
              px = drawOps[idx++];
              py = drawOps[idx++];
              segCount++;
            } else if (dop === 3) {
              idx += 2;
              px = drawOps[idx++];
              py = drawOps[idx++];
              segCount++;
            } else if (dop === 4) {
              recordSegment(applyMat(state.ctm, px, py), applyMat(state.ctm, sx, sy));
              px = sx;
              py = sy;
            } else {
              break;
            }
          }
        }

        const minMax = args[2] as ArrayLike<number> | undefined;
        if (minMax && minMax.length >= 4 && segCount <= 6) {
          const pA = applyMat(state.ctm, minMax[0], minMax[1]);
          const pB = applyMat(state.ctm, minMax[2], minMax[3]);
          recordRectBox(
            Math.min(pA[0], pB[0]),
            Math.min(pA[1], pB[1]),
            Math.max(pA[0], pB[0]),
            Math.max(pA[1], pB[1]),
            paintMode
          );
        }
      }
    }
  } catch {
    // Graceful fallback if operator list fails
  }

  // 2. Build embedded image elements
  const imageElements: EditorElement[] = [];
  let maxImageCoverage = 0;

  for (const img of rawImages) {
    const norm = toNormRect(img.pdfMinX, img.pdfMinY, img.pdfMaxX, img.pdfMaxY);
    if (norm.w < 0.015 || norm.h < 0.012) continue;
    const coverage = norm.w * norm.h;
    if (coverage > maxImageCoverage) maxImageCoverage = coverage;

    let previewUrl: string | null = null;
    if (img.objKey) {
      try {
        const obj = (page.objs as { has?: (k: string) => boolean; get: (k: string) => unknown }).has?.(
          img.objKey
        )
          ? page.objs.get(img.objKey)
          : null;
        if (obj) previewUrl = extractImagePreviewFromObj(obj);
      } catch {
        previewUrl = null;
      }
    }
    if (!previewUrl) {
      previewUrl = cropCanvasRegionToDataUrl(sampleCanvas, norm.x, norm.y, norm.w, norm.h);
    }

    let role: ImageRole = 'image';
    if (coverage >= 0.72) role = 'scanned-page';
    else if (coverage >= 0.55) role = 'background';
    else if (norm.w <= 0.24 && norm.h <= 0.14 && (norm.y < 0.15 || norm.y > 0.82)) role = 'logo';

    imageElements.push({
      id: createId(),
      pageId,
      kind: 'image',
      source: 'native',
      label:
        role === 'scanned-page'
          ? 'Scanned Page Image'
          : role === 'background'
            ? 'Background Image'
            : role === 'logo'
              ? 'Logo'
              : `Image ${imageElements.length + 1}`,
      imageRole: role,
      x: norm.x,
      y: norm.y,
      w: norm.w,
      h: norm.h,
      opacity: 1,
      rotation: 0,
      color: '#000000',
      imageUrl: previewUrl ?? undefined,
      imageType: 'image/png',
      aspectLocked: true,
      original: {
        x: norm.x,
        y: norm.y,
        w: norm.w,
        h: norm.h,
        pdfX: img.pdfMinX,
        pdfY: img.pdfMinY,
        pdfW: img.pdfMaxX - img.pdfMinX,
        pdfH: img.pdfMaxY - img.pdfMinY,
        opIndex: img.opIndex,
      },
    });
  }

  // 3. Extract text items and group into clean editable lines
  interface TextChunk {
    str: string;
    pdfX: number;
    pdfY: number; // baseline
    pdfW: number;
    pdfH: number;
    fontSize: number;
    fontName: string;
    fallbackFamily: string;
    isFakeBold: boolean;
    isSkewItalic: boolean;
    color: string;
  }

  const textChunks: TextChunk[] = [];
  let totalTextChars = 0;

  try {
    const baseFontMap = await extractPageBaseFonts(srcBytes, srcPageIndex);
    const tc = await page.getTextContent();
    const styles = tc.styles as Record<string, { fontFamily?: string } | undefined>;
    const commonObjs = page.commonObjs as {
      has?: (k: string) => boolean;
      get: (k: string) => { name?: string } | undefined;
    };

    for (const item of tc.items) {
      if (!('str' in item)) continue;
      const str = item.str;
      if (!str || !str.trim()) continue;
      totalTextChars += str.replace(/\s+/g, '').length;

      const t = item.transform as number[];
      const fontSize = Math.max(4, Math.hypot(t[0], t[1]) || Math.abs(t[3]) || 10);
      const pdfW = Math.max(fontSize * 0.35, item.width || 0);
      const pdfH = Math.max(fontSize * 1.15, item.height || fontSize * 1.15);
      const styleInfo = styles?.[item.fontName];

      // 1) Try pdf-lib exact /BaseFont map via PDF.js key (e.g. `g_d0_f1` -> `f1`)
      let realFontName = '';
      if (item.fontName && baseFontMap.size > 0) {
        const lowerKey = item.fontName.toLowerCase();
        const suffixKey = lowerKey.replace(/^g_d\d+_/, '');
        realFontName = baseFontMap.get(lowerKey) || baseFontMap.get(suffixKey) || '';
      }
      // 2) Try PDF.js commonObjs font object name
      if (!realFontName && item.fontName) {
        try {
          if (commonObjs.has?.(item.fontName)) {
            const fontObj = commonObjs.get(item.fontName);
            if (fontObj?.name) realFontName = cleanPdfFontName(fontObj.name);
          }
        } catch {
          realFontName = '';
        }
      }
      // 3) Fallback to style family / raw key
      const resolvedFontName =
        realFontName || cleanPdfFontName(styleInfo?.fontFamily || item.fontName || '');
      const isSkewItalic = Math.abs(t[2]) > Math.abs(t[0]) * 0.08;

      // Closest text color mark near (t[4], t[5])
      let color = '#0f172a';
      let bestDist = 48;
      for (const m of textColorMarks) {
        const d = Math.abs(m.pdfX - t[4]) + Math.abs(m.pdfY - t[5]);
        if (d < bestDist) {
          bestDist = d;
          color = m.color;
        }
      }

      textChunks.push({
        str,
        pdfX: t[4],
        pdfY: t[5],
        pdfW,
        pdfH,
        fontSize,
        fontName: resolvedFontName,
        fallbackFamily: styleInfo?.fontFamily || '',
        isFakeBold: fakeBoldFonts.has(item.fontName),
        isSkewItalic,
        color,
      });
    }
  } catch {
    // ignore text extraction error
  }

  // Group chunks into horizontal lines (split when large horizontal gap -> columns / table cells)
  const sortedChunks = [...textChunks].sort((a, b) => {
    const dy = b.pdfY - a.pdfY; // top-to-bottom in PDF bottom-left space
    if (Math.abs(dy) > Math.max(2.5, Math.min(a.fontSize, b.fontSize) * 0.4)) return dy;
    return a.pdfX - b.pdfX;
  });

  interface GroupedLine {
    chunks: TextChunk[];
    pdfY: number;
    fontSize: number;
  }

  const lines: GroupedLine[] = [];
  for (const ch of sortedChunks) {
    const prev = lines[lines.length - 1];
    if (prev && Math.abs(prev.pdfY - ch.pdfY) <= Math.max(2.8, Math.min(prev.fontSize, ch.fontSize) * 0.45)) {
      const lastChunk = prev.chunks[prev.chunks.length - 1];
      const gap = ch.pdfX - (lastChunk.pdfX + lastChunk.pdfW);
      // Split distinct columns / table cells when horizontal gap exceeds 1.35x font size
      if (gap > Math.max(10, ch.fontSize * 1.35)) {
        lines.push({ chunks: [ch], pdfY: ch.pdfY, fontSize: ch.fontSize });
      } else {
        prev.chunks.push(ch);
        prev.fontSize = Math.max(prev.fontSize, ch.fontSize);
      }
    } else {
      lines.push({ chunks: [ch], pdfY: ch.pdfY, fontSize: ch.fontSize });
    }
  }

  const fontSizes = lines.map((l) => l.fontSize).sort((a, b) => a - b);
  const medianFont = fontSizes.length > 0 ? fontSizes[Math.floor(fontSizes.length / 2)] : 11;

  const textElements: EditorElement[] = lines.map((line) => {
    let text = '';
    for (let i = 0; i < line.chunks.length; i++) {
      const cur = line.chunks[i];
      if (i > 0) {
        const prev = line.chunks[i - 1];
        const gap = cur.pdfX - (prev.pdfX + prev.pdfW);
        if (gap > Math.max(1.2, cur.fontSize * 0.16) && !text.endsWith(' ') && !cur.str.startsWith(' ')) {
          text += ' ';
        }
      }
      text += cur.str;
    }

    const pdfMinX = Math.min(...line.chunks.map((c) => c.pdfX));
    const pdfMaxX = Math.max(...line.chunks.map((c) => c.pdfX + c.pdfW));
    const pdfBaseline = line.pdfY;
    const pdfMinY = pdfBaseline - line.fontSize * 0.22;
    const pdfMaxY = pdfBaseline + line.fontSize * 1.02;
    const norm = toNormRect(pdfMinX, pdfMinY, pdfMaxX, pdfMaxY);

    const lead = line.chunks[0];
    const mapped = mapPdfFont(
      lead.fontName,
      lead.fallbackFamily,
      lead.isFakeBold,
      lead.isSkewItalic
    );

    let role: TextRole = 'paragraph';
    const trimmed = text.trim();
    if (/^(page\s*)?\d+(\s*(of|\/)\s*\d+)?$/i.test(trimmed) && (norm.y < 0.1 || norm.y > 0.88)) {
      role = 'page-number';
    } else if (norm.y < 0.08) {
      role = 'header';
    } else if (norm.y > 0.9) {
      role = 'footer';
    } else if (line.fontSize >= medianFont * 1.45 && trimmed.length <= 90) {
      role = 'title';
    } else if (line.fontSize >= medianFont * 1.18 || (mapped.bold && trimmed.length <= 70)) {
      role = 'heading';
    } else if (trimmed.length <= 45) {
      role = 'line';
    }

    const bgSampleHex = sampleEdgeBgColor(sampleCtx, sampleCanvas.width, sampleCanvas.height, norm.x, norm.y, norm.w, norm.h);

    const roleTag =
      role === 'title'
        ? 'Title'
        : role === 'heading'
          ? 'Heading'
          : role === 'header'
            ? 'Header'
            : role === 'footer'
              ? 'Footer'
              : role === 'page-number'
                ? 'Page #'
                : 'Text';

    return {
      id: createId(),
      pageId,
      kind: 'text',
      source: 'native',
      label: `${roleTag}: ${truncateLabel(trimmed, 22)}`,
      textRole: role,
      x: norm.x,
      y: norm.y,
      w: Math.max(0.03, Math.min(0.98 - norm.x, norm.w + 0.015)),
      h: Math.max(0.018, norm.h),
      rotation: 0,
      opacity: 1,
      text: trimmed,
      color: lead.color || '#0f172a',
      fontSize: Math.round(line.fontSize * 10) / 10,
      fontFamily: mapped.family,
      bold: mapped.bold,
      italic: mapped.italic,
      underline: false,
      align: 'left',
      lineHeight: 1.2,
      letterSpacing: 0,
      original: {
        x: norm.x,
        y: norm.y,
        w: norm.w,
        h: norm.h,
        pdfX: pdfMinX,
        pdfY: pdfBaseline,
        pdfW: pdfMaxX - pdfMinX,
        pdfH: Math.max(line.fontSize * 1.2, pdfMaxY - pdfMinY),
        text: trimmed,
        fontName: lead.fontName,
        fontSubstituted: mapped.substituted,
        origColor: lead.color || '#0f172a',
        bgSampleHex,
      },
    };
  });

  // 4. Detect grid tables from clustered horizontal & vertical border lines
  const tableElements: EditorElement[] = [];
  const consumedTextIds = new Set<string>();

  if (hLines.length >= 3 && vLines.length >= 3) {
    const yClusters = clusterValues(hLines.map((l) => l.y1), 4).sort((a, b) => b - a); // top -> bottom in PDF space
    const xClusters = clusterValues(vLines.map((l) => l.x1), 4).sort((a, b) => a - b); // left -> right

    if (yClusters.length >= 3 && xClusters.length >= 3 && yClusters.length <= 24 && xClusters.length <= 14) {
      // Check actual coverage so stray lines don't falsely become a table
      const tMinX = xClusters[0];
      const tMaxX = xClusters[xClusters.length - 1];
      const tMinY = yClusters[yClusters.length - 1];
      const tMaxY = yClusters[0];
      const spanW = tMaxX - tMinX;
      const spanH = tMaxY - tMinY;

      const longH = hLines.filter((l) => l.x2 - l.x1 >= spanW * 0.45 && l.y1 >= tMinY - 6 && l.y1 <= tMaxY + 6);
      const longV = vLines.filter((l) => l.y2 - l.y1 >= spanH * 0.45 && l.x1 >= tMinX - 6 && l.x1 <= tMaxX + 6);

      if (longH.length >= 3 && longV.length >= 3 && spanW >= 80 && spanH >= 40) {
        const rows = yClusters.length - 1;
        const cols = xClusters.length - 1;
        const cells: TableCellData[][] = [];

        for (let r = 0; r < rows; r++) {
          const cellTopPdf = yClusters[r];
          const cellBotPdf = yClusters[r + 1];
          const rowArr: TableCellData[] = [];
          for (let c = 0; c < cols; c++) {
            const cellLeftPdf = xClusters[c];
            const cellRightPdf = xClusters[c + 1];
            const insideTexts = textElements.filter((te) => {
              if (!te.original) return false;
              const cx = te.original.pdfX + te.original.pdfW / 2;
              const cy = te.original.pdfY + te.original.pdfH * 0.35;
              return (
                cx >= cellLeftPdf - 2 &&
                cx <= cellRightPdf + 2 &&
                cy >= cellBotPdf - 2 &&
                cy <= cellTopPdf + 2
              );
            });
            insideTexts.forEach((te) => consumedTextIds.add(te.id));
            rowArr.push({
              text: insideTexts.map((t) => t.text || '').join(' '),
              color: insideTexts[0]?.color || '#0f172a',
              bgColor: r === 0 ? '#f8fafc' : 'transparent',
              fontSize: Math.round((insideTexts[0]?.fontSize || 10) * 10) / 10,
              bold: insideTexts[0]?.bold ?? r === 0,
              align: 'left',
            });
          }
          cells.push(rowArr);
        }

        const norm = toNormRect(tMinX, tMinY, tMaxX, tMaxY);
        const colWidths = xClusters.slice(0, -1).map((x, i) => (xClusters[i + 1] - x) / Math.max(1, spanW));
        const rowHeights = yClusters.slice(0, -1).map((y, i) => (y - yClusters[i + 1]) / Math.max(1, spanH));

        // Only promote to Table object when at least 2 cells contain text
        const nonEmpty = cells.flat().filter((c) => c.text.trim().length > 0).length;
        if (nonEmpty >= 2) {
          tableElements.push({
            id: createId(),
            pageId,
            kind: 'table',
            source: 'native',
            label: `Table (${rows}×${cols})`,
            x: norm.x,
            y: norm.y,
            w: norm.w,
            h: norm.h,
            color: '#0f172a',
            opacity: 1,
            table: {
              rows,
              cols,
              cells,
              colWidths,
              rowHeights,
              borderColor: longH[0]?.color || '#94a3b8',
              borderWidth: Math.max(0.75, longH[0]?.width || 1),
            },
            original: {
              x: norm.x,
              y: norm.y,
              w: norm.w,
              h: norm.h,
              pdfX: tMinX,
              pdfY: tMinY,
              pdfW: spanW,
              pdfH: spanH,
            },
          });
        }
      }
    }
  }

  // Keep standalone texts not absorbed into a detected table
  const finalTexts = tableElements.length > 0
    ? textElements.filter((t) => !consumedTextIds.has(t.id))
    : textElements;

  // 5. Vector shapes & highlights (deduped)
  const shapeElements: EditorElement[] = [];
  const seenRectKeys = new Set<string>();
  for (const r of rawRects) {
    const key = `${Math.round(r.minX / 4)}_${Math.round(r.minY / 4)}_${Math.round(r.maxX / 4)}_${Math.round(r.maxY / 4)}`;
    if (seenRectKeys.has(key)) continue;
    seenRectKeys.add(key);

    const norm = toNormRect(r.minX, r.minY, r.maxX, r.maxY);
    if (norm.w < 0.02 || norm.h < 0.012) continue;

    // Skip rects that closely overlap a detected table outer border
    const insideTable = tableElements.some(
      (t) =>
        norm.x >= t.x - 0.02 &&
        norm.y >= t.y - 0.02 &&
        norm.x + norm.w <= t.x + t.w + 0.02 &&
        norm.y + norm.h <= t.y + t.h + 0.02
    );
    if (insideTable && r.paintMode === 'stroke') continue;

    const isHighlight =
      r.paintMode === 'fill' &&
      norm.h <= 0.065 &&
      norm.w >= 0.04 &&
      isHighlightColor(r.fillColor);

    shapeElements.push({
      id: createId(),
      pageId,
      kind: isHighlight ? 'highlight' : 'rect',
      source: 'native',
      label: isHighlight
        ? 'Highlight'
        : r.paintMode === 'fill'
          ? 'Background Box'
          : `Rectangle ${shapeElements.length + 1}`,
      x: norm.x,
      y: norm.y,
      w: norm.w,
      h: norm.h,
      rotation: 0,
      opacity: isHighlight ? 0.38 : 1,
      color: isHighlight ? r.fillColor : r.strokeColor || r.fillColor || '#334155',
      fillColor: r.fillColor || '',
      strokeColor: r.strokeColor || '',
      strokeWidth: r.strokeWidth,
      original: {
        x: norm.x,
        y: norm.y,
        w: norm.w,
        h: norm.h,
        pdfX: r.minX,
        pdfY: r.minY,
        pdfW: r.maxX - r.minX,
        pdfH: r.maxY - r.minY,
        paintMode: r.paintMode,
      },
    });
    if (shapeElements.length >= 60) break;
  }

  // 6. Annotations & links
  const annotations: DetectedAnnotation[] = [];
  try {
    const rawAnnots = await page.getAnnotations();
    for (const a of rawAnnots) {
      if (!a.rect || a.rect.length < 4) continue;
      const norm = toNormRect(a.rect[0], a.rect[1], a.rect[2], a.rect[3]);
      annotations.push({
        id: createId(),
        subtype: String(a.subtype || 'Annotation'),
        url: a.url || a.unsafeUrl || undefined,
        contents: typeof a.contents === 'string' ? a.contents : a.contentsObj?.str || undefined,
        x: norm.x,
        y: norm.y,
        w: norm.w,
        h: norm.h,
      });
    }
  } catch {
    // ignore annotation extraction error
  }

  // Layer ordering: images (bottom) -> shapes -> tables -> text (top)
  const orderedElements = [
    ...imageElements,
    ...shapeElements,
    ...tableElements,
    ...finalTexts,
  ];

  const isScanned = totalTextChars < 24 && maxImageCoverage >= 0.45;

  // Clean up sample canvas memory
  sampleCanvas.width = 0;
  sampleCanvas.height = 0;

  return {
    elements: orderedElements,
    annotations,
    isScanned,
    summary: {
      texts: finalTexts.length,
      images: imageElements.length,
      shapes: shapeElements.length,
      tables: tableElements.length,
      annotations: annotations.length,
    },
  };
}

/**
 * Runs Tesseract OCR on a scanned PDF page and returns editable OCR text elements
 * with exact bounding boxes, confidence scores, and sampled background colors.
 */
export async function runPageOcr(
  page: PdfJsPage,
  pageId: string,
  rotation: number,
  language: string,
  onProgress?: (pct: number, status: string) => void
): Promise<{ elements: EditorElement[]; avgConfidence: number }> {
  const vp1 = page.getViewport({ scale: 1, rotation });
  const targetScale = Math.min(2.4, 2000 / Math.max(vp1.width, vp1.height, 1));
  const vp = page.getViewport({ scale: Math.max(1.2, targetScale), rotation });

  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(vp.width));
  canvas.height = Math.max(1, Math.round(vp.height));
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvas, canvasContext: ctx, viewport: vp }).promise;

  onProgress?.(5, 'Loading OCR engine…');
  const { createWorker } = await import('tesseract.js');
  const worker = await createWorker(language, 1, {
    logger: (m) => {
      if (m.status === 'recognizing text') {
        onProgress?.(Math.min(95, Math.round(20 + m.progress * 75)), 'Recognizing text…');
      } else if (m.status) {
        onProgress?.(12, 'Preparing language model…');
      }
    },
  });

  try {
    const result = await worker.recognize(canvas, {}, { blocks: true });
    const out: EditorElement[] = [];
    const confs: number[] = [];

    const blocks = result.data.blocks ?? [];
    for (const block of blocks) {
      for (const para of block.paragraphs ?? []) {
        for (const line of para.lines ?? []) {
          // Split multi-column Tesseract lines using word gaps so columns NEVER merge into one full-row box
          interface OcrWord {
            text?: string;
            confidence?: number;
            bbox: { x0: number; y0: number; x1: number; y1: number };
          }
          const rawWords = ((line as { words?: OcrWord[] }).words ?? []).filter(
            (w) => (w.text || '').trim().length > 0 && w.bbox
          );

          interface OcrSegment {
            text: string;
            x0: number;
            y0: number;
            x1: number;
            y1: number;
            conf: number;
          }

          const segments: OcrSegment[] = [];
          if (rawWords.length > 0) {
            const sortedWords = [...rawWords].sort((a, b) => a.bbox.x0 - b.bbox.x0);
            const heights = sortedWords.map((w) => Math.max(6, w.bbox.y1 - w.bbox.y0)).sort((a, b) => a - b);
            const medH = heights[Math.floor(heights.length / 2)] || 14;
            const colGap = Math.max(18, medH * 1.45);

            let group: OcrWord[] = [sortedWords[0]];
            const flushGroup = () => {
              const gText = group.map((w) => (w.text || '').trim()).filter(Boolean).join(' ');
              if (!gText) return;
              const x0 = Math.min(...group.map((w) => w.bbox.x0));
              const y0 = Math.min(...group.map((w) => w.bbox.y0));
              const x1 = Math.max(...group.map((w) => w.bbox.x1));
              const y1 = Math.max(...group.map((w) => w.bbox.y1));
              const gConf = Math.round(
                group.reduce((sum, w) => sum + (w.confidence ?? line.confidence ?? 0), 0) / group.length
              );
              segments.push({ text: gText, x0, y0, x1, y1, conf: gConf });
            };

            for (let wi = 1; wi < sortedWords.length; wi++) {
              const prevW = group[group.length - 1];
              const curW = sortedWords[wi];
              const gap = curW.bbox.x0 - prevW.bbox.x1;
              if (gap > colGap) {
                flushGroup();
                group = [curW];
              } else {
                group.push(curW);
              }
            }
            flushGroup();
          } else {
            const text = (line.text || '').replace(/\r?\n/g, ' ').trim();
            if (text) {
              segments.push({
                text,
                x0: line.bbox.x0,
                y0: line.bbox.y0,
                x1: line.bbox.x1,
                y1: line.bbox.y1,
                conf: Math.round(line.confidence ?? 0),
              });
            }
          }

          for (const seg of segments) {
            const text = seg.text;
            if (!text) continue;
            const nx = clamp01(seg.x0 / canvas.width);
            const ny = clamp01(seg.y0 / canvas.height);
            const nw = clamp01((seg.x1 - seg.x0) / canvas.width);
            const nh = clamp01((seg.y1 - seg.y0) / canvas.height);
            if (nw < 0.008 || nh < 0.006) continue;

            const conf = seg.conf;
            confs.push(conf);
            const bgSampleHex = sampleEdgeBgColor(ctx, canvas.width, canvas.height, nx, ny, nw, nh);
            const estFontPt = Math.max(7, Math.min(48, Math.round(nh * vp1.height * 0.8 * 10) / 10));

            out.push({
              id: createId(),
              pageId,
              kind: 'text',
              source: 'ocr',
              label: `OCR: ${truncateLabel(text, 22)}`,
              textRole: estFontPt >= 16 ? 'heading' : 'line',
              ocrConfidence: conf,
              x: nx,
              y: ny,
              w: Math.max(0.025, nw + 0.005),
              h: Math.max(0.015, nh),
              rotation: 0,
              opacity: 1,
              text,
              color: '#0f172a',
              fontSize: estFontPt,
              fontFamily: 'Helvetica',
              bold: false,
              italic: false,
              underline: false,
              align: 'left',
              lineHeight: 1.2,
              letterSpacing: 0,
              original: {
                x: nx,
                y: ny,
                w: nw,
                h: nh,
                pdfX: nx * vp1.width,
                pdfY: (1 - ny - nh) * vp1.height,
                pdfW: nw * vp1.width,
                pdfH: nh * vp1.height,
                text,
                fontSubstituted: true,
                origColor: '#0f172a',
                bgSampleHex,
              },
            });
          }
        }
      }
    }

    const avgConfidence =
      confs.length > 0 ? Math.round(confs.reduce((a, b) => a + b, 0) / confs.length) : 0;
    onProgress?.(100, `Recognized ${out.length} text lines`);
    return { elements: out, avgConfidence };
  } finally {
    await worker.terminate();
    canvas.width = 0;
    canvas.height = 0;
  }
}
