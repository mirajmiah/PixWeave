import {
  AlignmentType,
  BorderStyle,
  Document,
  HeadingLevel,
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
}

const PT_TO_TWIP = 20;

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

function detectPageColumnCount(spans: PositionedSpan[], pageWidth: number): 1 | 2 | 3 {
  if (spans.length < 12) return 1;
  // Build horizontal occupancy histogram across 60 buckets
  const buckets = 60;
  const hits = new Array<number>(buckets).fill(0);
  for (const s of spans) {
    if (!s.text.trim()) continue;
    const start = Math.max(0, Math.min(buckets - 1, Math.floor((s.x / pageWidth) * buckets)));
    const end = Math.max(
      start,
      Math.min(buckets - 1, Math.floor(((s.x + s.w) / pageWidth) * buckets))
    );
    for (let b = start; b <= end; b++) hits[b]++;
  }

  // Look for wide vertical whitespace gutters inside the middle 20%..80% of the page
  const isEmpty = (b: number) => hits[b] <= 1;
  const leftGut = Math.floor(buckets * 0.28);
  const rightGut = Math.floor(buckets * 0.72);

  // Check 3-column gutters around ~33% and ~66%
  const hasLeft3 = isEmpty(Math.floor(buckets * 0.32)) || isEmpty(Math.floor(buckets * 0.34));
  const hasRight3 = isEmpty(Math.floor(buckets * 0.65)) || isEmpty(Math.floor(buckets * 0.67));
  if (hasLeft3 && hasRight3) return 3;

  // Check 2-column gutter near center (~46%..54%)
  for (let b = Math.floor(buckets * 0.45); b <= Math.floor(buckets * 0.55); b++) {
    if (b >= leftGut && b <= rightGut && isEmpty(b)) {
      return 2;
    }
  }
  return 1;
}

