import {
  AlignmentType,
  BorderStyle,
  ColumnBreak,
  Document,
  ImageRun,
  LineRuleType,
  Packer,
  PageOrientation,
  Paragraph,
  SectionType,
  Table,
  TableCell,
  TableLayoutType,
  TableRow,
  TextRun,
  UnderlineType,
  WidthType,
} from 'docx';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
import { sanitizeFilename, stripExtension, yieldToBrowser } from './format';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export interface PdfToWordOptions {
  mode: 'layout' | 'editable';
  preservePageSize: boolean;
  preserveOrientation: boolean;
  preserveImages: boolean;
  preserveTables: boolean;
  preserveColumns: boolean;
  preserveFontsAndAlignment: boolean;
}

export interface PdfToWordInspection {
  file: File;
  name: string;
  size: number;
  pageCount: number;
  bytes: Uint8Array;
  widthPt: number;
  heightPt: number;
  thumbnailUrl: string;
}

export interface PdfToWordResult {
  blob: Blob;
  filename: string;
  size: number;
  pageCount: number;
  detectedColumns: number;
  detectedTables: number;
  detectedImages: number;
  previewText: string;
}

interface PositionedSpan {
  text: string;
  x: number;
  y: number; // PDF y (origin bottom-left)
  w: number;
  h: number;
  fontSize: number;
  fontFamily: string;
  isBold: boolean;
  isItalic: boolean;
  isUnderline: boolean;
}

interface ExtractedImage {
  data: Uint8Array;
  x: number;
  y: number; // minY (bottom)
  maxY: number; // maxY (top)
  w: number;
  h: number;
}

interface ColumnBand {
  left: number;
  right: number;
  width: number;
}

interface HSeg {
  x1: number;
  x2: number;
  y: number;
}

interface VSeg {
  x: number;
  y1: number;
  y2: number;
}

interface BBox {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

interface DetectedTableGrid {
  minX: number;
  maxX: number;
  minY: number; // bottom
  maxY: number; // top
  xLines: number[]; // sorted ascending
  yLines: number[]; // sorted descending (top to bottom)
}

const PT_TO_TWIP = 20;
const PT_TO_PX = 96 / 72;

export async function inspectPdfForWord(file: File): Promise<PdfToWordInspection> {
  const lower = file.name.toLowerCase();
  if (file.type !== 'application/pdf' && !lower.endsWith('.pdf')) {
    throw new Error(`"${file.name}" is not a PDF file.`);
  }
  if (file.size === 0) {
    throw new Error(`"${file.name}" is empty (0 bytes).`);
  }

  const bytes = new Uint8Array(await file.arrayBuffer());
  const loadingTask = pdfjsLib.getDocument({ data: bytes.slice() });
  let pdfDoc: pdfjsLib.PDFDocumentProxy;
  try {
    pdfDoc = await loadingTask.promise;
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    if (msg.toLowerCase().includes('password')) {
      throw new Error(`"${file.name}" is password-protected. Please unlock it first.`);
    }
    throw new Error(`"${file.name}" could not be read. It may be corrupted.`);
  }

  const pageCount = pdfDoc.numPages;
  const p1 = await pdfDoc.getPage(1);
  const vp1 = p1.getViewport({ scale: 1 });
  let thumbnailUrl = '';

  try {
    const scale = Math.min(1.2, 240 / Math.max(vp1.width, vp1.height, 1));
    const vp = p1.getViewport({ scale });
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(vp.width));
    canvas.height = Math.max(1, Math.round(vp.height));
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await p1.render({ canvas, canvasContext: ctx, viewport: vp }).promise;
      const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/jpeg', 0.85));
      if (blob) thumbnailUrl = URL.createObjectURL(blob);
    }
    canvas.width = 0;
    canvas.height = 0;
  } catch {
    // non-fatal
  } finally {
    if (typeof loadingTask.destroy === 'function') await loadingTask.destroy();
  }

  return {
    file,
    name: file.name,
    size: file.size,
    pageCount,
    bytes,
    widthPt: vp1.width,
    heightPt: vp1.height,
    thumbnailUrl,
  };
}

function multiplyMatrix(a: number[], b: number[]): number[] {
  return [
    a[0] * b[0] + a[2] * b[1],
    a[1] * b[0] + a[3] * b[1],
    a[0] * b[2] + a[2] * b[3],
    a[1] * b[2] + a[3] * b[3],
    a[0] * b[4] + a[2] * b[5] + a[4],
    a[1] * b[4] + a[3] * b[5] + a[5],
  ];
}

function applyMatrix(m: number[], x: number, y: number): [number, number] {
  return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
}

/**
 * Parses OpenType / TrueType binary tables (`OS/2`, `head`, `name`) directly from
 * pdf.js embedded font data — catches Bold/Italic/Family even when Chrome/Skia/Word
 * omits `/Flags` and obfuscates the PostScript name as `g_d0_f1`.
 */
function inspectSfntFontData(data: Uint8Array | undefined): {
  family: string;
  isBold: boolean;
  isItalic: boolean;
} {
  const result = { family: '', isBold: false, isItalic: false };
  if (!data || data.byteLength < 16) return result;
  try {
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    const numTables = view.getUint16(4, false);
    if (numTables === 0 || numTables > 64 || 12 + numTables * 16 > data.byteLength) {
      return result;
    }

    let os2Off = 0;
    let os2Len = 0;
    let headOff = 0;
    let headLen = 0;
    let nameOff = 0;
    let nameLen = 0;

    for (let i = 0; i < numTables; i++) {
      const rec = 12 + i * 16;
      const tag =
        String.fromCharCode(data[rec], data[rec + 1], data[rec + 2], data[rec + 3]);
      const off = view.getUint32(rec + 8, false);
      const len = view.getUint32(rec + 12, false);
      if (off + len > data.byteLength) continue;
      if (tag === 'OS/2') {
        os2Off = off;
        os2Len = len;
      } else if (tag === 'head') {
        headOff = off;
        headLen = len;
      } else if (tag === 'name') {
        nameOff = off;
        nameLen = len;
      }
    }

    if (os2Off && os2Len >= 64) {
      const usWeightClass = view.getUint16(os2Off + 4, false);
      const fsSelection = view.getUint16(os2Off + 62, false);
      if (usWeightClass >= 600 || (fsSelection & 0x20) !== 0) {
        result.isBold = true;
      }
      if ((fsSelection & 0x01) !== 0) {
        result.isItalic = true;
      }
    }

    if (headOff && headLen >= 46) {
      const macStyle = view.getUint16(headOff + 44, false);
      if ((macStyle & 0x01) !== 0) result.isBold = true;
      if ((macStyle & 0x02) !== 0) result.isItalic = true;
    }

    if (nameOff && nameLen >= 6) {
      const count = view.getUint16(nameOff + 2, false);
      const strStorageOff = nameOff + view.getUint16(nameOff + 4, false);
      const parts: string[] = [];
      for (let i = 0; i < count && nameOff + 6 + (i + 1) * 12 <= nameOff + nameLen; i++) {
        const rec = nameOff + 6 + i * 12;
        const platformId = view.getUint16(rec, false);
        const nameId = view.getUint16(rec + 6, false);
        // nameID 1=Family, 2=Subfamily, 4=FullName, 6=PostScriptName, 16=TypographicFamily
        if (nameId !== 1 && nameId !== 2 && nameId !== 4 && nameId !== 6 && nameId !== 16) continue;
        const strLen = view.getUint16(rec + 8, false);
        const strOff = strStorageOff + view.getUint16(rec + 10, false);
        if (strOff + strLen > data.byteLength) continue;
        if (platformId === 3 || platformId === 0) {
          // UTF-16BE
          let s = '';
          for (let k = 0; k + 1 < strLen; k += 2) {
            const ch = view.getUint16(strOff + k, false);
            if (ch >= 32) s += String.fromCharCode(ch);
          }
          if (s) parts.push(s);
        } else if (platformId === 1) {
          let s = '';
          for (let k = 0; k < strLen; k++) {
            const ch = data[strOff + k];
            if (ch >= 32 && ch < 127) s += String.fromCharCode(ch);
          }
          if (s) parts.push(s);
        }
      }
      result.family = parts.join(' ');
    }
  } catch {
    // malformed sfnt header is non-fatal
  }
  return result;
}

/**
 * Resolves the real PDF font descriptor (e.g., "BCDFEE+Aptos-BoldItalic")
 * from pdf.js commonObjs + binary SFNT headers — instead of the obfuscated ID "g_d0_f1".
 */
