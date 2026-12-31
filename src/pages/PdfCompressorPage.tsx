import { useCallback, useEffect, useRef, useState } from 'react';
import {
  FileDown,
  Upload,
  Trash2,
  Download,
  Loader2,
  CheckCircle2,
  AlertCircle,
  AlertTriangle,
  Sliders,
  Sparkles,
  Eye,
  Archive,
  RefreshCw,
  ShieldCheck,
  ChevronLeft,
  ChevronRight,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { FileSizeUnit } from '../types/image';
import {
  CompressionPreset,
  CustomDpiOption,
  DEFAULT_COMPRESSION_SETTINGS,
  PdfBatchItem,
  PdfCompressionSettings,
  compressPdfDocument,
  createCompressedPdfsZip,
  inspectPdfForCompression,
  renderPdfPageComparison,
} from '../utils/pdfCompressorUtils';
import { formatBytes, triggerBlobDownload } from '../utils/format';
import { Dropzone } from '../components/Dropzone';

interface PdfCompressorPageProps {
  onNotify: (type: 'success' | 'error' | 'info' | 'warning', title: string, description?: string) => void;
}

const MODE_CARDS: {
  id: CompressionPreset;
  title: string;
  subtitle: string;
  badge?: string;
}[] = [
  {
    id: 'recommended',
    title: 'Recommended Compression',
    subtitle: 'Balanced file-size reduction with 100% sharp vector text and readable images.',
    badge: 'Balanced',
  },
  {
    id: 'high',
    title: 'High Compression',
    subtitle: 'Stronger embedded image compression while keeping selectable text crisp.',
  },
  {
    id: 'extreme',
    title: 'Extreme Compression',
    subtitle: 'Aggressive image downsampling & metadata cleanup; keeps text sharp.',
  },
  {
    id: 'custom',
    title: 'Custom Compression',
    subtitle: 'Set exact KB/MB target size, image quality, DPI, grayscale & cleanup options.',
  },
];

const DPI_OPTIONS: { value: CustomDpiOption; label: string }[] = [
  { value: 'original', label: 'Original DPI (No downsample)' },
  { value: 300, label: '300 DPI (Print sharp)' },
  { value: 200, label: '200 DPI (High clarity)' },
  { value: 150, label: '150 DPI (Recommended)' },
  { value: 120, label: '120 DPI (Compact)' },
  { value: 96, label: '96 DPI (Web compact)' },
  { value: 72, label: '72 DPI (Minimum size)' },
];

export function PdfCompressorPage({ onNotify }: PdfCompressorPageProps) {
  const [items, setItems] = useState<PdfBatchItem[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [applyToAll, setApplyToAll] = useState(true);
  const [sharedSettings, setSharedSettings] = useState<PdfCompressionSettings>({
    ...DEFAULT_COMPRESSION_SETTINGS,
  });

  const [isLoadingFiles, setIsLoadingFiles] = useState(false);
  const [isCompressingAll, setIsCompressingAll] = useState(false);
  const [isZipping, setIsZipping] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Before / After visual comparison modal
  const [compareItemId, setCompareItemId] = useState<string | null>(null);
  const [comparePage, setComparePage] = useState(1);
  const [compareBeforeUrl, setCompareBeforeUrl] = useState<string | null>(null);
  const [compareAfterUrl, setCompareAfterUrl] = useState<string | null>(null);
  const [compareZoom, setCompareZoom] = useState(1);
  const [isRenderingCompare, setIsRenderingCompare] = useState(false);

  const replaceInputRef = useRef<HTMLInputElement | null>(null);
  const addMoreInputRef = useRef<HTMLInputElement | null>(null);
  const replaceTargetIdRef = useRef<string | null>(null);
  const resultsSectionRef = useRef<HTMLDivElement | null>(null);
  const itemsRef = useRef<PdfBatchItem[]>([]);
  itemsRef.current = items;

  useEffect(() => {
    return () => {
      for (const item of itemsRef.current) {
        for (const u of item.thumbnailUrls) URL.revokeObjectURL(u);
      }
    };
  }, []);

  const selectedItem = items.find((it) => it.id === selectedId) ?? items[0] ?? null;
  const activeSettings =
    applyToAll || !selectedItem ? sharedSettings : selectedItem.settings;

  const updateActiveSettings = (
    updater: (prev: PdfCompressionSettings) => PdfCompressionSettings
  ) => {
    if (applyToAll || !selectedItem) {
      setSharedSettings((prev) => {
        const next = updater(prev);
        setItems((list) =>
          list.map((it) => ({
            ...it,
            settings: { ...next },
            status: it.status === 'compressing' ? 'compressing' : 'idle',
            result: null,
          }))
        );
        return next;
      });
    } else {
      setItems((list) =>
        list.map((it) =>
          it.id === selectedItem.id
            ? {
                ...it,
                settings: updater(it.settings),
                status: 'idle',
                result: null,
              }
            : it
        )
      );
    }
  };

  const handleFilesSelected = useCallback(
    async (files: File[]) => {
      if (files.length === 0) return;
      setIsLoadingFiles(true);
      setError(null);

      const added: PdfBatchItem[] = [];
      const failures: string[] = [];

      for (const file of files) {
        try {
          const item = await inspectPdfForCompression(file, sharedSettings);
          added.push(item);
        } catch (err) {
          failures.push(err instanceof Error ? err.message : `Failed to load ${file.name}`);
        }
      }

      if (added.length > 0) {
        setItems((prev) => [...prev, ...added]);
        setSelectedId((prev) => prev ?? added[0].id);
        onNotify(
          'success',
          `${added.length} ${added.length === 1 ? 'PDF' : 'PDFs'} added`,
          added.length === 1 ? `${added[0].name} (${added[0].pageCount} pages)` : undefined
        );
      }

      if (failures.length > 0) {
        const msg = failures[0];
        setError(failures.join(' '));
        onNotify('error', 'Some PDFs could not be loaded', msg);
      }

      setIsLoadingFiles(false);
    },
    [onNotify, sharedSettings]
  );

  const handleReplaceFile = async (file: File) => {
    const targetId = replaceTargetIdRef.current;
    replaceTargetIdRef.current = null;
    if (!targetId) return;

    setIsLoadingFiles(true);
    setError(null);
    try {
      const prevItem = items.find((i) => i.id === targetId);
      const nextItem = await inspectPdfForCompression(
        file,
        applyToAll || !prevItem ? sharedSettings : prevItem.settings
      );
      if (prevItem) {
        for (const u of prevItem.thumbnailUrls) URL.revokeObjectURL(u);
      }
      setItems((list) => list.map((it) => (it.id === targetId ? nextItem : it)));
      setSelectedId(nextItem.id);
      onNotify('success', 'PDF replaced', `${nextItem.name} (${nextItem.pageCount} pages)`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to replace PDF.';
      setError(msg);
      onNotify('error', 'Replace failed', msg);
    } finally {
      setIsLoadingFiles(false);
    }
  };

  const handleRemoveItem = (id: string) => {
    const target = items.find((i) => i.id === id);
    if (target) {
      for (const u of target.thumbnailUrls) URL.revokeObjectURL(u);
    }
    const remaining = items.filter((i) => i.id !== id);
    setItems(remaining);
    if (selectedId === id) {
      setSelectedId(remaining[0]?.id ?? null);
    }
    if (compareItemId === id) {
      setCompareItemId(null);
    }
  };

  const handleClearAll = () => {
    for (const item of items) {
      for (const u of item.thumbnailUrls) URL.revokeObjectURL(u);
    }
    setItems([]);
    setSelectedId(null);
    setCompareItemId(null);
    setError(null);
  };

  const compressOneItem = async (itemId: string) => {
    const currentItem = itemsRef.current.find((i) => i.id === itemId);
    if (!currentItem) return;

    if (
      currentItem.settings.mode === 'custom' &&
      currentItem.settings.targetFileSize !== null &&
      currentItem.settings.targetFileSize <= 0
    ) {
      onNotify('warning', 'Enter a valid target file size', 'Target size must be greater than 0.');
      return;
    }

    setItems((list) =>
      list.map((i) =>
        i.id === itemId
          ? {
              ...i,
              status: 'compressing',
              error: null,
              progressCurrent: 0,
              progressTotal: i.pageCount,
              progressLabel: 'Starting optimization...',
            }
          : i
      )
    );

    try {
      const itemWithSettings = {
        ...currentItem,
        settings: applyToAll ? { ...sharedSettings } : currentItem.settings,
      };
      const result = await compressPdfDocument(itemWithSettings, (cur, tot, label) => {
        setItems((list) =>
          list.map((i) =>
            i.id === itemId
              ? { ...i, progressCurrent: cur, progressTotal: tot, progressLabel: label }
              : i
          )
        );
      });

      setItems((list) =>
        list.map((i) =>
          i.id === itemId
            ? {
                ...i,
                status: 'done',
                result,
                progressCurrent: i.pageCount,
                progressTotal: i.pageCount,
                progressLabel: 'Done',
              }
            : i
        )
      );

      if (result.targetStatus === 'not-reached') {
        onNotify(
          'warning',
          'Target below sharp-text limit',
          `Best sharp result: ${formatBytes(result.compressedSize)} (${result.reductionPercent}% smaller).`
        );
      } else {
        onNotify(
          'success',
          'PDF compressed',
          `${formatBytes(result.originalSize)} → ${formatBytes(result.compressedSize)} (${result.reductionPercent}% smaller)`
        );
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Compression failed.';
      setItems((list) =>
        list.map((i) => (i.id === itemId ? { ...i, status: 'error', error: msg } : i))
      );
      onNotify('error', 'Compression failed', msg);
    }
  };

  const handleCompressAll = async () => {
    if (items.length === 0) return;
    setIsCompressingAll(true);
    setError(null);

    try {
      for (const item of itemsRef.current) {
        await compressOneItem(item.id);
      }
      if (window.innerWidth < 1024) {
        setTimeout(() => {
          resultsSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }, 120);
      }
    } finally {
      setIsCompressingAll(false);
    }
  };

  const handleDownloadAllZip = async () => {
    const doneItems = items.filter((i) => i.result);
    if (doneItems.length === 0) return;
    setIsZipping(true);
    try {
      const zipBlob = await createCompressedPdfsZip(doneItems);
      triggerBlobDownload(zipBlob, 'pixweave-compressed-pdfs.zip');
      onNotify('success', 'ZIP downloaded', `${doneItems.length} compressed PDFs packaged.`);
    } catch (err) {
      onNotify('error', 'ZIP failed', err instanceof Error ? err.message : 'Could not build ZIP.');
    } finally {
      setIsZipping(false);
    }
  };

  // Load side-by-side high-DPI comparison renders whenever compare modal opens or page changes
  const compareItem = items.find((i) => i.id === compareItemId) ?? null;
  const compareBeforeBytes = compareItem?.bytes ?? null;
  const compareAfterBytes = compareItem?.result?.bytes ?? null;

  useEffect(() => {
    if (!compareItemId) return;
    setCompareZoom(1);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setCompareItemId(null);
    };
    window.addEventListener('keydown', onKey);
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = '';
    };
  }, [compareItemId]);

  useEffect(() => {
    if (!compareBeforeBytes || !compareAfterBytes) {
      setCompareBeforeUrl(null);
      setCompareAfterUrl(null);
      return;
    }

    let cancelled = false;
    const createdUrls: string[] = [];
    setIsRenderingCompare(true);

    // Render at crisp 3x scale (~216 DPI on A4 = 1786×2526 px; 4x more pixels than old 1.5x)
    const renderScale = Math.min(3.5, Math.max(3.0, (window.devicePixelRatio || 1) * 1.5));

    Promise.all([
      renderPdfPageComparison(compareBeforeBytes, comparePage, renderScale),
      renderPdfPageComparison(compareAfterBytes, comparePage, renderScale),
    ])
      .then(([beforeUrl, afterUrl]) => {
        createdUrls.push(beforeUrl, afterUrl);
        if (cancelled) {
          createdUrls.forEach((u) => URL.revokeObjectURL(u));
          return;
        }
        setCompareBeforeUrl(beforeUrl);
        setCompareAfterUrl(afterUrl);
      })
      .catch(() => {
        if (!cancelled) {
          onNotify('error', 'Preview failed', 'Unable to render comparison preview.');
        }
      })
      .finally(() => {
        if (!cancelled) setIsRenderingCompare(false);
      });

    return () => {
      cancelled = true;
      createdUrls.forEach((u) => URL.revokeObjectURL(u));
    };
  }, [compareBeforeBytes, compareAfterBytes, comparePage, onNotify]);

  const completedItems = items.filter((i) => i.result);
  const totalOriginalBytes = completedItems.reduce((acc, i) => acc + i.size, 0);
  const totalCompressedBytes = completedItems.reduce(
    (acc, i) => acc + (i.result?.compressedSize ?? i.size),
    0
  );
  const totalSavedBytes = Math.max(0, totalOriginalBytes - totalCompressedBytes);
  const totalReductionPct =
    totalOriginalBytes > 0 ? ((totalSavedBytes / totalOriginalBytes) * 100).toFixed(1) : '0.0';

  return (
    <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6 sm:py-10 lg:px-8">
      <input
        ref={replaceInputRef}
        type="file"
        accept=".pdf,application/pdf"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) handleReplaceFile(f);
          e.target.value = '';
        }}
      />
      <input
        ref={addMoreInputRef}
        type="file"
        accept=".pdf,application/pdf"
        multiple
        className="hidden"
        onChange={(e) => {
          const files = e.target.files ? Array.from(e.target.files) : [];
          if (files.length > 0) handleFilesSelected(files);
          e.target.value = '';
        }}
      />

      {/* Page Header */}
      <div className="mb-8 flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl">
            PDF Compressor
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Reduce PDF file size cleanly while keeping text razor-sharp, selectable, and editable.
          </p>
        </div>

        {items.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => addMoreInputRef.current?.click()}
              disabled={isCompressingAll || isLoadingFiles}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"
            >
              <Upload className="h-4 w-4" />
              Add More PDFs
            </button>
            <button
              type="button"
              onClick={handleClearAll}
              disabled={isCompressingAll}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm font-semibold text-slate-700 transition hover:border-rose-300 hover:bg-rose-50 hover:text-rose-700 disabled:opacity-50"
            >
              <Trash2 className="h-4 w-4" />
              Clear All
            </button>
          </div>
        )}
      </div>

      {error && (
        <div className="mb-6 flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 p-4 text-xs text-rose-800">
          <AlertCircle className="mt-0.5 h-4.5 w-4.5 shrink-0 text-rose-600" />
          <p className="font-medium">{error}</p>
        </div>
      )}

      {items.length === 0 ? (
        <div className="mx-auto max-w-3xl space-y-6">
          <Dropzone
            accept=".pdf,application/pdf"
            multiple={true}
            onFilesSelected={handleFilesSelected}
            disabled={isLoadingFiles}
            title={
              isLoadingFiles
                ? 'Analyzing PDF...'
                : 'Drop one or multiple PDF files here, or click to upload'
            }
            subtitle="Preserves sharp selectable text, fonts, and vectors — 100% local in your browser"
          />

          <div className="grid grid-cols-1 gap-4 rounded-2xl border border-slate-200 bg-white p-5 sm:grid-cols-3">
            <div className="flex items-start gap-3">
              <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600" />
              <div>
                <p className="text-xs font-bold text-slate-900">Sharp Text Protection</p>
                <p className="mt-0.5 text-[11px] text-slate-600">
                  Compresses embedded images &amp; streams without converting selectable text into
                  blurry images.
                </p>
              </div>
            </div>
            <div className="flex items-start gap-3">
              <FileDown className="mt-0.5 h-5 w-5 shrink-0 text-indigo-600" />
              <div>
                <p className="text-xs font-bold text-slate-900">4 Smart Modes + Target KB/MB</p>
                <p className="mt-0.5 text-[11px] text-slate-600">
                  Use Recommended, High, Extreme, or Custom KB/MB target size and DPI controls.
                </p>
              </div>
            </div>
            <div className="flex items-start gap-3">
              <Archive className="mt-0.5 h-5 w-5 shrink-0 text-violet-600" />
              <div>
                <p className="text-xs font-bold text-slate-900">Batch &amp; Visual Compare</p>
                <p className="mt-0.5 text-[11px] text-slate-600">
                  Compress multiple PDFs, compare Before &amp; After pages, and download all as ZIP.
                </p>
              </div>
            </div>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Left Column: File List, Thumbnails & Results */}
          <div ref={resultsSectionRef} className="space-y-4 lg:col-span-7">
            {/* Batch summary bar if 2+ files compressed */}
            {completedItems.length >= 2 && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-emerald-200 bg-emerald-50 p-4">
                <div>
                  <p className="text-sm font-bold text-emerald-900">
                    Batch Complete: {completedItems.length} of {items.length} PDFs Compressed
                  </p>
                  <p className="mt-0.5 text-xs text-emerald-800">
                    Total: {formatBytes(totalOriginalBytes)} &rarr;{' '}
                    <strong>{formatBytes(totalCompressedBytes)}</strong> &bull; Saved{' '}
                    <strong>{formatBytes(totalSavedBytes)}</strong> ({totalReductionPct}% reduction)
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleDownloadAllZip}
                  disabled={isZipping}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-emerald-700 disabled:opacity-60"
                >
                  {isZipping ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Archive className="h-4 w-4" />
                  )}
                  Download All as ZIP
                </button>
              </div>
            )}

            {/* Uploaded PDF cards */}
            {items.map((item) => {
              const isSelected = selectedItem?.id === item.id;
              const pct = item.result ? item.result.reductionPercent : 0;

              return (
                <div
                  key={item.id}
                  onClick={() => setSelectedId(item.id)}
                  className={`cursor-pointer rounded-2xl border bg-white p-5 transition ${
                    isSelected
                      ? 'border-indigo-400 ring-2 ring-indigo-500/15'
                      : 'border-slate-200 hover:border-slate-300'
                  }`}
                >
                  <div className="flex flex-col gap-4 sm:flex-row">
                    {/* Thumbnails strip */}
                    <div className="flex shrink-0 gap-1.5">
                      {item.thumbnailUrls.length > 0 ? (
                        item.thumbnailUrls.slice(0, 2).map((thumb, idx) => (
                          <div
                            key={thumb}
                            className="relative h-28 w-20 overflow-hidden rounded-lg border border-slate-200 bg-slate-100"
                          >
                            <img
                              src={thumb}
                              alt={`${item.name} page ${idx + 1}`}
                              className="h-full w-full object-contain"
                            />
                            <span className="absolute right-1 bottom-1 rounded bg-slate-900/75 px-1 py-0.2 text-[9px] font-semibold text-white">
                              p{idx + 1}
                            </span>
                          </div>
                        ))
                      ) : (
                        <div className="flex h-28 w-20 items-center justify-center rounded-lg border border-slate-200 bg-slate-100">
                          <FileDown className="h-7 w-7 text-slate-400" />
                        </div>
                      )}
                    </div>

                    {/* Metadata & Actions */}
                    <div className="min-w-0 flex-1">
                      <div className="flex items-start justify-between gap-2">
                        <p className="truncate text-sm font-bold text-slate-900" title={item.name}>
                          {item.name}
                        </p>
                        <div
                          className="flex shrink-0 items-center gap-1"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <button
                            type="button"
                            onClick={() => {
                              replaceTargetIdRef.current = item.id;
                              replaceInputRef.current?.click();
                            }}
                            disabled={item.status === 'compressing'}
                            title="Replace PDF"
                            className="rounded-lg p-1.5 text-slate-500 transition hover:bg-slate-100 hover:text-slate-800 disabled:opacity-40"
                          >
                            <RefreshCw className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleRemoveItem(item.id)}
                            disabled={item.status === 'compressing'}
                            title="Remove PDF"
                            className="rounded-lg p-1.5 text-slate-500 transition hover:bg-rose-50 hover:text-rose-600 disabled:opacity-40"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>

                      <div className="mt-2 flex flex-wrap gap-1.5 text-[11px]">
                        <span className="rounded-md bg-slate-100 px-2 py-0.5 font-semibold text-slate-800">
                          {formatBytes(item.size)}
                        </span>
                        <span className="rounded-md bg-slate-100 px-2 py-0.5 font-semibold text-slate-800">
                          {item.pageCount} {item.pageCount === 1 ? 'Page' : 'Pages'}
                        </span>
                        <span
                          className={`rounded-md px-2 py-0.5 font-semibold ${
                            item.contentProfile === 'scanned'
                              ? 'bg-amber-50 text-amber-700'
                              : 'bg-emerald-50 text-emerald-700'
                          }`}
                        >
                          {item.contentProfile === 'text'
                            ? 'Text-Based (Sharp Protected)'
                            : item.contentProfile === 'mixed'
                            ? `Mixed (${item.embeddedImageCount} images)`
                            : 'Scanned / Image PDF'}
                        </span>
                        {!applyToAll && (
                          <span className="rounded-md bg-indigo-50 px-2 py-0.5 font-semibold text-indigo-700 capitalize">
                            Mode: {item.settings.mode}
                          </span>
                        )}
                      </div>

                      {/* Actual PDF Content Analysis (measured before compression) */}
                      <div className="mt-2.5 rounded-lg border border-slate-100 bg-slate-50 px-3 py-2 text-[11px] leading-relaxed text-slate-600">
                        <div className="flex flex-wrap gap-x-3 gap-y-0.5 font-medium text-slate-700">
                          <span>
                            Images: <strong>{item.analysis.embeddedImageCount}</strong> (
                            {formatBytes(item.analysis.imageBytes)})
                          </span>
                          <span>
                            Fonts: <strong>{formatBytes(item.analysis.fontBytes)}</strong>
                          </span>
                          <span>
                            Text/Vectors: <strong>{formatBytes(item.analysis.contentBytes)}</strong>
                          </span>
                          <span>
                            Other/Meta:{' '}
                            <strong>{formatBytes(item.analysis.metadataOverheadBytes)}</strong>
                          </span>
                        </div>
                        <p className="mt-0.5 text-[10px] text-slate-500">
                          {item.analysis.summaryNote}
                        </p>
                      </div>

                      {/* Compressing Progress */}
                      {item.status === 'compressing' && (
                        <div className="mt-3 rounded-xl border border-indigo-100 bg-indigo-50/70 p-2.5">
                          <div className="flex justify-between text-[11px] font-semibold text-indigo-800">
                            <span className="flex items-center gap-1.5">
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              {item.progressLabel}
                            </span>
                            <span>
                              {Math.round(
                                (item.progressCurrent / Math.max(1, item.progressTotal)) * 100
                              )}
                              %
                            </span>
                          </div>
                          <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-indigo-100">
                            <div
                              className="h-full rounded-full bg-indigo-600 transition-all"
                              style={{
                                width: `${Math.round(
                                  (item.progressCurrent / Math.max(1, item.progressTotal)) * 100
                                )}%`,
                              }}
                            />
                          </div>
                        </div>
                      )}

                      {/* Error notice */}
                      {item.status === 'error' && item.error && (
                        <p className="mt-2.5 rounded-lg bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700">
                          {item.error}
                        </p>
                      )}

                      {/* Compression Result Stats */}
                      {item.status === 'done' && item.result && (
                        <div
                          className="mt-3 space-y-2.5 rounded-xl border border-emerald-200 bg-emerald-50/80 p-3.5"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <div className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
                            <div>
                              <span className="block text-[10px] font-medium text-slate-500">
                                Original
                              </span>
                              <span className="font-bold text-slate-800">
                                {formatBytes(item.result.originalSize)}
                              </span>
                            </div>
                            <div>
                              <span className="block text-[10px] font-medium text-slate-500">
                                Compressed
                              </span>
                              <span className="font-bold text-emerald-700">
                                {formatBytes(item.result.compressedSize)}
                              </span>
                            </div>
                            <div>
                              <span className="block text-[10px] font-medium text-slate-500">
                                Saved / Reduction
                              </span>
                              <span className="font-bold text-emerald-700">
                                {formatBytes(item.result.savedBytes)} ({pct}%)
                              </span>
                            </div>
                            <div>
                              <span className="block text-[10px] font-medium text-slate-500">
                                Pages
                              </span>
                              <span className="font-bold text-slate-800">
                                {item.result.originalPageCount} &rarr; {item.result.finalPageCount}
                              </span>
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                            <span className="inline-flex items-center gap-1 rounded-full bg-white px-2.5 py-0.5 font-semibold text-emerald-800 ring-1 ring-emerald-200">
                              <CheckCircle2 className="h-3 w-3 text-emerald-600" />
                              {item.result.strategyLabel}
                            </span>
                            {item.result.targetStatus === 'not-reached' && (
                              <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2.5 py-0.5 font-semibold text-amber-800">
                                <AlertTriangle className="h-3 w-3" />
                                Target not safely reachable
                              </span>
                            )}
                          </div>

                          {item.result.note && (
                            <p
                              className={`text-[11px] font-medium ${
                                item.result.targetStatus === 'not-reached'
                                  ? 'text-amber-800'
                                  : 'text-emerald-800'
                              }`}
                            >
                              {item.result.note}
                            </p>
                          )}

                          <div className="flex flex-wrap gap-2 pt-1">
                            <button
                              type="button"
                              onClick={() => triggerBlobDownload(item.result!.blob, item.result!.filename)}
                              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-1.5 text-xs font-semibold text-white transition hover:bg-emerald-700"
                            >
                              <Download className="h-3.5 w-3.5" />
                              Download PDF
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setCompareItemId(item.id);
                                setComparePage(1);
                              }}
                              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-50"
                            >
                              <Eye className="h-3.5 w-3.5" />
                              Compare Before &amp; After
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Right Column: Compression Controls */}
          <aside className="lg:col-span-5">
            <div className="sticky top-20 space-y-5 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
              <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                <span className="flex items-center gap-2 text-sm font-bold text-slate-900">
                  <Sliders className="h-4 w-4 text-emerald-600" />
                  Compression Settings
                </span>
                {items.length > 1 && (
                  <label className="flex cursor-pointer items-center gap-1.5 text-[11px] font-semibold text-slate-600">
                    <input
                      type="checkbox"
                      checked={applyToAll}
                      onChange={(e) => setApplyToAll(e.target.checked)}
                      className="rounded border-slate-300 text-emerald-600"
                    />
                    Apply to all ({items.length})
                  </label>
                )}
              </div>

              {!applyToAll && selectedItem && (
                <div className="rounded-lg bg-indigo-50 px-3 py-2 text-[11px] font-semibold text-indigo-800">
                  Editing settings for: <span className="underline">{selectedItem.name}</span>
                </div>
              )}

              {/* 4 Compression Mode Cards */}
              <div className="space-y-2">
                {MODE_CARDS.map((card) => {
                  const active = activeSettings.mode === card.id;
                  return (
                    <button
                      key={card.id}
                      type="button"
                      onClick={() =>
                        updateActiveSettings((prev) => ({
                          ...prev,
                          mode: card.id,
                          targetFileSize: card.id === 'custom' ? prev.targetFileSize : null,
                        }))
                      }
                      className={`w-full rounded-xl border p-3 text-left transition ${
                        active
                          ? 'border-emerald-500 bg-emerald-50/70 ring-1 ring-emerald-500/30'
                          : 'border-slate-200 bg-white hover:border-slate-300'
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <span
                          className={`text-xs font-bold ${
                            active ? 'text-emerald-900' : 'text-slate-900'
                          }`}
                        >
                          {card.title}
                        </span>
                        {card.badge && (
                          <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-800">
                            {card.badge}
                          </span>
                        )}
                      </div>
                      <p className="mt-1 text-[11px] leading-relaxed text-slate-600">
                        {card.subtitle}
                      </p>
                    </button>
                  );
                })}
              </div>

              {/* Warning banner for Extreme Compression */}
              {activeSettings.mode === 'extreme' && (
                <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-[11px] text-amber-800">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                  <p>
                    <strong>Note:</strong> Embedded photo quality may decrease at aggressive
                    settings, while selectable vector text stays sharp.
                  </p>
                </div>
              )}

              {/* Custom Compression Options */}
              {activeSettings.mode === 'custom' && (
                <div className="space-y-4 rounded-xl border border-slate-200 bg-slate-50/70 p-4">
                  {/* Optional Exact Target File Size */}
                  <div>
                    <label
                      htmlFor="pdf-target-size-input"
                      className="block text-xs font-semibold text-slate-800"
                    >
                      Target File Size (Optional)
                    </label>
                    <p className="mb-1.5 text-[10px] text-slate-500">
                      Leave empty to use quality &amp; DPI controls, or set a target size to aim for.
                    </p>
                    <div className="flex items-center gap-2">
                      <input
                        id="pdf-target-size-input"
                        type="number"
                        min={0}
                        step="any"
                        placeholder={activeSettings.sizeUnit === 'MB' ? 'e.g. 1' : 'e.g. 200'}
                        value={activeSettings.targetFileSize ?? ''}
                        onChange={(e) => {
                          const raw = e.target.value;
                          if (raw === '') {
                            updateActiveSettings((p) => ({ ...p, targetFileSize: null }));
                            return;
                          }
                          const num = Number(raw);
                          if (!Number.isNaN(num) && num >= 0) {
                            updateActiveSettings((p) => ({ ...p, targetFileSize: num }));
                          }
                        }}
                        className="min-w-0 flex-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-900 outline-none focus:border-emerald-500"
                      />
                      <div className="inline-flex rounded-lg border border-slate-300 bg-white p-0.5">
                        {(['KB', 'MB'] as FileSizeUnit[]).map((u) => (
                          <button
                            key={u}
                            type="button"
                            onClick={() =>
                              updateActiveSettings((p) => ({
                                ...p,
                                sizeUnit: u,
                                targetFileSize:
                                  p.targetFileSize === null
                                    ? null
                                    : u === 'MB' && p.sizeUnit === 'KB'
                                    ? Number((p.targetFileSize / 1024).toFixed(2))
                                    : u === 'KB' && p.sizeUnit === 'MB'
                                    ? Math.round(p.targetFileSize * 1024)
                                    : p.targetFileSize,
                              }))
                            }
                            className={`rounded-md px-2.5 py-1 text-xs font-bold ${
                              activeSettings.sizeUnit === u
                                ? 'bg-emerald-600 text-white'
                                : 'text-slate-600'
                            }`}
                          >
                            {u}
                          </button>
                        ))}
                      </div>
                    </div>
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {[
                        { label: '100 KB', v: 100, u: 'KB' as FileSizeUnit },
                        { label: '200 KB', v: 200, u: 'KB' as FileSizeUnit },
                        { label: '500 KB', v: 500, u: 'KB' as FileSizeUnit },
                        { label: '1 MB', v: 1, u: 'MB' as FileSizeUnit },
                        { label: '2 MB', v: 2, u: 'MB' as FileSizeUnit },
                      ].map((chip) => {
                        const isChipActive =
                          activeSettings.targetFileSize === chip.v &&
                          activeSettings.sizeUnit === chip.u;
                        return (
                          <button
                            key={chip.label}
                            type="button"
                            onClick={() =>
                              updateActiveSettings((p) => ({
                                ...p,
                                targetFileSize: isChipActive ? null : chip.v,
                                sizeUnit: chip.u,
                              }))
                            }
                            className={`rounded-md border px-2 py-0.5 text-[10px] font-semibold transition ${
                              isChipActive
                                ? 'border-emerald-500 bg-emerald-100 text-emerald-800'
                                : 'border-slate-200 bg-white text-slate-600 hover:border-emerald-300'
                            }`}
                          >
                            {chip.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Image / JPEG Quality Slider */}
                  <div className={activeSettings.targetFileSize ? 'opacity-65' : ''}>
                    <div className="mb-1 flex items-center justify-between text-xs">
                      <label htmlFor="comp-quality-slider" className="font-semibold text-slate-700">
                        JPEG / Image Quality
                      </label>
                      <span className="rounded bg-emerald-100 px-2 py-0.5 font-bold text-emerald-800">
                        {activeSettings.targetFileSize ? 'Auto (Target)' : `${activeSettings.imageQuality}%`}
                      </span>
                    </div>
                    <input
                      id="comp-quality-slider"
                      type="range"
                      min={10}
                      max={100}
                      disabled={Boolean(activeSettings.targetFileSize)}
                      value={activeSettings.imageQuality}
                      onChange={(e) =>
                        updateActiveSettings((p) => ({ ...p, imageQuality: Number(e.target.value) }))
                      }
                      className="w-full cursor-pointer accent-emerald-600 disabled:cursor-not-allowed"
                    />
                  </div>

                  {/* DPI Resolution */}
                  <div className={activeSettings.targetFileSize ? 'opacity-65' : ''}>
                    <label htmlFor="comp-dpi" className="mb-1 block text-xs font-semibold text-slate-700">
                      Image Resolution (DPI)
                      {activeSettings.targetFileSize ? (
                        <span className="ml-1.5 text-[10px] font-bold text-emerald-700">
                          (Auto for Target)
                        </span>
                      ) : null}
                    </label>
                    <select
                      id="comp-dpi"
                      disabled={Boolean(activeSettings.targetFileSize)}
                      value={activeSettings.dpi}
                      onChange={(e) => {
                        const raw = e.target.value;
                        const val = raw === 'original' ? 'original' : (Number(raw) as CustomDpiOption);
                        updateActiveSettings((p) => ({ ...p, dpi: val }));
                      }}
                      className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800 disabled:cursor-not-allowed"
                    >
                      {DPI_OPTIONS.map((opt) => (
                        <option key={String(opt.value)} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  {/* Toggle checkboxes */}
                  <div className="space-y-2 text-xs text-slate-700">
                    <label className="flex cursor-pointer items-center gap-2">
                      <input
                        type="checkbox"
                        checked={activeSettings.downsampleImages}
                        onChange={(e) =>
                          updateActiveSettings((p) => ({ ...p, downsampleImages: e.target.checked }))
                        }
                        className="rounded border-slate-300 text-emerald-600"
                      />
                      Downsample oversized embedded images
                    </label>
                    <label className="flex cursor-pointer items-center gap-2">
                      <input
                        type="checkbox"
                        checked={activeSettings.grayscale}
                        onChange={(e) =>
                          updateActiveSettings((p) => ({ ...p, grayscale: e.target.checked }))
                        }
                        className="rounded border-slate-300 text-emerald-600"
                      />
                      Convert embedded images to grayscale
                    </label>
                    <label className="flex cursor-pointer items-center gap-2">
                      <input
                        type="checkbox"
                        checked={activeSettings.removeMetadata}
                        onChange={(e) =>
                          updateActiveSettings((p) => ({ ...p, removeMetadata: e.target.checked }))
                        }
                        className="rounded border-slate-300 text-emerald-600"
                      />
                      Remove unnecessary metadata &amp; unused resources
                    </label>
                  </div>
                </div>
              )}

              {/* Action Buttons */}
              <div className="space-y-2.5 pt-1">
                <button
                  type="button"
                  onClick={handleCompressAll}
                  disabled={isCompressingAll || isLoadingFiles}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 px-5 py-3 text-sm font-semibold text-white shadow-md shadow-emerald-600/20 transition hover:bg-emerald-700 disabled:opacity-60"
                >
                  {isCompressingAll ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      Compressing PDFs...
                    </>
                  ) : (
                    <>
                      <Sparkles className="h-4 w-4" />
                      {items.length > 1 ? `Compress All (${items.length} PDFs)` : 'Compress PDF'}
                    </>
                  )}
                </button>

                {!applyToAll && selectedItem && items.length > 1 && (
                  <button
                    type="button"
                    onClick={() => compressOneItem(selectedItem.id)}
                    disabled={isCompressingAll || selectedItem.status === 'compressing'}
                    className="inline-flex w-full items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-60"
                  >
                    Compress Selected File Only
                  </button>
                )}

                {selectedItem?.status === 'done' && selectedItem.result && (
                  <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3.5 lg:hidden">
                    <p className="text-xs font-bold text-emerald-900">
                      Result Ready: {formatBytes(selectedItem.result.originalSize)} &rarr;{' '}
                      {formatBytes(selectedItem.result.compressedSize)} (
                      {selectedItem.result.reductionPercent}% smaller)
                    </p>
                    <div className="mt-2.5 flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          triggerBlobDownload(
                            selectedItem.result!.blob,
                            selectedItem.result!.filename
                          )
                        }
                        className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-2 text-xs font-semibold text-white"
                      >
                        <Download className="h-3.5 w-3.5" />
                        Download PDF
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setCompareItemId(selectedItem.id);
                          setComparePage(1);
                        }}
                        className="inline-flex items-center justify-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700"
                      >
                        <Eye className="h-3.5 w-3.5" />
                        Compare
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </aside>
        </div>
      )}

      {/* Before-and-After Visual Comparison Modal */}
      {compareItem && compareItem.result && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/75 p-2 backdrop-blur-xs sm:p-4"
          onClick={() => setCompareItemId(null)}
        >
          <div
            className="flex h-[94vh] w-full max-w-7xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-4 py-3 sm:px-5">
              <div>
                <h2 className="text-sm font-bold text-slate-900 sm:text-base">
                  Before &amp; After Preview &mdash; {compareItem.name}
                </h2>
                <p className="text-xs text-slate-500">
                  Original ({formatBytes(compareItem.result.originalSize)}) vs Compressed (
                  {formatBytes(compareItem.result.compressedSize)} &bull;{' '}
                  {compareItem.result.reductionPercent}% smaller)
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {/* Zoom controls so users can inspect dense text & diagrams up close */}
                <div className="inline-flex items-center gap-0.5 rounded-lg border border-slate-200 bg-slate-50 px-1.5 py-1 text-xs">
                  <button
                    type="button"
                    onClick={() => setCompareZoom((z) => Math.max(1, Number((z - 0.5).toFixed(1))))}
                    disabled={compareZoom <= 1}
                    className="rounded p-1 hover:bg-white disabled:opacity-40"
                    aria-label="Zoom out"
                    title="Zoom out"
                  >
                    <ZoomOut className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setCompareZoom(1)}
                    className="min-w-[44px] px-1 text-center font-mono font-semibold text-slate-700"
                    title="Reset zoom to 100%"
                  >
                    {Math.round(compareZoom * 100)}%
                  </button>
                  <button
                    type="button"
                    onClick={() => setCompareZoom((z) => Math.min(3, Number((z + 0.5).toFixed(1))))}
                    disabled={compareZoom >= 3}
                    className="rounded p-1 hover:bg-white disabled:opacity-40"
                    aria-label="Zoom in"
                    title="Zoom in"
                  >
                    <ZoomIn className="h-3.5 w-3.5" />
                  </button>
                </div>

                <div className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 text-xs">
                  <button
                    type="button"
                    onClick={() => setComparePage((p) => Math.max(1, p - 1))}
                    disabled={comparePage <= 1 || isRenderingCompare}
                    className="rounded p-1 hover:bg-white disabled:opacity-40"
                    aria-label="Previous page"
                  >
                    <ChevronLeft className="h-4 w-4" />
                  </button>
                  <span className="px-2 font-semibold text-slate-700">
                    Page {comparePage} / {compareItem.pageCount}
                  </span>
                  <button
                    type="button"
                    onClick={() => setComparePage((p) => Math.min(compareItem.pageCount, p + 1))}
                    disabled={comparePage >= compareItem.pageCount || isRenderingCompare}
                    className="rounded p-1 hover:bg-white disabled:opacity-40"
                    aria-label="Next page"
                  >
                    <ChevronRight className="h-4 w-4" />
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => setCompareItemId(null)}
                  className="rounded-lg p-1.5 text-slate-500 transition hover:bg-slate-100 hover:text-slate-900"
                  aria-label="Close comparison"
                  title="Close (Esc)"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-auto bg-slate-100 p-3 sm:p-5">
              {isRenderingCompare ? (
                <div className="flex h-72 flex-col items-center justify-center gap-2 text-slate-600">
                  <Loader2 className="h-6 w-6 animate-spin text-emerald-600" />
                  <p className="text-xs font-medium">Rendering HD preview of page {comparePage}...</p>
                </div>
              ) : (
                <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                  <div className="overflow-auto rounded-xl border border-slate-200 bg-white p-3">
                    <p className="mb-2 text-xs font-bold text-slate-700">
                      Original ({formatBytes(compareItem.result.originalSize)})
                    </p>
                    {compareBeforeUrl && (
                      <div className="overflow-auto rounded border border-slate-200 bg-white">
                        <img
                          src={compareBeforeUrl}
                          alt={`Original page ${comparePage}`}
                          className="block max-w-none"
                          style={{ width: `${compareZoom * 100}%`, height: 'auto' }}
                        />
                      </div>
                    )}
                  </div>
                  <div className="overflow-auto rounded-xl border border-emerald-200 bg-white p-3">
                    <p className="mb-2 text-xs font-bold text-emerald-700">
                      Compressed ({formatBytes(compareItem.result.compressedSize)})
                    </p>
                    {compareAfterUrl && (
                      <div className="overflow-auto rounded border border-slate-200 bg-white">
                        <img
                          src={compareAfterUrl}
                          alt={`Compressed page ${comparePage}`}
                          className="block max-w-none"
                          style={{ width: `${compareZoom * 100}%`, height: 'auto' }}
                        />
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
