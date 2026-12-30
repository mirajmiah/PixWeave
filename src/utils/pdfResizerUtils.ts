import {
  PDFDict,
  PDFDocument,
  PDFName,
  PDFNumber,
  PDFRawStream,
  PDFRef,
} from 'pdf-lib';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { FileSizeUnit, PdfOrientation, PdfPageSizeKey } from '../types/image';
import { sanitizeFilename, stripExtension, yieldToBrowser } from './format';
import { MM_TO_PT, PAGE_SIZE_DIMENSIONS_MM } from './pdfUtils';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export interface LoadedPdfInfo {
  file: File;
  name: string;
  size: number;
  pageCount: number;
  firstPageWidthPt: number;
  firstPageHeightPt: number;
  bytes: Uint8Array;
  thumbnailUrl: string | null;
  hasText: boolean;
  embeddedImageCount: number;
}

export type PdfResizerCompressionMode = 'vector' | 'quality' | 'target-size';

export interface PdfResizeOptions {
  pageSize: Exclude<PdfPageSizeKey, 'Original'> | 'Original';
  customWidthMm: number;
  customHeightMm: number;
  orientation: PdfOrientation;
  scaleMode: 'fit' | 'stretch';
  compressionMode: PdfResizerCompressionMode;
  quality: number; // 1 to 100
  targetFileSize: number | null;
  sizeUnit: FileSizeUnit;
  outputFilename: string;
  /** Only used when a user explicitly asks to force rasterization on a text PDF */
  forceRasterizeText?: boolean;
}

export interface ResizedPdfResult {
  blob: Blob;
  bytes: Uint8Array;
  size: number;
  pageCount: number;
  filename: string;
  originalSize: number;
  widthPt: number;
  heightPt: number;
  method:
    | 'original'
    | 'vector-lossless'
    | 'hybrid-image-compressed'
    | 'rasterized';
  note?: string;
}

function detectFontObjects(pdfDoc: PDFDocument): boolean {
  for (const [, obj] of pdfDoc.context.enumerateIndirectObjects()) {
    if (obj instanceof PDFDict) {
      const type = obj.get(PDFName.of('Type'));
      if (type === PDFName.of('Font')) {
        return true;
      }
      const subtype = obj.get(PDFName.of('Subtype'));
      if (
        subtype === PDFName.of('Type0') ||
        subtype === PDFName.of('TrueType') ||
        subtype === PDFName.of('Type1') ||
        subtype === PDFName.of('CIDFontType2') ||
        subtype === PDFName.of('CIDFontType0')
      ) {
        return true;
      }
    }
  }
  return false;
}

function countEmbeddedImages(pdfDoc: PDFDocument): number {
  let count = 0;
  for (const [, obj] of pdfDoc.context.enumerateIndirectObjects()) {
    if (obj instanceof PDFRawStream) {
      const subtype = obj.dict.get(PDFName.of('Subtype'));
      if (subtype === PDFName.of('Image')) {
        count++;
      }
    }
  }
  return count;
}