function resolveFontInfo(
  page: pdfjsLib.PDFPageProxy,
  fontId: string,
  stylesMap: Record<string, { fontFamily?: string }> | undefined,
  fontCache: Map<string, { fontFamily: string; isBold: boolean; isItalic: boolean }>
): { fontFamily: string; isBold: boolean; isItalic: boolean } {
  const cached = fontCache.get(fontId);
  if (cached) return cached;

  let rawName = '';
  let flagBold = false;
  let flagItalic = false;
  try {
    if (page.commonObjs.has(fontId)) {
      const obj = page.commonObjs.get(fontId) as
        | {
            name?: string;
            loadedName?: string;
            bold?: boolean;
            black?: boolean;
            italic?: boolean;
            fallbackName?: string;
            data?: Uint8Array;
            systemFontInfo?: { css?: string };
            cssFontInfo?: { fontFamily?: string; fontWeight?: string | number; italicAngle?: number };
          }
        | undefined;
      if (obj) {
        const sfnt = inspectSfntFontData(obj.data);
        rawName = `${obj.name || ''} ${sfnt.family} ${obj.cssFontInfo?.fontFamily || ''} ${obj.systemFontInfo?.css || ''} ${obj.loadedName || ''}`;
        const weight = Number(obj.cssFontInfo?.fontWeight || 0);
        const italicAngle = Number(obj.cssFontInfo?.italicAngle || 0);
        flagBold = Boolean(obj.bold || obj.black || sfnt.isBold || weight >= 600);
        flagItalic = Boolean(obj.italic || sfnt.isItalic || Math.abs(italicAngle) >= 3);
      }
    }
  } catch {
    // Font object not loaded yet; fall back to styles map
  }

  const styleFamily = String(stylesMap?.[fontId]?.fontFamily || '').toLowerCase();
  const cleanRaw = rawName.replace(/[A-Z]{6}\+/g, '');
  const lower = `${cleanRaw} ${fontId}`.toLowerCase();

  const isBold =
    flagBold ||
    lower.includes('bold') ||
    lower.includes('black') ||
    lower.includes('heavy') ||
    lower.includes('demi') ||
    lower.includes('semi') ||
    lower.includes('extrab') ||
    lower.includes('medi') ||
    /(?:^|[-_,\s])(bd|b)(?:$|[-_,\s])/.test(lower);

  const isItalic =
    flagItalic ||
    lower.includes('italic') ||
    lower.includes('oblique') ||
    lower.includes('slanted') ||
    lower.includes('ital') ||
    /(?:^|[-_,\s])(it|i)(?:$|[-_,\s])/.test(lower);

  let fontFamily = 'Calibri'; // clean modern sans-serif default (never Times New Roman fallback)
  if (lower.includes('aptos')) fontFamily = 'Aptos';
  else if (lower.includes('calibri')) fontFamily = 'Calibri';
  else if (lower.includes('arial') || lower.includes('helvetica') || lower.includes('nimbus sans'))
    fontFamily = 'Arial';
  else if (lower.includes('segoe')) fontFamily = 'Segoe UI';
  else if (lower.includes('verdana')) fontFamily = 'Verdana';
  else if (lower.includes('tahoma')) fontFamily = 'Tahoma';
  else if (lower.includes('roboto')) fontFamily = 'Arial';
  else if (lower.includes('times') || lower.includes('nimbus roman'))
    fontFamily = 'Times New Roman';
  else if (lower.includes('cambria')) fontFamily = 'Cambria';
  else if (lower.includes('georgia')) fontFamily = 'Georgia';
  else if (lower.includes('courier') || lower.includes('consolas') || lower.includes('mono'))
    fontFamily = 'Courier New';
  else if (styleFamily.includes('mono')) fontFamily = 'Courier New';
  else if (styleFamily.includes('serif') && !styleFamily.includes('sans'))
    fontFamily = 'Times New Roman';
  else if (styleFamily.includes('sans')) fontFamily = 'Calibri';

  const resolved = { fontFamily, isBold, isItalic };
  fontCache.set(fontId, resolved);
  return resolved;
}

function deduplicateBoxes(boxes: BBox[]): BBox[] {
  const sorted = [...boxes].sort(
    (a, b) => (b.maxX - b.minX) * (b.maxY - b.minY) - (a.maxX - a.minX) * (a.maxY - a.minY)
  );
  const kept: BBox[] = [];
  for (const box of sorted) {
    const areaB = Math.max(1, (box.maxX - box.minX) * (box.maxY - box.minY));
    const overlaps = kept.some((k) => {
      const ix1 = Math.max(box.minX, k.minX);
      const iy1 = Math.max(box.minY, k.minY);
      const ix2 = Math.min(box.maxX, k.maxX);
      const iy2 = Math.min(box.maxY, k.maxY);
      if (ix2 <= ix1 || iy2 <= iy1) return false;
      const interArea = (ix2 - ix1) * (iy2 - iy1);
      return interArea / areaB > 0.6;
    });
    if (!overlaps) kept.push(box);
  }
  return kept;
}

/**
 * Single-pass operator-list analyzer: collects image bounding boxes,
 * horizontal underline / border segments, and vertical table-border segments.
 */
