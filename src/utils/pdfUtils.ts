import { PDFDocument, clip, endPath, popGraphicsState, pushGraphicsState, rectangle } from 'pdf-lib';
import {
  PdfImageItem,
  PdfMarginPreset,
  PdfPageSizeKey,
  PdfPlacement,
  PdfQualityPreset,
  PdfSettings,
} from '../types/image';
import { sanitizeFilename, yieldToBrowser } from './format';
import { getRotatedDimensions, renderImageForPdf } from './imageUtils';

// 1 mm = 2.834645669 pt (72 pt / 25.4 mm)
export const MM_TO_PT = 72 / 25.4;

export const PAGE_SIZE_DIMENSIONS_MM: Record<
  Exclude<PdfPageSizeKey, 'Original' | 'Custom'>,
  { width: number; height: number; label: string }
> = {
  A4: { width: 210, height: 297, label: 'A4 (210 × 297 mm)' },
  A3: { width: 297, height: 420, label: 'A3 (297 × 420 mm)' },
  A5: { width: 148, height: 210, label: 'A5 (148 × 210 mm)' },
  Letter: { width: 215.9, height: 279.4, label: 'Letter (8.5 × 11 in)' },
  Legal: { width: 215.9, height: 355.6, label: 'Legal (8.5 × 14 in)' },
};

export const MARGIN_PRESETS_MM: Record<Exclude<PdfMarginPreset, 'custom'>, number> = {
  none: 0,
  small: 6,
  medium: 12.7,
  large: 25.4,
};

export const QUALITY_SETTINGS: Record<
  PdfQualityPreset,
  { label: string; description: string; maxDimension: number; jpegQuality: number; preferPng: boolean }
> = {
  high: {
    label: 'High Quality',
    description: 'Sharp detail, preserves PNG transparency',
    maxDimension: 4000,
    jpegQuality: 0.92,
    preferPng: true,
  },
  medium: {
    label: 'Medium Quality',
    description: 'Balanced clarity and compact file size',
    maxDimension: 2200,
    jpegQuality: 0.78,
    preferPng: false,
  },
  low: {
    label: 'Low File Size',
    description: 'Smallest PDF, ideal for email & sharing',
    maxDimension: 1400,
    jpegQuality: 0.56,
    preferPng: false,
  },
};

export function getMarginPt(settings: PdfSettings): number {
  if (settings.marginPreset === 'custom') {
    return Math.max(0, settings.customMarginMm) * MM_TO_PT;
  }
  return MARGIN_PRESETS_MM[settings.marginPreset] * MM_TO_PT;
}

export function getPageSizePt(
  imageWidth: number,
  imageHeight: number,
  settings: PdfSettings
): { width: number; height: number } {
  const isImageLandscape = imageWidth > imageHeight;

  if (settings.pageSize === 'Original') {
    // Convert pixels to points at 96 DPI (0.75 pt/px) with margin added
    const margin = getMarginPt(settings);
    const pxToPt = 72 / 96;
    let w = Math.max(36, imageWidth * pxToPt) + margin * 2;
    let h = Math.max(36, imageHeight * pxToPt) + margin * 2;

    if (settings.orientation === 'landscape' && h > w) {
      [w, h] = [h, w];
    } else if (settings.orientation === 'portrait' && w > h) {
      [w, h] = [h, w];
    }
    return { width: w, height: h };
  }

  let baseW: number;
  let baseH: number;

  if (settings.pageSize === 'Custom') {
    baseW = Math.max(20, settings.customWidthMm || 210) * MM_TO_PT;
    baseH = Math.max(20, settings.customHeightMm || 297) * MM_TO_PT;
  } else {
    const dim = PAGE_SIZE_DIMENSIONS_MM[settings.pageSize];
    baseW = dim.width * MM_TO_PT;
    baseH = dim.height * MM_TO_PT;
  }

  const shortSide = Math.min(baseW, baseH);
  const longSide = Math.max(baseW, baseH);

  if (settings.orientation === 'auto') {
    return isImageLandscape
      ? { width: longSide, height: shortSide }
      : { width: shortSide, height: longSide };
  }

  if (settings.orientation === 'landscape') {
    return { width: longSide, height: shortSide };
  }

  return { width: shortSide, height: longSide };
}

export interface PlacementRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Calculates image draw rectangle inside a PDF page (origin bottom-left).
 */