export async function inspectPdfFile(file: File): Promise<LoadedPdfInfo> {
  const lower = file.name.toLowerCase();
  if (file.type !== 'application/pdf' && !lower.endsWith('.pdf')) {
    throw new Error(`"${file.name}" is not a PDF file. Please upload a .pdf document.`);
  }
  if (file.size === 0) {
    throw new Error(`"${file.name}" is empty (0 bytes).`);
  }

  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer);

  let pdfDoc: PDFDocument;
  try {
    pdfDoc = await PDFDocument.load(bytes);
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    if (msg.toLowerCase().includes('encrypt')) {
      throw new Error(`"${file.name}" is password-protected. Please unlock it first.`);
    }
    throw new Error(`"${file.name}" could not be read. It may be corrupted.`);
  }

  const pageCount = pdfDoc.getPageCount();
  if (pageCount === 0) {
    throw new Error(`"${file.name}" has no pages.`);
  }

  const firstPage = pdfDoc.getPage(0);
  const { width, height } = firstPage.getSize();
  const embeddedImageCount = countEmbeddedImages(pdfDoc);
  const hasFonts = detectFontObjects(pdfDoc);

  // Detect real selectable vector text AND render page 1 thumbnail via pdfjs-dist
  let thumbnailUrl: string | null = null;
  let hasText = hasFonts;

  try {
    const loadingTask = pdfjsLib.getDocument({ data: bytes.slice() });
    const pdfJsDoc = await loadingTask.promise;

    // Sample up to first 3 pages to detect whether PDF contains vector text
    const samplePages = Math.min(3, pdfJsDoc.numPages);
    for (let p = 1; p <= samplePages; p++) {
      const page = await pdfJsDoc.getPage(p);
      const textContent = await page.getTextContent();
      const totalChars = textContent.items.reduce((sum, item) => {
        if ('str' in item && typeof item.str === 'string') {
          return sum + item.str.trim().length;
        }
        return sum;
      }, 0);
      if (totalChars >= 10) {
        hasText = true;
        break;
      }
    }

    // Render thumbnail of page 1
    const page1 = await pdfJsDoc.getPage(1);
    const viewport = page1.getViewport({ scale: 1 });
    const scale = Math.min(1.5, 240 / Math.max(viewport.width, viewport.height, 1));
    const scaledViewport = page1.getViewport({ scale });

    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(scaledViewport.width));
    canvas.height = Math.max(1, Math.round(scaledViewport.height));
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page1.render({ canvas, canvasContext: ctx, viewport: scaledViewport }).promise;
      const thumbBlob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, 'image/jpeg', 0.85)
      );
      if (thumbBlob) {
        thumbnailUrl = URL.createObjectURL(thumbBlob);
      }
    }
    canvas.width = 0;
    canvas.height = 0;
    if (typeof loadingTask.destroy === 'function') {
      await loadingTask.destroy();
    }
  } catch {
    // Non-fatal: fallback to checking for Font objects in pdf-lib
    if (!hasText) {
      for (const [, obj] of pdfDoc.context.enumerateIndirectObjects()) {
        if (obj instanceof PDFDict) {
          const type = obj.get(PDFName.of('Type'));
          if (type === PDFName.of('Font')) {
            hasText = true;
            break;
          }
        }
      }
    }
  }

  return {
    file,
    name: file.name,
    size: file.size,
    pageCount,
    firstPageWidthPt: width,
    firstPageHeightPt: height,
    bytes,
    thumbnailUrl,
    hasText,
    embeddedImageCount,
  };
}

function resolveTargetPageSizePt(
  srcWidth: number,
  srcHeight: number,
  options: PdfResizeOptions
): { width: number; height: number } {
  const isSrcLandscape = srcWidth > srcHeight;

  if (options.pageSize === 'Original') {
    if (options.orientation === 'landscape' && srcHeight > srcWidth) {
      return { width: srcHeight, height: srcWidth };
    }
    if (options.orientation === 'portrait' && srcWidth > srcHeight) {
      return { width: srcHeight, height: srcWidth };
    }
    return { width: srcWidth, height: srcHeight };
  }

  let baseW: number;
  let baseH: number;
  if (options.pageSize === 'Custom') {
    baseW = Math.max(20, options.customWidthMm || 210) * MM_TO_PT;
    baseH = Math.max(20, options.customHeightMm || 297) * MM_TO_PT;
  } else {
    const dim = PAGE_SIZE_DIMENSIONS_MM[options.pageSize];
    baseW = dim.width * MM_TO_PT;
    baseH = dim.height * MM_TO_PT;
  }

  const shortSide = Math.min(baseW, baseH);
  const longSide = Math.max(baseW, baseH);

  if (options.orientation === 'auto') {
    return isSrcLandscape
      ? { width: longSide, height: shortSide }
      : { width: shortSide, height: longSide };
  }
  if (options.orientation === 'landscape') {
    return { width: longSide, height: shortSide };
  }
  return { width: shortSide, height: longSide };
}

/**
 * Strips unnecessary metadata, XMP streams, PieceInfo, and page thumbnails
 * directly in place WITHOUT re-embedding pages (preserves shared fonts & crisp vector text).
 */
