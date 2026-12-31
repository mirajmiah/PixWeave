import { Document, Packer, Paragraph, TextRun } from 'docx';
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
}

/**
 * Enhances luminance contrast, whitens light shaded cell fills / paper background,
 * gently sharpens edges, and removes long straight horizontal/vertical table border lines
 * so Tesseract does not hallucinate `[`, `]`, or `|` characters on gridded tables.
 */
function enhanceAndCleanOcrCanvas(
  canvas: HTMLCanvasElement,
  cleanTableGrid: boolean
): { detectedGridLines: number } {
  const ctx = canvas.getContext('2d');
  if (!ctx) return { detectedGridLines: 0 };

  const w = canvas.width;
  const h = canvas.height;
  const imgData = ctx.getImageData(0, 0, w, h);
  const d = imgData.data;

  // Step 1: Convert to crisp grayscale luminance & whiten light gray cell shading (> 188 -> 255)
  const gray = new Uint8ClampedArray(w * h);
  for (let i = 0, p = 0; i < w * h; i++, p += 4) {
    const lum = 0.2126 * d[p] + 0.7152 * d[p + 1] + 0.0722 * d[p + 2];
    let val: number;
    if (lum >= 188) {
      val = 255;
    } else if (lum <= 50) {
      val = Math.round(lum * 0.5);
    } else {
      // Smooth contrast stretch between 50..188 -> 25..245 keeping anti-aliased strokes clean
      val = Math.round(25 + ((lum - 50) / 138) * 220);
    }
    gray[i] = val;
  }

  // Step 2: Light unsharp-style edge crispness on upscaled text
  const sharp = new Uint8ClampedArray(gray);
  for (let y = 1; y < h - 1; y++) {
    const row = y * w;
    for (let x = 1; x < w - 1; x++) {
      const idx = row + x;
      const center = gray[idx];
      if (center === 255) continue;
      const avgNeighbors =
        (gray[idx - 1] + gray[idx + 1] + gray[idx - w] + gray[idx + w]) * 0.25;
      const sharpened = Math.round(center + (center - avgNeighbors) * 0.45);
      sharp[idx] = Math.max(0, Math.min(255, sharpened));
    }
  }

  // Step 3: Remove long straight table borders (never touches short text strokes!)
  let detectedGridLines = 0;
  if (cleanTableGrid) {
    const darkThresh = 165;
    const minHRun = Math.max(100, Math.round(w * 0.14));
    const minVRun = Math.max(85, Math.round(h * 0.11));
    const eraseMask = new Uint8Array(w * h);

    // Detect long horizontal table grid lines
    for (let y = 0; y < h; y++) {
      const rowOff = y * w;
      let x = 0;
      while (x < w) {
        if (sharp[rowOff + x] < darkThresh) {
          const start = x;
          while (x < w && sharp[rowOff + x] < darkThresh) x++;
          const runLen = x - start;
          if (runLen >= minHRun) {
            detectedGridLines++;
            for (let rx = start; rx < x; rx++) {
              // Check vertical cross-section: erase thin horizontal border line
              // while leaving taller crossing character strokes untouched
              let upDist = 0;
              while (upDist <= 7 && y - upDist >= 0 && sharp[(y - upDist) * w + rx] < darkThresh) {
                upDist++;
              }
              let downDist = 0;
              while (downDist <= 7 && y + downDist < h && sharp[(y + downDist) * w + rx] < darkThresh) {
                downDist++;
              }
              if (upDist + downDist <= 9) {
                for (let ey = Math.max(0, y - 1); ey <= Math.min(h - 1, y + 1); ey++) {
                  eraseMask[ey * w + rx] = 1;
                }
              }
            }
          }
        } else {
          x++;
        }
      }
    }

    // Detect long vertical table grid lines (e.g. column dividers across rows)
    for (let x = 0; x < w; x++) {
      let y = 0;
      while (y < h) {
        if (sharp[y * w + x] < darkThresh) {
          const start = y;
          while (y < h && sharp[y * w + x] < darkThresh) y++;
          const runLen = y - start;
          if (runLen >= minVRun) {
            detectedGridLines++;
            for (let ry = start; ry < y; ry++) {
              let leftDist = 0;
              while (leftDist <= 7 && x - leftDist >= 0 && sharp[ry * w + (x - leftDist)] < darkThresh) {
                leftDist++;
              }
              let rightDist = 0;
              while (rightDist <= 7 && x + rightDist < w && sharp[ry * w + (x + rightDist)] < darkThresh) {
                rightDist++;
              }
              if (leftDist + rightDist <= 9) {
                for (let ex = Math.max(0, x - 2); ex <= Math.min(w - 1, x + 2); ex++) {
                  eraseMask[ry * w + ex] = 1;
                }
              }
            }
          }
        } else {
          y++;
        }
      }
    }

    for (let i = 0; i < w * h; i++) {
      if (eraseMask[i]) sharp[i] = 255;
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
  return { detectedGridLines };
}

export async function preprocessImageForOcr(
  previewUrl: string,
  edit: OcrEditSettings
): Promise<{ blob: Blob; detectedGridLines: number }> {
  const img = await loadImageElement(previewUrl);
  const srcW = img.naturalWidth;
  const srcH = img.naturalHeight;

  const isSwapped = edit.rotation === 90 || edit.rotation === 270;
  const rotW = isSwapped ? srcH : srcW;
  const rotH = isSwapped ? srcW : srcH;

  // First draw rotated full image
  const rotCanvas = document.createElement('canvas');
  rotCanvas.width = rotW;
  rotCanvas.height = rotH;
  const rctx = rotCanvas.getContext('2d');
  if (!rctx) throw new Error('Could not initialize canvas context.');

  rctx.fillStyle = '#ffffff';
  rctx.fillRect(0, 0, rotW, rotH);
  rctx.save();
  rctx.translate(rotW / 2, rotH / 2);
  rctx.rotate((edit.rotation * Math.PI) / 180);
  rctx.drawImage(img, -srcW / 2, -srcH / 2);
  rctx.restore();

  // Apply crop percentages on the rotated image
  const leftPx = Math.round((Math.min(90, Math.max(0, edit.cropLeft)) / 100) * rotW);
  const rightPx = Math.round((Math.min(90, Math.max(0, edit.cropRight)) / 100) * rotW);
  const topPx = Math.round((Math.min(90, Math.max(0, edit.cropTop)) / 100) * rotH);
  const bottomPx = Math.round((Math.min(90, Math.max(0, edit.cropBottom)) / 100) * rotH);

  const cropW = Math.max(10, rotW - leftPx - rightPx);
  const cropH = Math.max(10, rotH - topPx - bottomPx);

  // Upscale low/medium-resolution screenshots & tables so small text reaches ~28-35px cap height
  const longestSide = Math.max(cropW, cropH);
  let upscale = 1;
  if (longestSide < 1200) upscale = 2.5;
  else if (longestSide < 2200) upscale = Math.min(2.2, 2700 / longestSide);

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

  // Reset filter before raw pixel manipulation
  ctx.filter = 'none';
  const { detectedGridLines } = enhanceAndCleanOcrCanvas(outCanvas, edit.cleanTableGrid);

  const blob = await new Promise<Blob>((resolve, reject) => {
    outCanvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error('Failed to prepare image for OCR.'))),
      'image/png'
    );
  });

  outCanvas.width = 0;
  outCanvas.height = 0;
  return { blob, detectedGridLines };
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
  const worker = await Tesseract.createWorker(language, 1, {
    logger: (m) => {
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
  let currentIdx = 0;

  try {
    for (let i = 0; i < images.length; i++) {
      currentIdx = i;
      const img = images[i];
      const edit = editsById[img.id] ?? DEFAULT_OCR_EDIT;

      onProgress?.({
        currentImage: i + 1,
        totalImages: images.length,
        status: `Enhancing "${img.name}"...`,
        pct: 10,
      });

      const { blob: preparedBlob, detectedGridLines } = await preprocessImageForOcr(
        img.previewUrl,
        edit
      );

      // Use SINGLE_BLOCK (PSM 6) for tables & structured grids so rows stay strictly aligned;
      // otherwise AUTO (PSM 3) for mixed multi-column prose.
      const isTableLayout =
        edit.layoutMode === 'table' || (edit.layoutMode === 'auto' && detectedGridLines >= 4);

      await worker.setParameters({
        tessedit_pageseg_mode: isTableLayout ? PSM.SINGLE_BLOCK : PSM.AUTO,
        preserve_interword_spaces: '1',
        user_defined_dpi: '300',
      });

      const { data } = await worker.recognize(preparedBlob);

      // Clean excessive blank lines while preserving tabular column spacing
      const cleanedText = (data.text || '')
        .replace(/[ \t]+\n/g, '\n')
        .replace(/\n{3,}/g, '\n\n')
        .trim();

      results.push({
        imageId: img.id,
        filename: img.name,
        text: cleanedText,
        confidence: Math.round(data.confidence || 0),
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
    .map((res, idx) => `--- Page ${idx + 1}: ${res.filename} ---\n\n${res.text || '(No readable text detected)'}`)
    .join('\n\n\n');
}

export function exportTextAsTxt(text: string, filenameBase = 'extracted-text'): void {
  const safe = sanitizeFilename(filenameBase, 'extracted-text');
  const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
  triggerBlobDownload(blob, `${safe}.txt`);
}

export async function exportTextAsDocx(
  text: string,
  filenameBase = 'extracted-text'
): Promise<void> {
  const safe = sanitizeFilename(filenameBase, 'extracted-text');
  const lines = text.split(/\r?\n/);

  const doc = new Document({
    sections: [
      {
        children: lines.map(
          (line) =>
            new Paragraph({
              children: [new TextRun({ text: line, size: 22 })],
            })
        ),
      },
    ],
  });

  const blob = await Packer.toBlob(doc);
  triggerBlobDownload(blob, `${safe}.docx`);
}

function hasNonAsciiChars(text: string): boolean {
  return /[^\x00-\x7F]/.test(text);
}

/**
 * Exports extracted text to a clean multi-page PDF.
 * Automatically uses browser Unicode canvas rendering when non-Latin scripts (Hindi, Bengali, Arabic, CJK, etc.)
 * are present so every character renders sharply instead of throwing an encoding error!
 */
export async function exportTextAsPdf(
  text: string,
  filenameBase = 'extracted-text'
): Promise<void> {
  const safe = sanitizeFilename(filenameBase, 'extracted-text');
  const pdfDoc = await PDFDocument.create();
  const pageW = 595.28; // A4 width pt
  const pageH = 841.89; // A4 height pt
  const margin = 48;

  if (!hasNonAsciiChars(text)) {
    const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
    const fontSize = 11;
    const lineHeight = 16;
    const maxWidth = pageW - margin * 2;

    const rawLines = text.split(/\r?\n/);
    const wrappedLines: string[] = [];

    for (const rawLine of rawLines) {
      if (!rawLine.trim()) {
        wrappedLines.push('');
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
    const fontSize = 12 * scale;
    const lineH = 19 * scale;
    const maxW = cW - pad * 2;

    const measureCanvas = document.createElement('canvas');
    const mctx = measureCanvas.getContext('2d');
    if (!mctx) throw new Error('Could not initialize canvas for Unicode PDF export.');
    mctx.font = `${fontSize}px "Noto Sans", "Segoe UI", "Inter", sans-serif`;

    const wrapped: string[] = [];
    for (const rawLine of text.split(/\r?\n/)) {
      if (!rawLine.trim()) {
        wrapped.push('');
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
      ctx.font = `${fontSize}px "Noto Sans", "Segoe UI", "Inter", sans-serif`;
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
  triggerBlobDownload(blob, `${safe}.pdf`);
}
