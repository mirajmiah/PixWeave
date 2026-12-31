import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFName,
  PDFNumber,
  PDFRef,
  PDFString,
  degrees,
} from 'pdf-lib';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
import { ImageRotation } from '../types/image';
import { createId, sanitizeFilename, stripExtension, yieldToBrowser } from './format';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export interface MergeSourcePage {
  id: string;
  fileId: string;
  fileName: string;
  pageIndex: number; // 0-indexed inside source PDF
  pageNumber: number; // 1-indexed inside source PDF
  widthPt: number;
  heightPt: number;
  thumbnailUrl: string;
  selected: boolean;
  rotation: ImageRotation; // additional user rotation
}

export interface MergeSourceFile {
  id: string;
  file: File;
  name: string;
  size: number;
  pageCount: number;
  bytes: Uint8Array;
  thumbnailUrl: string;
  rangeInput: string;
  title?: string;
  author?: string;
  subject?: string;
}

export interface MergePdfOptions {
  outputFilename: string;
  preserveMetadata: boolean;
  addBookmarks: boolean;
}

export interface MergedPdfResult {
  blob: Blob;
  url: string;
  bytes: Uint8Array;
  filename: string;
  pageCount: number;
  size: number;
}

export async function loadPdfForMerge(
  file: File,
  onProgress?: (current: number, total: number) => void
): Promise<{ sourceFile: MergeSourceFile; pages: MergeSourcePage[] }> {
  const lower = file.name.toLowerCase();
  if (file.type !== 'application/pdf' && !lower.endsWith('.pdf')) {
    throw new Error(`"${file.name}" is not a PDF file. Please upload a .pdf document.`);
  }
  if (file.size === 0) {
    throw new Error(`"${file.name}" is empty (0 bytes).`);
  }

  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer);

  let pdfLibDoc: PDFDocument;
  try {
    pdfLibDoc = await PDFDocument.load(bytes);
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    if (msg.toLowerCase().includes('encrypt')) {
      throw new Error(`"${file.name}" is password-protected. Please unlock it first.`);
    }
    throw new Error(`"${file.name}" could not be read. It may be corrupted.`);
  }

  const pageCount = pdfLibDoc.getPageCount();
  if (pageCount === 0) {
    throw new Error(`"${file.name}" contains no pages.`);
  }

  const fileId = createId();
  const pages: MergeSourcePage[] = [];
  let firstThumb = '';

  const loadingTask = pdfjsLib.getDocument({ data: bytes.slice() });
  try {
    const pdfJsDoc = await loadingTask.promise;
    for (let i = 0; i < pageCount; i++) {
      const pageNum = i + 1;
      onProgress?.(pageNum, pageCount);

      const libPage = pdfLibDoc.getPage(i);
      const { width: widthPt, height: heightPt } = libPage.getSize();

      let thumbUrl = '';
      try {
        const jsPage = await pdfJsDoc.getPage(pageNum);
        const vp1 = jsPage.getViewport({ scale: 1 });
        const scale = Math.min(0.9, 150 / Math.max(vp1.width, vp1.height, 1));
        const vp = jsPage.getViewport({ scale });

        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(vp.width));
        canvas.height = Math.max(1, Math.round(vp.height));
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          await jsPage.render({ canvas, canvasContext: ctx, viewport: vp }).promise;
          const blob = await new Promise<Blob | null>((resolve) =>
            canvas.toBlob(resolve, 'image/jpeg', 0.78)
          );
          if (blob) {
            thumbUrl = URL.createObjectURL(blob);
          }
        }
        canvas.width = 0;
        canvas.height = 0;
      } catch {
        // Non-fatal: keep merging fully functional even if thumbnail render fails
      }

      if (i === 0) firstThumb = thumbUrl;

      pages.push({
        id: createId(),
        fileId,
        fileName: file.name,
        pageIndex: i,
        pageNumber: pageNum,
        widthPt,
        heightPt,
        thumbnailUrl: thumbUrl,
        selected: true,
        rotation: 0,
      });

      if (i % 4 === 3) await yieldToBrowser();
    }
  } finally {
    if (typeof loadingTask.destroy === 'function') {
      await loadingTask.destroy();
    }
  }

  const sourceFile: MergeSourceFile = {
    id: fileId,
    file,
    name: file.name,
    size: file.size,
    pageCount,
    bytes,
    thumbnailUrl: firstThumb,
    rangeInput: pageCount > 1 ? `1-${pageCount}` : '1',
    title: pdfLibDoc.getTitle(),
    author: pdfLibDoc.getAuthor(),
    subject: pdfLibDoc.getSubject(),
  };

  return { sourceFile, pages };
}

/**
 * Adds real PDF Outline (bookmark) entries pointing to the first merged page of each source PDF.
 */