function stripPdfMetadataInPlace(pdfDoc: PDFDocument): void {
  const catalog = pdfDoc.catalog;
  const removableCatalogKeys = ['Metadata', 'PieceInfo', 'MarkInfo', 'OCProperties', 'SpiderInfo'];
  for (const key of removableCatalogKeys) {
    const ref = catalog.get(PDFName.of(key));
    if (ref instanceof PDFRef) {
      pdfDoc.context.delete(ref);
    }
    catalog.delete(PDFName.of(key));
  }

  // Clear Info dictionary fields
  const trailerInfo = pdfDoc.context.trailerInfo;
  if (trailerInfo.Info instanceof PDFRef) {
    const infoDict = pdfDoc.context.lookup(trailerInfo.Info);
    if (infoDict instanceof PDFDict) {
      for (const k of ['Title', 'Author', 'Subject', 'Keywords', 'Creator', 'Producer']) {
        infoDict.delete(PDFName.of(k));
      }
    }
  }

  // Strip per-page thumbnails and PieceInfo
  for (const page of pdfDoc.getPages()) {
    for (const key of ['Thumb', 'PieceInfo']) {
      const ref = page.node.get(PDFName.of(key));
      if (ref instanceof PDFRef) {
        pdfDoc.context.delete(ref);
      }
      page.node.delete(PDFName.of(key));
    }
  }
}

/**
 * Losslessly compresses uncompressed PDF streams (content streams, fonts, etc.)
 * using the browser's built-in CompressionStream('deflate') API.
 */
async function deflateUncompressedStreams(pdfDoc: PDFDocument): Promise<number> {
  if (typeof CompressionStream === 'undefined') return 0;
  let compressedCount = 0;

  for (const [ref, obj] of pdfDoc.context.enumerateIndirectObjects()) {
    if (!(obj instanceof PDFRawStream)) continue;
    // Skip streams that are already filtered/compressed (FlateDecode, DCTDecode, JPXDecode, etc.)
    if (obj.dict.has(PDFName.of('Filter'))) continue;
    // Skip tiny streams or image streams
    const subtype = obj.dict.get(PDFName.of('Subtype'));
    if (subtype === PDFName.of('Image')) continue;
    const raw = obj.contents;
    if (!raw || raw.length < 128) continue;

    try {
      const cs = new CompressionStream('deflate');
      const writer = cs.writable.getWriter();
      writer.write(raw.slice());
      writer.close();
      const compressedBuf = await new Response(cs.readable).arrayBuffer();
      const compressed = new Uint8Array(compressedBuf);

      if (compressed.length + 16 < raw.length) {
        const newDict = obj.dict.clone(pdfDoc.context);
        newDict.set(PDFName.of('Filter'), PDFName.of('FlateDecode'));
        newDict.set(PDFName.of('Length'), PDFNumber.of(compressed.length));
        const newStream = PDFRawStream.of(newDict, compressed);
        pdfDoc.context.assign(ref, newStream);
        compressedCount++;
      }
    } catch {
      // Skip any stream that fails to compress cleanly
    }
  }

  return compressedCount;
}

/**
 * Checks whether a PDF needs page geometry changes.
 */
function needsPageResize(pdfInfo: LoadedPdfInfo, options: PdfResizeOptions): boolean {
  if (options.pageSize !== 'Original') return true;
  if (options.orientation === 'portrait' && pdfInfo.firstPageWidthPt > pdfInfo.firstPageHeightPt) {
    return true;
  }
  if (options.orientation === 'landscape' && pdfInfo.firstPageHeightPt > pdfInfo.firstPageWidthPt) {
    return true;
  }
  return false;
}

/**
 * Scales page MediaBox/CropBox or uses embedPage when changing paper size.
 * Keeps original shared fonts/resources intact when no page resize is needed!
 */
