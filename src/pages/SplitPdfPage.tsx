import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { PDFDocument } from 'pdf-lib';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
import {
  Scissors,
  Layers,
  Grid,
  CheckSquare,
  ListOrdered,
  Plus,
  Trash2,
  Eye,
  Download,
  Archive,
  Loader2,
  AlertCircle,
  AlertTriangle,
  RefreshCw,
  CheckCircle2,
  RotateCcw,
  FileText,
} from 'lucide-react';
import {
  RangeGroup,
  SplitMode,
  SplitOutputFile,
  SplitPartSpec,
  computeBoundarySpecs,
  computeEqualPartSpecs,
  computeEveryPageSpecs,
  computeExtractSelectedSpecs,
  executeSplitPdf,
  formatPageIndicesLabel,
  packageSplitOutputsAsZip,
  parseSingleRangeExpression,
  validateRangeGroups,
} from '../utils/splitPdfUtils';
import {
  createId,
  formatBytes,
  stripExtension,
  triggerBlobDownload,
} from '../utils/format';
import { Dropzone } from '../components/Dropzone';
import { PdfPreviewModal } from '../components/PdfPreviewModal';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

interface SplitPdfPageProps {
  onNotify: (
    type: 'success' | 'error' | 'info' | 'warning',
    title: string,
    description?: string
  ) => void;
}

interface LoadedSplitDoc {
  id: string;
  name: string;
  size: number;
  bytes: Uint8Array;
  pageCount: number;
  thumbs: string[];
  thumbsReady: boolean;
  outputBaseName: string;
  mode: SplitMode;
  rangeGroups: RangeGroup[];
  boundaryPages: number[]; // 1-indexed split AFTER page N
  equalParts: number;
  selectedPages: number[]; // 1-indexed selected pages
  extractRangeInput: string;
  everyPageUsePrefix: boolean;
  status: 'idle' | 'processing' | 'done' | 'error';
  progressPct: number;
  progressLabel: string;
  errorMsg?: string;
}

const MODE_OPTIONS: {
  id: SplitMode;
  label: string;
  shortDesc: string;
  icon: typeof Scissors;
}[] = [
  {
    id: 'range',
    label: 'Split by Range',
    shortDesc: 'Divide your PDF using page numbers.',
    icon: ListOrdered,
  },
  {
    id: 'every',
    label: 'Extract Every Page',
    shortDesc: 'Save each page as a separate PDF.',
    icon: Grid,
  },
  {
    id: 'boundary',
    label: 'Split at Selected Pages',
    shortDesc: 'Choose where your PDF should be divided.',
    icon: Scissors,
  },
  {
    id: 'equal',
    label: 'Split into Equal Parts',
    shortDesc: 'Automatically divide your PDF into multiple sections.',
    icon: Layers,
  },
  {
    id: 'extract',
    label: 'Extract Selected Pages',
    shortDesc: 'Create a PDF using only the pages you select.',
    icon: CheckSquare,
  },
];

const PART_COLORS = [
  'border-indigo-500 bg-indigo-50/70',
  'border-emerald-500 bg-emerald-50/70',
  'border-amber-500 bg-amber-50/70',
  'border-rose-500 bg-rose-50/70',
  'border-violet-500 bg-violet-50/70',
  'border-blue-500 bg-blue-50/70',
];

function createDefaultDocState(
  id: string,
  name: string,
  size: number,
  bytes: Uint8Array,
  pageCount: number
): LoadedSplitDoc {
  const base = stripExtension(name) || 'document';
  const defaultRange2Start = Math.min(pageCount, Math.ceil(pageCount / 2) + 1);
  const defaultRange1End = Math.max(1, defaultRange2Start - 1);
  return {
    id,
    name,
    size,
    bytes,
    pageCount,
    thumbs: [],
    thumbsReady: false,
    outputBaseName: base,
    mode: 'range',
    rangeGroups:
      pageCount > 1
        ? [
            { id: createId(), label: 'part_1', expr: `1-${defaultRange1End}` },
            { id: createId(), label: 'part_2', expr: `${defaultRange2Start}-${pageCount}` },
          ]
        : [{ id: createId(), label: 'part_1', expr: '1' }],
    boundaryPages: pageCount > 1 ? [Math.ceil(pageCount / 2)] : [],
    equalParts: Math.min(2, Math.max(1, pageCount)),
    selectedPages: Array.from({ length: Math.min(pageCount, 3) }, (_, i) => i + 1),
    extractRangeInput: pageCount >= 3 ? '1-3' : `1-${pageCount}`,
    everyPageUsePrefix: false,
    status: 'idle',
    progressPct: 0,
    progressLabel: '',
  };
}

function getPartColorIndexForPage(pageNum: number, specs: SplitPartSpec[]): number {
  const idx = specs.findIndex((s) => s.pageIndices.includes(pageNum - 1));
  return idx >= 0 ? idx % PART_COLORS.length : -1;
}