async function analyzePageGraphics(
  page: pdfjsLib.PDFPageProxy,
  vp1: pdfjsLib.PageViewport
): Promise<{
  imageBoxes: BBox[];
  hSegs: HSeg[];
  vSegs: VSeg[];
  fakeBoldFonts: Set<string>;
}> {
  const rawImageBoxes: BBox[] = [];
  const hSegs: HSeg[] = [];
  const vSegs: VSeg[] = [];
  const fakeBoldFonts = new Set<string>();

  const recordSegment = (p0: [number, number], p1: [number, number]) => {
    const dx = Math.abs(p1[0] - p0[0]);
    const dy = Math.abs(p1[1] - p0[1]);
    if (dy <= 1.8 && dx >= 5) {
      hSegs.push({
        x1: Math.min(p0[0], p1[0]),
        x2: Math.max(p0[0], p1[0]),
        y: (p0[1] + p1[1]) / 2,
      });
    } else if (dx <= 1.8 && dy >= 5) {
      vSegs.push({
        x: (p0[0] + p1[0]) / 2,
        y1: Math.min(p0[1], p1[1]),
        y2: Math.max(p0[1], p1[1]),
      });
    }
  };

  const recordRect = (x: number, y: number, w: number, h: number, m: number[]) => {
    const a = applyMatrix(m, x, y);
    const b = applyMatrix(m, x + w, y);
    const c = applyMatrix(m, x + w, y + h);
    const d = applyMatrix(m, x, y + h);
    const minX = Math.min(a[0], b[0], c[0], d[0]);
    const maxX = Math.max(a[0], b[0], c[0], d[0]);
    const minY = Math.min(a[1], b[1], c[1], d[1]);
    const maxY = Math.max(a[1], b[1], c[1], d[1]);
    const rw = maxX - minX;
    const rh = maxY - minY;

    // Ignore full-page background fills
    if (rw > vp1.width * 0.96 && rh > vp1.height * 0.96) return;

    if (rh <= 2.4 && rw >= 5) {
      // Thin horizontal rule (underline or horizontal table border)
      hSegs.push({ x1: minX, x2: maxX, y: (minY + maxY) / 2 });
    } else if (rw <= 2.4 && rh >= 5) {
      // Thin vertical rule (vertical table border)
      vSegs.push({ x: (minX + maxX) / 2, y1: minY, y2: maxY });
    } else if (rw >= 12 && rh >= 8) {
      // Regular rectangle -> its 4 edges are table borders
      hSegs.push({ x1: minX, x2: maxX, y: minY });
      hSegs.push({ x1: minX, x2: maxX, y: maxY });
      vSegs.push({ x: minX, y1: minY, y2: maxY });
      vSegs.push({ x: maxX, y1: minY, y2: maxY });
    }
  };

  try {
    const opList = await page.getOperatorList();
    const ops = pdfjsLib.OPS;
    const ctmStack: number[][] = [];
    let ctm: number[] = [1, 0, 0, 1, 0, 0];

    let curX = 0;
    let curY = 0;
    let startX = 0;
    let startY = 0;
    let curFontId = '';
    let curTextRenderMode = 0;

    for (let i = 0; i < opList.fnArray.length; i++) {
      const fn = opList.fnArray[i];
      const args = opList.argsArray[i];

      if (fn === ops.setFont && Array.isArray(args) && args.length >= 1) {
        curFontId = String(args[0] || '');
      } else if (fn === ops.setTextRenderingMode && Array.isArray(args) && args.length >= 1) {
        curTextRenderMode = Number(args[0] || 0);
      } else if (
        (fn === ops.showText || fn === ops.showSpacedText || fn === ops.nextLineShowText || fn === ops.nextLineSetSpacingShowText) &&
        curFontId &&
        curTextRenderMode === 2
      ) {
        // Fill + Stroke rendering mode = PDF synthetic bold
        fakeBoldFonts.add(curFontId);
      } else if (fn === ops.save) {
        ctmStack.push([...ctm]);
      } else if (fn === ops.restore) {
        const prev = ctmStack.pop();
        if (prev) ctm = prev;
      } else if (fn === ops.transform && Array.isArray(args) && args.length >= 6) {
        ctm = multiplyMatrix(ctm, args as number[]);
      } else if (fn === ops.paintFormXObjectBegin) {
        ctmStack.push([...ctm]);
        if (Array.isArray(args) && Array.isArray(args[0]) && args[0].length >= 6) {
          ctm = multiplyMatrix(ctm, args[0] as number[]);
        }
      } else if (fn === ops.paintFormXObjectEnd) {
        const prev = ctmStack.pop();
        if (prev) ctm = prev;
      } else if (
        fn === ops.paintImageXObject ||
        fn === ops.paintInlineImageXObject ||
        fn === ops.paintImageXObjectRepeat ||
        fn === ops.paintImageMaskXObject ||
        fn === ops.paintImageMaskXObjectGroup ||
        fn === ops.paintInlineImageXObjectGroup
      ) {
        const p0 = applyMatrix(ctm, 0, 0);
        const p1 = applyMatrix(ctm, 1, 0);
        const p2 = applyMatrix(ctm, 1, 1);
        const p3 = applyMatrix(ctm, 0, 1);
        const minX = Math.max(0, Math.min(p0[0], p1[0], p2[0], p3[0]));
        const maxX = Math.min(vp1.width, Math.max(p0[0], p1[0], p2[0], p3[0]));
        const minY = Math.max(0, Math.min(p0[1], p1[1], p2[1], p3[1]));
        const maxY = Math.min(vp1.height, Math.max(p0[1], p1[1], p2[1], p3[1]));
        const w = maxX - minX;
        const h = maxY - minY;

        // Catch horizontal strip diagrams (h >= 10pt, w >= 28pt, area >= 350pt²)
        // while skipping tiny bullet icons and full-page scans
        if (w >= 28 && h >= 10 && w * h >= 350) {
          if (!(w > vp1.width * 0.95 && h > vp1.height * 0.95)) {
            rawImageBoxes.push({ minX, minY, maxX, maxY });
          }
        }
      } else if (fn === ops.moveTo && Array.isArray(args) && args.length >= 2) {
        curX = args[0] as number;
        curY = args[1] as number;
        startX = curX;
        startY = curY;
      } else if (fn === ops.lineTo && Array.isArray(args) && args.length >= 2) {
        const nx = args[0] as number;
        const ny = args[1] as number;
        recordSegment(applyMatrix(ctm, curX, curY), applyMatrix(ctm, nx, ny));
        curX = nx;
        curY = ny;
      } else if (fn === ops.closePath) {
        recordSegment(applyMatrix(ctm, curX, curY), applyMatrix(ctm, startX, startY));
        curX = startX;
        curY = startY;
      } else if (fn === ops.rectangle && Array.isArray(args) && args.length >= 4) {
        recordRect(args[0] as number, args[1] as number, args[2] as number, args[3] as number, ctm);
      } else if (fn === ops.constructPath && Array.isArray(args) && args.length >= 2) {
        const pathOp = args[0] as number | number[];
        const dataArg = args[1];

        // pdfjs-dist v6 format: [op, [Float32Array DrawOPS], minMax?]
        if (typeof pathOp === 'number') {
          // Skip pure clip/no-paint paths (OPS.endPath)
          if (pathOp === ops.endPath) continue;
          const drawOps =
            Array.isArray(dataArg) && dataArg[0] && typeof (dataArg[0] as ArrayLike<number>).length === 'number'
              ? (dataArg[0] as ArrayLike<number>)
              : null;

          if (drawOps) {
            let px = 0;
            let py = 0;
            let sx = 0;
            let sy = 0;
            let idx = 0;
            while (idx < drawOps.length) {
              const dop = drawOps[idx++];
              if (dop === 0) {
                // DrawOPS.moveTo
                px = drawOps[idx++];
                py = drawOps[idx++];
                sx = px;
                sy = py;
              } else if (dop === 1) {
                // DrawOPS.lineTo
                const nx = drawOps[idx++];
                const ny = drawOps[idx++];
                recordSegment(applyMatrix(ctm, px, py), applyMatrix(ctm, nx, ny));
                px = nx;
                py = ny;
              } else if (dop === 2) {
                // DrawOPS.curveTo
                idx += 4;
                px = drawOps[idx++];
                py = drawOps[idx++];
              } else if (dop === 3) {
                // DrawOPS.quadraticCurveTo
                idx += 2;
                px = drawOps[idx++];
                py = drawOps[idx++];
              } else if (dop === 4) {
                // DrawOPS.closePath
                recordSegment(applyMatrix(ctm, px, py), applyMatrix(ctm, sx, sy));
                px = sx;
                py = sy;
              } else {
                break;
              }
            }
          }

          // Also handle filled thin horizontal/vertical border rectangles using minMax
          const minMax = args[2] as ArrayLike<number> | undefined;
          if (minMax && minMax.length >= 4) {
            const pA = applyMatrix(ctm, minMax[0], minMax[1]);
            const pB = applyMatrix(ctm, minMax[2], minMax[3]);
            const bMinX = Math.min(pA[0], pB[0]);
            const bMaxX = Math.max(pA[0], pB[0]);
            const bMinY = Math.min(pA[1], pB[1]);
            const bMaxY = Math.max(pA[1], pB[1]);
            const bw = bMaxX - bMinX;
            const bh = bMaxY - bMinY;
            if (!(bw > vp1.width * 0.96 && bh > vp1.height * 0.96)) {
              if (bh <= 2.6 && bw >= 5) {
                hSegs.push({ x1: bMinX, x2: bMaxX, y: (bMinY + bMaxY) / 2 });
              } else if (bw <= 2.6 && bh >= 5) {
                vSegs.push({ x: (bMinX + bMaxX) / 2, y1: bMinY, y2: bMaxY });
              }
            }
          }
        } else if (Array.isArray(pathOp) && Array.isArray(dataArg)) {
          // Legacy pdfjs-dist v3/v4 fallback: [subOps[], subArgs[]]
          const subArgs = dataArg as number[];
          let ai = 0;
          let px = 0;
          let py = 0;
          let sx = 0;
          let sy = 0;
          for (const sop of pathOp) {
            if (sop === ops.moveTo) {
              px = subArgs[ai++];
              py = subArgs[ai++];
              sx = px;
              sy = py;
            } else if (sop === ops.lineTo) {
              const nx = subArgs[ai++];
              const ny = subArgs[ai++];
              recordSegment(applyMatrix(ctm, px, py), applyMatrix(ctm, nx, ny));
              px = nx;
              py = ny;
            } else if (sop === ops.curveTo) {
              ai += 4;
              px = subArgs[ai++];
              py = subArgs[ai++];
            } else if (sop === ops.curveTo2 || sop === ops.curveTo3) {
              ai += 2;
              px = subArgs[ai++];
              py = subArgs[ai++];
            } else if (sop === ops.closePath) {
              recordSegment(applyMatrix(ctm, px, py), applyMatrix(ctm, sx, sy));
              px = sx;
              py = sy;
            } else if (sop === ops.rectangle) {
              const rx = subArgs[ai++];
              const ry = subArgs[ai++];
              const rw = subArgs[ai++];
              const rh = subArgs[ai++];
              recordRect(rx, ry, rw, rh, ctm);
            }
          }
        }
      }
    }
  } catch {
    // non-fatal
  }

  return {
    imageBoxes: deduplicateBoxes(rawImageBoxes),
    hSegs,
    vSegs,
    fakeBoldFonts,
  };
}