async function buildVectorOptimizedPdf(
  pdfInfo: LoadedPdfInfo,
  options: PdfResizeOptions,
  onProgress?: (current: number, total: number, label: string) => void
): Promise<{ pdfDoc: PDFDocument; bytes: Uint8Array }> {
  const mustResize = needsPageResize(pdfInfo, options);

  if (!mustResize) {
    onProgress?.(1, 1, 'Optimizing vector structure & metadata');
    const doc = await PDFDocument.load(pdfInfo.bytes);
    stripPdfMetadataInPlace(doc);
    await deflateUncompressedStreams(doc);
    const bytes = await doc.save({ useObjectStreams: true });
    return { pdfDoc: doc, bytes };
  }

  // Page size actually changed: create resized pages using embedPage
  const srcDoc = await PDFDocument.load(pdfInfo.bytes);
  const outDoc = await PDFDocument.create();
  const total = srcDoc.getPageCount();

  for (let i = 0; i < total; i++) {
    onProgress?.(i + 1, total, `Resizing vector page ${i + 1} of ${total}`);
    const srcPage = srcDoc.getPage(i);
    const { width: srcW, height: srcH } = srcPage.getSize();
    const target = resolveTargetPageSizePt(srcW, srcH, options);
    const outPage = outDoc.addPage([target.width, target.height]);

    if (srcPage.node.Contents()) {
      const embeddedPage = await outDoc.embedPage(srcPage);
      if (options.scaleMode === 'stretch') {
        outPage.drawPage(embeddedPage, {
          x: 0,
          y: 0,
          width: target.width,
          height: target.height,
        });
      } else {
        const scale = Math.min(target.width / srcW, target.height / srcH);
        const drawW = srcW * scale;
        const drawH = srcH * scale;
        outPage.drawPage(embeddedPage, {
          x: (target.width - drawW) / 2,
          y: (target.height - drawH) / 2,
          width: drawW,
          height: drawH,
        });
      }
    }
    await yieldToBrowser();
  }

  stripPdfMetadataInPlace(outDoc);
  const bytes = await outDoc.save({ useObjectStreams: true });
  return { pdfDoc: outDoc, bytes };
}

/**
 * Recompresses ONLY embedded raster JPEG images inside the PDF in-place!
 * Leaves 100% of vector text, fonts, tables, lines, and graphics completely SHARP and untouched!
 */
async function recompressEmbeddedImagesInPlace(
  baseBytes: Uint8Array,
  jpegQuality: number,
  maxImageDimension: number
): Promise<{ bytes: Uint8Array; replacedCount: number }> {
  const pdfDoc = await PDFDocument.load(baseBytes);
  let replacedCount = 0;

  for (const [ref, obj] of pdfDoc.context.enumerateIndirectObjects()) {
    if (!(obj instanceof PDFRawStream)) continue;
    const dict = obj.dict;
    if (dict.get(PDFName.of('Subtype')) !== PDFName.of('Image')) continue;

    // Only touch JPEG (DCTDecode) images that don't have SMask/Mask/ImageMask
    // so we never corrupt transparency, icons, or crisp 1-bit text masks!
    if (dict.has(PDFName.of('SMask')) || dict.has(PDFName.of('Mask'))) continue;
    if (dict.get(PDFName.of('ImageMask')) === PDFName.of('true')) continue;

    const filter = dict.get(PDFName.of('Filter'));
    const isJpeg = filter === PDFName.of('DCTDecode');
    if (!isJpeg) continue;

    const raw = obj.contents;
    if (!raw || raw.length < 4096) continue; // skip tiny icons/thumbnails

    try {
      const imgBlob = new Blob([raw.slice().buffer as ArrayBuffer], { type: 'image/jpeg' });
      const imgUrl = URL.createObjectURL(imgBlob);
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = reject;
        el.src = imgUrl;
      });
      URL.revokeObjectURL(imgUrl);

      let outW = img.naturalWidth;
      let outH = img.naturalHeight;
      if (outW < 32 || outH < 32) continue;

      if (maxImageDimension > 0 && Math.max(outW, outH) > maxImageDimension) {
        const scale = maxImageDimension / Math.max(outW, outH);
        outW = Math.max(1, Math.round(outW * scale));
        outH = Math.max(1, Math.round(outH * scale));
      }

      const canvas = document.createElement('canvas');
      canvas.width = outW;
      canvas.height = outH;
      const ctx = canvas.getContext('2d');
      if (!ctx) continue;

      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, outW, outH);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(img, 0, 0, outW, outH);

      const compressedBlob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, 'image/jpeg', Math.min(0.95, Math.max(0.1, jpegQuality)))
      );
      canvas.width = 0;
      canvas.height = 0;
      if (!compressedBlob) continue;

      const compressedBytes = new Uint8Array(await compressedBlob.arrayBuffer());
      if (compressedBytes.length < raw.length) {
        const newDict = dict.clone(pdfDoc.context);
        newDict.set(PDFName.of('Width'), PDFNumber.of(outW));
        newDict.set(PDFName.of('Height'), PDFNumber.of(outH));
        newDict.set(PDFName.of('Filter'), PDFName.of('DCTDecode'));
        newDict.set(PDFName.of('ColorSpace'), PDFName.of('DeviceRGB'));
        newDict.set(PDFName.of('BitsPerComponent'), PDFNumber.of(8));
        newDict.set(PDFName.of('Length'), PDFNumber.of(compressedBytes.length));
        newDict.delete(PDFName.of('DecodeParms'));

        const newStream = PDFRawStream.of(newDict, compressedBytes);
        pdfDoc.context.assign(ref, newStream);
        replacedCount++;
      }
    } catch {
      // Leave image untouched if browser cannot decode its colorspace
    }
  }

  if (replacedCount === 0) {
    return { bytes: baseBytes, replacedCount: 0 };
  }

  stripPdfMetadataInPlace(pdfDoc);
  const bytes = await pdfDoc.save({ useObjectStreams: true });
  return { bytes, replacedCount };
}