function groupSpansIntoRows(spans: PositionedSpan[]): PositionedSpan[][] {
  const sorted = [...spans].sort((a, b) => b.y - a.y || a.x - b.x);
  const rows: PositionedSpan[][] = [];

  for (const s of sorted) {
    const lastRow = rows[rows.length - 1];
    if (lastRow && Math.abs(lastRow[0].y - s.y) <= Math.max(3, s.fontSize * 0.45)) {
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

function splitRowIntoCells(row: PositionedSpan[]): PositionedSpan[][] {
  const cells: PositionedSpan[][] = [];
  let current: PositionedSpan[] = [row[0]];
  for (let i = 1; i < row.length; i++) {
    const prev = row[i - 1];
    const cur = row[i];
    const gap = cur.x - (prev.x + prev.w);
    if (gap > Math.max(18, prev.fontSize * 1.8)) {
      cells.push(current);
      current = [cur];
    } else {
      current.push(cur);
    }
  }
  cells.push(current);
  return cells;
}

function median(values: number[]): number {
  if (values.length === 0) return 11;
  const s = [...values].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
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
  const previewChunks: string[] = [];

  try {
    for (let p = 1; p <= pdfDoc.numPages; p++) {
      onProgress?.(p, pdfDoc.numPages, `Converting page ${p} of ${pdfDoc.numPages}`);
      const page = await pdfDoc.getPage(p);
      const vp = page.getViewport({ scale: 1 });
      const textContent = await page.getTextContent();

      const spans: PositionedSpan[] = [];
      for (const item of textContent.items) {
        if (!('str' in item) || !item.str.trim()) continue;
        const t = item.transform;
        const fontSize = Math.max(6, Math.hypot(t[0], t[1]) || item.height || 11);
        const fontName = String(item.fontName || '').toLowerCase();
        spans.push({
          text: item.str,
          x: t[4],
          y: t[5],
          w: item.width || item.str.length * fontSize * 0.5,
          h: fontSize,
          fontSize,
          isBold: fontName.includes('bold') || fontName.includes('black') || fontName.includes('heavy'),
          isItalic: fontName.includes('italic') || fontName.includes('oblique'),
        });
      }

      const bodySize = median(spans.map((s) => s.fontSize));
      const detectedCols =
        options.mode === 'layout' && options.preserveColumns
          ? detectPageColumnCount(spans, vp.width)
          : 1;
      if (detectedCols > maxColsDetected) maxColsDetected = detectedCols;

      // Sort spans by column if multi-column, then top-to-bottom
      const children: (Paragraph | Table)[] = [];
      const rows = groupSpansIntoRows(spans);

      let i = 0;
      while (i < rows.length) {
        const rowCells = options.preserveTables ? splitRowIntoCells(rows[i]) : [rows[i]];

        // Detect consecutive multi-cell rows -> emit real Word Table!
        if (options.mode === 'layout' && options.preserveTables && rowCells.length >= 2 && detectedCols === 1) {
          const tableRowsData: PositionedSpan[][][] = [rowCells];
          let j = i + 1;
          while (j < rows.length) {
            const nextCells = splitRowIntoCells(rows[j]);
            if (nextCells.length >= 2 && Math.abs(nextCells.length - rowCells.length) <= 1) {
              tableRowsData.push(nextCells);
              j++;
            } else {
              break;
            }
          }

          if (tableRowsData.length >= 2) {
            totalTablesDetected++;
            const colCount = Math.max(...tableRowsData.map((r) => r.length));
            const tableRows = tableRowsData.map((rCells) => {
              const cells: TableCell[] = [];
              for (let c = 0; c < colCount; c++) {
                const cellSpans = rCells[c] || [];
                const cellRuns = cellSpans.map(
                  (sp, sIdx) =>
                    new TextRun({
                      text: (sIdx > 0 ? ' ' : '') + sp.text,
                      bold: options.preserveFontsAndAlignment ? sp.isBold : false,
                      italics: options.preserveFontsAndAlignment ? sp.isItalic : false,
                      size: Math.round(sp.fontSize * 2),
                    })
                );
                cells.push(
                  new TableCell({
                    width: { size: Math.floor(100 / colCount), type: WidthType.PERCENTAGE },
                    borders: {
                      top: { style: BorderStyle.SINGLE, size: 4, color: 'CBD5E1' },
                      bottom: { style: BorderStyle.SINGLE, size: 4, color: 'CBD5E1' },
                      left: { style: BorderStyle.SINGLE, size: 4, color: 'CBD5E1' },
                      right: { style: BorderStyle.SINGLE, size: 4, color: 'CBD5E1' },
                    },
                    children: [new Paragraph({ children: cellRuns })],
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

        // Normal paragraph row
        const row = rows[i];
        const lineText = row.map((r) => r.text).join(' ').replace(/\s+/g, ' ').trim();
        if (lineText) {
          if (previewChunks.length < 24) previewChunks.push(lineText);

          const maxFont = Math.max(...row.map((r) => r.fontSize));
          let heading: (typeof HeadingLevel)[keyof typeof HeadingLevel] | undefined;
          if (maxFont >= bodySize * 1.45) heading = HeadingLevel.HEADING_1;
          else if (maxFont >= bodySize * 1.2) heading = HeadingLevel.HEADING_2;

          let alignment: (typeof AlignmentType)[keyof typeof AlignmentType] = AlignmentType.LEFT;
          if (options.preserveFontsAndAlignment) {
            const firstX = row[0].x;
            const lastEnd = row[row.length - 1].x + row[row.length - 1].w;
            const center = (firstX + lastEnd) / 2;
            if (Math.abs(center - vp.width / 2) < vp.width * 0.08 && firstX > vp.width * 0.16) {
              alignment = AlignmentType.CENTER;
            } else if (firstX > vp.width * 0.55) {
              alignment = AlignmentType.RIGHT;
            }
          }

          const runs = row.map(
            (sp, idx) =>
              new TextRun({
                text: (idx > 0 ? ' ' : '') + sp.text,
                bold: options.preserveFontsAndAlignment ? sp.isBold : false,
                italics: options.preserveFontsAndAlignment ? sp.isItalic : false,
                size: Math.round(sp.fontSize * 2),
              })
          );

          children.push(
            new Paragraph({
              heading,
              alignment,
              spacing: { after: 100 },
              children: runs,
            })
          );
        }
        i++;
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
            margin: { top: 720, bottom: 720, left: 720, right: 720 },
          },
          ...(detectedCols > 1 ? { column: { count: detectedCols, space: 360 } } : {}),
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
    previewText: previewChunks.join('\n'),
  };
}