async function renderExtractedImages(
  page: pdfjsLib.PDFPageProxy,
  vp1: pdfjsLib.PageViewport,
  boxes: BBox[]
): Promise<ExtractedImage[]> {
  if (boxes.length === 0) return [];
  const extracted: ExtractedImage[] = [];

  try {
    const renderScale = Math.min(2.5, 1900 / Math.max(vp1.width, vp1.height, 1));
    const renderVp = page.getViewport({ scale: renderScale });
    const fullCanvas = document.createElement('canvas');
    fullCanvas.width = Math.max(1, Math.round(renderVp.width));
    fullCanvas.height = Math.max(1, Math.round(renderVp.height));
    const fullCtx = fullCanvas.getContext('2d');
    if (!fullCtx) return [];

    fullCtx.fillStyle = '#ffffff';
    fullCtx.fillRect(0, 0, fullCanvas.width, fullCanvas.height);
    await page.render({ canvas: fullCanvas, canvasContext: fullCtx, viewport: renderVp }).promise;

    const vpT = renderVp.transform;
    for (const box of boxes) {
      const c0 = applyMatrix(vpT, box.minX, box.minY);
      const c1 = applyMatrix(vpT, box.maxX, box.maxY);
      const sx = Math.max(0, Math.floor(Math.min(c0[0], c1[0])));
      const sy = Math.max(0, Math.floor(Math.min(c0[1], c1[1])));
      const ex = Math.min(fullCanvas.width, Math.ceil(Math.max(c0[0], c1[0])));
      const ey = Math.min(fullCanvas.height, Math.ceil(Math.max(c0[1], c1[1])));
      const sw = ex - sx;
      const sh = ey - sy;
      if (sw < 10 || sh < 10) continue;

      const cropCanvas = document.createElement('canvas');
      cropCanvas.width = sw;
      cropCanvas.height = sh;
      const cropCtx = cropCanvas.getContext('2d');
      if (!cropCtx) continue;
      cropCtx.drawImage(fullCanvas, sx, sy, sw, sh, 0, 0, sw, sh);

      const blob = await new Promise<Blob | null>((r) => cropCanvas.toBlob(r, 'image/png'));
      cropCanvas.width = 0;
      cropCanvas.height = 0;
      if (!blob) continue;

      extracted.push({
        data: new Uint8Array(await blob.arrayBuffer()),
        x: box.minX,
        y: box.minY,
        maxY: box.maxY,
        w: box.maxX - box.minX,
        h: box.maxY - box.minY,
      });
    }

    fullCanvas.width = 0;
    fullCanvas.height = 0;
  } catch {
    // non-fatal
  }

  return extracted;
}

function clusterValues(vals: number[], tol = 3): number[] {
  if (vals.length === 0) return [];
  const sorted = [...vals].sort((a, b) => a - b);
  const clusters: number[][] = [[sorted[0]]];
  for (let i = 1; i < sorted.length; i++) {
    const last = clusters[clusters.length - 1];
    if (sorted[i] - last[last.length - 1] <= tol) {
      last.push(sorted[i]);
    } else {
      clusters.push([sorted[i]]);
    }
  }
  return clusters.map((c) => c.reduce((a, b) => a + b, 0) / c.length);
}

/**
 * Detects real bordered PDF tables inside a column using vector H/V segments.
 * Connected overlapping segments form discrete table grids — zero split rows!
 */
function detectBorderedTablesInColumn(
  hSegs: HSeg[],
  vSegs: VSeg[],
  colBand: ColumnBand
): DetectedTableGrid[] {
  const colH = hSegs.filter(
    (h) =>
      h.x2 - h.x1 >= 12 &&
      (h.x1 + h.x2) / 2 >= colBand.left - 4 &&
      (h.x1 + h.x2) / 2 <= colBand.right + 4
  );
  const colV = vSegs.filter(
    (v) =>
      v.y2 - v.y1 >= 6 &&
      v.x >= colBand.left - 4 &&
      v.x <= colBand.right + 4
  );
  if (colH.length < 3 || colV.length < 3) return [];

  // Build bounding rects of all connected H/V segment components
  interface SegItem {
    minX: number;
    maxX: number;
    minY: number;
    maxY: number;
    isH: boolean;
    h?: HSeg;
    v?: VSeg;
  }
  const items: SegItem[] = [
    ...colH.map((h) => ({ minX: h.x1, maxX: h.x2, minY: h.y - 1.5, maxY: h.y + 1.5, isH: true, h })),
    ...colV.map((v) => ({ minX: v.x - 1.5, maxX: v.x + 1.5, minY: v.y1, maxY: v.y2, isH: false, v })),
  ];

  const parent = items.map((_, i) => i);
  const find = (x: number): number => {
    while (parent[x] !== x) {
      parent[x] = parent[parent[x]];
      x = parent[x];
    }
    return x;
  };
  const union = (a: number, b: number) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent[ra] = rb;
  };

  for (let i = 0; i < items.length; i++) {
    const a = items[i];
    for (let j = i + 1; j < items.length; j++) {
      const b = items[j];
      const touchX = a.maxX + 1.8 >= b.minX && b.maxX + 1.8 >= a.minX;
      const touchY = a.maxY + 1.8 >= b.minY && b.maxY + 1.8 >= a.minY;
      if (touchX && touchY) union(i, j);
    }
  }

  const comps = new Map<number, SegItem[]>();
  for (let i = 0; i < items.length; i++) {
    const r = find(i);
    if (!comps.has(r)) comps.set(r, []);
    comps.get(r)!.push(items[i]);
  }

  const tables: DetectedTableGrid[] = [];
  for (const list of comps.values()) {
    const hs = list.filter((it) => it.isH && it.h).map((it) => it.h!);
    const vs = list.filter((it) => !it.isH && it.v).map((it) => it.v!);
    if (hs.length < 3 || vs.length < 3) continue;

    const minX = Math.min(...hs.map((h) => h.x1), ...vs.map((v) => v.x));
    const maxX = Math.max(...hs.map((h) => h.x2), ...vs.map((v) => v.x));
    const minY = Math.min(...hs.map((h) => h.y), ...vs.map((v) => v.y1));
    const maxY = Math.max(...hs.map((h) => h.y), ...vs.map((v) => v.y2));
    if (maxX - minX < 50 || maxY - minY < 18) continue;

    // Keep all horizontal grid lines belonging to this connected table component
    // (including per-cell borders that span less than half the table width)
    const xLines = clusterValues(
      [...vs.filter((v) => v.y2 - v.y1 >= 8).map((v) => v.x), minX, maxX],
      3.5
    ).sort((a, b) => a - b);

    const yLines = clusterValues(
      [...hs.filter((h) => h.x2 - h.x1 >= (maxX - minX) * 0.18).map((h) => h.y), minY, maxY],
      3.5
    ).sort((a, b) => b - a); // descending (top -> bottom)

    if (xLines.length >= 3 && yLines.length >= 3) {
      tables.push({
        minX: xLines[0],
        maxX: xLines[xLines.length - 1],
        minY: yLines[yLines.length - 1],
        maxY: yLines[0],
        xLines,
        yLines,
      });
    }
  }

  return tables.sort((a, b) => b.maxY - a.maxY);
}

