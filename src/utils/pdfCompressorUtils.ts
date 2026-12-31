import JSZip from 'jszip';
import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFNumber,
  PDFRawStream,
  PDFRef,
  PDFString,
} from 'pdf-lib';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
import { FileSizeUnit } from '../types/image';
import { createId, sanitizeFilename, stripExtension, yieldToBrowser } from './format';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export type CompressionPreset = 'recommended' | 'high' | 'extreme' | 'custom';
export type PdfContentProfile = 'text' | 'mixed' | 'scanned';
export type CustomDpiOption = 'original' | 72 | 96 | 120 | 150 | 200 | 300;

export interface PdfCompressionSettings {
  mode: CompressionPreset;
  targetFileSize: number | null;
  sizeUnit: FileSizeUnit;
  imageQuality: number; // 10..100
  dpi: CustomDpiOption;
  downsampleImages: boolean;
  grayscale: boolean;
  removeMetadata: boolean;
}

export interface PdfContentAnalysis {
  pageCount: number;
  embeddedImageCount: number;
  imageFormats: string[];
  maxImageWidth: number;
  maxImageHeight: number;
  imageBytes: number;
  fontBytes: number;
  contentBytes: number;
  metadataOverheadBytes: number;
  summaryNote: string;
}

export interface PdfBatchItem {
  id: string;
  file: File;
  name: string;
  size: number;
  pageCount: number;
  bytes: Uint8Array;
  widthPt: number;
  heightPt: number;
  thumbnailUrls: string[];
  hasText: boolean;
  embeddedImageCount: number;
  contentProfile: PdfContentProfile;
  analysis: PdfContentAnalysis;
  settings: PdfCompressionSettings;
  status: 'idle' | 'compressing' | 'done' | 'error';
  progressCurrent: number;
  progressTotal: number;
  progressLabel: string;
  result: CompressedPdfResult | null;
  error: string | null;
}

export interface CompressedPdfResult {
  blob: Blob;
  bytes: Uint8Array;
  filename: string;
  originalSize: number;
  compressedSize: number;
  savedBytes: number;
  reductionPercent: number;
  originalPageCount: number;
  finalPageCount: number;
  imagesOptimized: number;
  duplicatesRemoved: number;
  textPreservedSharp: boolean;
  strategyLabel: string;
  targetStatus: 'none' | 'reached' | 'already-under' | 'not-reached';
  note?: string;
}

export const DEFAULT_COMPRESSION_SETTINGS: PdfCompressionSettings = {
  mode: 'recommended',
  targetFileSize: null,
  sizeUnit: 'KB',
  imageQuality: 78,
  dpi: 150,
  downsampleImages: true,
  grayscale: false,
  removeMetadata: true,
};

const PRESET_PROFILES: Record<
  Exclude<CompressionPreset, 'custom'>,
  { quality: number; dpi: CustomDpiOption; downsample: boolean; grayscale: boolean }
> = {
  recommended: { quality: 78, dpi: 150, downsample: true, grayscale: false },
  high: { quality: 56, dpi: 120, downsample: true, grayscale: false },
  extreme: { quality: 34, dpi: 72, downsample: true, grayscale: false },
};