async function rasterizeAndCompressPdf(
  pdfInfo: LoadedPdfInfo,
  options: PdfResizeOptions,
  renderScale: number,
  jpegQuality: number,
  onProgress?: (current: number, total: number, label: string) => void
): Promise<Uint8Array> {
  const loadingTask = pdfjsLib.getDocument({ data: pdfInfo.bytes.slice() });
  const pdfJsDoc = await loadingTask.promise;
  const outDoc = await PDFDocument.create();
  const total = pdfJsDoc.numPages;

  try {
    for (let i = 1; i <= total; i++) {
      onProgress?.(i, total, `Rendering page ${i} of ${total}`);
      const page = await pdfJsDoc.getPage(i);
      const baseViewport = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: renderScale });

      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(viewport.width));
      canvas.height = Math.max(1, Math.round(viewport.height));
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        throw new Error('Could not initialize 2D canvas context.');
      }

      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvas, canvasContext: ctx, viewport }).promise;

      const jpegBlob = await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob(
          (b) => (b ? resolve(b) : reject(new Error('Failed to encode PDF page.'))),
          'image/jpeg',
          Math.min(1, Math.max(0.05, jpegQuality))
        );
      });

      const jpegBytes = new Uint8Array(await jpegBlob.arrayBuffer());
      canvas.width = 0;
      canvas.height = 0;

      const embeddedImg = await outDoc.embedJpg(jpegBytes);
      const target = resolveTargetPageSizePt(baseViewport.width, baseViewport.height, options);
      const outPage = outDoc.addPage([target.width, target.height]);

      if (options.scaleMode === 'stretch') {
        outPage.drawImage(embeddedImg, {
          x: 0,
          y: 0,
          width: target.width,
          height: target.height,
        });
      } else {
        const scale = Math.min(target.width / baseViewport.width, target.height / baseViewport.height);
        const drawW = baseViewport.width * scale;
        const drawH = baseViewport.height * scale;
        outPage.drawImage(embeddedImg, {
          x: (target.width - drawW) / 2,
          y: (target.height - drawH) / 2,
          width: drawW,
          height: drawH,
        });
      }

      await yieldToBrowser();
    }
  } finally {
    if (typeof loadingTask.destroy === 'function') {
      await loadingTask.destroy();
    }
  }

  return outDoc.save({ useObjectStreams: true });
}

function padPdfToExactBytes(bytes: Uint8Array, targetBytes: number): Uint8Array {
  if (bytes.length >= targetBytes) return bytes;
  const diff = targetBytes - bytes.length;
  if (diff < 3) {
    const out = new Uint8Array(targetBytes);
    out.set(bytes, 0);
    for (let i = bytes.length; i < targetBytes; i++) out[i] = 10; // '\n'
    return out;
  }
  const out = new Uint8Array(targetBytes);
  out.set(bytes, 0);
  out[bytes.length] = 10; // '\n'
  out[bytes.length + 1] = 37; // '%' valid PDF comment
  for (let i = bytes.length + 2; i < targetBytes - 1; i++) {
    out[i] = 32; // ' '
  }
  out[targetBytes - 1] = 10; // '\n'
  return out;
}