function detectColumnBands(
  spans: PositionedSpan[],
  images: ExtractedImage[],
  pageWidth: number
): ColumnBand[] {
  const defaultBand: ColumnBand[] = [{ left: 0, right: pageWidth, width: pageWidth }];
  if (spans.length < 10) return defaultBand;

  const buckets = 120;
  const hits = new Array<number>(buckets).fill(0);

  for (const s of spans) {
    if (!s.text.trim()) continue;
    if (s.w > pageWidth * 0.58) continue;
    const start = Math.max(0, Math.min(buckets - 1, Math.floor((s.x / pageWidth) * buckets)));
    const end = Math.max(
      start,
      Math.min(buckets - 1, Math.floor(((s.x + s.w) / pageWidth) * buckets))
    );
    for (let b = start; b <= end; b++) hits[b] += 1;
  }

  for (const img of images) {
    if (img.w > pageWidth * 0.58) continue;
    const start = Math.max(0, Math.min(buckets - 1, Math.floor((img.x / pageWidth) * buckets)));
    const end = Math.max(
      start,
      Math.min(buckets - 1, Math.floor(((img.x + img.w) / pageWidth) * buckets))
    );
    for (let b = start; b <= end; b++) hits[b] += 3;
  }

  let contentStart = 0;
  let contentEnd = buckets - 1;
  while (contentStart < buckets && hits[contentStart] === 0) contentStart++;
  while (contentEnd > contentStart && hits[contentEnd] === 0) contentEnd--;
  const contentWidth = contentEnd - contentStart + 1;
  if (contentWidth < 30) return defaultBand;

  const isGutter = (b: number) => hits[b] <= 1;
  const minScan = contentStart + Math.floor(contentWidth * 0.18);
  const maxScan = contentStart + Math.floor(contentWidth * 0.82);

  interface Gutter {
    mid: number;
    width: number;
    frac: number;
  }
  const gutters: Gutter[] = [];
  let b = minScan;
  while (b <= maxScan) {
    if (isGutter(b)) {
      const gStart = b;
      while (b <= maxScan && isGutter(b)) b++;
      const gEnd = b - 1;
      const gWidth = gEnd - gStart + 1;
      if (gWidth >= 2) {
        const mid = (gStart + gEnd + 1) / 2;
        gutters.push({
          mid,
          width: gWidth,
          frac: (mid - contentStart) / contentWidth,
        });
      }
    } else {
      b++;
    }
  }

  if (gutters.length === 0) return defaultBand;

  const leftThird = gutters
    .filter((g) => g.frac >= 0.24 && g.frac <= 0.44)
    .sort((a, b) => b.width - a.width)[0];
  const rightThird = gutters
    .filter((g) => g.frac >= 0.56 && g.frac <= 0.76)
    .sort((a, b) => b.width - a.width)[0];

  if (leftThird && rightThird && rightThird.frac - leftThird.frac >= 0.22) {
    const x1 = (leftThird.mid / buckets) * pageWidth;
    const x2 = (rightThird.mid / buckets) * pageWidth;
    return [
      { left: 0, right: x1, width: x1 },
      { left: x1, right: x2, width: x2 - x1 },
      { left: x2, right: pageWidth, width: pageWidth - x2 },
    ];
  }

  const centerGutter = gutters
    .filter((g) => g.frac >= 0.38 && g.frac <= 0.62)
    .sort((a, b) => b.width - a.width)[0];

  if (centerGutter) {
    const midX = (centerGutter.mid / buckets) * pageWidth;
    const leftCount = spans.filter((s) => s.x + s.w / 2 < midX).length;
    const rightCount = spans.filter((s) => s.x + s.w / 2 >= midX).length;
    if (leftCount >= 6 && rightCount >= 6) {
      return [
        { left: 0, right: midX, width: midX },
        { left: midX, right: pageWidth, width: pageWidth - midX },
      ];
    }
  }

  return defaultBand;
}

function groupSpansIntoRows(spans: PositionedSpan[]): PositionedSpan[][] {
  const sorted = [...spans].sort((a, b) => b.y - a.y || a.x - b.x);
  const rows: PositionedSpan[][] = [];

  for (const s of sorted) {
    const lastRow = rows[rows.length - 1];
    if (lastRow && Math.abs(lastRow[0].y - s.y) <= Math.max(2.4, s.fontSize * 0.42)) {
      lastRow.push(s);
    } else {
      rows.push([s]);
    }
  }

  for (const row of rows) {
    row.sort((a, b) => a.x - b.x);
  }
  return rows;
}

function buildLineTextAndRuns(
  spans: PositionedSpan[],
  preserveFormatting: boolean,
  defaultFont: string,
  fontScale = 1
): { text: string; runs: TextRun[] } {
  const runs: TextRun[] = [];
  let fullText = '';

  for (let i = 0; i < spans.length; i++) {
    const sp = spans[i];
    let prefix = '';
    if (i > 0) {
      const prev = spans[i - 1];
      const gap = sp.x - (prev.x + prev.w);
      const minWordGap = Math.min(prev.fontSize, sp.fontSize) * 0.16;
      const alreadyHasSpace = prev.text.endsWith(' ') || sp.text.startsWith(' ');
      if (!alreadyHasSpace && gap > minWordGap) {
        prefix = ' ';
      }
    }
    const piece = prefix + sp.text;
    fullText += piece;
    runs.push(
      new TextRun({
        text: piece,
        font: preserveFormatting ? sp.fontFamily : defaultFont,
        bold: preserveFormatting ? sp.isBold : false,
        italics: preserveFormatting ? sp.isItalic : false,
        underline: preserveFormatting && sp.isUnderline ? { type: UnderlineType.SINGLE } : undefined,
        size: Math.max(10, Math.round(sp.fontSize * 2 * fontScale)),
      })
    );
  }

  return {
    text: fullText.replace(/\s+/g, ' ').trim(),
    runs,
  };
}

function median(values: number[]): number {
  if (values.length === 0) return 11;
  const s = [...values].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
}

function modeString(values: string[], fallback: string): string {
  if (values.length === 0) return fallback;
  const counts = new Map<string, number>();
  for (const v of values) counts.set(v, (counts.get(v) || 0) + 1);
  let best = fallback;
  let bestCount = 0;
  for (const [k, c] of counts.entries()) {
    if (c > bestCount) {
      best = k;
      bestCount = c;
    }
  }
  return best;
}

function createImageParagraph(
  img: ExtractedImage,
  maxColWidthPt: number,
  fontScale = 1
): Paragraph {
  const maxWidthPx = Math.max(40, maxColWidthPt * PT_TO_PX * 0.98);
  const naturalWidthPx = Math.max(16, img.w * PT_TO_PX * Math.min(1, fontScale * 1.03));
  const naturalHeightPx = Math.max(16, img.h * PT_TO_PX * Math.min(1, fontScale * 1.03));
  const scale = naturalWidthPx > maxWidthPx ? maxWidthPx / naturalWidthPx : 1;

  return new Paragraph({
    alignment: AlignmentType.CENTER,
    spacing: { before: 40, after: 40 },
    children: [
      new ImageRun({
        type: 'png',
        data: img.data,
        transformation: {
          width: Math.round(naturalWidthPx * scale),
          height: Math.round(naturalHeightPx * scale),
        },
      }),
    ],
  });
}

function buildBorderedWordTable(
  grid: DetectedTableGrid,
  tableSpans: PositionedSpan[],
  bodySize: number,
  defaultFont: string,
  options: PdfToWordOptions,
  fontScale: number
): Table {
  const colCount = grid.xLines.length - 1;
  const rowCount = grid.yLines.length - 1;
  const totalW = Math.max(1, grid.maxX - grid.minX);
  const colPct = grid.xLines.slice(0, -1).map((x, idx) =>
    Math.max(8, Math.round(((grid.xLines[idx + 1] - x) / totalW) * 100))
  );
  // Normalize percentages so they ALWAYS sum to exactly 100%
  const pctSum = colPct.reduce((a, b) => a + b, 0);
  if (colPct.length > 0 && pctSum !== 100) {
    colPct[colPct.length - 1] = Math.max(5, colPct[colPct.length - 1] + (100 - pctSum));
  }

  // Exclusive best-cell assignment: every span in tableSpans goes to EXACTLY ONE cell
  // (never silently dropped by a 1pt tolerance mismatch or duplicated in two cells)
  const cellGrid: PositionedSpan[][][] = Array.from({ length: rowCount }, () =>
    Array.from({ length: colCount }, () => [])
  );

  for (const s of tableSpans) {
    const cx = s.x + s.w / 2;
    const cy = s.y + s.h * 0.4;

    let bestRow = rowCount - 1;
    for (let r = 0; r < rowCount; r++) {
      if (cy <= grid.yLines[r] + 1.5 && cy >= grid.yLines[r + 1] - 1.5) {
        bestRow = r;
        break;
      }
      if (cy > grid.yLines[r]) {
        bestRow = r;
        break;
      }
    }

    let bestCol = colCount - 1;
    for (let c = 0; c < colCount; c++) {
      if (cx >= grid.xLines[c] - 1.5 && cx <= grid.xLines[c + 1] + 1.5) {
        bestCol = c;
        break;
      }
      if (cx < grid.xLines[c]) {
        bestCol = c;
        break;
      }
    }

    cellGrid[bestRow][bestCol].push(s);
  }

  const tableRows: TableRow[] = [];
  for (let r = 0; r < rowCount; r++) {
    const cells: TableCell[] = [];

    for (let c = 0; c < colCount; c++) {
      const cellSpans = cellGrid[r][c];
      const cellRows = groupSpansIntoRows(cellSpans);
      const cellParagraphGroups: PositionedSpan[][][] = [];
      for (const cRow of cellRows) {
        const prevGroup = cellParagraphGroups[cellParagraphGroups.length - 1];
        const prevRow = prevGroup ? prevGroup[prevGroup.length - 1] : null;
        const gapPt = prevRow ? prevRow[0].y - cRow[0].y : 999;
        const rowTxt = cRow.map((s) => s.text).join(' ').trim();
        const isSeparatePara =
          !prevRow ||
          gapPt > bodySize * 1.45 ||
          gapPt < 0 ||
          /^(Example|Note|•|-|\d+[.)])\b/i.test(rowTxt);
        if (!isSeparatePara && prevGroup) {
          prevGroup.push(cRow);
        } else {
          cellParagraphGroups.push([cRow]);
        }
      }

      const cellParagraphs =
        cellParagraphGroups.length > 0
          ? cellParagraphGroups.map((groupRows) => {
              const mergedRuns: TextRun[] = [];
              groupRows.forEach((cRow, gIdx) => {
                if (gIdx > 0) {
                  mergedRuns.push(
                    new TextRun({
                      text: ' ',
                      font: options.preserveFontsAndAlignment ? cRow[0].fontFamily : defaultFont,
                      bold: options.preserveFontsAndAlignment ? cRow[0].isBold : false,
                      italics: options.preserveFontsAndAlignment ? cRow[0].isItalic : false,
                      size: Math.max(10, Math.round(cRow[0].fontSize * 2 * fontScale)),
                    })
                  );
                }
                const { runs } = buildLineTextAndRuns(
                  cRow,
                  options.preserveFontsAndAlignment,
                  defaultFont,
                  fontScale
                );
                mergedRuns.push(...runs);
              });
              return new Paragraph({
                spacing: {
                  before: 0,
                  after: 0,
                  line: Math.max(110, Math.round(bodySize * 1.12 * fontScale * PT_TO_TWIP)),
                  lineRule: LineRuleType.AT_LEAST,
                },
                children: mergedRuns,
              });
            })
          : [new Paragraph({ spacing: { before: 0, after: 0 } })];

      cells.push(
        new TableCell({
          width: { size: colPct[c], type: WidthType.PERCENTAGE },
          margins: { top: 14, bottom: 14, left: 38, right: 38 },
          borders: {
            top: { style: BorderStyle.SINGLE, size: 4, color: '1E293B' },
            bottom: { style: BorderStyle.SINGLE, size: 4, color: '1E293B' },
            left: { style: BorderStyle.SINGLE, size: 4, color: '1E293B' },
            right: { style: BorderStyle.SINGLE, size: 4, color: '1E293B' },
          },
          children: cellParagraphs,
        })
      );
    }

    tableRows.push(new TableRow({ children: cells }));
  }

  return new Table({
    layout: TableLayoutType.FIXED,
    width: { size: 100, type: WidthType.PERCENTAGE },
    rows: tableRows,
  });
}

