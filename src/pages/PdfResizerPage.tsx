import { useCallback, useEffect, useRef, useState } from 'react';
import {
  FileText,
  Download,
  Trash2,
  Sliders,
  Sparkles,
  Loader2,
  CheckCircle2,
  AlertCircle,
} from 'lucide-react';
import { FileSizeUnit, PdfOrientation, PdfPageSizeKey } from '../types/image';
import {
  LoadedPdfInfo,
  PdfResizeOptions,
  PdfResizerCompressionMode,
  ResizedPdfResult,
  inspectPdfFile,
  resizePdfDocument,
} from '../utils/pdfResizerUtils';
import {
  formatBytes,
  formatPercentChange,
  stripExtension,
  triggerBlobDownload,
} from '../utils/format';
import { Dropzone } from '../components/Dropzone';

interface PdfResizerPageProps {
  onNotify: (type: 'success' | 'error' | 'info' | 'warning', title: string, description?: string) => void;
}

const PAGE_SIZE_OPTIONS: { value: PdfPageSizeKey; label: string }[] = [
  { value: 'Original', label: 'Keep Original Page Size' },
  { value: 'A4', label: 'A4 (210 × 297 mm)' },
  { value: 'A3', label: 'A3 (297 × 420 mm)' },
  { value: 'A5', label: 'A5 (148 × 210 mm)' },
  { value: 'Letter', label: 'Letter (8.5 × 11 in)' },
  { value: 'Legal', label: 'Legal (8.5 × 14 in)' },
  { value: 'Custom', label: 'Custom Size (mm)' },
];

const ORIENTATION_OPTIONS: { value: PdfOrientation; label: string }[] = [
  { value: 'auto', label: 'Auto' },
  { value: 'portrait', label: 'Portrait' },
  { value: 'landscape', label: 'Landscape' },
];