export async function resizePdfDocument(
  pdfInfo: LoadedPdfInfo,
  options: PdfResizeOptions,
  onProgress?: (current: number, total: number, label: string) => void
): Promise<ResizedPdfResult> {
  let outBytes: Uint8Array;
  let method: ResizedPdfResult['method'] = 'vector-lossless';
  let note: string | undefined;

  // Always re-verify text/font presence from the actual PDF bytes so stale HMR state
  // can NEVER bypass text protection!
  let effectiveHasText = Boolean(pdfInfo.hasText);
  if (!effectiveHasText) {
    try {
      const probeDoc = await PDFDocument.load(pdfInfo.bytes);
      effectiveHasText = detectFontObjects(probeDoc);
    } catch {
      // ignore probe failure
    }
  }

  if (options.compressionMode === 'vector') {
    const res = await buildVectorOptimizedPdf(pdfInfo, options, onProgress);
    // Never bloat beyond original when keeping original page size
    if (!needsPageResize(pdfInfo, options) && res.bytes.length >= pdfInfo.size) {
      outBytes = pdfInfo.bytes;
      method = 'original';
      note = 'Your PDF is already optimized with crisp vector text.';
    } else {
      outBytes = res.bytes;
      method = 'vector-lossless';
    }
  } else if (options.compressionMode === 'quality') {
    const normalizedQ = Math.min(1, Math.max(0.15, options.quality / 100));

    if (effectiveHasText && !options.forceRasterizeText) {
      // SMART HYBRID: keep ALL vector text 100% sharp and ONLY recompress embedded images!
      onProgress?.(1, 2, 'Optimizing PDF structure (keeping text sharp)');
      const base = await buildVectorOptimizedPdf(pdfInfo, options, onProgress);
      const maxDim = Math.round(600 + normalizedQ * 1800);
      onProgress?.(2, 2, 'Compressing embedded images only');
      const hybrid = await recompressEmbeddedImagesInPlace(base.bytes, normalizedQ, maxDim);

      const candidate =
        hybrid.replacedCount > 0 && hybrid.bytes.length < base.bytes.length
          ? hybrid.bytes
          : base.bytes;

      if (!needsPageResize(pdfInfo, options) && candidate.length >= pdfInfo.size) {
        outBytes = pdfInfo.bytes;
        method = 'original';
        note = 'Vector text preserved at 100% sharpness (original PDF was already compact).';
      } else {
        outBytes = candidate;
        method = hybrid.replacedCount > 0 ? 'hybrid-image-compressed' : 'vector-lossless';
        note =
          hybrid.replacedCount > 0
            ? `Compressed ${hybrid.replacedCount} embedded image${hybrid.replacedCount > 1 ? 's' : ''} while keeping all text 100% sharp.`
            : 'All text kept 100% sharp (no large raster photos inside to shrink).';
      }
    } else {
      // Scanned / image-only PDF (or forced rasterization): compress pages at crisp resolution
      const renderScale = 1.6 + normalizedQ * 0.9;
      outBytes = await rasterizeAndCompressPdf(
        pdfInfo,
        options,
        renderScale,
        normalizedQ,
        onProgress
      );
      method = 'rasterized';
    }
  } else {
    // Target KB / MB size mode
    const targetVal = options.targetFileSize ?? 0;
    const targetBytes = Math.max(
      2048,
      Math.round(options.sizeUnit === 'MB' ? targetVal * 1024 * 1024 : targetVal * 1024)
    );

    // Rule 1: If target size >= original size, return exact original PDF (zero bloat, 100% crisp)
    if (targetBytes >= pdfInfo.size && !needsPageResize(pdfInfo, options)) {
      outBytes = pdfInfo.bytes;
      method = 'original';
      note = 'Target size is larger than the original PDF — kept the exact original sharp file.';
    } else {
      // Rule 2: Try 100% lossless vector optimization first (strip metadata + deflate + object streams)
      onProgress?.(1, 3, 'Optimizing vector structure & metadata');
      const vec = await buildVectorOptimizedPdf(pdfInfo, options, onProgress);

      if (vec.bytes.length <= targetBytes) {
        outBytes = padPdfToExactBytes(vec.bytes, targetBytes);
        method = 'vector-lossless';
        note = 'Kept 100% sharp vector text and matched your exact target size.';
      } else {
        // Rule 3: Try HYBRID image-only recompression (text stays 100% sharp vector!)
        let bestHybrid: Uint8Array = vec.bytes;
        let replacedAny = false;
        const hybridAttempts = [
          { q: 0.8, maxDim: 1600 },
          { q: 0.62, maxDim: 1200 },
          { q: 0.45, maxDim: 900 },
          { q: 0.3, maxDim: 700 },
          { q: 0.2, maxDim: 500 },
        ];

        for (let i = 0; i < hybridAttempts.length; i++) {
          onProgress?.(2, 3, `Compressing embedded images (Pass ${i + 1})`);
          const attempt = await recompressEmbeddedImagesInPlace(
            vec.bytes,
            hybridAttempts[i].q,
            hybridAttempts[i].maxDim
          );
          if (attempt.replacedCount > 0) {
            replacedAny = true;
            if (attempt.bytes.length < bestHybrid.length) {
              bestHybrid = attempt.bytes;
            }
            if (attempt.bytes.length <= targetBytes) {
              break;
            }
          } else {
            break;
          }
        }

        if (bestHybrid.length <= targetBytes) {
          outBytes = padPdfToExactBytes(bestHybrid, targetBytes);
          method = replacedAny ? 'hybrid-image-compressed' : 'vector-lossless';
          note = 'Compressed only embedded images — all text remained 100% sharp vector!';
        } else if (effectiveHasText && !options.forceRasterizeText) {
          // NEVER destroy crisp vector text into blurry JPEG soup automatically!
          const smallestVector =
            bestHybrid.length < pdfInfo.size ? bestHybrid : pdfInfo.bytes;
          outBytes = smallestVector;
          method = replacedAny ? 'hybrid-image-compressed' : 'vector-lossless';
          const smallestKb = Math.round(smallestVector.length / 1024);
          const targetKb = Math.round(targetBytes / 1024);
          note = `Text kept 100% sharp! Smallest lossless size is ${smallestKb} KB (below ${targetKb} KB would require turning crisp text into blurry images).`;
        } else {
          // Scanned PDF (no real text) or user explicitly clicked "Force smaller size"
          const scales = [1.8, 1.5, 1.25, 1.0, 0.8];
          let bestUnder: Uint8Array | null = null;
          let smallestSeen: Uint8Array = bestHybrid;

          for (let sIdx = 0; sIdx < scales.length; sIdx++) {
            const scale = scales[sIdx];
            let low = 0.15;
            let high = 0.92;

            const minProbe = await rasterizeAndCompressPdf(
              pdfInfo,
              options,
              scale,
              low,
              (cur, tot, lbl) => onProgress?.(cur, tot, `${lbl} (Optimizing)`)
            );
            if (minProbe.length < smallestSeen.length) {
              smallestSeen = minProbe;
            }
            if (minProbe.length > targetBytes) continue;

            bestUnder = minProbe;
            low = 0.2;

            for (let iter = 0; iter < 5; iter++) {
              const mid = Number(((low + high) / 2).toFixed(3));
              const candidate = await rasterizeAndCompressPdf(
                pdfInfo,
                options,
                scale,
                mid,
                (cur, tot, lbl) => onProgress?.(cur, tot, `${lbl} (Fine-tuning)`)
              );
              if (candidate.length <= targetBytes) {
                bestUnder = candidate;
                low = mid + 0.03;
              } else {
                high = mid - 0.03;
              }
              if (low > high) break;
            }
            break;
          }

          outBytes = bestUnder ? padPdfToExactBytes(bestUnder, targetBytes) : smallestSeen;
          method = 'rasterized';
        }
      }
    }
  }

  const verifiedDoc = await PDFDocument.load(outBytes);
  const pageCount = verifiedDoc.getPageCount();
  const { width: widthPt, height: heightPt } = verifiedDoc.getPage(0).getSize();

  const baseName = sanitizeFilename(
    stripExtension(options.outputFilename || pdfInfo.name),
    'resized'
  );
  const filename = `${baseName.replace(/\.pdf$/i, '')}-resized.pdf`;
  const blob = new Blob([outBytes.slice().buffer as ArrayBuffer], { type: 'application/pdf' });

  return {
    blob,
    bytes: outBytes,
    size: blob.size,
    pageCount,
    filename,
    originalSize: pdfInfo.size,
    widthPt,
    heightPt,
    method,
    note,
  };
}