function estimateColumnHeightPt(
  colSpans: PositionedSpan[],
  colImages: ExtractedImage[],
  colTables: DetectedTableGrid[],
  actualColWidthPt: number,
  isMultiColumn: boolean
): number {
  const freeSpans = colSpans.filter(
    (s) =>
      !colTables.some(
        (t) =>
          s.x + s.w / 2 >= t.minX - 2 &&
          s.x + s.w / 2 <= t.maxX + 2 &&
          s.y + s.h * 0.4 <= t.maxY + 2 &&
          s.y + s.h * 0.4 >= t.minY - 2
      )
  );
  const rows = groupSpansIntoRows(freeSpans);
  let totalPt = 0;
  for (const row of rows) {
    const maxFont = Math.max(...row.map((r) => r.fontSize));
    const lineText = row.map((r) => r.text).join(' ');
    const estWidthPt = lineText.length * maxFont * 0.49;
    const wrappedLines = isMultiColumn
      ? Math.max(1, Math.ceil(estWidthPt / Math.max(40, actualColWidthPt * 0.96)))
      : 1;
    totalPt += wrappedLines * (maxFont * 1.15);
  }
  for (const t of colTables) {
    const rowCount = Math.max(1, t.yLines.length - 1);
    totalPt += (t.maxY - t.minY) + rowCount * 2.8 + 4;
  }
  for (const img of colImages) {
    const maxW = actualColWidthPt * 0.94;
    const scale = img.w > maxW ? maxW / img.w : 1;
    totalPt += img.h * scale + 5;
  }
  return totalPt;
}

/**
 * Decides whether `curRow` is a wrapped continuation line of `prevRow`
 * (so real paragraphs flow cleanly in Word without orphan 1-word line breaks).
 */
function shouldMergeParagraphLines(
  prevRow: PositionedSpan[],
  curRow: PositionedSpan[],
  colContentLeft: number,
  colContentWidth: number,
  bodySize: number
): boolean {
  const gapPt = prevRow[0].y - curRow[0].y;
  const maxFont = Math.max(
    ...prevRow.map((s) => s.fontSize),
    ...curRow.map((s) => s.fontSize)
  );
  // Large vertical gap means explicit paragraph break
  if (gapPt > Math.max(bodySize * 1.48, maxFont * 1.48) || gapPt < 0) return false;

  // Underlined lines are standalone subheadings
  if (prevRow.some((s) => s.isUnderline) || curRow.some((s) => s.isUnderline)) return false;

  // Previous line must reach reasonably near the right edge of the column (showing it wrapped)
  const prevEnd = prevRow[prevRow.length - 1].x + prevRow[prevRow.length - 1].w;
  const prevSpanWidth = prevEnd - colContentLeft;
  if (prevSpanWidth < colContentWidth * 0.76) return false;

  const curText = curRow.map((s) => s.text).join(' ').trim();
  const prevText = prevRow.map((s) => s.text).join(' ').trim();
  if (!curText || !prevText) return false;

  // Never merge across sentence-ending ?, !, or : headers
  if (/[?!:]$/.test(prevText)) return false;

  // New numbered question, bullet list, symbol/Wingdings bullet, underscore bullet, or indented block starts a new paragraph
  if (
    /^(\d{1,3}\s*[.)]|__|[\u2022\u2023\u25E6\u2043\u2219\u25AA\u25AB\u25BA\u2192\u27A2\u27A4\uE000-\uF8FF•\-–—*➢])/.test(
      curText
    )
  ) {
    return false;
  }
  if (Math.abs(curRow[0].x - colContentLeft) > 10) return false;

  // Any line starting with a Title-Case / capitalized lead-in label + colon
  // (e.g. "Ans:", "Text:", "Audio:", "Video:", "Example:", "Diagram:", "Interactivity:")
  // ALWAYS begins a new paragraph — even if the PDF font lacks bold metadata!
  if (/^[A-Z][A-Za-z0-9\s,&\-/()]{0,40}:/.test(curText)) {
    return false;
  }

  // If current line starts with a distinct bold/italic lead-in label followed by regular body text, start a new paragraph
  const curStartsBoldThenRegular =
    curRow.length >= 2 && curRow[0].isBold && curRow.some((s) => !s.isBold);
  const curStartsItalicLabel =
    curRow.length >= 1 && curRow[0].isItalic && /^(Example|Note|Where|Formula)\s*:/i.test(curText);
  if (curStartsBoldThenRegular || curStartsItalicLabel) return false;

  // Do not merge plain body text onto an all-bold subheading that ended with ":"
  const prevAllBold = prevRow.every((s) => s.isBold);
  const curAllBold = curRow.every((s) => s.isBold);
  if (prevAllBold && !curAllBold && prevText.endsWith(':')) return false;
  // Also don't merge a bold question/heading onto an unrelated non-bold line or vice versa
  // (unless it's a bold question wrapping onto a bold 2nd line, OR regular wrapping onto regular!)
  if (prevAllBold !== curAllBold && !prevAllBold) return false;
  if (prevAllBold && !curAllBold) return false;

  return true;
}

type ColElement =
  | { kind: 'para'; topY: number; bottomY: number; rows: PositionedSpan[][] }
  | { kind: 'table'; topY: number; grid: DetectedTableGrid; spans: PositionedSpan[] }
  | { kind: 'image'; topY: number; img: ExtractedImage };

