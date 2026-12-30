import {
  AlignmentType,
  BorderStyle,
  ColumnBreak,
  Document,
  HeadingLevel,
  ImageRun,
  LineRuleType,
  Packer,
  PageOrientation,
  Paragraph,
  SectionType,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
} from 'docx';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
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
  isBold: boolean;
  isItalic: boolean;
  isUnderline?: boolean;
}

interface ExtractedImage {
  data: Uint8Array;
  x: number; // PDF user-space minX
  y: number; // PDF user-space minY (bottom)
  maxY: number; // PDF user-space maxY (top)
  w: number; // PDF user-space width (pt)
  h: number; // PDF user-space height (pt)
}

interface ColumnBand {
  left: number;
  right: number;
  width: number;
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

interface BBox {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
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

async function extractPageImages(
  page: pdfjsLib.PDFPageProxy,
  vp1: pdfjsLib.PageViewport
): Promise<ExtractedImage[]> {
  try {
    const opList = await page.getOperatorList();
    const ops = pdfjsLib.OPS;
    const ctmStack: number[][] = [];
    let ctm: number[] = [1, 0, 0, 1, 0, 0];
    const rawBoxes: BBox[] = [];

    for (let i = 0; i < opList.fnArray.length; i++) {
      const fn = opList.fnArray[i];
      const args = opList.argsArray[i];

      if (fn === ops.save) {
        ctmStack.push([...ctm]);
      } else if (fn === ops.restore) {
        const prev = ctmStack.pop();
        if (prev) ctm = prev;
      } else if (fn === ops.transform && Array.isArray(args) && args.length >= 6) {
        ctm = multiplyMatrix(ctm, args as number[]);
      } else if (
        fn === ops.paintImageXObject ||
        fn === ops.paintInlineImageXObject ||
        fn === ops.paintImageXObjectRepeat ||
        fn === ops.paintImageMaskXObject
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

        // Skip tiny icons/lines (< 18pt) and full-page background scans (> 95% of page)
        if (w < 18 || h < 18) continue;
        if (w > vp1.width * 0.95 && h > vp1.height * 0.95) continue;

        rawBoxes.push({ minX, minY, maxX, maxY });
      }
    }

    const boxes = deduplicateBoxes(rawBoxes);
    if (boxes.length === 0) return [];

    // Render page once at crisp resolution so diagrams keep labels, shadows, and colors
    const renderScale = Math.min(2.4, 1800 / Math.max(vp1.width, vp1.height, 1));
    const renderVp = page.getViewport({ scale: renderScale });
    const fullCanvas = document.createElement('canvas');
    fullCanvas.width = Math.max(1, Math.round(renderVp.width));
    fullCanvas.height = Math.max(1, Math.round(renderVp.height));
    const fullCtx = fullCanvas.getContext('2d');
    if (!fullCtx) return [];

    fullCtx.fillStyle = '#ffffff';
    fullCtx.fillRect(0, 0, fullCanvas.width, fullCanvas.height);
    await page.render({ canvas: fullCanvas, canvasContext: fullCtx, viewport: renderVp }).promise;

    const extracted: ExtractedImage[] = [];
    for (const box of boxes) {
      const vpT = renderVp.transform;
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
    return extracted;
  } catch {
    return [];
  }
}

/**
 * Detects real vertical whitespace gutters across the page to split
 * 1-, 2-, or 3-column layouts reliably (ignores full-width titles).
 */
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
    // Ignore very wide spans (e.g., full-page headers/titles) when finding gutters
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

  // Find actual content X bounds to ignore outer page margins
  let contentStart = 0;
  let contentEnd = buckets - 1;
  while (contentStart < buckets && hits[contentStart] === 0) contentStart++;
  while (contentEnd > contentStart && hits[contentEnd] === 0) contentEnd--;
  const contentWidth = contentEnd - contentStart + 1;
  if (contentWidth < 30) return defaultBand;

  // Threshold for gutter bucket: empty or at most 1 stray overlapping char
  const isGutter = (b: number) => hits[b] <= 1;

  // Find contiguous vertical gutter runs strictly inside content area (18%..82%)
  const minScan = contentStart + Math.floor(contentWidth * 0.18);
  const maxScan = contentStart + Math.floor(contentWidth * 0.82);

  interface Gutter {
    start: number;
    end: number;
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
      // Require a clear vertical gutter (at least ~1.6% of page width)
      if (gWidth >= 2) {
        const mid = (gStart + gEnd + 1) / 2;
        gutters.push({
          start: gStart,
          end: gEnd,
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

  // Check for 3-column layout: one strong gutter near ~1/3 (0.24..0.44) and one near ~2/3 (0.56..0.76)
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

  // Check for 2-column layout: one strong gutter near center (0.38..0.62)
  const centerGutter = gutters
    .filter((g) => g.frac >= 0.38 && g.frac <= 0.62)
    .sort((a, b) => b.width - a.width)[0];

  if (centerGutter) {
    // Make sure this isn't just a narrow two-column table: verify BOTH halves have substantial vertical span count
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
    if (lastRow && Math.abs(lastRow[0].y - s.y) <= Math.max(2.5, s.fontSize * 0.42)) {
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

function splitRowIntoCells(row: PositionedSpan[], isNarrowColumn: boolean): PositionedSpan[][] {
  if (row.length <= 1) return [row];
  const cells: PositionedSpan[][] = [];
  let current: PositionedSpan[] = [row[0]];
  for (let i = 1; i < row.length; i++) {
    const prev = row[i - 1];
    const cur = row[i];
    const gap = cur.x - (prev.x + prev.w);
    const minGap = isNarrowColumn
      ? Math.max(8, Math.min(prev.fontSize, cur.fontSize) * 1.15)
      : Math.max(16, Math.min(prev.fontSize, cur.fontSize) * 1.8);
    if (gap > minGap) {
      cells.push(current);
      current = [cur];
    } else {
      current.push(cur);
    }
  }
  cells.push(current);
  return cells;
}

/**
 * Joins consecutive spans on the same line with accurate spacing,
 * preventing both merged words ("thecomponents") and double spaces.
 */
function buildLineTextAndRuns(
  spans: PositionedSpan[],
  preserveFormatting: boolean,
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
        bold: preserveFormatting ? sp.isBold : false,
        italics: preserveFormatting ? sp.isItalic : false,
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

function createImageParagraph(
  img: ExtractedImage,
  maxColWidthPt: number,
  fontScale = 1
): Paragraph {
  const maxWidthPx = Math.max(36, maxColWidthPt * PT_TO_PX * 0.92 * fontScale);
  const naturalWidthPx = Math.max(16, img.w * PT_TO_PX * fontScale);
  const naturalHeightPx = Math.max(16, img.h * PT_TO_PX * fontScale);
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

function estimateColumnHeightPt(
  colSpans: PositionedSpan[],
  colImages: ExtractedImage[],
  colWidthPt: number,
  isMultiColumn: boolean
): number {
  const rows = groupSpansIntoRows(colSpans);
  let totalPt = 0;
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const maxFont = Math.max(...row.map((r) => r.fontSize));
    const lineText = row.map((r) => r.text).join(' ');
    // Rough wrap estimate: Word fonts can be ~8% wider than embedded PDF fonts
    const estWidthPt = lineText.length * maxFont * 0.52;
    const wrappedLines = isMultiColumn
      ? Math.max(1, Math.ceil(estWidthPt / Math.max(40, colWidthPt * 0.96)))
      : 1;
    totalPt += wrappedLines * (maxFont * 1.18);
  }
  for (const img of colImages) {
    const maxW = colWidthPt * 0.92;
    const scale = img.w > maxW ? maxW / img.w : 1;
    totalPt += img.h * scale + 6;
  }
  return totalPt;
}

function convertColumnContent(
  colSpans: PositionedSpan[],
  colImages: ExtractedImage[],
  colBand: ColumnBand,
  bodySize: number,
  options: PdfToWordOptions,
  isMultiColumn: boolean,
  previewChunks: string[],
  fontScale = 1
): { children: (Paragraph | Table)[]; tablesFound: number } {
  const children: (Paragraph | Table)[] = [];
  let tablesFound = 0;

  const rows = groupSpansIntoRows(colSpans);
  const sortedImages = [...colImages].sort((a, b) => b.maxY - a.maxY);
  let imgIdx = 0;

  const flushImagesAbove = (thresholdY: number) => {
    while (imgIdx < sortedImages.length && sortedImages[imgIdx].maxY >= thresholdY) {
      children.push(createImageParagraph(sortedImages[imgIdx], colBand.width, fontScale));
      imgIdx++;
    }
  };

  let i = 0;
  while (i < rows.length) {
    const row = rows[i];
    const rowTopY = row[0].y + row[0].h;

    // Emit any diagram/image that appeared above this row in the exact same column
    flushImagesAbove(rowTopY);

    const rowCells =
      options.mode === 'layout' && options.preserveTables
        ? splitRowIntoCells(row, isMultiColumn)
        : [row];

    // Detect consecutive multi-cell rows -> emit a real editable Word Table
    // (works in BOTH single-column AND inside each column of 2/3-column pages!)
    if (options.mode === 'layout' && options.preserveTables && rowCells.length >= 2) {
      const tableRowsData: PositionedSpan[][][] = [rowCells];
      let j = i + 1;
      while (j < rows.length) {
        // Don't merge rows separated by an image or huge vertical gap
        const prevRowY = rows[j - 1][0].y;
        const curRowY = rows[j][0].y;
        if (prevRowY - curRowY > Math.max(26, bodySize * 3.0)) break;

        const nextCells = splitRowIntoCells(rows[j], isMultiColumn);
        if (nextCells.length >= 2 && Math.abs(nextCells.length - rowCells.length) <= 1) {
          tableRowsData.push(nextCells);
          j++;
        } else {
          break;
        }
      }

      if (tableRowsData.length >= 2) {
        tablesFound++;
        const colCount = Math.max(...tableRowsData.map((r) => r.length));
        const tableRows = tableRowsData.map((rCells) => {
          const cells: TableCell[] = [];
          for (let c = 0; c < colCount; c++) {
            const cellSpans = rCells[c] || [];
            const { runs } = buildLineTextAndRuns(
              cellSpans,
              options.preserveFontsAndAlignment,
              fontScale
            );
            cells.push(
              new TableCell({
                width: { size: Math.floor(100 / colCount), type: WidthType.PERCENTAGE },
                margins: { top: 20, bottom: 20, left: 40, right: 40 },
                borders: {
                  top: { style: BorderStyle.SINGLE, size: 4, color: '94A3B8' },
                  bottom: { style: BorderStyle.SINGLE, size: 4, color: '94A3B8' },
                  left: { style: BorderStyle.SINGLE, size: 4, color: '94A3B8' },
                  right: { style: BorderStyle.SINGLE, size: 4, color: '94A3B8' },
                },
                children: [
                  new Paragraph({
                    spacing: { before: 0, after: 0, line: Math.round(bodySize * 1.12 * fontScale * PT_TO_TWIP), lineRule: LineRuleType.AT_LEAST },
                    children: runs,
                  }),
                ],
              })
            );
          }
          return new TableRow({ children: cells });
        });

        children.push(
          new Table({
            width: { size: 100, type: WidthType.PERCENTAGE },
            rows: tableRows,
          })
        );
        i = j;
        continue;
      }
    }

    // Normal paragraph row with exact vertical spacing matching the PDF
    const { text: lineText, runs } = buildLineTextAndRuns(
      row,
      options.preserveFontsAndAlignment,
      fontScale
    );
    if (lineText) {
      if (previewChunks.length < 30) previewChunks.push(lineText);

      const maxFont = Math.max(...row.map((r) => r.fontSize));
      let heading: (typeof HeadingLevel)[keyof typeof HeadingLevel] | undefined;
      if (!isMultiColumn) {
        if (maxFont >= bodySize * 1.45) heading = HeadingLevel.HEADING_1;
        else if (maxFont >= bodySize * 1.2) heading = HeadingLevel.HEADING_2;
      }

      // Compute compact spacing based on actual gap to next row in PDF
      let afterTwip = 0;
      if (i + 1 < rows.length) {
        const gapPt = row[0].y - rows[i + 1][0].y;
        const extraPt = Math.max(0, gapPt - maxFont * 1.18);
        afterTwip = Math.min(isMultiColumn ? 60 : 120, Math.round(extraPt * fontScale * PT_TO_TWIP * 0.55));
      }

      const lineTwip = Math.max(120, Math.round(maxFont * 1.12 * fontScale * PT_TO_TWIP));

      let alignment: (typeof AlignmentType)[keyof typeof AlignmentType] = AlignmentType.LEFT;
      if (options.preserveFontsAndAlignment && !isMultiColumn) {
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
          heading,
          alignment,
          spacing: {
            before: 0,
            after: afterTwip,
            line: lineTwip,
            lineRule: LineRuleType.AT_LEAST,
          },
          children: runs,
        })
      );
    }
    i++;
  }

  // Flush any remaining images at the bottom of the column
  flushImagesAbove(-Infinity);

  return { children, tablesFound };
}

export async function convertPdfToWord(
  info: PdfToWordInspection,
  options: PdfToWordOptions,
  onProgress?: (current: number, total: number, label: string) => void
): Promise<PdfToWordResult> {
  const loadingTask = pdfjsLib.getDocument({ data: info.bytes.slice() });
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
  const previewChunks: string[] = [];

  try {
    for (let p = 1; p <= pdfDoc.numPages; p++) {
      onProgress?.(p, pdfDoc.numPages, `Converting page ${p} of ${pdfDoc.numPages}`);
      const page = await pdfDoc.getPage(p);
      const vp = page.getViewport({ scale: 1 });
      const textContent = await page.getTextContent();

      const spans: PositionedSpan[] = [];
      for (const item of textContent.items) {
        if (!('str' in item) || item.str.length === 0) continue;
        // Skip empty whitespace-only items; spacing is reconstructed accurately from X gaps
        if (!item.str.trim()) continue;
        const t = item.transform;
        const fontSize = Math.max(5.5, Math.hypot(t[0], t[1]) || item.height || 11);
        const fontName = String(item.fontName || '').toLowerCase();
        spans.push({
          text: item.str,
          x: t[4],
          y: t[5],
          w: item.width || item.str.length * fontSize * 0.5,
          h: fontSize,
          fontSize,
          isBold:
            fontName.includes('bold') ||
            fontName.includes('black') ||
            fontName.includes('heavy') ||
            fontName.includes('medi') ||
            fontName.includes('semi'),
          isItalic: fontName.includes('italic') || fontName.includes('oblique'),
        });
      }

      // Extract real embedded images & diagrams with their exact bounding boxes
      const pageImages =
        options.preserveImages ? await extractPageImages(page, vp) : [];
      totalImagesDetected += pageImages.length;

      const bodySize = median(spans.map((s) => s.fontSize));
      const columnBands =
        options.mode === 'layout' && options.preserveColumns
          ? detectColumnBands(spans, pageImages, vp.width)
          : [{ left: 0, right: vp.width, width: vp.width }];

      const colCount = columnBands.length;
      if (colCount > maxColsDetected) maxColsDetected = colCount;

      // Use tighter margins for multi-column pages so columns fit on 1 Word page without spilling
      const marginTwip = colCount >= 3 ? 280 : colCount === 2 ? 400 : 600;
      const colSpaceTwip = colCount >= 3 ? 160 : 260;
      const printableHeightPt = Math.max(200, vp.height - (marginTwip * 2) / PT_TO_TWIP);

      const children: (Paragraph | Table)[] = [];

      if (colCount === 1) {
        const estH = estimateColumnHeightPt(spans, pageImages, columnBands[0].width, false);
        const fitScale = estH > printableHeightPt * 0.94
          ? Math.max(0.76, (printableHeightPt * 0.92) / estH)
          : 1;
        const res = convertColumnContent(
          spans,
          pageImages,
          columnBands[0],
          bodySize,
          options,
          false,
          previewChunks,
          fitScale
        );
        children.push(...res.children);
        totalTablesDetected += res.tablesFound;
      } else {
        // Assign every span & image to its exact vertical column using horizontal center
        const colSpansBuckets: PositionedSpan[][] = columnBands.map(() => []);
        const colImgBuckets: ExtractedImage[][] = columnBands.map(() => []);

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

        // Compute dynamic fitScale from the tallest column so 1 PDF page = EXACTLY 1 Word page
        const maxColEstPt = Math.max(
          ...columnBands.map((band, c) =>
            estimateColumnHeightPt(colSpansBuckets[c], colImgBuckets[c], band.width, true)
          )
        );
        const baseMultiScale = colCount >= 3 ? 0.92 : 0.96;
        const fitScale =
          maxColEstPt > printableHeightPt * 0.92
            ? Math.max(0.72, Math.min(baseMultiScale, (printableHeightPt * 0.88) / maxColEstPt))
            : baseMultiScale;

        // Emit Column 1 -> ColumnBreak -> Column 2 -> ColumnBreak -> Column 3
        for (let c = 0; c < colCount; c++) {
          if (c > 0) {
            children.push(new Paragraph({ children: [new ColumnBreak()] }));
          }
          const res = convertColumnContent(
            colSpansBuckets[c],
            colImgBuckets[c],
            columnBands[c],
            bodySize,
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
              top: marginTwip,
              bottom: marginTwip,
              left: marginTwip,
              right: marginTwip,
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

  const docx = new Document({ sections });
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