export function PdfResizerPage({ onNotify }: PdfResizerPageProps) {
  const [pdfInfo, setPdfInfo] = useState<LoadedPdfInfo | null>(null);
  const [result, setResult] = useState<ResizedPdfResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [progress, setProgress] = useState({ current: 0, total: 0, label: '' });

  const [options, setOptions] = useState<PdfResizeOptions>({
    pageSize: 'Original',
    customWidthMm: 210,
    customHeightMm: 297,
    orientation: 'auto',
    scaleMode: 'fit',
    compressionMode: 'quality',
    quality: 80,
    targetFileSize: null,
    sizeUnit: 'KB',
    outputFilename: 'document',
  });

  const thumbRef = useRef<string | null>(null);
  thumbRef.current = pdfInfo?.thumbnailUrl ?? null;

  useEffect(() => {
    return () => {
      if (thumbRef.current) URL.revokeObjectURL(thumbRef.current);
    };
  }, []);

  const handleFilesSelected = useCallback(
    async (files: File[]) => {
      const file = files[0];
      if (!file) return;
      setIsLoading(true);
      setError(null);
      setResult(null);

      try {
        if (pdfInfo?.thumbnailUrl) {
          URL.revokeObjectURL(pdfInfo.thumbnailUrl);
        }
        const loaded = await inspectPdfFile(file);
        setPdfInfo(loaded);
        setOptions((prev) => ({
          ...prev,
          outputFilename: stripExtension(loaded.name),
        }));
        onNotify(
          'success',
          'PDF loaded',
          `${loaded.name} (${loaded.pageCount} ${loaded.pageCount === 1 ? 'page' : 'pages'}, ${formatBytes(loaded.size)})`
        );
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unable to open PDF file.';
        setError(msg);
        onNotify('error', 'Could not load PDF', msg);
      } finally {
        setIsLoading(false);
      }
    },
    [onNotify, pdfInfo]
  );

  const handleClear = () => {
    if (pdfInfo?.thumbnailUrl) {
      URL.revokeObjectURL(pdfInfo.thumbnailUrl);
    }
    setPdfInfo(null);
    setResult(null);
    setError(null);
  };

  const handleResizePdf = async () => {
    if (!pdfInfo) return;
    if (
      options.compressionMode === 'target-size' &&
      (options.targetFileSize === null || options.targetFileSize <= 0)
    ) {
      onNotify(
        'warning',
        'Enter a target file size',
        `Please enter a size in ${options.sizeUnit} or tap one of the quick presets.`
      );
      return;
    }

    setIsProcessing(true);
    setError(null);
    setProgress({ current: 0, total: pdfInfo.pageCount, label: 'Starting...' });

    try {
      const resized = await resizePdfDocument(pdfInfo, options, (current, total, label) => {
        setProgress({ current, total, label });
      });
      setResult(resized);
      onNotify(
        'success',
        'PDF resized',
        `${resized.filename} • ${formatBytes(resized.size)} (${resized.pageCount} ${resized.pageCount === 1 ? 'page' : 'pages'})`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to resize PDF.';
      setError(msg);
      onNotify('error', 'PDF resize failed', msg);
    } finally {
      setIsProcessing(false);
    }
  };

  const pageWidthMm = pdfInfo ? Math.round((pdfInfo.firstPageWidthPt / 72) * 25.4) : 0;
  const pageHeightMm = pdfInfo ? Math.round((pdfInfo.firstPageHeightPt / 72) * 25.4) : 0;
  const sizeChange = result ? formatPercentChange(result.originalSize, result.size) : null;

  return (
    <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6 sm:py-10 lg:px-8">
      <div className="mb-8 flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl">
            PDF Resizer
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Change PDF page dimensions or reduce file size to fit KB / MB limits.
          </p>
        </div>

        {pdfInfo && (
          <button
            type="button"
            onClick={handleClear}
            disabled={isProcessing}
            className="inline-flex w-fit items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm font-semibold text-slate-700 transition hover:border-rose-300 hover:bg-rose-50 hover:text-rose-700 disabled:opacity-50"
          >
            <Trash2 className="h-4 w-4" />
            Remove PDF
          </button>
        )}
      </div>

      {error && (
        <div className="mb-6 flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 p-4 text-xs text-rose-800">
          <AlertCircle className="mt-0.5 h-4.5 w-4.5 shrink-0 text-rose-600" />
          <p className="font-medium">{error}</p>
        </div>
      )}

      {!pdfInfo ? (
        <div className="mx-auto max-w-3xl">
          <Dropzone
            accept=".pdf,application/pdf"
            multiple={false}
            onFilesSelected={handleFilesSelected}
            disabled={isLoading}
            title={isLoading ? 'Reading PDF...' : 'Drop your PDF file here, or click to upload'}
            subtitle="Resize PDF page size or compress file size to KB / MB — 100% private in your browser"
          />
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Left: PDF Preview & Result */}
          <div className="space-y-4 lg:col-span-7">
            <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs">
              <div className="flex flex-col gap-5 sm:flex-row sm:items-center">
                <div className="flex h-36 w-28 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-slate-200 bg-slate-100">
                  {pdfInfo.thumbnailUrl ? (
                    <img
                      src={pdfInfo.thumbnailUrl}
                      alt={`Page 1 of ${pdfInfo.name}`}
                      className="h-full w-full object-contain"
                    />
                  ) : (
                    <FileText className="h-10 w-10 text-slate-400" />
                  )}
                </div>

                <div className="min-w-0 flex-1 space-y-2">
                  <p className="truncate text-base font-bold text-slate-900" title={pdfInfo.name}>
                    {pdfInfo.name}
                  </p>
                  <div className="flex flex-wrap gap-2 text-xs text-slate-600">
                    <span className="rounded-lg bg-slate-100 px-2.5 py-1 font-semibold text-slate-800">
                      {pdfInfo.pageCount} {pdfInfo.pageCount === 1 ? 'Page' : 'Pages'}
                    </span>
                    <span className="rounded-lg bg-slate-100 px-2.5 py-1 font-semibold text-slate-800">
                      {formatBytes(pdfInfo.size)}
                    </span>
                    <span className="rounded-lg bg-slate-100 px-2.5 py-1 font-medium text-slate-700">
                      {pageWidthMm} × {pageHeightMm} mm
                    </span>
                    <span
                      className={`rounded-lg px-2.5 py-1 font-semibold ${
                        pdfInfo.hasText
                          ? 'bg-emerald-50 text-emerald-700'
                          : 'bg-amber-50 text-amber-700'
                      }`}
                    >
                      {pdfInfo.hasText ? 'Text Detected (Protected)' : 'Image / Scanned PDF'}
                    </span>
                    {pdfInfo.embeddedImageCount > 0 && (
                      <span className="rounded-lg bg-indigo-50 px-2.5 py-1 font-medium text-indigo-700">
                        {pdfInfo.embeddedImageCount} embedded{' '}
                        {pdfInfo.embeddedImageCount === 1 ? 'image' : 'images'}
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-slate-500">
                    Page 1 preview shown. All {pdfInfo.pageCount} pages will be processed.
                  </p>
                </div>
              </div>
            </div>

            {/* Progress bar */}
            {isProcessing && (
              <div className="rounded-xl border border-indigo-200 bg-indigo-50/70 p-4">
                <div className="flex items-center justify-between text-xs font-semibold text-indigo-800">
                  <span className="flex items-center gap-2">
                    <Loader2 className="h-4 w-4 animate-spin" />
                    {progress.label}
                  </span>
                  <span>
                    {Math.round((progress.current / Math.max(1, progress.total)) * 100)}%
                  </span>
                </div>
                <div className="mt-2 h-2 overflow-hidden rounded-full bg-indigo-100">
                  <div
                    className="h-full rounded-full bg-indigo-600 transition-all duration-200"
                    style={{
                      width: `${Math.round((progress.current / Math.max(1, progress.total)) * 100)}%`,
                    }}
                  />
                </div>
              </div>
            )}

            {/* Output Result Banner */}
            {result && !isProcessing && (
              <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-5">
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <div className="flex items-start gap-3">
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-600 text-white">
                      <CheckCircle2 className="h-5 w-5" />
                    </div>
                    <div>
                      <p className="text-sm font-bold text-emerald-900">{result.filename}</p>
                      <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-emerald-800">
                        <span>{formatBytes(result.originalSize)}</span>
                        <span>→</span>
                        <span className="font-bold">{formatBytes(result.size)}</span>
                        {sizeChange && !sizeChange.isSame && (
                          <span
                            className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                              sizeChange.isSmaller
                                ? 'bg-emerald-200/80 text-emerald-900'
                                : 'bg-amber-200/80 text-amber-900'
                            }`}
                          >
                            {sizeChange.label}
                          </span>
                        )}
                        <span className="text-emerald-700">
                          &bull; {result.pageCount} {result.pageCount === 1 ? 'page' : 'pages'}
                        </span>
                        <span
                          className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                            result.method === 'rasterized'
                              ? 'bg-amber-200/80 text-amber-900'
                              : 'bg-indigo-100 text-indigo-800'
                          }`}
                        >
                          {result.method === 'original'
                            ? 'Original (Sharp)'
                            : result.method === 'vector-lossless'
                            ? 'Vector Lossless (Sharp)'
                            : result.method === 'hybrid-image-compressed'
                            ? 'Hybrid (Text Sharp)'
                            : 'Image Compressed'}
                        </span>
                      </div>
                      {result.note && (
                        <p className="mt-1.5 text-xs font-medium text-emerald-800/90">
                          {result.note}
                        </p>
                      )}
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => triggerBlobDownload(result.blob, result.filename)}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-emerald-700"
                  >
                    <Download className="h-4 w-4" />
                    Download PDF
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Right: Settings */}
          <aside className="lg:col-span-5">
            <div className="sticky top-20 space-y-5 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
              <div className="flex items-center gap-2 border-b border-slate-100 pb-3 text-sm font-bold text-slate-900">
                <Sliders className="h-4 w-4 text-indigo-600" />
                1. Page Size &amp; Fit
              </div>

              <div>
                <label
                  htmlFor="pdf-resizer-pagesize"
                  className="mb-1.5 block text-xs font-semibold text-slate-700"
                >
                  Target Page Size
                </label>
                <select
                  id="pdf-resizer-pagesize"
                  value={options.pageSize}
                  onChange={(e) => {
                    setOptions((prev) => ({
                      ...prev,
                      pageSize: e.target.value as PdfPageSizeKey,
                    }));
                    setResult(null);
                  }}
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20"
                >
                  {PAGE_SIZE_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>

                {options.pageSize === 'Custom' && (
                  <div className="mt-2.5 grid grid-cols-2 gap-2.5">
                    <div>
                      <label className="mb-1 block text-[11px] font-medium text-slate-600">
                        Width (mm)
                      </label>
                      <input
                        type="number"
                        min={20}
                        max={2000}
                        value={options.customWidthMm}
                        onChange={(e) => {
                          setOptions((prev) => ({
                            ...prev,
                            customWidthMm: Math.max(20, Number(e.target.value) || 210),
                          }));
                          setResult(null);
                        }}
                        className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs outline-none focus:border-indigo-500"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] font-medium text-slate-600">
                        Height (mm)
                      </label>
                      <input
                        type="number"
                        min={20}
                        max={2000}
                        value={options.customHeightMm}
                        onChange={(e) => {
                          setOptions((prev) => ({
                            ...prev,
                            customHeightMm: Math.max(20, Number(e.target.value) || 297),
                          }));
                          setResult(null);
                        }}
                        className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs outline-none focus:border-indigo-500"
                      />
                    </div>
                  </div>
                )}
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                    Orientation
                  </label>
                  <select
                    value={options.orientation}
                    onChange={(e) => {
                      setOptions((prev) => ({
                        ...prev,
                        orientation: e.target.value as PdfOrientation,
                      }));
                      setResult(null);
                    }}
                    className="w-full rounded-xl border border-slate-300 bg-white px-2.5 py-2 text-xs font-medium text-slate-800 outline-none focus:border-indigo-500"
                  >
                    {ORIENTATION_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                    Content Fit
                  </label>
                  <select
                    value={options.scaleMode}
                    onChange={(e) => {
                      setOptions((prev) => ({
                        ...prev,
                        scaleMode: e.target.value as 'fit' | 'stretch',
                      }));
                      setResult(null);
                    }}
                    className="w-full rounded-xl border border-slate-300 bg-white px-2.5 py-2 text-xs font-medium text-slate-800 outline-none focus:border-indigo-500"
                  >
                    <option value="fit">Fit (Keep Aspect)</option>
                    <option value="stretch">Stretch to Page</option>
                  </select>
                </div>
              </div>

              {/* Step 2: File Size & Compression */}
              <div className="space-y-3 border-t border-slate-100 pt-4">
                <label className="block text-sm font-bold text-slate-900">
                  2. File Size &amp; Quality
                </label>

                <div className="grid grid-cols-3 gap-1 rounded-xl bg-slate-100 p-1">
                  {(
                    [
                      { id: 'quality', label: 'Quality (%)' },
                      { id: 'target-size', label: 'Max KB / MB' },
                      { id: 'vector', label: 'Lossless' },
                    ] as { id: PdfResizerCompressionMode; label: string }[]
                  ).map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => {
                        setOptions((prev) => ({ ...prev, compressionMode: tab.id }));
                        setResult(null);
                      }}
                      className={`rounded-lg py-1.5 text-xs font-semibold transition ${
                        options.compressionMode === tab.id
                          ? 'bg-white text-indigo-700 shadow-2xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>

                {options.compressionMode === 'vector' && (
                  <p className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs text-slate-600">
                    Keeps sharp vector text and graphics while resizing page dimensions.
                  </p>
                )}

                {options.compressionMode === 'quality' && (
                  <div>
                    <div className="mb-1.5 flex items-center justify-between text-xs">
                      <label htmlFor="pdf-quality-slider" className="font-semibold text-slate-700">
                        Compression Quality
                      </label>
                      <span className="rounded-md bg-indigo-50 px-2 py-0.5 font-bold text-indigo-700">
                        {options.quality}%
                      </span>
                    </div>
                    <input
                      id="pdf-quality-slider"
                      type="range"
                      min={1}
                      max={100}
                      value={options.quality}
                      onChange={(e) => {
                        setOptions((prev) => ({ ...prev, quality: Number(e.target.value) }));
                        setResult(null);
                      }}
                      className="w-full cursor-pointer"
                    />
                    <div className="mt-1 flex justify-between text-[10px] text-slate-400">
                      <span>1% (Smallest file)</span>
                      <span>100% (Best clarity)</span>
                    </div>
                  </div>
                )}

                {options.compressionMode === 'target-size' && (
                  <div className="space-y-2.5 rounded-xl border border-slate-200 bg-slate-50/70 p-3">
                    <p className="text-[11px] text-slate-500">
                      Compresses pages to fit under your limit. For 100% sharp text when only
                      changing page size, use <strong>Lossless</strong>.
                    </p>
                    <label
                      htmlFor="pdf-target-size"
                      className="block text-xs font-semibold text-slate-700"
                    >
                      Target File Size (Under)
                    </label>
                    <div className="flex items-center gap-2">
                      <input
                        id="pdf-target-size"
                        type="number"
                        min={0}
                        step="any"
                        placeholder={options.sizeUnit === 'MB' ? 'e.g. 2' : 'e.g. 500'}
                        value={options.targetFileSize ?? ''}
                        onChange={(e) => {
                          const raw = e.target.value;
                          if (raw === '') {
                            setOptions((prev) => ({ ...prev, targetFileSize: null }));
                            setResult(null);
                            return;
                          }
                          const num = Number(raw);
                          if (!Number.isNaN(num) && num >= 0) {
                            setOptions((prev) => ({ ...prev, targetFileSize: num }));
                            setResult(null);
                          }
                        }}
                        className="min-w-0 flex-1 rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-900 placeholder:text-slate-400 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20"
                      />
                      <div className="inline-flex rounded-xl border border-slate-300 bg-white p-0.5">
                        {(['KB', 'MB'] as FileSizeUnit[]).map((unit) => (
                          <button
                            key={unit}
                            type="button"
                            onClick={() => {
                              setOptions((prev) => ({
                                ...prev,
                                sizeUnit: unit,
                                targetFileSize:
                                  prev.targetFileSize === null
                                    ? null
                                    : unit === 'MB' && prev.sizeUnit === 'KB'
                                    ? Number((prev.targetFileSize / 1024).toFixed(2))
                                    : unit === 'KB' && prev.sizeUnit === 'MB'
                                    ? Math.round(prev.targetFileSize * 1024)
                                    : prev.targetFileSize,
                              }));
                              setResult(null);
                            }}
                            className={`rounded-lg px-3 py-1.5 text-xs font-bold transition ${
                              options.sizeUnit === unit
                                ? 'bg-indigo-600 text-white'
                                : 'text-slate-600 hover:text-slate-900'
                            }`}
                          >
                            {unit}
                          </button>
                        ))}
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {[
                        { label: '250 KB', value: 250, unit: 'KB' as FileSizeUnit },
                        { label: '500 KB', value: 500, unit: 'KB' as FileSizeUnit },
                        { label: '1 MB', value: 1, unit: 'MB' as FileSizeUnit },
                        { label: '2 MB', value: 2, unit: 'MB' as FileSizeUnit },
                        { label: '5 MB', value: 5, unit: 'MB' as FileSizeUnit },
                      ].map((chip) => {
                        const active =
                          options.targetFileSize === chip.value && options.sizeUnit === chip.unit;
                        return (
                          <button
                            key={chip.label}
                            type="button"
                            onClick={() => {
                              setOptions((prev) => ({
                                ...prev,
                                targetFileSize: chip.value,
                                sizeUnit: chip.unit,
                              }));
                              setResult(null);
                            }}
                            className={`rounded-lg border px-2 py-1 text-[11px] font-semibold transition ${
                              active
                                ? 'border-indigo-500 bg-indigo-50 text-indigo-700'
                                : 'border-slate-200 bg-white text-slate-600 hover:border-indigo-300'
                            }`}
                          >
                            {chip.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>

              <button
                type="button"
                onClick={handleResizePdf}
                disabled={isProcessing}
                className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-5 py-3 text-sm font-semibold text-white shadow-md shadow-indigo-600/20 transition hover:bg-indigo-700 disabled:opacity-60"
              >
                {isProcessing ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Resizing PDF...
                  </>
                ) : (
                  <>
                    <Sparkles className="h-4 w-4" />
                    Resize PDF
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
