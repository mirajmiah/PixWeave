import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
import { sanitizeFilename, stripExtension, yieldToBrowser } from './format';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export interface PdfPagePreviewInfo {
  pageNumber: number; // 1-indexed
  widthPt: number;
  heightPt: number;
  thumbnailUrl: string;
}

export interface LoadedPdfForConversion {
  file: File;
  name: string;
  size: number;
  pageCount: number;
  bytes: Uint8Array;
  thumbnails: PdfPagePreviewInfo[];
}

export interface ConvertedPdfImage {
  pageNumber: number;
  filename: string;
  blob: Blob;
  url: string;
  width: number;
  height: number;
  size: number;
  format: 'jpg' | 'png';
}

export type PdfToImageFormat = 'jpg' | 'png';
export type PdfQualityPreset = 'standard' | 'high' | 'maximum';

export const DPI_OPTIONS = [72, 96, 150, 200, 300, 600] as const;

export const QUALITY_PRESET_MAP: Record<
  PdfQualityPreset,
  { label: string; dpi: number; jpegQuality: number; hint: string }
> = {
  standard: { label: 'Standard', dpi: 150, jpegQuality: 0.82, hint: '150 DPI • Good & fast' },
  high: { label: 'High', dpi: 200, jpegQuality: 0.9, hint: '200 DPI • Sharp detail' },
  maximum: { label: 'Maximum', dpi: 300, jpegQuality: 0.96, hint: '300 DPI • Print quality' },
};

/**
 * Parses custom page range strings like "1-5, 2, 4, 6" into a sorted, deduplicated 1-indexed list.
 */
export function parsePageRange(input: string, maxPages: number): {
  pages: number[];
  error?: string;
} {
  const cleaned = input.trim();
  if (!cleaned) {
    return { pages: [], error: 'Enter a page range such as 1-5 or 1, 3, 5.' };
  }

  const pageSet = new Set<number>();
  const parts = cleaned.split(',');

  for (const rawPart of parts) {
    const part = rawPart.trim();
    if (!part) continue;

    if (part.includes('-')) {
      const rangeParts = part.split('-').map((p) => p.trim());
      if (rangeParts.length !== 2) {
        return { pages: [], error: `Invalid range "${part}". Use format like 1-5.` };
      }
      const start = parseInt(rangeParts[0], 10);
      const end = parseInt(rangeParts[1], 10);
      if (Number.isNaN(start) || Number.isNaN(end) || start < 1 || end < 1) {
        return { pages: [], error: `Invalid page numbers in "${part}".` };
      }
      if (start > maxPages || end > maxPages) {
        return { pages: [], error: `Page range "${part}" exceeds total pages (${maxPages}).` };
      }
      const from = Math.min(start, end);
      const to = Math.max(start, end);
      for (let p = from; p <= to; p++) {
        pageSet.add(p);
      }
    } else {
      const num = parseInt(part, 10);
      if (Number.isNaN(num) || num < 1) {
        return { pages: [], error: `Invalid page number "${part}".` };
      }
      if (num > maxPages) {
        return { pages: [], error: `Page ${num} exceeds total pages (${maxPages}).` };
      }
      pageSet.add(num);
    }
  }

  const pages = Array.from(pageSet).sort((a, b) => a - b);
  if (pages.length === 0) {
    return { pages: [], error: 'No valid pages found in range.' };
  }
  return { pages };
}