function detectFontObjects(pdfDoc: PDFDocument): boolean {
  for (const [, obj] of pdfDoc.context.enumerateIndirectObjects()) {
    if (obj instanceof PDFDict) {
      const type = obj.get(PDFName.of('Type'));
      if (type === PDFName.of('Font')) return true;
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

/**
 * Unwraps a stream's `/Filter` whether stored as a bare `PDFName` or a 1-element `PDFArray`
 * (e.g. `[/FlateDecode]` or `[/DCTDecode]`).
 */
function getSingleStreamFilter(dict: PDFDict, pdfDoc: PDFDocument): PDFName | null {
  const raw = dict.get(PDFName.of('Filter'));
  const resolved = raw instanceof PDFRef ? pdfDoc.context.lookup(raw) : raw;
  if (resolved instanceof PDFName) return resolved;
  if (resolved instanceof PDFArray && resolved.size() === 1) {
    const first = resolved.get(0);
    const firstResolved = first instanceof PDFRef ? pdfDoc.context.lookup(first) : first;
    if (firstResolved instanceof PDFName) return firstResolved;
  }
  return null;
}

/**
 * Computes the actual byte breakdown of the PDF (fonts, images, content streams, other)
 * so compression notes explain transparently why a text/font-heavy PDF stops where it does.
 */
function analyzePdfByteBreakdown(pdfDoc: PDFDocument): {
  fontBytes: number;
  imageBytes: number;
  contentBytes: number;
  otherBytes: number;
} {
  let fontBytes = 0;
  let imageBytes = 0;
  let contentBytes = 0;
  let otherBytes = 0;

  const fontStreamRefs = new Set<PDFRef>();
  const contentRefs = new Set<PDFRef>();

  for (const [, obj] of pdfDoc.context.enumerateIndirectObjects()) {
    if (obj instanceof PDFDict && obj.get(PDFName.of('Type')) === PDFName.of('FontDescriptor')) {
      for (const k of ['FontFile', 'FontFile2', 'FontFile3']) {
        const r = obj.get(PDFName.of(k));
        if (r instanceof PDFRef) fontStreamRefs.add(r);
      }
    }
  }
  for (const page of pdfDoc.getPages()) {
    const c = page.node.get(PDFName.of('Contents'));
    if (c instanceof PDFRef) {
      contentRefs.add(c);
      const resolved = pdfDoc.context.lookup(c);
      if (resolved instanceof PDFArray) {
        for (let i = 0; i < resolved.size(); i++) {
          const item = resolved.get(i);
          if (item instanceof PDFRef) contentRefs.add(item);
        }
      }
    } else if (c instanceof PDFArray) {
      for (let i = 0; i < c.size(); i++) {
        const item = c.get(i);
        if (item instanceof PDFRef) contentRefs.add(item);
      }
    }
  }

  for (const [ref, obj] of pdfDoc.context.enumerateIndirectObjects()) {
    if (!(obj instanceof PDFRawStream)) continue;
    const len = obj.contents.length;
    if (obj.dict.get(PDFName.of('Subtype')) === PDFName.of('Image')) imageBytes += len;
    else if (fontStreamRefs.has(ref) || obj.dict.has(PDFName.of('Length1'))) fontBytes += len;
    else if (contentRefs.has(ref)) contentBytes += len;
    else otherBytes += len;
  }

  return { fontBytes, imageBytes, contentBytes, otherBytes };
}

function formatKbShort(bytes: number): string {
  return `${Math.round(bytes / 1024)} KB`;
}

function buildPdfContentAnalysis(pdfDoc: PDFDocument): PdfContentAnalysis {
  const breakdown = analyzePdfByteBreakdown(pdfDoc);
  const formatsSet = new Set<string>();
  let imageCount = 0;
  let maxW = 0;
  let maxH = 0;

  for (const [, obj] of pdfDoc.context.enumerateIndirectObjects()) {
    if (!(obj instanceof PDFRawStream)) continue;
    if (obj.dict.get(PDFName.of('Subtype')) !== PDFName.of('Image')) continue;
    imageCount++;
    const wObj = obj.dict.get(PDFName.of('Width'));
    const hObj = obj.dict.get(PDFName.of('Height'));
    if (wObj instanceof PDFNumber) maxW = Math.max(maxW, wObj.asNumber());
    if (hObj instanceof PDFNumber) maxH = Math.max(maxH, hObj.asNumber());

    const f = getSingleStreamFilter(obj.dict, pdfDoc);
    if (!f) formatsSet.add('RAW');
    else if (f === PDFName.of('DCTDecode')) formatsSet.add('JPEG');
    else if (f === PDFName.of('FlateDecode')) formatsSet.add('PNG/Flate');
    else if (f === PDFName.of('JPXDecode')) formatsSet.add('JP2');
    else if (f === PDFName.of('JBIG2Decode')) formatsSet.add('JBIG2');
    else if (f === PDFName.of('CCITTFaxDecode')) formatsSet.add('CCITT');
    else formatsSet.add(f.toString().replace(/^\//, ''));
  }

  const imageFormats = Array.from(formatsSet);
  const metadataOverheadBytes = breakdown.otherBytes;

  let summaryNote: string;
  if (imageCount === 0) {
    summaryNote = `No embedded raster images found. Size is mainly fonts (${formatKbShort(
      breakdown.fontBytes
    )}) and text/vectors (${formatKbShort(breakdown.contentBytes)}) — DPI/quality only affect PDFs with images.`;
  } else {
    summaryNote = `${imageCount} embedded ${imageCount === 1 ? 'image' : 'images'} (${imageFormats.join(
      ', '
    )}, ${formatKbShort(breakdown.imageBytes)}${
      maxW > 0 ? `, up to ${maxW}×${maxH} px` : ''
    }) eligible for optimization.`;
  }

  return {
    pageCount: pdfDoc.getPageCount(),
    embeddedImageCount: imageCount,
    imageFormats,
    maxImageWidth: maxW,
    maxImageHeight: maxH,
    imageBytes: breakdown.imageBytes,
    fontBytes: breakdown.fontBytes,
    contentBytes: breakdown.contentBytes,
    metadataOverheadBytes,
    summaryNote,
  };
}

function countEmbeddedImages(pdfDoc: PDFDocument): number {
  let count = 0;
  for (const [, obj] of pdfDoc.context.enumerateIndirectObjects()) {
    if (obj instanceof PDFRawStream) {
      if (obj.dict.get(PDFName.of('Subtype')) === PDFName.of('Image')) {
        count++;
      }
    }
  }
  return count;
}

/**
 * Loads, validates, profiles (text / mixed / scanned), and generates page thumbnails for an uploaded PDF.
 */
export async function inspectPdfForCompression(
  file: File,
  initialSettings?: PdfCompressionSettings
): Promise<PdfBatchItem> {
  const lower = file.name.toLowerCase();
  if (file.type !== 'application/pdf' && !lower.endsWith('.pdf')) {
    throw new Error(`"${file.name}" is not a valid PDF document.`);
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
    throw new Error(`"${file.name}" contains no pages.`);
  }

  const firstPage = pdfDoc.getPage(0);
  const { width: widthPt, height: heightPt } = firstPage.getSize();
  const embeddedImageCount = countEmbeddedImages(pdfDoc);
  const hasFonts = detectFontObjects(pdfDoc);
  const analysis = buildPdfContentAnalysis(pdfDoc);

  let hasText = false;
  let totalCharsFound = 0;
  const thumbnailUrls: string[] = [];

  try {
    const loadingTask = pdfjsLib.getDocument({ data: bytes.slice() });
    const pdfJsDoc = await loadingTask.promise;

    // Sample up to 4 pages for accurate text vs scanned detection
    const textSamplePages = Math.min(4, pdfJsDoc.numPages);
    for (let p = 1; p <= textSamplePages; p++) {
      const page = await pdfJsDoc.getPage(p);
      const tc = await page.getTextContent();
      for (const item of tc.items) {
        if ('str' in item && typeof item.str === 'string') {
          totalCharsFound += item.str.trim().length;
        }
      }
    }
    hasText = totalCharsFound >= 12 || (hasFonts && totalCharsFound > 0);

    // Render up to 3 lightweight page thumbnails
    const thumbLimit = Math.min(3, pdfJsDoc.numPages);
    for (let p = 1; p <= thumbLimit; p++) {
      const page = await pdfJsDoc.getPage(p);
      const baseVp = page.getViewport({ scale: 1 });
      const scale = Math.min(1.2, 200 / Math.max(baseVp.width, baseVp.height, 1));
      const vp = page.getViewport({ scale });
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(vp.width));
      canvas.height = Math.max(1, Math.round(vp.height));
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        await page.render({ canvas, canvasContext: ctx, viewport: vp }).promise;
        const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/jpeg', 0.82));
        if (blob) thumbnailUrls.push(URL.createObjectURL(blob));
      }
      canvas.width = 0;
      canvas.height = 0;
    }

    if (typeof loadingTask.destroy === 'function') {
      await loadingTask.destroy();
    }
  } catch {
    hasText = hasFonts;
  }

  let contentProfile: PdfContentProfile = 'text';
  if (!hasText && embeddedImageCount > 0) {
    contentProfile = 'scanned';
  } else if (hasText && embeddedImageCount > 0) {
    contentProfile = 'mixed';
  } else if (!hasText) {
    contentProfile = 'scanned';
  }

  return {
    id: createId(),
    file,
    name: file.name,
    size: file.size,
    pageCount,
    bytes,
    widthPt,
    heightPt,
    thumbnailUrls,
    hasText,
    embeddedImageCount,
    contentProfile,
    analysis,
    settings: initialSettings ? { ...initialSettings } : { ...DEFAULT_COMPRESSION_SETTINGS },
    status: 'idle',
    progressCurrent: 0,
    progressTotal: pageCount,
    progressLabel: '',
    result: null,
    error: null,
  };
}

/**
 * Recursively collects all indirect PDFRefs reachable from Catalog, Pages, and Info
 * and deletes unreachable orphaned objects (StructTreeRoot tag trees, unused fonts/streams, etc.).
 */
function garbageCollectUnusedObjects(pdfDoc: PDFDocument): number {
  const visited = new Set<PDFRef>();

  const visit = (val: unknown) => {
    if (val instanceof PDFRef) {
      if (visited.has(val)) return;
      visited.add(val);
      const target = pdfDoc.context.lookup(val);
      if (target) visit(target);
      return;
    }
    if (val instanceof PDFDict) {
      for (const k of val.keys()) {
        visit(val.get(k));
      }
      return;
    }
    if (val instanceof PDFRawStream) {
      visit(val.dict);
      return;
    }
    if (val instanceof PDFArray) {
      for (let i = 0; i < val.size(); i++) {
        visit(val.get(i));
      }
    }
  };

  visit(pdfDoc.catalog);
  if (pdfDoc.context.trailerInfo.Info) visit(pdfDoc.context.trailerInfo.Info);
  if (pdfDoc.context.trailerInfo.Root) visit(pdfDoc.context.trailerInfo.Root);

  const toDelete: PDFRef[] = [];
  for (const [ref] of pdfDoc.context.enumerateIndirectObjects()) {
    if (!visited.has(ref)) toDelete.push(ref);
  }
  for (const ref of toDelete) {
    pdfDoc.context.delete(ref);
  }
  return toDelete.length;
}

/**
 * Strips unnecessary metadata, XMP XML, PieceInfo, StructTreeRoot tags, and page thumbnails in place
 * without re-embedding pages (preserves fonts, vectors, hyperlinks, and layout), then runs GC.
 */
function stripPdfMetadataInPlace(pdfDoc: PDFDocument): void {
  const catalog = pdfDoc.catalog;
  const removableCatalogKeys = [
    'Metadata',
    'PieceInfo',
    'MarkInfo',
    'OCProperties',
    'SpiderInfo',
    'StructTreeRoot',
  ];
  for (const key of removableCatalogKeys) {
    const ref = catalog.get(PDFName.of(key));
    if (ref instanceof PDFRef) {
      pdfDoc.context.delete(ref);
    }
    catalog.delete(PDFName.of(key));
  }

  const trailerInfo = pdfDoc.context.trailerInfo;
  if (trailerInfo.Info instanceof PDFRef) {
    const infoDict = pdfDoc.context.lookup(trailerInfo.Info);
    if (infoDict instanceof PDFDict) {
      for (const k of [
        'Title',
        'Author',
        'Subject',
        'Keywords',
        'Creator',
        'Producer',
        'CreationDate',
        'ModDate',
      ]) {
        infoDict.delete(PDFName.of(k));
      }
    }
  }

  for (const page of pdfDoc.getPages()) {
    for (const key of ['Thumb', 'PieceInfo', 'Metadata']) {
      const ref = page.node.get(PDFName.of(key));
      if (ref instanceof PDFRef) {
        pdfDoc.context.delete(ref);
      }
      page.node.delete(PDFName.of(key));
    }
  }

  // Strip deprecated PDF/A-only informational entries inside FontDescriptors
  // (never affects glyph rendering or text selection/copy-paste)
  for (const [, obj] of pdfDoc.context.enumerateIndirectObjects()) {
    if (obj instanceof PDFDict && obj.get(PDFName.of('Type')) === PDFName.of('FontDescriptor')) {
      for (const k of ['CIDSet', 'CharSet']) {
        const ref = obj.get(PDFName.of(k));
        if (ref instanceof PDFRef) {
          pdfDoc.context.delete(ref);
        }
        obj.delete(PDFName.of(k));
      }
    }
  }

  garbageCollectUnusedObjects(pdfDoc);
}

/**
 * Deduplicates ALL byte-for-byte identical indirect streams (embedded fonts `FontFile2`/`FontFile3`,
 * `ToUnicode` CMaps, `ICCBased` profiles, `Form`/`Image` XObjects, repeated content streams)
 * and rewrites every reachable PDFRef across dicts and arrays without altering rendering or text.
 */
function deduplicateAllIdenticalStreams(pdfDoc: PDFDocument): number {
  const seenBySig = new Map<string, PDFRef[]>();
  const remap = new Map<PDFRef, PDFRef>();

  const makeSignature = (stream: PDFRawStream): string => {
    const raw = stream.contents;
    const len = raw.length;
    const step = Math.max(1, Math.floor(len / 32));
    let sample = '';
    for (let i = 0; i < len && sample.length < 64; i += step) {
      sample += raw[i].toString(16).padStart(2, '0');
    }
    const sub = stream.dict.get(PDFName.of('Subtype'))?.toString() ?? '';
    const filter = stream.dict.get(PDFName.of('Filter'))?.toString() ?? '';
    const len1 = stream.dict.get(PDFName.of('Length1'))?.toString() ?? '';
    const n = stream.dict.get(PDFName.of('N'))?.toString() ?? '';
    const w = stream.dict.get(PDFName.of('Width'))?.toString() ?? '';
    const h = stream.dict.get(PDFName.of('Height'))?.toString() ?? '';
    return `${len}:${sub}:${filter}:${len1}:${n}:${w}x${h}:${sample}`;
  };

  for (const [ref, obj] of pdfDoc.context.enumerateIndirectObjects()) {
    if (!(obj instanceof PDFRawStream)) continue;
    if (obj.contents.length < 256) continue;

    const sig = makeSignature(obj);
    const bucket = seenBySig.get(sig);
    if (!bucket) {
      seenBySig.set(sig, [ref]);
      continue;
    }

    let matchedCanon: PDFRef | null = null;
    for (const canonRef of bucket) {
      const canonObj = pdfDoc.context.lookup(canonRef);
      if (canonObj instanceof PDFRawStream && canonObj.contents.length === obj.contents.length) {
        let identical = true;
        for (let i = 0; i < obj.contents.length; i++) {
          if (canonObj.contents[i] !== obj.contents[i]) {
            identical = false;
            break;
          }
        }
        if (identical) {
          matchedCanon = canonRef;
          break;
        }
      }
    }

    if (matchedCanon) {
      remap.set(ref, matchedCanon);
    } else {
      bucket.push(ref);
    }
  }

  if (remap.size === 0) return 0;

  // Remap all references across every reachable indirect object (dicts, arrays, stream dicts)
  const visited = new Set<PDFRef>();
  const rewriteVal = (val: unknown) => {
    if (val instanceof PDFRef) {
      if (visited.has(val)) return;
      visited.add(val);
      const target = pdfDoc.context.lookup(val);
      if (target) rewriteVal(target);
      return;
    }
    if (val instanceof PDFDict) {
      for (const key of val.keys()) {
        const entry = val.get(key);
        if (entry instanceof PDFRef && remap.has(entry)) {
          val.set(key, remap.get(entry)!);
        } else {
          rewriteVal(entry);
        }
      }
      return;
    }
    if (val instanceof PDFRawStream) {
      rewriteVal(val.dict);
      return;
    }
    if (val instanceof PDFArray) {
      for (let i = 0; i < val.size(); i++) {
        const entry = val.get(i);
        if (entry instanceof PDFRef && remap.has(entry)) {
          val.set(i, remap.get(entry)!);
        } else {
          rewriteVal(entry);
        }
      }
    }
  };

  rewriteVal(pdfDoc.catalog);
  if (pdfDoc.context.trailerInfo.Root) rewriteVal(pdfDoc.context.trailerInfo.Root);

  for (const dupRef of remap.keys()) {
    pdfDoc.context.delete(dupRef);
  }
  return remap.size;
}

/**
 * Losslessly compresses uncompressed streams AND re-deflates existing FlateDecode streams
 * (content streams, fonts, CMaps, AND Flate/PNG-predictor images!) whenever zlib yields fewer bytes.
 * Because this operates strictly below DecodeParms, image pixels and text rendering are 100% unchanged.
 */
async function optimizeAllFlateStreams(pdfDoc: PDFDocument): Promise<number> {
  if (typeof CompressionStream === 'undefined') return 0;
  let count = 0;

  for (const [ref, obj] of pdfDoc.context.enumerateIndirectObjects()) {
    if (!(obj instanceof PDFRawStream)) continue;

    const rawFilter = obj.dict.get(PDFName.of('Filter'));
    const singleFilter = getSingleStreamFilter(obj.dict, pdfDoc);
    const hasFilter = Boolean(rawFilter);
    const isPureFlate = singleFilter === PDFName.of('FlateDecode');

    if (hasFilter && !isPureFlate) continue;

    const raw = obj.contents;
    if (!raw || raw.length < 128) continue;

    try {
      let plain = raw;
      if (isPureFlate) {
        if (typeof DecompressionStream === 'undefined') continue;
        const ds = new DecompressionStream('deflate');
        const dw = ds.writable.getWriter();
        dw.write(raw.slice());
        dw.close();
        plain = new Uint8Array(await new Response(ds.readable).arrayBuffer());
      }

      const cs = new CompressionStream('deflate');
      const writer = cs.writable.getWriter();
      writer.write(plain.slice());
      writer.close();
      const buf = await new Response(cs.readable).arrayBuffer();
      const compressed = new Uint8Array(buf);

      if (compressed.length + 8 < raw.length) {
        const newDict = obj.dict.clone(pdfDoc.context);
        newDict.set(PDFName.of('Filter'), PDFName.of('FlateDecode'));
        newDict.set(PDFName.of('Length'), PDFNumber.of(compressed.length));
        pdfDoc.context.assign(ref, PDFRawStream.of(newDict, compressed));
        count++;
      }
    } catch {
      // skip stream if decompression/recompression fails
    }
  }
  return count;
}

function paethPredictor(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

/**
 * Decodes FlateDecode or uncompressed PDF raster image bytes (DeviceRGB, DeviceGray, ICCBased,
 * or Indexed palette, with optional PNG Predictor >= 10) into an HTMLCanvasElement.
 */
async function decodeRawOrFlateImageToCanvas(
  dict: PDFDict,
  raw: Uint8Array,
  pdfDoc: PDFDocument,
  isCompressed: boolean
): Promise<HTMLCanvasElement | null> {
  if (isCompressed && typeof DecompressionStream === 'undefined') return null;

  const wObj = dict.get(PDFName.of('Width'));
  const hObj = dict.get(PDFName.of('Height'));
  const bpcObj = dict.get(PDFName.of('BitsPerComponent'));
  if (!(wObj instanceof PDFNumber) || !(hObj instanceof PDFNumber)) return null;

  const width = wObj.asNumber();
  const height = hObj.asNumber();
  const bpc = bpcObj instanceof PDFNumber ? bpcObj.asNumber() : 8;
  if (bpc !== 8 || width < 32 || height < 32 || width * height > 36_000_000) return null;

  let channels = 0;
  let paletteLut: Uint8Array | null = null;
  let paletteChannels = 3;

  const csRaw = dict.get(PDFName.of('ColorSpace'));
  const cs = csRaw instanceof PDFRef ? pdfDoc.context.lookup(csRaw) : csRaw;
  if (cs === PDFName.of('DeviceRGB')) channels = 3;
  else if (cs === PDFName.of('DeviceGray')) channels = 1;
  else if (cs instanceof PDFArray) {
    const tag = cs.get(0);
    if (tag === PDFName.of('ICCBased')) {
      const iccRef = cs.get(1);
      const iccObj = iccRef instanceof PDFRef ? pdfDoc.context.lookup(iccRef) : iccRef;
      if (iccObj instanceof PDFRawStream) {
        const nVal = iccObj.dict.get(PDFName.of('N'));
        if (nVal instanceof PDFNumber) {
          const n = nVal.asNumber();
          if (n === 1 || n === 3) channels = n;
        }
      }
    } else if (tag === PDFName.of('Indexed')) {
      const baseCsRaw = cs.get(1);
      const baseCs = baseCsRaw instanceof PDFRef ? pdfDoc.context.lookup(baseCsRaw) : baseCsRaw;
      if (baseCs === PDFName.of('DeviceRGB')) paletteChannels = 3;
      else if (baseCs === PDFName.of('DeviceGray')) paletteChannels = 1;
      else return null;

      const lookupRaw = cs.get(3);
      const lookupObj = lookupRaw instanceof PDFRef ? pdfDoc.context.lookup(lookupRaw) : lookupRaw;
      if (lookupObj instanceof PDFRawStream) {
        const palFilter = getSingleStreamFilter(lookupObj.dict, pdfDoc);
        if (palFilter === PDFName.of('FlateDecode')) {
          try {
            const ds = new DecompressionStream('deflate');
            const w = ds.writable.getWriter();
            w.write(lookupObj.contents.slice());
            w.close();
            paletteLut = new Uint8Array(await new Response(ds.readable).arrayBuffer());
          } catch {
            return null;
          }
        } else if (!lookupObj.dict.get(PDFName.of('Filter'))) {
          paletteLut = lookupObj.contents;
        } else {
          return null;
        }
      } else if (lookupObj instanceof PDFHexString || lookupObj instanceof PDFString) {
        paletteLut = lookupObj.asBytes();
      }
      if (paletteLut) channels = 1;
    }
  }
  if (channels !== 1 && channels !== 3) return null;

  let predictor = 1;
  const dpRaw = dict.get(PDFName.of('DecodeParms'));
  const dp = dpRaw instanceof PDFRef ? pdfDoc.context.lookup(dpRaw) : dpRaw;
  if (dp instanceof PDFDict) {
    const predObj = dp.get(PDFName.of('Predictor'));
    if (predObj instanceof PDFNumber) predictor = predObj.asNumber();
  }
  if (predictor > 1 && predictor < 10) return null;

  let inflated = raw;
  if (isCompressed) {
    try {
      const ds = new DecompressionStream('deflate');
      const writer = ds.writable.getWriter();
      writer.write(raw.slice());
      writer.close();
      const buf = await new Response(ds.readable).arrayBuffer();
      inflated = new Uint8Array(buf);
    } catch {
      return null;
    }
  }

  const rowBytes = width * channels;
  let pixels: Uint8Array;

  if (predictor >= 10) {
    const expectedLen = height * (rowBytes + 1);
    if (inflated.length < expectedLen) return null;
    pixels = new Uint8Array(height * rowBytes);
    let prevRow = new Uint8Array(rowBytes);

    for (let y = 0; y < height; y++) {
      const srcRowOff = y * (rowBytes + 1);
      const filterType = inflated[srcRowOff];
      const dstOff = y * rowBytes;

      for (let x = 0; x < rowBytes; x++) {
        const rawByte = inflated[srcRowOff + 1 + x];
        const left = x >= channels ? pixels[dstOff + x - channels] : 0;
        const up = prevRow[x];
        const upLeft = x >= channels ? prevRow[x - channels] : 0;

        let val = rawByte;
        if (filterType === 1) val = (rawByte + left) & 0xff;
        else if (filterType === 2) val = (rawByte + up) & 0xff;
        else if (filterType === 3) val = (rawByte + ((left + up) >> 1)) & 0xff;
        else if (filterType === 4) val = (rawByte + paethPredictor(left, up, upLeft)) & 0xff;

        pixels[dstOff + x] = val;
      }
      prevRow = pixels.subarray(dstOff, dstOff + rowBytes);
    }
  } else {
    if (inflated.length < height * rowBytes) return null;
    pixels = inflated;
  }

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const imgData = ctx.createImageData(width, height);
  const rgba = imgData.data;

  if (paletteLut) {
    for (let p = 0; p < width * height; p++) {
      const idx = pixels[p];
      const d = p * 4;
      if (paletteChannels === 3 && idx * 3 + 2 < paletteLut.length) {
        rgba[d] = paletteLut[idx * 3];
        rgba[d + 1] = paletteLut[idx * 3 + 1];
        rgba[d + 2] = paletteLut[idx * 3 + 2];
      } else if (paletteChannels === 1 && idx < paletteLut.length) {
        const v = paletteLut[idx];
        rgba[d] = rgba[d + 1] = rgba[d + 2] = v;
      }
      rgba[d + 3] = 255;
    }
  } else if (channels === 3) {
    for (let p = 0, s = 0; p < width * height; p++, s += 3) {
      const d = p * 4;
      rgba[d] = pixels[s];
      rgba[d + 1] = pixels[s + 1];
      rgba[d + 2] = pixels[s + 2];
      rgba[d + 3] = 255;
    }
  } else {
    for (let p = 0; p < width * height; p++) {
      const v = pixels[p];
      const d = p * 4;
      rgba[d] = v;
      rgba[d + 1] = v;
      rgba[d + 2] = v;
      rgba[d + 3] = 255;
    }
  }
  ctx.putImageData(imgData, 0, 0);
  return canvas;
}

/**
 * Scales an attached SMask grayscale alpha channel stream proportionally when its base image
 * is downsampled so alpha transparency stays aligned without distortion.
 */
async function downsampleSMaskStreamIfNeeded(
  pdfDoc: PDFDocument,
  smaskRef: PDFRef,
  outW: number,
  outH: number
): Promise<void> {
  if (typeof CompressionStream === 'undefined') return;
  const smaskObj = pdfDoc.context.lookup(smaskRef);
  if (!(smaskObj instanceof PDFRawStream)) return;
  const sDict = smaskObj.dict;
  const sFilter = getSingleStreamFilter(sDict, pdfDoc);
  const rawSFilter = sDict.get(PDFName.of('Filter'));
  const isFlate = sFilter === PDFName.of('FlateDecode');
  const isUncompressed = !rawSFilter;
  if (!isFlate && !isUncompressed) return;

  const sCanvas = await decodeRawOrFlateImageToCanvas(sDict, smaskObj.contents, pdfDoc, isFlate);
  if (!sCanvas) return;
  if (sCanvas.width === outW && sCanvas.height === outH) {
    sCanvas.width = 0;
    sCanvas.height = 0;
    return;
  }

  try {
    const rCanvas = document.createElement('canvas');
    rCanvas.width = outW;
    rCanvas.height = outH;
    const rCtx = rCanvas.getContext('2d');
    if (!rCtx) return;
    rCtx.drawImage(sCanvas, 0, 0, outW, outH);
    const rgba = rCtx.getImageData(0, 0, outW, outH).data;
    const gray = new Uint8Array(outW * outH);
    for (let i = 0; i < gray.length; i++) {
      gray[i] = rgba[i * 4];
    }
    rCanvas.width = 0;
    rCanvas.height = 0;

    const cs = new CompressionStream('deflate');
    const writer = cs.writable.getWriter();
    writer.write(gray);
    writer.close();
    const compressed = new Uint8Array(await new Response(cs.readable).arrayBuffer());

    const newDict = sDict.clone(pdfDoc.context);
    newDict.set(PDFName.of('Width'), PDFNumber.of(outW));
    newDict.set(PDFName.of('Height'), PDFNumber.of(outH));
    newDict.set(PDFName.of('ColorSpace'), PDFName.of('DeviceGray'));
    newDict.set(PDFName.of('BitsPerComponent'), PDFNumber.of(8));
    newDict.set(PDFName.of('Filter'), PDFName.of('FlateDecode'));
    newDict.set(PDFName.of('Length'), PDFNumber.of(compressed.length));
    newDict.delete(PDFName.of('DecodeParms'));

    pdfDoc.context.assign(smaskRef, PDFRawStream.of(newDict, compressed));
  } catch {
    // non-fatal
  } finally {
    sCanvas.width = 0;
    sCanvas.height = 0;
  }
}

/**
 * Recompresses embedded JPEG, FlateDecode, SMask-transparent, and uncompressed raster images
 * in place while keeping 100% of vector text, fonts, paths, tables, and links razor-sharp.
 */
async function recompressEmbeddedImagesInPlace(
  baseBytes: Uint8Array,
  jpegQuality: number,
  maxImageDimension: number,
  grayscale: boolean,
  stripMeta: boolean
): Promise<{ bytes: Uint8Array; replacedCount: number; duplicatesRemoved: number }> {
  const pdfDoc = await PDFDocument.load(baseBytes);
  const duplicatesRemoved = deduplicateAllIdenticalStreams(pdfDoc);

  // Collect all SMask refs so we don't accidentally convert alpha masks into RGB JPEGs
  const smaskRefs = new Set<PDFRef>();
  for (const [, obj] of pdfDoc.context.enumerateIndirectObjects()) {
    if (obj instanceof PDFRawStream && obj.dict.get(PDFName.of('Subtype')) === PDFName.of('Image')) {
      const sm = obj.dict.get(PDFName.of('SMask'));
      if (sm instanceof PDFRef) smaskRefs.add(sm);
    }
  }

  let replacedCount = 0;

  for (const [ref, obj] of pdfDoc.context.enumerateIndirectObjects()) {
    if (!(obj instanceof PDFRawStream)) continue;
    if (smaskRefs.has(ref)) continue; // handled alongside its parent RGB image
    const dict = obj.dict;
    if (dict.get(PDFName.of('Subtype')) !== PDFName.of('Image')) continue;

    if (dict.has(PDFName.of('Mask')) || dict.get(PDFName.of('ImageMask')) === PDFName.of('true')) {
      continue;
    }

    const rawFilter = dict.get(PDFName.of('Filter'));
    const singleFilter = getSingleStreamFilter(dict, pdfDoc);
    const isJpeg = singleFilter === PDFName.of('DCTDecode');
    const isFlate = singleFilter === PDFName.of('FlateDecode');
    const isUncompressed = !rawFilter;
    if (!isJpeg && !isFlate && !isUncompressed) continue;

    // Skip Adobe inverted-decode CMYK JPEGs to avoid altering colors
    if (isJpeg && dict.get(PDFName.of('ColorSpace')) === PDFName.of('DeviceCMYK')) continue;

    const raw = obj.contents;
    if (!raw || raw.length < 3072) continue;

    let srcCanvas: HTMLCanvasElement | null = null;
    try {
      if (isJpeg) {
        const imgBlob = new Blob([raw.slice().buffer as ArrayBuffer], { type: 'image/jpeg' });
        const imgUrl = URL.createObjectURL(imgBlob);
        const img = await new Promise<HTMLImageElement>((resolve, reject) => {
          const el = new Image();
          el.onload = () => resolve(el);
          el.onerror = reject;
          el.src = imgUrl;
        });
        URL.revokeObjectURL(imgUrl);

        if (img.naturalWidth < 32 || img.naturalHeight < 32) continue;
        srcCanvas = document.createElement('canvas');
        srcCanvas.width = img.naturalWidth;
        srcCanvas.height = img.naturalHeight;
        const sctx = srcCanvas.getContext('2d');
        if (!sctx) continue;
        sctx.fillStyle = '#ffffff';
        sctx.fillRect(0, 0, srcCanvas.width, srcCanvas.height);
        sctx.drawImage(img, 0, 0);
      } else {
        srcCanvas = await decodeRawOrFlateImageToCanvas(dict, raw, pdfDoc, isFlate);
        if (!srcCanvas) continue;
      }

      const origW = srcCanvas.width;
      const origH = srcCanvas.height;
      let outW = origW;
      let outH = origH;
      if (maxImageDimension > 0 && Math.max(outW, outH) > maxImageDimension) {
        const scale = maxImageDimension / Math.max(outW, outH);
        outW = Math.max(1, Math.round(outW * scale));
        outH = Math.max(1, Math.round(outH * scale));
      }

      const outCanvas = document.createElement('canvas');
      outCanvas.width = outW;
      outCanvas.height = outH;
      const octx = outCanvas.getContext('2d');
      if (!octx) {
        srcCanvas.width = 0;
        srcCanvas.height = 0;
        continue;
      }

      octx.fillStyle = '#ffffff';
      octx.fillRect(0, 0, outW, outH);
      octx.imageSmoothingEnabled = true;
      octx.imageSmoothingQuality = 'high';
      if (grayscale) {
        octx.filter = 'grayscale(100%)';
      }
      octx.drawImage(srcCanvas, 0, 0, outW, outH);
      srcCanvas.width = 0;
      srcCanvas.height = 0;

      const compressedBlob = await new Promise<Blob | null>((resolve) =>
        outCanvas.toBlob(resolve, 'image/jpeg', Math.min(0.95, Math.max(0.1, jpegQuality)))
      );
      outCanvas.width = 0;
      outCanvas.height = 0;
      if (!compressedBlob) continue;

      const compressedBytes = new Uint8Array(await compressedBlob.arrayBuffer());
      if (compressedBytes.length + 128 < raw.length) {
        // If base image was downsampled and has an SMask alpha layer, scale SMask to match!
        const smaskRef = dict.get(PDFName.of('SMask'));
        if (smaskRef instanceof PDFRef && (outW !== origW || outH !== origH)) {
          await downsampleSMaskStreamIfNeeded(pdfDoc, smaskRef, outW, outH);
        }

        const newDict = dict.clone(pdfDoc.context);
        newDict.set(PDFName.of('Width'), PDFNumber.of(outW));
        newDict.set(PDFName.of('Height'), PDFNumber.of(outH));
        newDict.set(PDFName.of('Filter'), PDFName.of('DCTDecode'));
        newDict.set(PDFName.of('ColorSpace'), PDFName.of('DeviceRGB'));
        newDict.set(PDFName.of('BitsPerComponent'), PDFNumber.of(8));
        newDict.set(PDFName.of('Length'), PDFNumber.of(compressedBytes.length));
        newDict.delete(PDFName.of('DecodeParms'));
        newDict.delete(PDFName.of('Decode'));
        newDict.delete(PDFName.of('ColorTransform'));

        pdfDoc.context.assign(ref, PDFRawStream.of(newDict, compressedBytes));
        replacedCount++;
      }
    } catch {
      if (srcCanvas) {
        srcCanvas.width = 0;
        srcCanvas.height = 0;
      }
    }
  }

  if (stripMeta) {
    stripPdfMetadataInPlace(pdfDoc);
  } else {
    garbageCollectUnusedObjects(pdfDoc);
  }
  await optimizeAllFlateStreams(pdfDoc);
  // Second deduplication pass catches streams that became identical after re-deflation
  const postDups = deduplicateAllIdenticalStreams(pdfDoc);
  garbageCollectUnusedObjects(pdfDoc);
  const bytes = await pdfDoc.save({ useObjectStreams: true });
  return { bytes, replacedCount, duplicatesRemoved: duplicatesRemoved + postDups };
}

/**
 * Only used for scanned/image-only PDFs where pages contain no selectable vector text.
 */
async function compressScannedPdfPages(
  bytes: Uint8Array,
  dpi: number,
  jpegQuality: number,
  grayscale: boolean,
  removeMetadata: boolean,
  onProgress?: (current: number, total: number, label: string) => void
): Promise<Uint8Array> {
  const loadingTask = pdfjsLib.getDocument({ data: bytes.slice() });
  const pdfJsDoc = await loadingTask.promise;
  const outDoc = await PDFDocument.create();
  const total = pdfJsDoc.numPages;
  const scale = Math.max(0.75, Math.min(3.5, dpi / 72));

  try {
    for (let i = 1; i <= total; i++) {
      onProgress?.(i, total, `Compressing scanned page ${i} of ${total}`);
      const page = await pdfJsDoc.getPage(i);
      const baseVp = page.getViewport({ scale: 1 });
      const vp = page.getViewport({ scale });

      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(vp.width));
      canvas.height = Math.max(1, Math.round(vp.height));
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Could not initialize canvas context.');

      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      if (grayscale) {
        ctx.filter = 'grayscale(100%)';
      }
      await page.render({ canvas, canvasContext: ctx, viewport: vp }).promise;

      const jpegBlob = await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob(
          (b) => (b ? resolve(b) : reject(new Error('Failed to encode scanned page.'))),
          'image/jpeg',
          Math.min(0.95, Math.max(0.15, jpegQuality))
        );
      });

      const jpegBytes = new Uint8Array(await jpegBlob.arrayBuffer());
      canvas.width = 0;
      canvas.height = 0;

      const embedded = await outDoc.embedJpg(jpegBytes);
      const outPage = outDoc.addPage([baseVp.width, baseVp.height]);
      outPage.drawImage(embedded, {
        x: 0,
        y: 0,
        width: baseVp.width,
        height: baseVp.height,
      });

      await yieldToBrowser();
    }
  } finally {
    if (typeof loadingTask.destroy === 'function') {
      await loadingTask.destroy();
    }
  }

  if (removeMetadata) {
    stripPdfMetadataInPlace(outDoc);
  }
  return outDoc.save({ useObjectStreams: true });
}

function dpiToMaxDimension(dpi: CustomDpiOption, downsample: boolean): number {
  if (!downsample || dpi === 'original') return 0;
  // Estimate full-page letter/A4 dimension at target DPI (~10.5 in long side)
  return Math.round(dpi * 10.5);
}

function resolveEffectiveParams(settings: PdfCompressionSettings): {
  quality: number;
  dpi: CustomDpiOption;
  downsample: boolean;
  grayscale: boolean;
  removeMetadata: boolean;
} {
  if (settings.mode === 'custom') {
    return {
      quality: Math.min(100, Math.max(10, settings.imageQuality)) / 100,
      dpi: settings.dpi,
      downsample: settings.downsampleImages,
      grayscale: settings.grayscale,
      removeMetadata: settings.removeMetadata,
    };
  }
  const p = PRESET_PROFILES[settings.mode];
  return {
    quality: p.quality / 100,
    dpi: p.dpi,
    downsample: p.downsample,
    grayscale: false,
    removeMetadata: true,
  };
}

const SERVER_GS_MAX_BYTES = 4_200_000; // safely below Vercel's 4.5 MB request body cap

interface ServerGsResponse {
  bytes: Uint8Array;
  preset: string;
  targetStatus: CompressedPdfResult['targetStatus'];
}

/**
 * Calls the server-side Ghostscript 10.x pdfwrite engine (`/api/compress-pdf`) which subsets
 * embedded fonts, optimizes streams/xrefs, removes redundant objects, and downsamples images
 * without rasterizing selectable text. Returns null when unavailable or file exceeds body limit.
 */
async function tryGhostscriptServerCompression(
  item: PdfBatchItem,
  settings: PdfCompressionSettings,
  effective: ReturnType<typeof resolveEffectiveParams>,
  targetBytes: number
): Promise<ServerGsResponse | null> {
  if (item.size > SERVER_GS_MAX_BYTES) return null;
  if (typeof fetch !== 'function') return null;

  const qs = new URLSearchParams({
    mode: settings.mode,
    quality: String(Math.round(effective.quality * 100)),
    dpi: String(effective.dpi),
    downsample: String(effective.downsample),
    grayscale: String(effective.grayscale),
    removeMetadata: String(effective.removeMetadata),
  });
  if (targetBytes > 0) qs.set('targetBytes', String(targetBytes));

  try {
    const resp = await fetch(`/api/compress-pdf?${qs.toString()}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/pdf' },
      body: item.bytes.slice().buffer as ArrayBuffer,
    });
    if (!resp.ok) return null;
    const ct = resp.headers.get('content-type') || '';
    if (!ct.includes('application/pdf')) return null;

    const ab = await resp.arrayBuffer();
    const bytes = new Uint8Array(ab);
    if (bytes.byteLength === 0) return null;

    // Double-check PDF validity & page count client-side
    const verified = await PDFDocument.load(bytes);
    if (verified.getPageCount() !== item.pageCount) return null;

    const preset = resp.headers.get('x-gs-preset') || '/ebook';
    const rawTargetStatus = resp.headers.get('x-target-status');
    const targetStatus: CompressedPdfResult['targetStatus'] =
      rawTargetStatus === 'reached' ||
      rawTargetStatus === 'not-reached' ||
      rawTargetStatus === 'already-under'
        ? rawTargetStatus
        : 'none';

    return { bytes, preset, targetStatus };
  } catch {
    return null;
  }
}

/**
 * Compresses a PDF intelligently while protecting selectable text, fonts, and vectors.
 */
export async function compressPdfDocument(
  item: PdfBatchItem,
  onProgress?: (current: number, total: number, label: string) => void
): Promise<CompressedPdfResult> {
  const settings = item.settings;
  const effective = resolveEffectiveParams(settings);

  // Re-verify text presence from actual PDF bytes so text protection is always guaranteed
  let hasSelectableText = item.hasText;
  if (!hasSelectableText) {
    try {
      const probe = await PDFDocument.load(item.bytes);
      hasSelectableText = detectFontObjects(probe);
    } catch {
      // ignore
    }
  }

  const targetVal = settings.targetFileSize;
  const hasTarget = settings.mode === 'custom' && targetVal !== null && targetVal > 0;
  const targetBytes = hasTarget
    ? Math.max(2048, Math.round(settings.sizeUnit === 'MB' ? targetVal * 1024 * 1024 : targetVal * 1024))
    : 0;

  // Primary engine: Server-side Ghostscript 10.x pdfwrite (subsets embedded fonts + full optimization)
  if (hasTarget && targetBytes >= item.size) {
    const baseName = sanitizeFilename(stripExtension(item.name), 'document');
    const filename = `${baseName}-compressed.pdf`;
    const blob = new Blob([item.bytes.slice().buffer as ArrayBuffer], { type: 'application/pdf' });
    return {
      blob,
      bytes: item.bytes,
      filename,
      originalSize: item.size,
      compressedSize: item.size,
      savedBytes: 0,
      reductionPercent: 0,
      originalPageCount: item.pageCount,
      finalPageCount: item.pageCount,
      imagesOptimized: 0,
      duplicatesRemoved: 0,
      textPreservedSharp: true,
      strategyLabel: 'Original File (Already Under Target)',
      targetStatus: 'already-under',
      note: `Original file (${Math.round(item.size / 1024)} KB) is already under your target limit.`,
    };
  }

  if (item.size <= SERVER_GS_MAX_BYTES) {
    onProgress?.(1, 2, 'Optimizing PDF with Ghostscript (font subsetting & stream compression)...');
    const gsRes = await tryGhostscriptServerCompression(item, settings, effective, targetBytes);
    if (gsRes) {
      onProgress?.(item.pageCount, item.pageCount, 'Verifying output PDF...');
      const bestBytes = gsRes.bytes.byteLength < item.size ? gsRes.bytes : item.bytes;
      const compressedSize = bestBytes.byteLength;
      const savedBytes = Math.max(0, item.size - compressedSize);
      const reductionPercent =
        item.size > 0 ? Math.max(0, Number(((savedBytes / item.size) * 100).toFixed(1))) : 0;

      const baseName = sanitizeFilename(stripExtension(item.name), 'document');
      const filename = `${baseName}-compressed.pdf`;
      const blob = new Blob([bestBytes.slice().buffer as ArrayBuffer], { type: 'application/pdf' });

      const finalTargetStatus: CompressedPdfResult['targetStatus'] = hasTarget
        ? compressedSize <= targetBytes
          ? 'reached'
          : 'not-reached'
        : gsRes.targetStatus;

      const strategyLabel =
        bestBytes === item.bytes
          ? 'Already Optimal (Ghostscript Verified)'
          : `Ghostscript pdfwrite (${gsRes.preset} • Text 100% Sharp)`;

      let note: string;
      if (hasTarget && finalTargetStatus === 'reached') {
        note = `Target reached using Ghostscript ${gsRes.preset} while keeping text sharp and selectable.`;
      } else if (hasTarget && finalTargetStatus === 'not-reached') {
        let floorHint = '';
        try {
          const outDoc = await PDFDocument.load(bestBytes);
          const bd = analyzePdfByteBreakdown(outDoc);
          const parts: string[] = [];
          if (bd.contentBytes >= 2048) parts.push(`Text/Vectors ${formatKbShort(bd.contentBytes)}`);
          if (bd.fontBytes >= 2048) parts.push(`Fonts ${formatKbShort(bd.fontBytes)}`);
          if (bd.imageBytes >= 1024) parts.push(`Images ${formatKbShort(bd.imageBytes)}`);
          if (parts.length > 0) floorHint = ` (${parts.join(' • ')})`;
        } catch {
          // ignore
        }
        note = `Target (${Math.round(targetBytes / 1024)} KB) cannot be reached without rasterizing sharp text. Minimum Ghostscript sharp size is ${Math.round(compressedSize / 1024)} KB${floorHint}.`;
      } else if (bestBytes === item.bytes) {
        note = 'This PDF is already tightly optimized — returned unchanged to preserve 100% quality.';
      } else {
        note = `Optimized with Ghostscript ${gsRes.preset} — fonts subsetted, streams compressed, selectable text & layout preserved.`;
      }

      return {
        blob,
        bytes: bestBytes,
        filename,
        originalSize: item.size,
        compressedSize,
        savedBytes,
        reductionPercent,
        originalPageCount: item.pageCount,
        finalPageCount: item.pageCount,
        imagesOptimized: item.embeddedImageCount,
        duplicatesRemoved: 0,
        textPreservedSharp: true,
        strategyLabel,
        targetStatus: finalTargetStatus,
        note,
      };
    }
  }

  let outBytes: Uint8Array = item.bytes;
  let imagesOptimized = 0;
  let duplicatesRemoved = 0;
  let textPreservedSharp = true;
  let strategyLabel = 'Lossless Structural Optimization';
  let targetStatus: CompressedPdfResult['targetStatus'] = 'none';
  let note: string | undefined;

  if (hasTarget && targetBytes >= item.size) {
    // Original is already smaller than or equal to target size — keep 100% original crisp PDF
    outBytes = item.bytes;
    targetStatus = 'already-under';
    strategyLabel = 'Original File (Already Under Target)';
    note = `Original file (${Math.round(item.size / 1024)} KB) is already under your target limit.`;
  } else if (hasTarget) {
    // TARGET FILE SIZE MODE
    onProgress?.(1, 3, 'Running lossless structural optimization...');
    const losslessDoc = await PDFDocument.load(item.bytes);
    let lossDups = deduplicateAllIdenticalStreams(losslessDoc);
    if (effective.removeMetadata) stripPdfMetadataInPlace(losslessDoc);
    else garbageCollectUnusedObjects(losslessDoc);
    await optimizeAllFlateStreams(losslessDoc);
    lossDups += deduplicateAllIdenticalStreams(losslessDoc);
    garbageCollectUnusedObjects(losslessDoc);
    const breakdown = analyzePdfByteBreakdown(losslessDoc);
    const losslessBytes = await losslessDoc.save({ useObjectStreams: true });

    let bestBytes = losslessBytes.length < item.size ? losslessBytes : item.bytes;
    duplicatesRemoved = lossDups;

    if (bestBytes.length <= targetBytes) {
      outBytes = bestBytes;
      targetStatus = 'reached';
      strategyLabel = 'Lossless Structural Compression (Text 100% Sharp)';
      note = 'Reached target size cleanly via lossless structural optimization.';
    } else if (hasSelectableText) {
      // Protect vector text: optimize embedded images progressively only if embedded images exist
      if (item.embeddedImageCount > 0) {
        const attempts: { q: number; maxDim: number }[] = [
          { q: 0.78, maxDim: 1575 },
          { q: 0.62, maxDim: 1260 },
          { q: 0.48, maxDim: 1008 },
          { q: 0.34, maxDim: 756 },
          { q: 0.24, maxDim: 560 },
          { q: 0.18, maxDim: 420 },
        ];

        for (let idx = 0; idx < attempts.length; idx++) {
          onProgress?.(2, 3, `Optimizing embedded images (pass ${idx + 1}/${attempts.length})...`);
          const a = attempts[idx];
          const res = await recompressEmbeddedImagesInPlace(
            item.bytes,
            a.q,
            a.maxDim,
            effective.grayscale,
            effective.removeMetadata
          );
          if (res.bytes.length < bestBytes.length) {
            bestBytes = res.bytes;
            imagesOptimized = res.replacedCount;
            duplicatesRemoved = res.duplicatesRemoved;
          }
          if (bestBytes.length <= targetBytes) break;
          await yieldToBrowser();
        }
      }

      outBytes = bestBytes;
      strategyLabel =
        imagesOptimized > 0
          ? 'Smart Hybrid Compression (Text 100% Sharp)'
          : 'Lossless Structural Compression (Text 100% Sharp)';

      if (outBytes.length <= targetBytes) {
        targetStatus = 'reached';
        note = 'Target file size reached while keeping all text sharp and selectable.';
      } else {
        // Honest reporting: do NOT rasterize text just to chase an impossible KB target
        targetStatus = 'not-reached';
        const parts: string[] = [];
        if (breakdown.fontBytes >= 4096) parts.push(`Fonts ${formatKbShort(breakdown.fontBytes)}`);
        if (breakdown.imageBytes >= 4096) parts.push(`Images ${formatKbShort(breakdown.imageBytes)}`);
        if (breakdown.contentBytes >= 4096) parts.push(`Text/Vectors ${formatKbShort(breakdown.contentBytes)}`);
        const breakdownHint = parts.length > 0 ? ` (${parts.join(' • ')})` : '';
        note = `Target (${Math.round(targetBytes / 1024)} KB) could not be reached safely without blurring selectable text. Best sharp result is ${Math.round(outBytes.length / 1024)} KB${breakdownHint}.`;
      }
    } else {
      // Scanned / image-only PDF: adaptive DPI + JPEG binary search
      textPreservedSharp = false;
      const dpis = [150, 120, 96, 72];
      let bestUnder: Uint8Array | null = null;
      let smallestSeen = bestBytes;

      for (const d of dpis) {
        const minProbe = await compressScannedPdfPages(
          item.bytes,
          d,
          0.2,
          effective.grayscale,
          effective.removeMetadata,
          onProgress
        );
        if (minProbe.length < smallestSeen.length) smallestSeen = minProbe;
        if (minProbe.length > targetBytes) continue;

        bestUnder = minProbe;
        let low = 0.22;
        let high = 0.88;
        for (let iter = 0; iter < 5; iter++) {
          const mid = Number(((low + high) / 2).toFixed(2));
          const candidate = await compressScannedPdfPages(
            item.bytes,
            d,
            mid,
            effective.grayscale,
            effective.removeMetadata,
            onProgress
          );
          if (candidate.length <= targetBytes) {
            bestUnder = candidate;
            low = mid + 0.04;
          } else {
            high = mid - 0.04;
          }
          if (low > high) break;
        }
        break;
      }

      outBytes = bestUnder ?? smallestSeen;
      strategyLabel = 'Scanned Page Optimization';
      if (outBytes.length <= targetBytes) {
        targetStatus = 'reached';
        note = 'Target file size reached cleanly.';
      } else {
        targetStatus = 'not-reached';
        note = `Could not reach ${Math.round(targetBytes / 1024)} KB without severe readability loss. Achieved ${Math.round(outBytes.length / 1024)} KB.`;
      }
    }
  } else {
    // PRESET / CUSTOM QUALITY MODE
    if (hasSelectableText) {
      onProgress?.(1, 2, 'Optimizing PDF structure & keeping text sharp...');
      const maxDim = dpiToMaxDimension(effective.dpi, effective.downsample);
      onProgress?.(2, 2, 'Compressing embedded images...');
      const res = await recompressEmbeddedImagesInPlace(
        item.bytes,
        effective.quality,
        maxDim,
        effective.grayscale,
        effective.removeMetadata
      );

      if (res.bytes.length < item.size) {
        outBytes = res.bytes;
        imagesOptimized = res.replacedCount;
        duplicatesRemoved = res.duplicatesRemoved;
        strategyLabel =
          res.replacedCount > 0
            ? 'Smart Hybrid (Images Compressed, Text 100% Sharp)'
            : 'Lossless Structural Optimization (Text 100% Sharp)';
        note =
          res.replacedCount > 0
            ? `Compressed ${res.replacedCount} embedded ${res.replacedCount === 1 ? 'image' : 'images'} while keeping all text sharp & selectable.`
            : 'PDF optimized losslessly with 100% sharp vector text preserved.';
      } else {
        outBytes = item.bytes;
        strategyLabel = 'Already Optimal (Text 100% Sharp)';
        note = 'This PDF is already tightly compressed — returned unchanged to keep 100% text clarity.';
      }
    } else {
      // Scanned PDF (no selectable vector text)
      textPreservedSharp = false;
      const numericDpi = effective.dpi === 'original' ? 150 : effective.dpi;
      const candidate = await compressScannedPdfPages(
        item.bytes,
        numericDpi,
        effective.quality,
        effective.grayscale,
        effective.removeMetadata,
        onProgress
      );
      if (candidate.length < item.size) {
        outBytes = candidate;
        strategyLabel = `Scanned Page Compression (${numericDpi} DPI)`;
        note = `Compressed scanned pages at ${numericDpi} DPI (${Math.round(effective.quality * 100)}% quality).`;
      } else {
        outBytes = item.bytes;
        strategyLabel = 'Already Optimal Scanned PDF';
        note = 'Original scanned PDF is already compact — kept unchanged.';
      }
    }
  }

  onProgress?.(item.pageCount, item.pageCount, 'Verifying output PDF...');
  const verifiedDoc = await PDFDocument.load(outBytes);
  const finalPageCount = verifiedDoc.getPageCount();
  const compressedSize = outBytes.byteLength;
  const savedBytes = Math.max(0, item.size - compressedSize);
  const reductionPercent =
    item.size > 0 ? Math.max(0, Number(((savedBytes / item.size) * 100).toFixed(1))) : 0;

  const baseName = sanitizeFilename(stripExtension(item.name), 'document');
  const filename = `${baseName}-compressed.pdf`;
  const blob = new Blob([outBytes.slice().buffer as ArrayBuffer], { type: 'application/pdf' });

  return {
    blob,
    bytes: outBytes,
    filename,
    originalSize: item.size,
    compressedSize,
    savedBytes,
    reductionPercent,
    originalPageCount: item.pageCount,
    finalPageCount,
    imagesOptimized,
    duplicatesRemoved,
    textPreservedSharp,
    strategyLabel,
    targetStatus,
    note,
  };
}

/**
 * Renders a specific page from raw PDF bytes to a high-DPI PNG object URL for crisp
 * Before-and-After comparison (caller should revoke the returned blob URL when finished).
 */
export async function renderPdfPageComparison(
  bytes: Uint8Array,
  pageNumber: number,
  scale = 3.0
): Promise<string> {
  const loadingTask = pdfjsLib.getDocument({ data: bytes.slice() });
  const pdfDoc = await loadingTask.promise;
  try {
    const safePage = Math.max(1, Math.min(pageNumber, pdfDoc.numPages));
    const page = await pdfDoc.getPage(safePage);
    const baseVp = page.getViewport({ scale: 1 });
    // Cap max pixel side at 3600px so huge posters don't blow up browser RAM while A4 stays crisp (1786×2526 at 3x)
    const maxAllowedScale = 3600 / Math.max(baseVp.width, baseVp.height, 1);
    const safeScale = Math.min(scale, maxAllowedScale);
    const vp = page.getViewport({ scale: safeScale });
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(vp.width));
    canvas.height = Math.max(1, Math.round(vp.height));
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Unable to initialize preview canvas.');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvas, canvasContext: ctx, viewport: vp }).promise;
    const blob = await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob(
        (b) => (b ? resolve(b) : reject(new Error('Failed to encode preview image.'))),
        'image/png'
      )
    );
    canvas.width = 0;
    canvas.height = 0;
    return URL.createObjectURL(blob);
  } finally {
    if (typeof loadingTask.destroy === 'function') {
      await loadingTask.destroy();
    }
  }
}

/**
 * Packages all compressed PDFs into a single ZIP archive for batch download.
 */
export async function createCompressedPdfsZip(items: PdfBatchItem[]): Promise<Blob> {
  const zip = new JSZip();
  const usedNames = new Map<string, number>();

  for (const item of items) {
    if (!item.result) continue;
    let name = item.result.filename;
    const count = usedNames.get(name) || 0;
    usedNames.set(name, count + 1);
    if (count > 0) {
      const stem = stripExtension(name);
      name = `${stem}-${count + 1}.pdf`;
    }
    zip.file(name, item.result.bytes);
  }

  return zip.generateAsync({ type: 'blob' });
}
