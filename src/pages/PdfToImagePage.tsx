import { useCallback, useEffect, useRef, useState } from 'react';
import {
  FileImage,
  Download,
  Trash2,
  Loader2,
  CheckCircle2,
  AlertCircle,
  Sliders,
  Sparkles,
  Check,
} from 'lucide-react';
import {
  ConvertedPdfImage,
  DPI_OPTIONS,
  LoadedPdfForConversion,
  PdfQualityPreset,
  PdfToImageFormat,
  QUALITY_PRESET_MAP,
  convertPdfPagesToImages,
  loadPdfWithThumbnails,
  parsePageRange,
} from '../utils/pdfToImageUtils';
import {
  formatBytes,
  triggerDownload,
} from '../utils/format';
import { Dropzone } from '../components/Dropzone';

interface PdfToImagePageProps {
  onNotify: (type: 'success' | 'error' | 'info' | 'warning', title: string, description?: string) => void;
}

type SelectionMode = 'all' | 'selected' | 'range';

export function PdfToImagePage({ onNotify }: PdfToImagePageProps) {
  const [pdfInfo, setPdfInfo] = useState<LoadedPdfForConversion | null>(null);
  const [converted, setConverted] = useState<ConvertedPdfImage[]>([]);
  const [format, setFormat] = useState<PdfToImageFormat>('jpg');
  const [selectionMode, setSelectionMode] = useState<SelectionMode>('all');
  const [selectedPages, setSelectedPages] = useState<Set<number>>(new Set());
  const [rangeInput, setRangeInput] = useState('');
  const [qualityMode, setQualityMode] = useState<PdfQualityPreset | 'custom'>('high');
  const [customDpi, setCustomDpi] = useState<number>(200);
  const [customMaxWidth, setCustomMaxWidth] = useState<string>('');
  const [customMaxHeight, setCustomMaxHeight] = useState<string>('');

  const [isLoadingPdf, setIsLoadingPdf] = useState(false);
  const [isConverting, setIsConverting] = useState(false);
  const [isZipping, setIsZipping] = useState(false);
  const [progress, setProgress] = useState({ current: 0, total: 0, label: '' });
  const [error, setError] = useState<string | null>(null);

  const thumbsRef = useRef<LoadedPdfForConversion | null>(null);
  const convertedRef = useRef<ConvertedPdfImage[]>([]);
  thumbsRef.current = pdfInfo;
  convertedRef.current = converted;

  useEffect(() => {
    return () => {
      thumbsRef.current?.thumbnails.forEach((t) => t.thumbnailUrl && URL.revokeObjectURL(t.thumbnailUrl));
      convertedRef.current.forEach((c) => URL.revokeObjectURL(c.url));
    };
  }, []);

  const clearConverted = useCallback(() => {
    setConverted((prev) => {
      prev.forEach((c) => URL.revokeObjectURL(c.url));
      return [];
    });
  }, []);

  const handleFilesSelected = useCallback(
    async (files: File[]) => {
      const file = files[0];
      if (!file) return;
      setIsLoadingPdf(true);
      setError(null);
      clearConverted();
      setProgress({ current: 0, total: 0, label: 'Reading PDF pages...' });

      try {
        pdfInfo?.thumbnails.forEach((t) => t.thumbnailUrl && URL.revokeObjectURL(t.thumbnailUrl));
        const loaded = await loadPdfWithThumbnails(file, (cur, tot) => {
          setProgress({ current: cur, total: tot, label: `Loading thumbnail ${cur} of ${tot}` });
        });
        setPdfInfo(loaded);
        const allPages = new Set(Array.from({ length: loaded.pageCount }, (_, i) => i + 1));
        setSelectedPages(allPages);
        setRangeInput(loaded.pageCount > 1 ? `1-${loaded.pageCount}` : '1');
        onNotify(
          'success',
          'PDF loaded',
          `${loaded.name} — ${loaded.pageCount} ${loaded.pageCount === 1 ? 'page' : 'pages'}`
        );
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unable to read PDF file.';
        setError(msg);
        onNotify('error', 'Could not load PDF', msg);
      } finally {
        setIsLoadingPdf(false);
      }
    },
    [clearConverted, onNotify, pdfInfo]
  );

  const togglePage = (pageNum: number) => {
    setSelectionMode('selected');
    setSelectedPages((prev) => {
      const next = new Set(prev);
      if (next.has(pageNum)) next.delete(pageNum);
      else next.add(pageNum);
      return next;
    });
    clearConverted();
  };

  const handleSelectAll = () => {
    if (!pdfInfo) return;
    setSelectedPages(new Set(Array.from({ length: pdfInfo.pageCount }, (_, i) => i + 1)));
    clearConverted();
  };

  const handleDeselectAll = () => {
    setSelectedPages(new Set());
    clearConverted();
  };

  const handleConvert = async () => {
    if (!pdfInfo) return;
    setError(null);

    let targetPages: number[] = [];
    if (selectionMode === 'all') {
      targetPages = Array.from({ length: pdfInfo.pageCount }, (_, i) => i + 1);
    } else if (selectionMode === 'selected') {
      targetPages = Array.from(selectedPages).sort((a, b) => a - b);
      if (targetPages.length === 0) {
        setError('Please select at least one page to convert.');
        return;
      }
    } else {
      const parsed = parsePageRange(rangeInput, pdfInfo.pageCount);
      if (parsed.error) {
        setError(parsed.error);
        return;
      }
      targetPages = parsed.pages;
    }

    const dpi = qualityMode === 'custom' ? customDpi : QUALITY_PRESET_MAP[qualityMode].dpi;
    const jpegQuality =
      qualityMode === 'custom' ? 0.92 : QUALITY_PRESET_MAP[qualityMode].jpegQuality;

    const maxW = customMaxWidth.trim() ? Number(customMaxWidth) : null;
    const maxH = customMaxHeight.trim() ? Number(customMaxHeight) : null;

    setIsConverting(true);
    clearConverted();
    setProgress({ current: 0, total: targetPages.length, label: 'Starting conversion...' });

    try {
      const results = await convertPdfPagesToImages(
        pdfInfo,
        targetPages,
        {
          format,
          dpi,
          jpegQuality,
          customMaxWidth: maxW && maxW > 0 ? maxW : null,
          customMaxHeight: maxH && maxH > 0 ? maxH : null,
        },
        (current, total, pageNum) => {
          setProgress({
            current,
            total,
            label: `Converting page ${pageNum} (${current}/${total})`,
          });
        }
      );

      setConverted(results);
      onNotify(
        'success',
        `Converted ${results.length} ${results.length === 1 ? 'page' : 'pages'} to ${format.toUpperCase()}`,
        'Download individually or save all as one ZIP file.'
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'PDF conversion failed.';
      setError(msg);
      onNotify('error', 'Conversion failed', msg);
    } finally {
      setIsConverting(false);
    }
  };

  const handleDownloadAllImages = async () => {
    if (converted.length === 0) return;
    setIsZipping(true);
    try {
      for (let i = 0; i < converted.length; i++) {
        const item = converted[i];
        triggerDownload(item.url, item.filename);
        if (i < converted.length - 1) {
          await new Promise((resolve) => setTimeout(resolve, 220));
        }
      }
      onNotify(
        'success',
        `Downloading ${converted.length} ${format.toUpperCase()} images`,
        'Each page is being saved as a separate image file.'
      );
    } finally {
      setIsZipping(false);
    }
  };

  const handleClearPdf = () => {
    pdfInfo?.thumbnails.forEach((t) => t.thumbnailUrl && URL.revokeObjectURL(t.thumbnailUrl));
    clearConverted();
    setPdfInfo(null);
    setSelectedPages(new Set());
    setRangeInput('');
    setError(null);
  };

  return (
    <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 sm:py-10 lg:px-8">
      <div className="mb-8 flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl">
            PDF to JPG / PNG
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Convert every PDF page into its own high-quality JPG or PNG image — download one by one
            or all images at once.
          </p>
        </div>

        {pdfInfo && (
          <div className="flex flex-wrap items-center gap-2">
            {converted.length > 1 && (
              <button
                type="button"
                onClick={handleDownloadAllImages}
                disabled={isZipping}
                className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-emerald-700 disabled:opacity-60"
              >
                {isZipping ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Download className="h-4 w-4" />
                )}
                Download All Images
              </button>
            )}
            <button
              type="button"
              onClick={handleClearPdf}
              disabled={isConverting}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm font-semibold text-slate-700 transition hover:border-rose-300 hover:bg-rose-50 hover:text-rose-700 disabled:opacity-50"
            >
              <Trash2 className="h-4 w-4" />
              Remove PDF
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

      {!pdfInfo ? (
        <div className="mx-auto max-w-3xl space-y-4">
          <Dropzone
            accept=".pdf,application/pdf"
            multiple={false}
            onFilesSelected={handleFilesSelected}
            disabled={isLoadingPdf}
            title={
              isLoadingPdf
                ? 'Reading PDF and generating page previews...'
                : 'Drop a PDF file here, or click to upload'
            }
            subtitle="Convert all pages or custom page ranges to crisp JPG or PNG images — 100% private in your browser"
          />
          {isLoadingPdf && progress.total > 0 && (
            <div className="rounded-xl border border-indigo-200 bg-indigo-50 p-4">
              <div className="flex justify-between text-xs font-semibold text-indigo-800">
                <span>{progress.label}</span>
                <span>{Math.round((progress.current / progress.total) * 100)}%</span>
              </div>
              <div className="mt-2 h-2 overflow-hidden rounded-full bg-indigo-100">
                <div
                  className="h-full rounded-full bg-indigo-600 transition-all"
                  style={{ width: `${Math.round((progress.current / progress.total) * 100)}%` }}
                />
              </div>
            </div>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Left: PDF Pages & Converted Output */}
          <div className="space-y-5 lg:col-span-8">
            {/* PDF Summary bar */}
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs">
              <div className="flex min-w-0 items-center gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-100 text-amber-700">
                  <FileImage className="h-5 w-5" />
                </div>
                <div className="min-w-0">
                  <p className="truncate text-sm font-bold text-slate-900">{pdfInfo.name}</p>
                  <p className="text-xs text-slate-500">
                    {pdfInfo.pageCount} {pdfInfo.pageCount === 1 ? 'page' : 'pages'} &bull;{' '}
                    {formatBytes(pdfInfo.size)}
                  </p>
                </div>
              </div>
              {selectionMode === 'selected' && (
                <div className="flex items-center gap-2 text-xs">
                  <button
                    type="button"
                    onClick={handleSelectAll}
                    className="font-semibold text-indigo-600 hover:underline"
                  >
                    Select All
                  </button>
                  <span className="text-slate-300">|</span>
                  <button
                    type="button"
                    onClick={handleDeselectAll}
                    className="font-semibold text-slate-600 hover:underline"
                  >
                    Clear
                  </button>
                </div>
              )}
            </div>

            {/* Conversion progress */}
            {isConverting && (
              <div className="rounded-xl border border-amber-200 bg-amber-50 p-4">
                <div className="flex items-center justify-between text-xs font-semibold text-amber-900">
                  <span className="flex items-center gap-2">
                    <Loader2 className="h-4 w-4 animate-spin" />
                    {progress.label}
                  </span>
                  <span>
                    {Math.round((progress.current / Math.max(1, progress.total)) * 100)}%
                  </span>
                </div>
                <div className="mt-2 h-2 overflow-hidden rounded-full bg-amber-100">
                  <div
                    className="h-full rounded-full bg-amber-600 transition-all"
                    style={{
                      width: `${Math.round((progress.current / Math.max(1, progress.total)) * 100)}%`,
                    }}
                  />
                </div>
              </div>
            )}

            {/* Converted Output Grid */}
            {converted.length > 0 && !isConverting && (
              <div className="space-y-3 rounded-2xl border border-emerald-200 bg-emerald-50/60 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-sm font-bold text-emerald-900">
                    <CheckCircle2 className="h-5 w-5 text-emerald-600" />
                    Converted {converted.length} {converted.length === 1 ? 'image' : 'images'}
                  </div>
                  {converted.length > 1 && (
                    <button
                      type="button"
                      onClick={handleDownloadAllImages}
                      disabled={isZipping}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-emerald-700 disabled:opacity-60"
                    >
                      {isZipping ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Download className="h-3.5 w-3.5" />
                      )}
                      Download All Images
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">
                  {converted.map((item) => (
                    <div
                      key={item.pageNumber}
                      className="overflow-hidden rounded-xl border border-emerald-200 bg-white shadow-2xs"
                    >
                      <div className="flex h-32 items-center justify-center bg-slate-100 p-2">
                        <img
                          src={item.url}
                          alt={item.filename}
                          className="max-h-full max-w-full rounded object-contain shadow-xs"
                        />
                      </div>
                      <div className="p-2">
                        <p className="truncate text-[11px] font-semibold text-slate-800" title={item.filename}>
                          {item.filename}
                        </p>
                        <p className="text-[10px] text-slate-500">
                          {item.width}×{item.height} &bull; {formatBytes(item.size)}
                        </p>
                        <button
                          type="button"
                          onClick={() => triggerDownload(item.url, item.filename)}
                          className="mt-1.5 inline-flex w-full items-center justify-center gap-1 rounded-lg bg-indigo-600 py-1.5 text-[11px] font-semibold text-white transition hover:bg-indigo-700"
                        >
                          <Download className="h-3 w-3" />
                          Download
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Source PDF Page Thumbnails */}
            <div>
              <p className="mb-2 text-xs font-semibold text-slate-600">
                PDF Pages ({pdfInfo.pageCount}) — click any thumbnail to toggle selection
              </p>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">
                {pdfInfo.thumbnails.map((page) => {
                  const isSelected =
                    selectionMode === 'all' ||
                    (selectionMode === 'selected' && selectedPages.has(page.pageNumber));
                  return (
                    <button
                      key={page.pageNumber}
                      type="button"
                      onClick={() => togglePage(page.pageNumber)}
                      className={`group relative overflow-hidden rounded-xl border bg-white p-2 text-left transition ${
                        isSelected
                          ? 'border-amber-500 ring-2 ring-amber-500/25'
                          : 'border-slate-200 opacity-65 hover:opacity-100'
                      }`}
                    >
                      <div className="flex h-36 items-center justify-center rounded-lg bg-slate-100">
                        {page.thumbnailUrl ? (
                          <img
                            src={page.thumbnailUrl}
                            alt={`Page ${page.pageNumber}`}
                            className="max-h-full max-w-full object-contain"
                          />
                        ) : (
                          <span className="text-xs text-slate-400">Page {page.pageNumber}</span>
                        )}
                      </div>
                      <div className="mt-1.5 flex items-center justify-between px-0.5">
                        <span className="text-xs font-bold text-slate-800">
                          Page {page.pageNumber}
                        </span>
                        <span
                          className={`flex h-4.5 w-4.5 items-center justify-center rounded-full border ${
                            isSelected
                              ? 'border-amber-600 bg-amber-600 text-white'
                              : 'border-slate-300 bg-white'
                          }`}
                        >
                          {isSelected && <Check className="h-3 w-3" />}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Right: Conversion Options */}
          <aside className="lg:col-span-4">
            <div className="sticky top-20 space-y-5 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
              <div className="flex items-center gap-2 border-b border-slate-100 pb-3 text-sm font-bold text-slate-900">
                <Sliders className="h-4 w-4 text-amber-600" />
                Conversion Options
              </div>

              {/* Format */}
              <div>
                <label className="mb-2 block text-xs font-semibold text-slate-700">
                  Output Format
                </label>
                <div className="grid grid-cols-2 gap-2">
                  {(['jpg', 'png'] as PdfToImageFormat[]).map((fmt) => (
                    <button
                      key={fmt}
                      type="button"
                      onClick={() => {
                        setFormat(fmt);
                        clearConverted();
                      }}
                      className={`rounded-xl border py-2.5 text-sm font-bold uppercase transition ${
                        format === fmt
                          ? 'border-amber-500 bg-amber-50 text-amber-800 ring-1 ring-amber-500'
                          : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300'
                      }`}
                    >
                      {fmt}
                    </button>
                  ))}
                </div>
              </div>

              {/* Page Selection */}
              <div>
                <label className="mb-2 block text-xs font-semibold text-slate-700">
                  Pages to Convert
                </label>
                <div className="grid grid-cols-3 gap-1 rounded-xl bg-slate-100 p-1">
                  {(
                    [
                      { id: 'all', label: 'All' },
                      { id: 'selected', label: 'Selected' },
                      { id: 'range', label: 'Range' },
                    ] as const
                  ).map((mode) => (
                    <button
                      key={mode.id}
                      type="button"
                      onClick={() => {
                        setSelectionMode(mode.id);
                        clearConverted();
                      }}
                      className={`rounded-lg py-1.5 text-xs font-semibold transition ${
                        selectionMode === mode.id
                          ? 'bg-white text-amber-800 shadow-2xs'
                          : 'text-slate-600'
                      }`}
                    >
                      {mode.label}
                    </button>
                  ))}
                </div>

                {selectionMode === 'selected' && (
                  <p className="mt-2 text-[11px] text-slate-500">
                    {selectedPages.size} of {pdfInfo.pageCount} pages selected.
                  </p>
                )}

                {selectionMode === 'range' && (
                  <div className="mt-2">
                    <input
                      type="text"
                      value={rangeInput}
                      onChange={(e) => {
                        setRangeInput(e.target.value);
                        clearConverted();
                      }}
                      placeholder="e.g. 1-5, 2, 4, 6"
                      className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs outline-none focus:border-amber-500 focus:ring-2 focus:ring-amber-500/20"
                    />
                    <p className="mt-1 text-[10px] text-slate-400">
                      Example: <code>1-3, 5</code> (max {pdfInfo.pageCount})
                    </p>
                  </div>
                )}
              </div>

              {/* Quality & DPI */}
              <div>
                <label className="mb-2 block text-xs font-semibold text-slate-700">
                  Quality &amp; Resolution
                </label>
                <div className="space-y-1.5">
                  {(['standard', 'high', 'maximum'] as PdfQualityPreset[]).map((preset) => {
                    const info = QUALITY_PRESET_MAP[preset];
                    const active = qualityMode === preset;
                    return (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => {
                          setQualityMode(preset);
                          clearConverted();
                        }}
                        className={`flex w-full items-center justify-between rounded-xl border px-3 py-2 text-left transition ${
                          active
                            ? 'border-amber-500 bg-amber-50 ring-1 ring-amber-500'
                            : 'border-slate-200 bg-white hover:border-slate-300'
                        }`}
                      >
                        <div>
                          <span className="block text-xs font-bold text-slate-900">
                            {info.label} Quality
                          </span>
                          <span className="block text-[10px] text-slate-500">{info.hint}</span>
                        </div>
                        <span
                          className={`h-3.5 w-3.5 rounded-full border-2 ${
                            active ? 'border-amber-600 bg-amber-600' : 'border-slate-300'
                          }`}
                        />
                      </button>
                    );
                  })}

                  <button
                    type="button"
                    onClick={() => {
                      setQualityMode('custom');
                      clearConverted();
                    }}
                    className={`flex w-full items-center justify-between rounded-xl border px-3 py-2 text-left transition ${
                      qualityMode === 'custom'
                        ? 'border-amber-500 bg-amber-50 ring-1 ring-amber-500'
                        : 'border-slate-200 bg-white hover:border-slate-300'
                    }`}
                  >
                    <span className="text-xs font-bold text-slate-900">Custom DPI</span>
                    <span className="text-[11px] font-semibold text-amber-700">{customDpi} DPI</span>
                  </button>
                </div>

                {qualityMode === 'custom' && (
                  <div className="mt-2.5 grid grid-cols-3 gap-1.5">
                    {DPI_OPTIONS.map((dpi) => (
                      <button
                        key={dpi}
                        type="button"
                        onClick={() => {
                          setCustomDpi(dpi);
                          clearConverted();
                        }}
                        className={`rounded-lg border py-1.5 text-xs font-bold transition ${
                          customDpi === dpi
                            ? 'border-amber-600 bg-amber-600 text-white'
                            : 'border-slate-200 bg-white text-slate-700 hover:border-amber-300'
                        }`}
                      >
                        {dpi} DPI
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* Optional Max Dimensions */}
              <div>
                <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                  Max Dimensions (optional)
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="number"
                    min={100}
                    max={8000}
                    placeholder="Max W (px)"
                    value={customMaxWidth}
                    onChange={(e) => setCustomMaxWidth(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs outline-none focus:border-amber-500"
                  />
                  <input
                    type="number"
                    min={100}
                    max={8000}
                    placeholder="Max H (px)"
                    value={customMaxHeight}
                    onChange={(e) => setCustomMaxHeight(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs outline-none focus:border-amber-500"
                  />
                </div>
                <p className="mt-1 text-[10px] text-slate-400">
                  Leave empty to keep original PDF page proportions at selected DPI.
                </p>
              </div>

              <button
                type="button"
                onClick={handleConvert}
                disabled={isConverting}
                className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-amber-600 px-5 py-3 text-sm font-semibold text-white shadow-md shadow-amber-600/20 transition hover:bg-amber-700 disabled:opacity-60"
              >
                {isConverting ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Converting ({progress.current}/{progress.total})...
                  </>
                ) : (
                  <>
                    <Sparkles className="h-4 w-4" />
                    Convert to {format.toUpperCase()}
                  </>
                )}
              </button>
            </div>
          </aside>
        </div>
      )}
    </div>
  );
}