function convertColumnContent(
  colSpans: PositionedSpan[],
  colImages: ExtractedImage[],
  colTables: DetectedTableGrid[],
  colBand: ColumnBand,
  bodySize: number,
  defaultFont: string,
  options: PdfToWordOptions,
  isMultiColumn: boolean,
  previewChunks: string[],
  fontScale = 1
): { children: (Paragraph | Table)[]; tablesFound: number } {
  const children: (Paragraph | Table)[] = [];
  const tablesFound = options.mode === 'layout' && options.preserveTables ? colTables.length : 0;

  const activeTables =
    options.mode === 'layout' && options.preserveTables ? colTables : [];

  // Separate spans belonging to real bordered tables vs free text
  const tableSpanBuckets: PositionedSpan[][] = activeTables.map(() => []);
  const freeSpans: PositionedSpan[] = [];

  for (const s of colSpans) {
    const cx = s.x + s.w / 2;
    const cy = s.y + s.h * 0.4;
    let matched = -1;
    for (let t = 0; t < activeTables.length; t++) {
      const g = activeTables[t];
      if (cx >= g.minX - 2 && cx <= g.maxX + 2 && cy <= g.maxY + 2 && cy >= g.minY - 2) {
        matched = t;
        break;
      }
    }
    if (matched >= 0) tableSpanBuckets[matched].push(s);
    else freeSpans.push(s);
  }

  // Group free rows first, then merge wrapped continuation lines into real logical paragraphs
  const freeRows = groupSpansIntoRows(freeSpans);
  const colContentLeft =
    freeRows.length > 0 ? Math.min(...freeRows.map((r) => r[0].x)) : colBand.left;
  const colContentRight =
    freeRows.length > 0
      ? Math.max(...freeRows.map((r) => r[r.length - 1].x + r[r.length - 1].w))
      : colBand.right;
  const colContentWidth = Math.max(60, colContentRight - colContentLeft);

  type RawItem =
    | { kind: 'row'; y: number; spans: PositionedSpan[] }
    | { kind: 'table'; y: number; grid: DetectedTableGrid; spans: PositionedSpan[] }
    | { kind: 'image'; y: number; img: ExtractedImage };

  const rawStream: RawItem[] = [];
  for (const r of freeRows) rawStream.push({ kind: 'row', y: r[0].y + r[0].h, spans: r });
  for (let t = 0; t < activeTables.length; t++) {
    rawStream.push({
      kind: 'table',
      y: activeTables[t].maxY,
      grid: activeTables[t],
      spans: tableSpanBuckets[t],
    });
  }
  for (const img of colImages) rawStream.push({ kind: 'image', y: img.maxY, img });
  rawStream.sort((a, b) => b.y - a.y);

  // Merge consecutive text rows into logical paragraphs (never merging across images/tables)
  const elements: ColElement[] = [];
  for (const item of rawStream) {
    if (item.kind === 'row') {
      const prevEl = elements[elements.length - 1];
      if (
        prevEl &&
        prevEl.kind === 'para' &&
        shouldMergeParagraphLines(
          prevEl.rows[prevEl.rows.length - 1],
          item.spans,
          colContentLeft,
          colContentWidth,
          bodySize
        )
      ) {
        prevEl.rows.push(item.spans);
        prevEl.bottomY = item.spans[0].y;
        continue;
      }
      elements.push({
        kind: 'para',
        topY: item.y,
        bottomY: item.spans[0].y,
        rows: [item.spans],
      });
    } else if (item.kind === 'table') {
      elements.push({
        kind: 'table',
        topY: item.y,
        grid: item.grid,
        spans: item.spans,
      });
    } else {
      elements.push({ kind: 'image', topY: item.y, img: item.img });
    }
  }

  for (let i = 0; i < elements.length; i++) {
    const el = elements[i];

    if (el.kind === 'image') {
      children.push(createImageParagraph(el.img, colBand.width, fontScale));
    } else if (el.kind === 'table') {
      children.push(
        buildBorderedWordTable(el.grid, el.spans, bodySize, defaultFont, options, fontScale)
      );
    } else {
      const allRuns: TextRun[] = [];
      const lineTexts: string[] = [];
      let maxFont = bodySize;

      for (let rIdx = 0; rIdx < el.rows.length; rIdx++) {
        const row = el.rows[rIdx];
        if (rIdx > 0) {
          allRuns.push(
            new TextRun({
              text: ' ',
              font: options.preserveFontsAndAlignment ? row[0].fontFamily : defaultFont,
              bold: options.preserveFontsAndAlignment ? row[0].isBold : false,
              italics: options.preserveFontsAndAlignment ? row[0].isItalic : false,
              size: Math.max(10, Math.round(row[0].fontSize * 2 * fontScale)),
            })
          );
        }
        const { text, runs } = buildLineTextAndRuns(
          row,
          options.preserveFontsAndAlignment,
          defaultFont,
          fontScale
        );
        if (text) lineTexts.push(text);
        allRuns.push(...runs);
        for (const sp of row) {
          if (sp.fontSize > maxFont) maxFont = sp.fontSize;
        }
      }

      const fullParaText = lineTexts.join(' ').trim();
      if (!fullParaText) continue;
      if (previewChunks.length < 30) previewChunks.push(fullParaText);

      const prev = elements[i - 1];
      const beforeTwip = prev && prev.kind === 'table' ? 50 : 0;

      let afterTwip = isMultiColumn ? 16 : 40;
      const next = elements[i + 1];
      if (next && next.kind === 'para') {
        const gapPt = el.bottomY - next.topY + maxFont;
        const extraPt = Math.max(0, gapPt - maxFont * 1.15);
        afterTwip = Math.min(
          isMultiColumn ? 40 : 90,
          Math.max(afterTwip, Math.round(extraPt * fontScale * PT_TO_TWIP * 0.45))
        );
      }
      const lineTwip = Math.max(115, Math.round(maxFont * 1.15 * fontScale * PT_TO_TWIP));

      let alignment: (typeof AlignmentType)[keyof typeof AlignmentType] = AlignmentType.LEFT;
      if (options.preserveFontsAndAlignment && !isMultiColumn && el.rows.length === 1) {
        const row = el.rows[0];
        const firstX = row[0].x;
        const lastEnd = row[row.length - 1].x + row[row.length - 1].w;
        const center = (firstX + lastEnd) / 2;
        if (Math.abs(center - colBand.width / 2) < colBand.width * 0.08 && firstX > colBand.width * 0.16) {
          alignment = AlignmentType.CENTER;
        } else if (firstX > colBand.width * 0.55) {
          alignment = AlignmentType.RIGHT;
        }
      }

      children.push(
        new Paragraph({
          alignment,
          spacing: {
            before: beforeTwip,
            after: afterTwip,
            line: lineTwip,
            lineRule: LineRuleType.AT_LEAST,
          },
          children: allRuns,
        })
      );
    }
  }

  return { children, tablesFound };
}