export function SplitPdfPage({ onNotify }: SplitPdfPageProps) {
  const [docs, setDocs] = useState<LoadedSplitDoc[]>([]);
  const [activeDocId, setActiveDocId] = useState<string | null>(null);
  const [results, setResults] = useState<SplitOutputFile[]>([]);
  const [applyToAllBatch, setApplyToAllBatch] = useState(false);

  const [isLoadingFile, setIsLoadingFile] = useState(false);
  const [isSplitting, setIsSplitting] = useState(false);
  const [isZipping, setIsZipping] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [previewPdf, setPreviewPdf] = useState<{ blob: Blob; filename: string; title?: string } | null>(null);

  const replaceInputRef = useRef<HTMLInputElement | null>(null);
  const addMoreInputRef = useRef<HTMLInputElement | null>(null);
  const docsCleanupRef = useRef<LoadedSplitDoc[]>([]);
  docsCleanupRef.current = docs;

  useEffect(() => {
    return () => {
      docsCleanupRef.current.forEach((d) => {
        d.thumbs.forEach((url) => {
          if (url && url.startsWith('blob:')) URL.revokeObjectURL(url);
        });
      });
    };
  }, []);

  const activeDoc = useMemo(
    () => docs.find((d) => d.id === activeDocId) ?? docs[0] ?? null,
    [docs, activeDocId]
  );

  const updateDoc = useCallback((docId: string, updater: (d: LoadedSplitDoc) => LoadedSplitDoc) => {
    setDocs((prev) => prev.map((d) => (d.id === docId ? updater(d) : d)));
  }, []);

  const renderThumbnailsAsync = useCallback(
    async (docId: string, bytes: Uint8Array, pageCount: number) => {
      let task: ReturnType<typeof pdfjsLib.getDocument> | null = null;
      const rendered: string[] = [];
      try {
        task = pdfjsLib.getDocument({ data: bytes.slice() });
        const jsDoc = await task.promise;
        for (let i = 1; i <= pageCount; i++) {
          const jsPage = await jsDoc.getPage(i);
          const vp1 = jsPage.getViewport({ scale: 1 });
          const scale = Math.min(0.65, 190 / Math.max(vp1.width, vp1.height, 1));
          const vp = jsPage.getViewport({ scale });
          const c = document.createElement('canvas');
          c.width = Math.max(1, Math.round(vp.width));
          c.height = Math.max(1, Math.round(vp.height));
          const ctx = c.getContext('2d')!;
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, c.width, c.height);
          await jsPage.render({ canvas: c, canvasContext: ctx, viewport: vp }).promise;
          const blob = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/jpeg', 0.72));
          c.width = 0;
          c.height = 0;
          rendered.push(blob ? URL.createObjectURL(blob) : '');
          // Stream updates progressively every few pages so UI stays snappy on large PDFs
          if (i % 4 === 0 || i === pageCount) {
            const snap = [...rendered];
            updateDoc(docId, (d) => ({ ...d, thumbs: snap, thumbsReady: i === pageCount }));
          }
        }
      } catch {
        updateDoc(docId, (d) => ({ ...d, thumbsReady: true }));
      } finally {
        if (task && typeof task.destroy === 'function') {
          await task.destroy().catch(() => {});
        }
      }
    },
    [updateDoc]
  );

  const loadFiles = useCallback(
    async (files: File[], replaceId?: string) => {
      if (files.length === 0) return;
      setIsLoadingFile(true);
      setUploadError(null);
      const newlyLoaded: LoadedSplitDoc[] = [];

      for (const file of files) {
        if (!file.name.toLowerCase().endsWith('.pdf') && file.type !== 'application/pdf') {
          setUploadError(`"${file.name}" is not a PDF file.`);
          onNotify('warning', 'Unsupported file', `"${file.name}" is not a PDF.`);
          continue;
        }
        try {
          const bytes = new Uint8Array(await file.arrayBuffer());
          const header = String.fromCharCode(...bytes.slice(0, 5));
          if (!header.startsWith('%PDF-')) {
            throw new Error('CORRUPT');
          }
          const libDoc = await PDFDocument.load(bytes);
          const pageCount = libDoc.getPageCount();
          if (pageCount < 1) throw new Error('EMPTY');
          const id = createId();
          newlyLoaded.push(createDefaultDocState(id, file.name, file.size, bytes, pageCount));
        } catch (err) {
          const raw = err instanceof Error ? err.message : '';
          const msg = /encrypt|password/i.test(raw)
            ? `"${file.name}" is password-protected or encrypted. Please unlock it first.`
            : `"${file.name}" appears corrupted or is not a valid PDF.`;
          setUploadError(msg);
          onNotify('error', 'Could not open PDF', msg);
        }
      }

      if (newlyLoaded.length > 0) {
        if (replaceId) {
          setDocs((prev) => {
            const old = prev.find((d) => d.id === replaceId);
            old?.thumbs.forEach((u) => u && URL.revokeObjectURL(u));
            return prev.map((d) => (d.id === replaceId ? newlyLoaded[0] : d));
          });
          setActiveDocId(newlyLoaded[0].id);
          setResults((prev) => prev.filter((r) => r.sourceDocId !== replaceId));
          void renderThumbnailsAsync(newlyLoaded[0].id, newlyLoaded[0].bytes, newlyLoaded[0].pageCount);
        } else {
          setDocs((prev) => [...prev, ...newlyLoaded]);
          if (!activeDocId || docs.length === 0) setActiveDocId(newlyLoaded[0].id);
          newlyLoaded.forEach((d) => void renderThumbnailsAsync(d.id, d.bytes, d.pageCount));
        }
        onNotify(
          'success',
          newlyLoaded.length === 1 ? 'PDF ready to split' : `${newlyLoaded.length} PDFs loaded`,
          newlyLoaded.map((d) => `${d.name} (${d.pageCount}p)`).join(', ')
        );
      }

      setIsLoadingFile(false);
    },
    [activeDocId, docs.length, onNotify, renderThumbnailsAsync]
  );

  const computePlanForDoc = useCallback((doc: LoadedSplitDoc, templateDoc?: LoadedSplitDoc) => {
    const mode = templateDoc ? templateDoc.mode : doc.mode;
    const base = doc.outputBaseName || stripExtension(doc.name) || 'document';

    if (mode === 'range') {
      const groups = templateDoc ? templateDoc.rangeGroups : doc.rangeGroups;
      return validateRangeGroups(groups, doc.pageCount, base);
    }
    if (mode === 'every') {
      const usePrefix = templateDoc ? templateDoc.everyPageUsePrefix : doc.everyPageUsePrefix;
      return {
        specs: computeEveryPageSpecs(doc.pageCount, usePrefix ? base : ''),
        errors: [] as string[],
        hasOverlap: false,
        overlapPages: [] as number[],
      };
    }
    if (mode === 'boundary') {
      const breaks = templateDoc ? templateDoc.boundaryPages : doc.boundaryPages;
      const specs = computeBoundarySpecs(doc.pageCount, breaks, base);
      return { specs, errors: [] as string[], hasOverlap: false, overlapPages: [] as number[] };
    }
    if (mode === 'equal') {
      const parts = templateDoc ? templateDoc.equalParts : doc.equalParts;
      if (doc.pageCount < 2) {
        return {
          specs: computeEveryPageSpecs(1, base),
          errors: ['This PDF only has 1 page.'],
          hasOverlap: false,
          overlapPages: [] as number[],
        };
      }
      return {
        specs: computeEqualPartSpecs(doc.pageCount, parts, base),
        errors: [] as string[],
        hasOverlap: false,
        overlapPages: [] as number[],
      };
    }
    // extract selected
    const selected = templateDoc ? templateDoc.selectedPages : doc.selectedPages;
    const specs = computeExtractSelectedSpecs(selected, doc.pageCount, base);
    return {
      specs,
      errors: specs.length === 0 ? ['Select at least one page to extract.'] : [],
      hasOverlap: false,
      overlapPages: [] as number[],
    };
  }, []);

  const activePlan = useMemo(
    () => (activeDoc ? computePlanForDoc(activeDoc) : null),
    [activeDoc, computePlanForDoc]
  );

  const handleSplit = async (splitAllBatch: boolean) => {
    const targets = splitAllBatch ? docs : activeDoc ? [activeDoc] : [];
    if (targets.length === 0) return;

    setIsSplitting(true);
    const newOutputs: SplitOutputFile[] = [];
    let successDocs = 0;

    try {
      for (const doc of targets) {
        const plan = computePlanForDoc(doc, splitAllBatch && applyToAllBatch && activeDoc ? activeDoc : undefined);
        if (plan.errors.length > 0 || plan.specs.length === 0) {
          updateDoc(doc.id, (d) => ({
            ...d,
            status: 'error',
            errorMsg: plan.errors[0] || 'Check split settings.',
          }));
          onNotify('warning', `Skipped ${doc.name}`, plan.errors[0] || 'No pages selected.');
          continue;
        }

        updateDoc(doc.id, (d) => ({
          ...d,
          status: 'processing',
          progressPct: 10,
          progressLabel: 'Preparing pages…',
          errorMsg: undefined,
        }));

        try {
          const outFiles = await executeSplitPdf(
            doc.id,
            doc.name,
            doc.bytes,
            plan.specs,
            (pct, currentFile) => {
              updateDoc(doc.id, (d) => ({
                ...d,
                progressPct: pct,
                progressLabel: `Creating ${currentFile}`,
              }));
            }
          );
          newOutputs.push(...outFiles);
          successDocs++;
          updateDoc(doc.id, (d) => ({
            ...d,
            status: 'done',
            progressPct: 100,
            progressLabel: `Created ${outFiles.length} PDF${outFiles.length > 1 ? 's' : ''}`,
          }));
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Split failed.';
          updateDoc(doc.id, (d) => ({ ...d, status: 'error', errorMsg: msg }));
          onNotify('error', `Failed to split ${doc.name}`, msg);
        }
      }

      if (newOutputs.length > 0) {
        const replacedIds = new Set(targets.map((t) => t.id));
        setResults((prev) => [...prev.filter((r) => !replacedIds.has(r.sourceDocId)), ...newOutputs]);
        onNotify(
          'success',
          'PDF split complete',
          `Generated ${newOutputs.length} PDF file${newOutputs.length > 1 ? 's' : ''} from ${successDocs} document${successDocs > 1 ? 's' : ''}.`
        );
      }
    } finally {
      setIsSplitting(false);
    }
  };

  const handleDownloadAllZip = async (subset?: SplitOutputFile[], zipBase = 'pixweave-split') => {
    const list = subset ?? results;
    if (list.length === 0) return;
    setIsZipping(true);
    try {
      const uniqueSources = new Set(list.map((f) => f.sourceDocId)).size;
      const zipBlob = await packageSplitOutputsAsZip(list, uniqueSources > 1);
      const outName = `${zipBase}.zip`;
      triggerBlobDownload(zipBlob, outName);
      onNotify('success', 'ZIP downloaded', `${outName} (${list.length} PDFs • ${formatBytes(zipBlob.size)})`);
    } catch {
      onNotify('error', 'ZIP failed', 'Could not package split PDFs.');
    } finally {
      setIsZipping(false);
    }
  };

  const handlePreviewSelected = async () => {
    if (!activeDoc || activeDoc.selectedPages.length === 0) return;
    const specs = computeExtractSelectedSpecs(
      activeDoc.selectedPages,
      activeDoc.pageCount,
      activeDoc.outputBaseName
    );
    if (specs.length === 0) return;
    try {
      const [out] = await executeSplitPdf(activeDoc.id, activeDoc.name, activeDoc.bytes, specs);
      if (out) {
        setPreviewPdf({
          blob: out.blob,
          filename: out.filename,
          title: `Preview Selected (${out.pageLabel})`,
        });
      }
    } catch {
      onNotify('error', 'Preview failed');
    }
  };

  const handlePreviewSource = () => {
    if (!activeDoc) return;
    const blob = new Blob([activeDoc.bytes.slice().buffer as ArrayBuffer], {
      type: 'application/pdf',
    });
    setPreviewPdf({ blob, filename: activeDoc.name, title: `${activeDoc.name} (${activeDoc.pageCount} pages)` });
  };

  const handleClearAll = () => {
    docs.forEach((d) => d.thumbs.forEach((u) => u && URL.revokeObjectURL(u)));
    setDocs([]);
    setActiveDocId(null);
    setResults([]);
    setUploadError(null);
  };

  const handleRemoveDoc = (id: string) => {
    setDocs((prev) => {
      const target = prev.find((d) => d.id === id);
      target?.thumbs.forEach((u) => u && URL.revokeObjectURL(u));
      const next = prev.filter((d) => d.id !== id);
      if (activeDocId === id) setActiveDocId(next[0]?.id ?? null);
      return next;
    });
    setResults((prev) => prev.filter((r) => r.sourceDocId !== id));
  };

  const groupedResults = useMemo(() => {
    const map = new Map<string, { sourceName: string; files: SplitOutputFile[] }>();
    for (const f of results) {
      const existing = map.get(f.sourceDocId);
      if (existing) existing.files.push(f);
      else map.set(f.sourceDocId, { sourceName: f.sourceName, files: [f] });
    }
    return [...map.entries()];
  }, [results]);

  return (
    <div className="mx-auto max-w-7xl px-4 py-8 pb-24 sm:px-6 sm:py-10 lg:px-8 lg:pb-12">
      <input
        ref={replaceInputRef}
        type="file"
        accept=".pdf,application/pdf"
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          e.target.value = '';
          if (activeDoc && files.length > 0) void loadFiles(files.slice(0, 1), activeDoc.id);
        }}
        className="sr-only"
      />
      <input
        ref={addMoreInputRef}
        type="file"
        accept=".pdf,application/pdf"
        multiple
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          e.target.value = '';
          if (files.length > 0) void loadFiles(files);
        }}
        className="sr-only"
      />

      {/* Header */}
      <div className="mb-8 flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <div className="mb-2 inline-flex items-center gap-1.5 rounded-full border border-orange-200 bg-orange-50 px-3 py-1 text-xs font-semibold text-orange-700">
            <Scissors className="h-3.5 w-3.5" />
            Lossless Splitting • 100% Browser-Local
          </div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl">
            Split PDF
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Divide PDFs by page ranges, extract every page, split at custom boundaries, or pick
            exact pages — preserving original text, fonts, images &amp; links.
          </p>
        </div>

        {docs.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => addMoreInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              <Plus className="h-3.5 w-3.5" />
              Add PDF
            </button>
            <button
              type="button"
              onClick={handleClearAll}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:border-rose-300 hover:bg-rose-50 hover:text-rose-700"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Clear All
            </button>
          </div>
        )}
      </div>

      {uploadError && (
        <div className="mb-6 flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 p-3.5 text-xs text-rose-800">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
          <span>{uploadError}</span>
        </div>
      )}

      {!activeDoc ? (
        <div className="mx-auto max-w-3xl">
          <Dropzone
            accept=".pdf,application/pdf"
            multiple={false}
            onFilesSelected={(files) => void loadFiles(files.slice(0, 1))}
            disabled={isLoadingFile}
            title={isLoadingFile ? 'Reading PDF pages…' : 'Drop a PDF file here to split'}
            subtitle="Preserves original selectable text, fonts, embedded images, page dimensions & orientation"
          />
          <div className="mt-6 grid grid-cols-2 gap-3 text-xs sm:grid-cols-5">
            {MODE_OPTIONS.map((m) => {
              const Icon = m.icon;
              return (
                <div key={m.id} className="rounded-xl border border-slate-200 bg-white p-3">
                  <Icon className="h-4 w-4 text-orange-600" />
                  <p className="mt-1.5 font-bold text-slate-900">{m.label}</p>
                  <p className="mt-0.5 text-[10px] leading-snug text-slate-500">{m.shortDesc}</p>
                </div>
              );
            })}
          </div>
        </div>
      ) : (
        <div className="space-y-6">
          {/* Uploaded PDFs Bar (supports batch sessions) */}
          {docs.length > 1 && (
            <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-slate-200 bg-white p-3 shadow-xs">
              {docs.map((d) => (
                <div
                  key={d.id}
                  onClick={() => setActiveDocId(d.id)}
                  className={`inline-flex cursor-pointer items-center gap-2 rounded-xl border px-3 py-1.5 text-xs font-semibold transition ${
                    d.id === activeDoc.id
                      ? 'border-orange-500 bg-orange-50 text-orange-800'
                      : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  <FileText className="h-3.5 w-3.5" />
                  <span className="max-w-[140px] truncate">{d.name}</span>
                  <span className="rounded bg-white/80 px-1.5 py-0.5 text-[10px] text-slate-600">
                    {d.pageCount}p
                  </span>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleRemoveDoc(d.id);
                    }}
                    className="rounded p-0.5 text-slate-400 hover:text-rose-600"
                    aria-label={`Remove ${d.name}`}
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                </div>
              ))}
              <label className="ml-auto inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-600">
                <input
                  type="checkbox"
                  checked={applyToAllBatch}
                  onChange={(e) => setApplyToAllBatch(e.target.checked)}
                  className="h-3.5 w-3.5 rounded accent-orange-600"
                />
                Apply current settings to all PDFs
              </label>
            </div>
          )}

          {/* Main 2-Column Workspace */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            {/* Left: File summary + Interactive Page Thumbnails */}
            <div className="space-y-4 lg:col-span-8">
              {/* Active File Info Card */}
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
                <div className="min-w-0">
                  <p className="truncate text-sm font-bold text-slate-900">{activeDoc.name}</p>
                  <p className="text-xs text-slate-500">
                    {formatBytes(activeDoc.size)} • <strong>{activeDoc.pageCount}</strong> page
                    {activeDoc.pageCount > 1 ? 's' : ''}
                    {!activeDoc.thumbsReady && ' • Rendering previews…'}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={handlePreviewSource}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                  >
                    <Eye className="h-3.5 w-3.5" />
                    Preview
                  </button>
                  <button
                    type="button"
                    onClick={() => replaceInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    Replace
                  </button>
                  <button
                    type="button"
                    onClick={() => handleRemoveDoc(activeDoc.id)}
                    className="inline-flex items-center gap-1 rounded-xl border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-100"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Remove
                  </button>
                </div>
              </div>

              {/* Quick selection toolbar for Extract mode */}
              {activeDoc.mode === 'extract' && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-indigo-200 bg-indigo-50 px-3.5 py-2.5 text-xs">
                  <span className="font-semibold text-indigo-900">
                    {activeDoc.selectedPages.length} of {activeDoc.pageCount} page
                    {activeDoc.pageCount > 1 ? 's' : ''} selected
                  </span>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        const all = Array.from({ length: activeDoc.pageCount }, (_, i) => i + 1);
                        updateDoc(activeDoc.id, (d) => ({
                          ...d,
                          selectedPages: all,
                          extractRangeInput: `1-${d.pageCount}`,
                        }));
                      }}
                      className="rounded-lg bg-white px-2.5 py-1 text-[11px] font-semibold text-indigo-700 hover:bg-indigo-100"
                    >
                      Select All
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        updateDoc(activeDoc.id, (d) => ({
                          ...d,
                          selectedPages: [],
                          extractRangeInput: '',
                        }))
                      }
                      className="rounded-lg bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-600 hover:bg-slate-100"
                    >
                      Deselect All
                    </button>
                    <button
                      type="button"
                      disabled={activeDoc.selectedPages.length === 0}
                      onClick={() => void handlePreviewSelected()}
                      className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
                    >
                      <Eye className="h-3 w-3" />
                      Preview Selected
                    </button>
                  </div>
                </div>
              )}

              {activeDoc.mode === 'boundary' && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-orange-200 bg-orange-50 px-3.5 py-2.5 text-xs text-orange-900">
                  <span>
                    Tap any page card (or scissors icon) to place a <strong>split line after</strong>{' '}
                    that page. ({activeDoc.boundaryPages.length} split point
                    {activeDoc.boundaryPages.length === 1 ? '' : 's'} →{' '}
                    {activeDoc.boundaryPages.length + 1} PDFs)
                  </span>
                  {activeDoc.boundaryPages.length > 0 && (
                    <button
                      type="button"
                      onClick={() => updateDoc(activeDoc.id, (d) => ({ ...d, boundaryPages: [] }))}
                      className="rounded-lg bg-white px-2.5 py-1 text-[11px] font-semibold text-orange-700 hover:bg-orange-100"
                    >
                      Clear Splits
                    </button>
                  )}
                </div>
              )}

              {/* Thumbnails Grid */}
              <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5">
                  {Array.from({ length: activeDoc.pageCount }, (_, idx) => {
                    const pageNum = idx + 1;
                    const thumb = activeDoc.thumbs[idx];
                    const isSelected = activeDoc.selectedPages.includes(pageNum);
                    const isSplitPoint = activeDoc.boundaryPages.includes(pageNum);
                    const canSplitAfter = pageNum < activeDoc.pageCount;

                    const partColorIdx =
                      activeDoc.mode !== 'extract' && activePlan && activePlan.specs.length > 0
                        ? getPartColorIndexForPage(pageNum, activePlan.specs)
                        : -1;

                    const cardStyle =
                      activeDoc.mode === 'extract'
                        ? isSelected
                          ? 'border-indigo-500 bg-indigo-50 ring-2 ring-indigo-500/30'
                          : 'border-slate-200 bg-slate-50/70 hover:border-indigo-300'
                        : partColorIdx >= 0
                          ? PART_COLORS[partColorIdx]
                          : 'border-slate-200 bg-slate-50/70';

                    return (
                      <div key={pageNum} className="relative">
                        <button
                          type="button"
                          onClick={() => {
                            if (activeDoc.mode === 'extract') {
                              updateDoc(activeDoc.id, (d) => {
                                const next = d.selectedPages.includes(pageNum)
                                  ? d.selectedPages.filter((p) => p !== pageNum)
                                  : [...d.selectedPages, pageNum].sort((a, b) => a - b);
                                return {
                                  ...d,
                                  selectedPages: next,
                                  extractRangeInput: formatPageIndicesLabel(
                                    next.map((p) => p - 1)
                                  ).replace(/^Pages?\s+/i, '').replace(/–/g, '-'),
                                };
                              });
                            } else if (activeDoc.mode === 'boundary' && canSplitAfter) {
                              updateDoc(activeDoc.id, (d) => ({
                                ...d,
                                boundaryPages: d.boundaryPages.includes(pageNum)
                                  ? d.boundaryPages.filter((p) => p !== pageNum)
                                  : [...d.boundaryPages, pageNum].sort((a, b) => a - b),
                              }));
                            }
                          }}
                          className={`group flex w-full flex-col items-center rounded-xl border p-2 transition ${cardStyle} ${
                            activeDoc.mode === 'extract' || (activeDoc.mode === 'boundary' && canSplitAfter)
                              ? 'cursor-pointer'
                              : 'cursor-default'
                          }`}
                        >
                          <div className="paper-white flex aspect-[3/4] w-full items-center justify-center overflow-hidden rounded-lg border border-slate-200">
                            {thumb ? (
                              <img
                                src={thumb}
                                alt={`Page ${pageNum}`}
                                className="h-full w-full object-contain"
                                loading="lazy"
                              />
                            ) : (
                              <Loader2 className="h-4 w-4 animate-spin text-slate-300" />
                            )}
                          </div>
                          <div className="mt-1.5 flex w-full items-center justify-between text-[11px] font-bold text-slate-700">
                            <span>P{pageNum}</span>
                            {activeDoc.mode === 'extract' && isSelected && (
                              <span className="rounded bg-indigo-600 px-1.5 py-0.5 text-[9px] text-white">
                                Selected
                              </span>
                            )}
                            {activeDoc.mode === 'boundary' && isSplitPoint && (
                              <span className="inline-flex items-center gap-0.5 rounded bg-orange-600 px-1.5 py-0.5 text-[9px] text-white">
                                <Scissors className="h-2.5 w-2.5" />
                                Cut
                              </span>
                            )}
                          </div>
                        </button>

                        {/* Visual split-boundary scissors pill on right edge */}
                        {activeDoc.mode === 'boundary' && canSplitAfter && isSplitPoint && (
                          <div
                            aria-hidden="true"
                            className="pointer-events-none absolute top-1/2 -right-2 z-10 flex h-5 w-5 -translate-y-1/2 items-center justify-center rounded-full bg-orange-600 text-white shadow"
                          >
                            <Scissors className="h-3 w-3" />
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* Right: Controls Panel */}
            <aside className="lg:col-span-4">
              <div className="sticky top-20 space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
                <div>
                  <p className="mb-2 text-[11px] font-bold tracking-wider text-slate-400 uppercase">
                    Split Option
                  </p>
                  <div className="space-y-1.5">
                    {MODE_OPTIONS.map((m) => {
                      const Icon = m.icon;
                      const active = activeDoc.mode === m.id;
                      return (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => updateDoc(activeDoc.id, (d) => ({ ...d, mode: m.id }))}
                          className={`flex w-full items-start gap-2.5 rounded-xl border px-3 py-2 text-left transition ${
                            active
                              ? 'border-orange-500 bg-orange-50 text-orange-900'
                              : 'border-slate-200 bg-slate-50/60 text-slate-700 hover:bg-slate-100'
                          }`}
                        >
                          <Icon
                            className={`mt-0.5 h-4 w-4 shrink-0 ${active ? 'text-orange-600' : 'text-slate-500'}`}
                          />
                          <div className="min-w-0">
                            <p className="text-xs font-bold">{m.label}</p>
                            <p className="text-[10px] text-slate-500">{m.shortDesc}</p>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Mode-specific controls */}
                <div className="space-y-3 border-t border-slate-100 pt-3">
                  {activeDoc.mode === 'range' && (
                    <div className="space-y-2.5">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-bold text-slate-800">Page Ranges</span>
                        <button
                          type="button"
                          onClick={() =>
                            updateDoc(activeDoc.id, (d) => ({
                              ...d,
                              rangeGroups: [
                                ...d.rangeGroups,
                                {
                                  id: createId(),
                                  label: `part_${d.rangeGroups.length + 1}`,
                                  expr: `${Math.min(d.pageCount, d.rangeGroups.length + 1)}`,
                                },
                              ],
                            }))
                          }
                          className="inline-flex items-center gap-1 rounded-lg bg-orange-50 px-2 py-1 text-[11px] font-semibold text-orange-700 hover:bg-orange-100"
                        >
                          <Plus className="h-3 w-3" />
                          Add Range
                        </button>
                      </div>

                      {activeDoc.rangeGroups.map((g, i) => (
                        <div key={g.id} className="rounded-xl border border-slate-200 bg-slate-50 p-2.5">
                          <div className="mb-1.5 flex items-center justify-between gap-2">
                            <input
                              type="text"
                              value={g.label}
                              onChange={(e) =>
                                updateDoc(activeDoc.id, (d) => ({
                                  ...d,
                                  rangeGroups: d.rangeGroups.map((rg) =>
                                    rg.id === g.id ? { ...rg, label: e.target.value } : rg
                                  ),
                                }))
                              }
                              placeholder={`part_${i + 1}`}
                              className="w-28 rounded-lg border border-slate-300 bg-white px-2 py-1 text-[11px] font-semibold outline-none"
                            />
                            {activeDoc.rangeGroups.length > 1 && (
                              <button
                                type="button"
                                onClick={() =>
                                  updateDoc(activeDoc.id, (d) => ({
                                    ...d,
                                    rangeGroups: d.rangeGroups.filter((rg) => rg.id !== g.id),
                                  }))
                                }
                                className="rounded p-1 text-slate-400 hover:text-rose-600"
                                aria-label="Remove range"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            )}
                          </div>
                          <input
                            type="text"
                            value={g.expr}
                            onChange={(e) =>
                              updateDoc(activeDoc.id, (d) => ({
                                ...d,
                                rangeGroups: d.rangeGroups.map((rg) =>
                                  rg.id === g.id ? { ...rg, expr: e.target.value } : rg
                                ),
                              }))
                            }
                            placeholder="e.g. 1-5 or 2-4,7-9"
                            className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs outline-none focus:border-orange-500"
                          />
                        </div>
                      ))}

                      {activePlan?.hasOverlap && (
                        <div className="flex items-start gap-1.5 rounded-lg border border-amber-200 bg-amber-50 p-2 text-[11px] text-amber-900">
                          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600" />
                          <span>
                            Overlapping page{activePlan.overlapPages.length > 1 ? 's' : ''}:{' '}
                            <strong>{activePlan.overlapPages.join(', ')}</strong>. Each range will
                            still include them as entered.
                          </span>
                        </div>
                      )}
                    </div>
                  )}

                  {activeDoc.mode === 'every' && (
                    <div className="space-y-2 text-xs text-slate-600">
                      <p>
                        Creates <strong>{activeDoc.pageCount}</strong> separate PDF files:
                      </p>
                      <label className="inline-flex items-center gap-2 font-medium text-slate-700">
                        <input
                          type="checkbox"
                          checked={activeDoc.everyPageUsePrefix}
                          onChange={(e) =>
                            updateDoc(activeDoc.id, (d) => ({
                              ...d,
                              everyPageUsePrefix: e.target.checked,
                            }))
                          }
                          className="h-3.5 w-3.5 rounded accent-orange-600"
                        />
                        Include filename prefix
                      </label>
                      <p className="rounded-lg bg-slate-50 px-2.5 py-1.5 font-mono text-[11px] text-slate-600">
                        {activeDoc.everyPageUsePrefix
                          ? `${activeDoc.outputBaseName || 'doc'}_page_1.pdf, _page_2.pdf…`
                          : 'page_1.pdf, page_2.pdf, page_3.pdf…'}
                      </p>
                    </div>
                  )}

                  {activeDoc.mode === 'equal' && (
                    <div className="space-y-2.5">
                      <span className="block text-xs font-bold text-slate-800">
                        Number of Parts
                      </span>
                      <div className="grid grid-cols-4 gap-1.5">
                        {[2, 3, 4, 5].map((n) => (
                          <button
                            key={n}
                            type="button"
                            disabled={n > activeDoc.pageCount}
                            onClick={() =>
                              updateDoc(activeDoc.id, (d) => ({ ...d, equalParts: n }))
                            }
                            className={`rounded-lg border py-1.5 text-xs font-bold transition disabled:opacity-40 ${
                              activeDoc.equalParts === n
                                ? 'border-orange-500 bg-orange-50 text-orange-800'
                                : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                            }`}
                          >
                            {n}
                          </button>
                        ))}
                      </div>
                      <label className="flex items-center justify-between gap-2 text-xs text-slate-600">
                        <span>Custom parts:</span>
                        <input
                          type="number"
                          min={2}
                          max={Math.max(2, activeDoc.pageCount)}
                          value={activeDoc.equalParts}
                          onChange={(e) =>
                            updateDoc(activeDoc.id, (d) => ({
                              ...d,
                              equalParts: Math.max(
                                2,
                                Math.min(d.pageCount, Number(e.target.value) || 2)
                              ),
                            }))
                          }
                          className="w-20 rounded-lg border border-slate-300 px-2 py-1 text-center text-xs outline-none"
                        />
                      </label>
                    </div>
                  )}

                  {activeDoc.mode === 'extract' && (
                    <label className="block space-y-1.5">
                      <span className="text-xs font-bold text-slate-800">
                        Selected Pages Expression
                      </span>
                      <input
                        type="text"
                        value={activeDoc.extractRangeInput}
                        onChange={(e) => {
                          const val = e.target.value;
                          const parsed = parseSingleRangeExpression(val, activeDoc.pageCount);
                          updateDoc(activeDoc.id, (d) => ({
                            ...d,
                            extractRangeInput: val,
                            selectedPages: parsed.error ? d.selectedPages : parsed.indices.map((i) => i + 1),
                          }));
                        }}
                        placeholder="e.g. 1, 3, 5-8"
                        className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs outline-none focus:border-orange-500"
                      />
                    </label>
                  )}

                  {/* Output base filename */}
                  <label className="block space-y-1 border-t border-slate-100 pt-2.5">
                    <span className="text-xs font-semibold text-slate-700">
                      Output Base Filename
                    </span>
                    <input
                      type="text"
                      value={activeDoc.outputBaseName}
                      onChange={(e) =>
                        updateDoc(activeDoc.id, (d) => ({ ...d, outputBaseName: e.target.value }))
                      }
                      className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs outline-none focus:border-orange-500"
                    />
                  </label>
                </div>

                {/* Live output plan preview */}
                {activePlan && activePlan.errors.length > 0 && (
                  <div className="flex items-start gap-1.5 rounded-xl border border-rose-200 bg-rose-50 p-2.5 text-[11px] text-rose-800">
                    <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    <span>{activePlan.errors[0]}</span>
                  </div>
                )}

                {activePlan && activePlan.specs.length > 0 && activePlan.errors.length === 0 && (
                  <div className="rounded-xl border border-slate-200 bg-slate-50 p-2.5">
                    <p className="mb-1.5 text-[10px] font-bold tracking-wider text-slate-500 uppercase">
                      Will Create {activePlan.specs.length} PDF
                      {activePlan.specs.length > 1 ? 's' : ''}
                    </p>
                    <ul className="max-h-28 space-y-1 overflow-y-auto text-[11px] text-slate-600">
                      {activePlan.specs.slice(0, 12).map((s) => (
                        <li key={s.id} className="flex justify-between gap-2">
                          <span className="truncate font-mono">{s.filename}</span>
                          <span className="shrink-0 text-slate-400">{s.pageLabel}</span>
                        </li>
                      ))}
                      {activePlan.specs.length > 12 && (
                        <li className="text-slate-400">
                          + {activePlan.specs.length - 12} more files…
                        </li>
                      )}
                    </ul>
                  </div>
                )}

                {/* Progress indicator */}
                {activeDoc.status === 'processing' && (
                  <div className="space-y-1">
                    <div className="flex justify-between text-[11px] font-semibold text-orange-700">
                      <span className="truncate">{activeDoc.progressLabel}</span>
                      <span>{activeDoc.progressPct}%</span>
                    </div>
                    <div className="h-2 overflow-hidden rounded-full bg-orange-100">
                      <div
                        className="h-full bg-orange-600 transition-all"
                        style={{ width: `${activeDoc.progressPct}%` }}
                      />
                    </div>
                  </div>
                )}

                {/* Primary CTA */}
                <div className="space-y-2">
                  <button
                    type="button"
                    disabled={isSplitting || !activePlan || activePlan.errors.length > 0 || activePlan.specs.length === 0}
                    onClick={() => void handleSplit(false)}
                    className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-orange-600 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-orange-700 disabled:opacity-50"
                  >
                    {isSplitting ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Scissors className="h-4 w-4" />
                    )}
                    {isSplitting ? 'Splitting PDF…' : 'Split PDF'}
                  </button>
                  {docs.length > 1 && (
                    <button
                      type="button"
                      disabled={isSplitting}
                      onClick={() => void handleSplit(true)}
                      className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl border border-orange-300 bg-orange-50 py-2 text-xs font-semibold text-orange-800 hover:bg-orange-100 disabled:opacity-50"
                    >
                      Split All {docs.length} PDFs
                    </button>
                  )}
                </div>
              </div>
            </aside>
          </div>

          {/* Results Section */}
          {groupedResults.length > 0 && (
            <section className="space-y-4 rounded-2xl border border-emerald-200 bg-white p-5 shadow-sm">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <CheckCircle2 className="h-5 w-5 text-emerald-600" />
                  <div>
                    <h2 className="text-sm font-bold text-slate-900">
                      Split Complete — {results.length} PDF{results.length > 1 ? 's' : ''} Ready
                    </h2>
                    <p className="text-xs text-slate-500">
                      Text, fonts, images, dimensions &amp; orientation preserved losslessly.
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {results.length > 1 && (
                    <button
                      type="button"
                      disabled={isZipping}
                      onClick={() => void handleDownloadAllZip(results, 'pixweave-split-pdfs')}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-60"
                    >
                      {isZipping ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Archive className="h-3.5 w-3.5" />}
                      Download All (ZIP)
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={handleClearAll}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    Start New
                  </button>
                </div>
              </div>

              {groupedResults.map(([sourceId, group]) => (
                <div key={sourceId} className="space-y-2 border-t border-slate-100 pt-3">
                  {groupedResults.length > 1 && (
                    <div className="flex items-center justify-between">
                      <p className="text-xs font-bold text-slate-700">{group.sourceName}</p>
                      <button
                        type="button"
                        onClick={() =>
                          void handleDownloadAllZip(
                            group.files,
                            `${stripExtension(group.sourceName)}-split`
                          )
                        }
                        className="text-[11px] font-semibold text-emerald-700 hover:underline"
                      >
                        ZIP ({group.files.length})
                      </button>
                    </div>
                  )}
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                    {group.files.map((file) => (
                      <div
                        key={file.id}
                        className="flex items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 p-3"
                      >
                        <div className="min-w-0">
                          <p className="truncate text-xs font-bold text-slate-900">
                            {file.filename}
                          </p>
                          <p className="text-[11px] text-slate-500">
                            {file.pageLabel} • {formatBytes(file.size)}
                          </p>
                        </div>
                        <div className="flex shrink-0 items-center gap-1">
                          <button
                            type="button"
                            onClick={() =>
                              setPreviewPdf({
                                blob: file.blob,
                                filename: file.filename,
                                title: `${file.filename} (${file.pageLabel})`,
                              })
                            }
                            className="rounded-lg border border-slate-200 bg-white p-1.5 text-slate-600 hover:bg-slate-100"
                            title="Preview PDF"
                          >
                            <Eye className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => triggerBlobDownload(file.blob, file.filename)}
                            className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-indigo-700"
                          >
                            <Download className="h-3.5 w-3.5" />
                            PDF
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </section>
          )}
        </div>
      )}

      {/* Sticky mobile bottom CTA */}
      {activeDoc && (
        <div className="fixed inset-x-0 bottom-0 z-30 border-t border-slate-200 bg-white/95 px-4 pt-2.5 pb-[calc(0.65rem+env(safe-area-inset-bottom))] shadow-[0_-4px_20px_rgba(15,23,42,0.08)] backdrop-blur-sm lg:hidden">
          <div className="mx-auto flex max-w-lg items-center justify-between gap-3">
            <span className="truncate text-xs font-semibold text-slate-600">
              {activePlan && activePlan.errors.length === 0
                ? `${activePlan.specs.length} output PDF${activePlan.specs.length > 1 ? 's' : ''}`
                : activeDoc.name}
            </span>
            <button
              type="button"
              disabled={isSplitting || !activePlan || activePlan.errors.length > 0 || activePlan.specs.length === 0}
              onClick={() => void handleSplit(false)}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-orange-600 px-5 py-2 text-xs font-semibold text-white hover:bg-orange-700 disabled:opacity-50"
            >
              {isSplitting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Scissors className="h-3.5 w-3.5" />}
              Split PDF
            </button>
          </div>
        </div>
      )}

      {previewPdf && (
        <PdfPreviewModal
          blob={previewPdf.blob}
          filename={previewPdf.filename}
          title={previewPdf.title}
          onClose={() => setPreviewPdf(null)}
          onDownload={() => {
            triggerBlobDownload(previewPdf.blob, previewPdf.filename);
            onNotify('success', 'PDF downloaded', `${previewPdf.filename} • ${formatBytes(previewPdf.blob.size)}`);
          }}
        />
      )}
    </div>
  );
}