export async function loadPdfWithThumbnails(
  file: File,
  onProgress?: (current: number, total: number) => void
): Promise<LoadedPdfForConversion> {
  const lower = file.name.toLowerCase();
  if (file.type !== 'application/pdf' && !lower.endsWith('.pdf')) {
    throw new Error(`"${file.name}" is not a PDF file. Please upload a valid .pdf document.`);
  }
  if (file.size === 0) {
    throw new Error(`"${file.name}" is empty (0 bytes).`);
  }

  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer);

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
  const thumbnails: PdfPagePreviewInfo[] = [];

  try {
    for (let p = 1; p <= pageCount; p++) {
      onProgress?.(p, pageCount);
      const page = await pdfDoc.getPage(p);
      const baseVp = page.getViewport({ scale: 1 });
      const thumbScale = Math.min(1.0, 180 / Math.max(baseVp.width, baseVp.height, 1));
      const vp = page.getViewport({ scale: thumbScale });

      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(vp.width));
      canvas.height = Math.max(1, Math.round(vp.height));
      const ctx = canvas.getContext('2d');
      let thumbnailUrl = '';
      if (ctx) {
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        await page.render({ canvas, canvasContext: ctx, viewport: vp }).promise;
        const blob = await new Promise<Blob | null>((resolve) =>
          canvas.toBlob(resolve, 'image/jpeg', 0.8)
        );
        if (blob) {
          thumbnailUrl = URL.createObjectURL(blob);
        }
      }
      canvas.width = 0;
      canvas.height = 0;

      thumbnails.push({
        pageNumber: p,
        widthPt: baseVp.width,
        heightPt: baseVp.height,
        thumbnailUrl,
      });

      if (p % 3 === 0) await yieldToBrowser();
    }
  } finally {
    if (typeof loadingTask.destroy === 'function') {
      await loadingTask.destroy();
    }
  }

  return {
    file,
    name: file.name,
    size: file.size,
    pageCount,
    bytes,
    thumbnails,
  };
}

export async function convertPdfPagesToImages(
  pdfInfo: LoadedPdfForConversion,
  pageNumbers: number[],
  options: {
    format: PdfToImageFormat;
    dpi: number;
    jpegQuality: number;
    customMaxWidth?: number | null;
    customMaxHeight?: number | null;
  },
  onProgress?: (current: number, total: number, pageNumber: number) => void
): Promise<ConvertedPdfImage[]> {
  if (pageNumbers.length === 0) {
    throw new Error('Please select at least one page to convert.');
  }

  const loadingTask = pdfjsLib.getDocument({ data: pdfInfo.bytes.slice() });
  const pdfDoc = await loadingTask.promise;
  const results: ConvertedPdfImage[] = [];
  const baseName = sanitizeFilename(stripExtension(pdfInfo.name), 'document');
  const mimeType = options.format === 'png' ? 'image/png' : 'image/jpeg';

  // PDF points are 72 DPI
  const baseScale = Math.max(0.25, options.dpi / 72);

  try {
    for (let i = 0; i < pageNumbers.length; i++) {
      const pageNum = pageNumbers[i];
      onProgress?.(i + 1, pageNumbers.length, pageNum);

      const page = await pdfDoc.getPage(pageNum);
      const vp1 = page.getViewport({ scale: 1 });

      let scale = baseScale;
      // Optional custom dimension bounds while preserving exact aspect ratio
      if (options.customMaxWidth && options.customMaxWidth > 0) {
        scale = Math.min(scale, options.customMaxWidth / Math.max(1, vp1.width));
      }
      if (options.customMaxHeight && options.customMaxHeight > 0) {
        scale = Math.min(scale, options.customMaxHeight / Math.max(1, vp1.height));
      }
      // Safety cap to prevent browser canvas crash on extreme 600 DPI huge pages
      const MAX_DIM = 8192;
      const projectedMax = Math.max(vp1.width * scale, vp1.height * scale);
      if (projectedMax > MAX_DIM) {
        scale = scale * (MAX_DIM / projectedMax);
      }

      const vp = page.getViewport({ scale });
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(vp.width));
      canvas.height = Math.max(1, Math.round(vp.height));
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        throw new Error('Could not initialize canvas context for PDF rendering.');
      }

      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvas, canvasContext: ctx, viewport: vp }).promise;

      const blob = await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob(
          (b) => (b ? resolve(b) : reject(new Error(`Failed to export page ${pageNum}.`))),
          mimeType,
          options.format === 'png' ? undefined : Math.min(1, Math.max(0.1, options.jpegQuality))
        );
      });

      const outW = canvas.width;
      const outH = canvas.height;
      canvas.width = 0;
      canvas.height = 0;

      const url = URL.createObjectURL(blob);
      const filename = `${baseName}-page-${pageNum}.${options.format}`;

      results.push({
        pageNumber: pageNum,
        filename,
        blob,
        url,
        width: outW,
        height: outH,
        size: blob.size,
        format: options.format,
      });

      await yieldToBrowser();
    }
  } finally {
    if (typeof loadingTask.destroy === 'function') {
      await loadingTask.destroy();
    }
  }

  return results;
}