function addPdfBookmarks(
  pdfDoc: PDFDocument,
  entries: { title: string; pageIndex: number }[]
): void {
  if (entries.length === 0) return;
  const ctx = pdfDoc.context;
  const outlinesDict = ctx.obj({
    Type: 'Outlines',
    Count: entries.length,
  });
  const outlinesRef = ctx.register(outlinesDict);

  const itemRefs: PDFRef[] = [];
  const itemDicts: PDFDict[] = [];

  for (const entry of entries) {
    const targetPage = pdfDoc.getPage(entry.pageIndex);
    const destArray = PDFArray.withContext(ctx);
    destArray.push(targetPage.ref);
    destArray.push(PDFName.of('Fit'));

    const itemDict = ctx.obj({
      Title: PDFString.of(entry.title),
      Parent: outlinesRef,
      Dest: destArray,
    });
    const itemRef = ctx.register(itemDict);
    itemDicts.push(itemDict);
    itemRefs.push(itemRef);
  }

  for (let i = 0; i < itemDicts.length; i++) {
    if (i > 0) itemDicts[i].set(PDFName.of('Prev'), itemRefs[i - 1]);
    if (i < itemDicts.length - 1) itemDicts[i].set(PDFName.of('Next'), itemRefs[i + 1]);
  }

  outlinesDict.set(PDFName.of('First'), itemRefs[0]);
  outlinesDict.set(PDFName.of('Last'), itemRefs[itemRefs.length - 1]);
  outlinesDict.set(PDFName.of('Count'), PDFNumber.of(itemRefs.length));
  pdfDoc.catalog.set(PDFName.of('Outlines'), outlinesRef);
}

/**
 * Merges all selected pages in their EXACT order using pdf-lib copyPages().
 * Preserves original vector text, images, hyperlinks, dimensions, and orientations — NO rasterization!
 */
export async function mergePdfPages(
  files: MergeSourceFile[],
  orderedPages: MergeSourcePage[],
  options: MergePdfOptions,
  onProgress?: (current: number, total: number, label: string) => void
): Promise<MergedPdfResult> {
  const selectedPages = orderedPages.filter((p) => p.selected);
  if (selectedPages.length === 0) {
    throw new Error('Please select at least one page to merge.');
  }

  const fileMap = new Map<string, MergeSourceFile>();
  files.forEach((f) => fileMap.set(f.id, f));

  const mergedDoc = await PDFDocument.create();

  // Preserve metadata from first file if enabled
  if (options.preserveMetadata && files[0]) {
    if (files[0].title) mergedDoc.setTitle(files[0].title);
    if (files[0].author) mergedDoc.setAuthor(files[0].author);
    if (files[0].subject) mergedDoc.setSubject(files[0].subject);
    mergedDoc.setProducer('PixWeave PDF Merger');
  }

  // Cache loaded source PDFDocuments so we parse each file only once
  const loadedDocs = new Map<string, PDFDocument>();
  const bookmarkEntries: { title: string; pageIndex: number }[] = [];
  const seenBookmarkFiles = new Set<string>();

  for (let i = 0; i < selectedPages.length; i++) {
    const p = selectedPages[i];
    onProgress?.(i + 1, selectedPages.length, `Merging ${p.fileName} (page ${p.pageNumber})`);

    let srcDoc = loadedDocs.get(p.fileId);
    if (!srcDoc) {
      const srcFile = fileMap.get(p.fileId);
      if (!srcFile) continue;
      srcDoc = await PDFDocument.load(srcFile.bytes);
      loadedDocs.set(p.fileId, srcDoc);
    }

    const [copiedPage] = await mergedDoc.copyPages(srcDoc, [p.pageIndex]);

    if (p.rotation !== 0) {
      const currentAngle = copiedPage.getRotation().angle || 0;
      const nextAngle = (((currentAngle + p.rotation) % 360) + 360) % 360;
      copiedPage.setRotation(degrees(nextAngle));
    }

    const newIndex = mergedDoc.getPageCount();
    mergedDoc.addPage(copiedPage);

    if (options.addBookmarks && !seenBookmarkFiles.has(p.fileId)) {
      seenBookmarkFiles.add(p.fileId);
      bookmarkEntries.push({
        title: stripExtension(p.fileName),
        pageIndex: newIndex,
      });
    }

    if (i % 5 === 4) await yieldToBrowser();
  }

  if (options.addBookmarks && bookmarkEntries.length > 0) {
    addPdfBookmarks(mergedDoc, bookmarkEntries);
  }

  const outBytes = await mergedDoc.save({ useObjectStreams: true });
  const verifiedDoc = await PDFDocument.load(outBytes);
  const actualPageCount = verifiedDoc.getPageCount();

  const safeName = sanitizeFilename(
    options.outputFilename.replace(/\.pdf$/i, ''),
    'merged-document'
  );
  const filename = `${safeName}.pdf`;
  const blob = new Blob([outBytes.slice().buffer as ArrayBuffer], { type: 'application/pdf' });
  const url = URL.createObjectURL(blob);

  return {
    blob,
    url,
    bytes: outBytes,
    filename,
    pageCount: actualPageCount,
    size: blob.size,
  };
}