export function computeImagePlacement(
  pageWidth: number,
  pageHeight: number,
  imageWidth: number,
  imageHeight: number,
  marginPt: number,
  placement: PdfPlacement
): PlacementRect {
  const safeMargin = Math.min(marginPt, pageWidth * 0.4, pageHeight * 0.4);
  const boxX = safeMargin;
  const boxY = safeMargin;
  const boxW = Math.max(10, pageWidth - safeMargin * 2);
  const boxH = Math.max(10, pageHeight - safeMargin * 2);

  if (placement === 'stretch') {
    return { x: boxX, y: boxY, width: boxW, height: boxH };
  }

  if (placement === 'fill') {
    const scale = Math.max(boxW / imageWidth, boxH / imageHeight);
    const drawW = imageWidth * scale;
    const drawH = imageHeight * scale;
    return {
      x: boxX + (boxW - drawW) / 2,
      y: boxY + (boxH - drawH) / 2,
      width: drawW,
      height: drawH,
    };
  }

  if (placement === 'center') {
    // Draw at natural size (96 DPI -> 72 DPI pt) if it fits inside box; otherwise shrink proportionally to fit
    const pxToPt = 72 / 96;
    const naturalW = imageWidth * pxToPt;
    const naturalH = imageHeight * pxToPt;
    const fitScale = Math.min(1, boxW / naturalW, boxH / naturalH);
    const drawW = naturalW * fitScale;
    const drawH = naturalH * fitScale;
    return {
      x: boxX + (boxW - drawW) / 2,
      y: boxY + (boxH - drawH) / 2,
      width: drawW,
      height: drawH,
    };
  }

  // 'fit' and 'maintain-aspect' both preserve aspect ratio and fit neatly within margins
  const scale = Math.min(boxW / imageWidth, boxH / imageHeight);
  const drawW = imageWidth * scale;
  const drawH = imageHeight * scale;
  return {
    x: boxX + (boxW - drawW) / 2,
    y: boxY + (boxH - drawH) / 2,
    width: drawW,
    height: drawH,
  };
}

export interface GeneratedPdfResult {
  blob: Blob;
  bytes: Uint8Array;
  pageCount: number;
  filename: string;
  size: number;
}

/**
 * Generates ONE SINGLE PDF document containing one page per image,
 * strictly preserving order, rotation, page size, orientation, margins, and placement.
 */
export async function generateMultiPagePdf(
  items: PdfImageItem[],
  settings: PdfSettings,
  onProgress?: (current: number, total: number, currentName: string) => void
): Promise<GeneratedPdfResult> {
  if (items.length === 0) {
    throw new Error('Please upload at least one image before creating a PDF.');
  }

  const pdfDoc = await PDFDocument.create();
  pdfDoc.setTitle(sanitizeFilename(settings.filename, 'images-to-pdf'));
  pdfDoc.setCreator('PixWeave — Local Browser Converter');
  pdfDoc.setProducer('pdf-lib');

  const qualityCfg = QUALITY_SETTINGS[settings.quality];
  const marginPt = getMarginPt(settings);

  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    onProgress?.(i + 1, items.length, item.name);

    const rendered = await renderImageForPdf(item.previewUrl, item.rotation, {
      hasTransparency: item.hasTransparency,
      maxDimension: qualityCfg.maxDimension,
      jpegQuality: qualityCfg.jpegQuality,
      preferPng: qualityCfg.preferPng,
    });

    const embeddedImage =
      rendered.format === 'png'
        ? await pdfDoc.embedPng(rendered.bytes)
        : await pdfDoc.embedJpg(rendered.bytes);

    const rotatedDims = getRotatedDimensions(item.width, item.height, item.rotation);
    const pageSize = getPageSizePt(rotatedDims.width, rotatedDims.height, settings);

    const page = pdfDoc.addPage([pageSize.width, pageSize.height]);

    const rect = computeImagePlacement(
      pageSize.width,
      pageSize.height,
      rendered.width,
      rendered.height,
      marginPt,
      settings.placement
    );

    // Clip to margin area when 'fill' overflows so content stays cleanly bounded on the page
    const safeMargin = Math.min(marginPt, pageSize.width * 0.4, pageSize.height * 0.4);
    if (settings.placement === 'fill') {
      page.pushOperators(
        pushGraphicsState(),
        rectangle(
          safeMargin,
          safeMargin,
          Math.max(10, pageSize.width - safeMargin * 2),
          Math.max(10, pageSize.height - safeMargin * 2)
        ),
        clip(),
        endPath()
      );
      page.drawImage(embeddedImage, {
        x: rect.x,
        y: rect.y,
        width: rect.width,
        height: rect.height,
      });
      page.pushOperators(popGraphicsState());
    } else {
      page.drawImage(embeddedImage, {
        x: rect.x,
        y: rect.y,
        width: rect.width,
        height: rect.height,
      });
    }

    await yieldToBrowser();
  }

  const pdfBytes = await pdfDoc.save();
  const actualPageCount = pdfDoc.getPageCount();
  const safeBase = sanitizeFilename(settings.filename.replace(/\.pdf$/i, ''), 'images-to-pdf');
  const filename = `${safeBase}.pdf`;
  const blob = new Blob([pdfBytes.slice().buffer as ArrayBuffer], { type: 'application/pdf' });

  return {
    blob,
    bytes: pdfBytes,
    pageCount: actualPageCount,
    filename,
    size: blob.size,
  };
}