export async function convertPdfToWord(
  info: PdfToWordInspection,
  options: PdfToWordOptions,
  onProgress?: (current: number, total: number, label: string) => void
): Promise<PdfToWordResult> {
  const loadingTask = pdfjsLib.getDocument({
    data: info.bytes.slice(),
    fontExtraProperties: true,
  } as Parameters<typeof pdfjsLib.getDocument>[0]);
  const pdfDoc = await loadingTask.promise;

  const sections: {
    properties: {
      type?: (typeof SectionType)[keyof typeof SectionType];
      page: {
        size: {
          width: number;
          height: number;
          orientation: (typeof PageOrientation)[keyof typeof PageOrientation];
        };
        margin: { top: number; bottom: number; left: number; right: number };
      };
      column?: { count: number; space: number };
    };
    children: (Paragraph | Table)[];
  }[] = [];

  let maxColsDetected = 1;
  let totalTablesDetected = 0;
  let totalImagesDetected = 0;
  const allFontFamilies: string[] = [];
  const previewChunks: string[] = [];

  try {
    for (let p = 1; p <= pdfDoc.numPages; p++) {
      onProgress?.(p, pdfDoc.numPages, `Converting page ${p} of ${pdfDoc.numPages}`);
      const page = await pdfDoc.getPage(p);
      const vp = page.getViewport({ scale: 1 });

      // Load operator list first so font descriptors are guaranteed to be populated in commonObjs
      const graphics = await analyzePageGraphics(page, vp);
      const textContent = await page.getTextContent();
      const stylesMap = (textContent as unknown as { styles?: Record<string, { fontFamily?: string }> }).styles;

      const spans: PositionedSpan[] = [];
      const fontCache = new Map<string, { fontFamily: string; isBold: boolean; isItalic: boolean }>();
      // Filter horizontal segments that are TRUE underlines (not table borders):
      // table borders touch vertical segments (vSegs) at corners/junctions; real underlines never do.
      const trueUnderlineSegs = graphics.hSegs.filter((seg) => {
        const len = seg.x2 - seg.x1;
        if (len < 6) return false;
        const touchesVertical = graphics.vSegs.some((v) => {
          const nearX = Math.abs(v.x - seg.x1) <= 3 || Math.abs(v.x - seg.x2) <= 3 || (v.x >= seg.x1 - 2 && v.x <= seg.x2 + 2);
          const nearY = seg.y >= v.y1 - 3 && seg.y <= v.y2 + 3;
          return nearX && nearY;
        });
        return !touchesVertical;
      });

      for (const item of textContent.items) {
        if (!('str' in item) || !item.str.trim()) continue;
        const t = item.transform;
        const fontSize = Math.max(5.5, Math.hypot(t[0], t[1]) || item.height || 11);
        const w = item.width || item.str.length * fontSize * 0.5;
        const fontId = String(item.fontName || '');
        const fontInfo = resolveFontInfo(page, fontId, stylesMap, fontCache);
        const isBold = fontInfo.isBold || graphics.fakeBoldFonts.has(fontId);
        allFontFamilies.push(fontInfo.fontFamily);

        // Detect real underline strictly below the text baseline (never above or inside table borders)
        const x = t[4];
        const y = t[5];

        // Deduplicate synthetic double-strike bold text (same string drawn twice within <= 1.2pt)
        const dup = spans.find(
          (prev) =>
            prev.text === item.str &&
            Math.abs(prev.x - x) <= 1.2 &&
            Math.abs(prev.y - y) <= 1.2
        );
        if (dup) {
          dup.isBold = true;
          continue;
        }

        const isUnderline = trueUnderlineSegs.some((seg) => {
          if (seg.y < y - 2.3 || seg.y > y - 0.1) return false;
          const overlap = Math.min(seg.x2, x + w) - Math.max(seg.x1, x);
          return overlap >= Math.max(4, w * 0.65);
        });

        spans.push({
          text: item.str,
          x,
          y,
          w,
          h: fontSize,
          fontSize,
          fontFamily: fontInfo.fontFamily,
          isBold,
          isItalic: fontInfo.isItalic,
          isUnderline,
        });
      }

      const pageImages = options.preserveImages
        ? await renderExtractedImages(page, vp, graphics.imageBoxes)
        : [];
      totalImagesDetected += pageImages.length;

      const bodySize = median(spans.map((s) => s.fontSize));
      const pageDefaultFont = modeString(
        spans.map((s) => s.fontFamily),
        'Calibri'
      );

      const columnBands =
        options.mode === 'layout' && options.preserveColumns
          ? detectColumnBands(spans, pageImages, vp.width)
          : [{ left: 0, right: vp.width, width: vp.width }];

      const colCount = columnBands.length;
      if (colCount > maxColsDetected) maxColsDetected = colCount;

      // Measure actual outer page margins from content bounds (clamped safely to match the PDF)
      const allMinX = spans.length > 0 ? Math.min(...spans.map((s) => s.x)) : 20;
      const allMaxX = spans.length > 0 ? Math.max(...spans.map((s) => s.x + s.w)) : vp.width - 20;
      const allMinY = spans.length > 0 ? Math.min(...spans.map((s) => s.y)) : 20;
      const allMaxY = spans.length > 0 ? Math.max(...spans.map((s) => s.y + s.h)) : vp.height - 20;

      const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
      const leftMarginTwip = Math.round(
        clamp(allMinX, colCount >= 3 ? 12 : 18, colCount >= 3 ? 34 : 56) * PT_TO_TWIP
      );
      const rightMarginTwip = Math.round(
        clamp(vp.width - allMaxX, colCount >= 3 ? 12 : 18, colCount >= 3 ? 34 : 56) * PT_TO_TWIP
      );
      const topMarginTwip = Math.round(
        clamp(vp.height - allMaxY - (colCount >= 3 ? 2 : 0), colCount >= 3 ? 14 : 20, colCount >= 3 ? 36 : 56) * PT_TO_TWIP
      );
      const bottomMarginTwip = Math.round(
        clamp(allMinY - (colCount >= 3 ? 2 : 0), colCount >= 3 ? 14 : 20, colCount >= 3 ? 36 : 56) * PT_TO_TWIP
      );
      const colSpaceTwip = colCount >= 3 ? 220 : 280;

      const printableHeightPt = Math.max(
        200,
        vp.height - (topMarginTwip + bottomMarginTwip) / PT_TO_TWIP
      );
      const actualColWidthPt =
        (vp.width -
          (leftMarginTwip + rightMarginTwip) / PT_TO_TWIP -
          (colCount - 1) * (colSpaceTwip / PT_TO_TWIP)) /
        colCount;

      const children: (Paragraph | Table)[] = [];

      if (colCount === 1) {
        const tables = detectBorderedTablesInColumn(graphics.hSegs, graphics.vSegs, columnBands[0]);
        const estH = estimateColumnHeightPt(spans, pageImages, tables, actualColWidthPt, false);
        const fitScale =
          estH > printableHeightPt * 0.94
            ? Math.max(0.76, (printableHeightPt * 0.92) / estH)
            : 1;
        const res = convertColumnContent(
          spans,
          pageImages,
          tables,
          { left: 0, right: actualColWidthPt, width: actualColWidthPt },
          bodySize,
          pageDefaultFont,
          options,
          false,
          previewChunks,
          fitScale
        );
        children.push(...res.children);
        totalTablesDetected += res.tablesFound;
      } else {
        const colSpansBuckets: PositionedSpan[][] = columnBands.map(() => []);
        const colImgBuckets: ExtractedImage[][] = columnBands.map(() => []);
        const colTableBuckets = columnBands.map((band) =>
          detectBorderedTablesInColumn(graphics.hSegs, graphics.vSegs, band)
        );

        const pickCol = (cx: number): number => {
          for (let c = 0; c < columnBands.length; c++) {
            if (cx >= columnBands[c].left && cx <= columnBands[c].right) return c;
          }
          return cx < columnBands[0].left ? 0 : columnBands.length - 1;
        };

        for (const s of spans) {
          colSpansBuckets[pickCol(s.x + s.w / 2)].push(s);
        }
        for (const img of pageImages) {
          colImgBuckets[pickCol(img.x + img.w / 2)].push(img);
        }

        const maxColEstPt = Math.max(
          ...columnBands.map((_, c) =>
            estimateColumnHeightPt(
              colSpansBuckets[c],
              colImgBuckets[c],
              colTableBuckets[c],
              actualColWidthPt,
              true
            )
          )
        );
        const baseMultiScale = colCount >= 3 ? 0.94 : 0.97;
        const fitScale =
          maxColEstPt > printableHeightPt * 0.92
            ? Math.max(0.72, Math.min(baseMultiScale, (printableHeightPt * 0.89) / maxColEstPt))
            : baseMultiScale;

        for (let c = 0; c < colCount; c++) {
          if (c > 0) {
            children.push(new Paragraph({ children: [new ColumnBreak()] }));
          }
          const res = convertColumnContent(
            colSpansBuckets[c],
            colImgBuckets[c],
            colTableBuckets[c],
            { left: columnBands[c].left, right: columnBands[c].right, width: actualColWidthPt },
            bodySize,
            pageDefaultFont,
            options,
            true,
            previewChunks,
            fitScale
          );
          children.push(...res.children);
          totalTablesDetected += res.tablesFound;
        }
      }

      if (children.length === 0) {
        children.push(new Paragraph({ text: '' }));
      }

      const isLandscape = options.preserveOrientation && vp.width > vp.height;
      const pageWTwip = options.preservePageSize
        ? Math.round(vp.width * PT_TO_TWIP)
        : Math.round(595.28 * PT_TO_TWIP);
      const pageHTwip = options.preservePageSize
        ? Math.round(vp.height * PT_TO_TWIP)
        : Math.round(841.89 * PT_TO_TWIP);

      sections.push({
        properties: {
          type: p === 1 ? undefined : SectionType.NEXT_PAGE,
          page: {
            size: {
              width: pageWTwip,
              height: pageHTwip,
              orientation: isLandscape ? PageOrientation.LANDSCAPE : PageOrientation.PORTRAIT,
            },
            margin: {
              top: topMarginTwip,
              bottom: bottomMarginTwip,
              left: leftMarginTwip,
              right: rightMarginTwip,
            },
          },
          ...(colCount > 1 ? { column: { count: colCount, space: colSpaceTwip } } : {}),
        },
        children,
      });

      await yieldToBrowser();
    }
  } finally {
    if (typeof loadingTask.destroy === 'function') await loadingTask.destroy();
  }

  const docDefaultFont = modeString(allFontFamilies, 'Calibri');
  const docx = new Document({
    styles: {
      default: {
        document: {
          run: {
            font: docDefaultFont,
          },
          paragraph: {
            spacing: { before: 0, after: 0, line: 240, lineRule: LineRuleType.AUTO },
          },
        },
      },
    },
    sections,
  });

  const blob = await Packer.toBlob(docx);
  const safeName = sanitizeFilename(stripExtension(info.name), 'converted');

  return {
    blob,
    filename: `${safeName}.docx`,
    size: blob.size,
    pageCount: pdfDoc.numPages,
    detectedColumns: maxColsDetected,
    detectedTables: totalTablesDetected,
    detectedImages: totalImagesDetected,
    previewText: previewChunks.join('\n'),
  };
}
