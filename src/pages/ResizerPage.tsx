import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import JSZip from 'jszip';
import {
  Lock,
  Unlock,
  Download,
  Archive,
  Trash2,
  Eye,
  Sliders,
  Sparkles,
  AlertCircle,
  CheckCircle2,
  Loader2,
  Plus,
  Image as ImageIcon,
} from 'lucide-react';
import {
  FileSizeUnit,
  ResizedResult,
  ResizeOptions,
  SupportedOutputFormat,
  UploadedImage,
} from '../types/image';
import {
  PERCENTAGE_OPTIONS,
  PRESET_DIMENSIONS,
  computeTargetDimensions,
  resizeSingleImage,
  validateAndLoadImages,
} from '../utils/imageUtils';
import {
  formatBytes,
  formatPercentChange,
  getLabelForFormat,
  triggerBlobDownload,
  triggerDownload,
  yieldToBrowser,
} from '../utils/format';
import { Dropzone } from '../components/Dropzone';
import { BeforeAfterPreview } from '../components/BeforeAfterPreview';

interface ResizerPageProps {
  onNotify: (type: 'success' | 'error' | 'info' | 'warning', title: string, description?: string) => void;
}

const BG_SWATCHES = [
  { color: '#ffffff', label: 'White' },
  { color: '#000000', label: 'Black' },
  { color: '#f1f5f9', label: 'Slate' },
  { color: '#e2e8f0', label: 'Light Gray' },
  { color: '#fef3c7', label: 'Cream' },
  { color: '#dbeafe', label: 'Sky' },
];

const FORMAT_OPTIONS: { value: SupportedOutputFormat; label: string; hint: string }[] = [
  { value: 'image/jpeg', label: 'JPG', hint: 'Smallest photos' },
  { value: 'image/png', label: 'PNG', hint: 'Lossless & alpha' },
  { value: 'image/webp', label: 'WEBP', hint: 'Modern web format' },
];

export function ResizerPage({ onNotify }: ResizerPageProps) {
  const [images, setImages] = useState<UploadedImage[]>([]);
  const [results, setResults] = useState<Record<string, ResizedResult>>({});
  const [errors, setErrors] = useState<string[]>([]);
  const [isLoadingFiles, setIsLoadingFiles] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [isZipping, setIsZipping] = useState(false);
  const [progress, setProgress] = useState({ current: 0, total: 0, label: '' });
  const [compareTarget, setCompareTarget] = useState<{
    original: UploadedImage;
    result: ResizedResult;
  } | null>(null);

  const [options, setOptions] = useState<ResizeOptions>({
    mode: 'dimensions',
    width: 1280,
    height: 720,
    maintainAspectRatio: true,
    percentage: 50,
    outputFormat: 'image/jpeg',
    compressionMode: 'quality',
    quality: 85,
    targetFileSize: null,
    sizeUnit: 'KB',
    backgroundColor: '#ffffff',
  });

  // Track active URLs in refs for cleanup on unmount
  const imagesRef = useRef<UploadedImage[]>([]);
  const resultsRef = useRef<Record<string, ResizedResult>>({});
  imagesRef.current = images;
  resultsRef.current = results;

  useEffect(() => {
    return () => {
      imagesRef.current.forEach((img) => URL.revokeObjectURL(img.previewUrl));
      Object.values(resultsRef.current).forEach((res) => URL.revokeObjectURL(res.url));
    };
  }, []);

  // Primary reference image for aspect-ratio calculation
  const referenceImage = images[0] ?? null;
  const hasAnyTransparent = useMemo(
    () => images.some((img) => img.hasTransparency),
    [images]
  );

  const handleFilesSelected = useCallback(
    async (files: File[]) => {
      if (files.length === 0) return;
      setIsLoadingFiles(true);
      setErrors([]);
      try {
        const outcome = await validateAndLoadImages(files);
        if (outcome.errors.length > 0) {
          setErrors(outcome.errors);
          onNotify(
            'warning',
            `${outcome.errors.length} file${outcome.errors.length > 1 ? 's' : ''} skipped`,
            outcome.errors[0]
          );
        }
        if (outcome.valid.length > 0) {
          setImages((prev) => {
            // Initialize custom width/height from the very first uploaded image
            if (prev.length === 0) {
              const first = outcome.valid[0];
              setOptions((opt) => ({
                ...opt,
                width: first.width,
                height: first.height,
              }));
            }
            return [...prev, ...outcome.valid];
          });
          onNotify(
            'success',
            `Added ${outcome.valid.length} image${outcome.valid.length > 1 ? 's' : ''}`,
            'Adjust your resize settings and click "Resize Images".'
          );
        }
      } finally {
        setIsLoadingFiles(false);
      }
    },
    [onNotify]
  );

  const handleWidthChange = (raw: string) => {
    const num = parseInt(raw, 10);
    if (Number.isNaN(num)) {
      setOptions((prev) => ({ ...prev, width: 0, mode: 'dimensions' }));
      return;
    }
    const clamped = Math.max(1, Math.min(16000, num));
    setOptions((prev) => {
      if (prev.maintainAspectRatio && referenceImage && referenceImage.height > 0) {
        const aspect = referenceImage.width / referenceImage.height;
        const nextH = Math.max(1, Math.round(clamped / aspect));
        return { ...prev, mode: 'dimensions', width: clamped, height: nextH };
      }
      return { ...prev, mode: 'dimensions', width: clamped };
    });
  };

  const handleHeightChange = (raw: string) => {
    const num = parseInt(raw, 10);
    if (Number.isNaN(num)) {
      setOptions((prev) => ({ ...prev, height: 0, mode: 'dimensions' }));
      return;
    }
    const clamped = Math.max(1, Math.min(16000, num));
    setOptions((prev) => {
      if (prev.maintainAspectRatio && referenceImage && referenceImage.width > 0) {
        const aspect = referenceImage.width / referenceImage.height;
        const nextW = Math.max(1, Math.round(clamped * aspect));
        return { ...prev, mode: 'dimensions', width: nextW, height: clamped };
      }
      return { ...prev, mode: 'dimensions', height: clamped };
    });
  };

  const handleToggleAspectRatio = () => {
    setOptions((prev) => {
      const nextLock = !prev.maintainAspectRatio;
      if (nextLock && referenceImage) {
        const aspect = referenceImage.width / referenceImage.height;
        const w = prev.width || referenceImage.width;
        return {
          ...prev,
          maintainAspectRatio: true,
          width: w,
          height: Math.max(1, Math.round(w / aspect)),
        };
      }
      return { ...prev, maintainAspectRatio: nextLock };
    });
  };

  const handleApplyPreset = (width: number, height: number) => {
    setOptions((prev) => ({
      ...prev,
      mode: 'preset',
      width,
      height,
    }));
  };

  const handleApplyPercentage = (percentage: number) => {
    setOptions((prev) => ({
      ...prev,
      mode: 'percentage',
      percentage,
      width: referenceImage ? Math.max(1, Math.round((referenceImage.width * percentage) / 100)) : prev.width,
      height: referenceImage ? Math.max(1, Math.round((referenceImage.height * percentage) / 100)) : prev.height,
    }));
  };

  const handleRemoveImage = (id: string) => {
    setImages((prev) => {
      const target = prev.find((i) => i.id === id);
      if (target) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((i) => i.id !== id);
    });
    setResults((prev) => {
      const res = prev[id];
      if (!res) return prev;
      URL.revokeObjectURL(res.url);
      const next = { ...prev };
      delete next[id];
      return next;
    });
  };

  const handleClearAll = () => {
    images.forEach((img) => URL.revokeObjectURL(img.previewUrl));
    Object.values(results).forEach((res) => URL.revokeObjectURL(res.url));
    setImages([]);
    setResults({});
    setErrors([]);
    setCompareTarget(null);
  };

  const handleProcessAll = async () => {
    if (images.length === 0) return;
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
    setErrors([]);
    setProgress({ current: 0, total: images.length, label: 'Preparing...' });

    // Revoke previous result URLs
    Object.values(results).forEach((res) => URL.revokeObjectURL(res.url));
    const nextResults: Record<string, ResizedResult> = {};
    const processingErrors: string[] = [];

    try {
      for (let i = 0; i < images.length; i++) {
        const img = images[i];
        setProgress({ current: i + 1, total: images.length, label: img.name });
        try {
          const target = computeTargetDimensions(img.width, img.height, options);
          const resized = await resizeSingleImage(img, options, target);
          nextResults[img.id] = resized;
        } catch (err) {
          const message = err instanceof Error ? err.message : 'Processing failed.';
          processingErrors.push(`Failed to resize "${img.name}": ${message}`);
        }
        await yieldToBrowser();
      }

      setResults(nextResults);
      const successCount = Object.keys(nextResults).length;
      if (processingErrors.length > 0) {
        setErrors(processingErrors);
      }
      if (successCount > 0) {
        onNotify(
          'success',
          `Resized ${successCount} image${successCount > 1 ? 's' : ''}`,
          'Download individually or save all as a single ZIP archive.'
        );
      } else {
        onNotify('error', 'No images could be resized', processingErrors[0]);
      }
    } finally {
      setIsProcessing(false);
    }
  };

  const handleDownloadZip = async () => {
    const resultList = Object.values(results);
    if (resultList.length === 0) return;
    setIsZipping(true);
    try {
      const zip = new JSZip();
      const usedNames = new Map<string, number>();

      for (const res of resultList) {
        let filename = res.outputFilename;
        const count = usedNames.get(filename) ?? 0;
        usedNames.set(filename, count + 1);
        if (count > 0) {
          const dotIdx = filename.lastIndexOf('.');
          filename =
            dotIdx > 0
              ? `${filename.slice(0, dotIdx)}-(${count})${filename.slice(dotIdx)}`
              : `${filename}-(${count})`;
        }
        zip.file(filename, res.blob);
      }

      const zipBlob = await zip.generateAsync({ type: 'blob' });
      triggerBlobDownload(zipBlob, `resized-images-${resultList.length}.zip`);
      onNotify(
        'success',
        'ZIP archive ready',
        `Downloaded ${resultList.length} resized images (${formatBytes(zipBlob.size)}).`
      );
    } catch (err) {
      onNotify(
        'error',
        'ZIP download failed',
        err instanceof Error ? err.message : 'Unable to create ZIP archive.'
      );
    } finally {
      setIsZipping(false);
    }
  };

  const completedResults = useMemo(
    () => images.map((img) => results[img.id]).filter(Boolean) as ResizedResult[],
    [images, results]
  );

  const totalOriginalBytes = useMemo(
    () => images.reduce((sum, img) => sum + img.size, 0),
    [images]
  );

  const totalProcessedBytes = useMemo(
    () => completedResults.reduce((sum, res) => sum + res.size, 0),
    [completedResults]
  );

  return (
    <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 sm:py-10 lg:px-8">
      {/* Page header */}
      <div className="mb-8 flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl">
            Image Resizer
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Upload your photos, pick a new size and format, then download.
          </p>
        </div>

        {images.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            {completedResults.length > 0 && (
              <button
                type="button"
                onClick={handleDownloadZip}
                disabled={isZipping}
                className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-emerald-700 disabled:opacity-60"
              >
                {isZipping ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Archive className="h-4 w-4" />
                )}
                Download All (ZIP)
              </button>
            )}
            <button
              type="button"
              onClick={handleClearAll}
              disabled={isProcessing}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm font-semibold text-slate-700 transition hover:border-rose-300 hover:bg-rose-50 hover:text-rose-700 disabled:opacity-50"
            >
              <Trash2 className="h-4 w-4" />
              Clear All
            </button>
          </div>
        )}
      </div>

      {/* Errors banner */}
      {errors.length > 0 && (
        <div className="mb-6 rounded-xl border border-rose-200 bg-rose-50 p-4">
          <div className="flex items-start gap-2.5">
            <AlertCircle className="mt-0.5 h-4.5 w-4.5 shrink-0 text-rose-600" />
            <div className="flex-1 text-xs text-rose-800">
              <p className="font-semibold">Some files encountered issues:</p>
              <ul className="mt-1 list-inside list-disc space-y-0.5">
                {errors.map((err, idx) => (
                  <li key={idx}>{err}</li>
                ))}
              </ul>
            </div>
          </div>
        </div>
      )}

      {/* Initial empty upload area */}
      {images.length === 0 ? (
        <div className="mx-auto max-w-3xl">
          <Dropzone
            onFilesSelected={handleFilesSelected}
            disabled={isLoadingFiles}
            title={
              isLoadingFiles
                ? 'Validating and loading images...'
                : 'Drop one or multiple images here, or click to upload'
            }
            subtitle="JPG, JPEG, PNG, WEBP, and BMP supported — processed 100% locally in your browser"
          />
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Left column: Image list & previews */}
          <div className="space-y-4 lg:col-span-8">
            <Dropzone
              compact
              onFilesSelected={handleFilesSelected}
              disabled={isLoadingFiles || isProcessing}
              title={isLoadingFiles ? 'Loading images...' : 'Add more images'}
              subtitle={`${images.length} uploaded • ${formatBytes(totalOriginalBytes)} total`}
            />

            {/* Progress bar */}
            {isProcessing && (
              <div className="rounded-xl border border-indigo-200 bg-indigo-50/70 p-4">
                <div className="flex items-center justify-between text-xs font-semibold text-indigo-800">
                  <span className="flex items-center gap-2">
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Processing {progress.current} of {progress.total}: {progress.label}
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

            {/* Summary bar after processing */}
            {completedResults.length > 0 && !isProcessing && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50/70 px-4 py-3 text-xs">
                <div className="flex items-center gap-2 font-semibold text-emerald-800">
                  <CheckCircle2 className="h-4 w-4" />
                  <span>
                    {completedResults.length} of {images.length} images resized
                  </span>
                </div>
                <div className="flex items-center gap-2 text-emerald-800">
                  <span>{formatBytes(totalOriginalBytes)}</span>
                  <span>→</span>
                  <span className="font-bold">{formatBytes(totalProcessedBytes)}</span>
                  {(() => {
                    const summary = formatPercentChange(totalOriginalBytes, totalProcessedBytes);
                    return !summary.isSame ? (
                      <span
                        className={`rounded-full px-2 py-0.5 font-semibold ${
                          summary.isSmaller
                            ? 'bg-emerald-200/70 text-emerald-900'
                            : 'bg-amber-200/70 text-amber-900'
                        }`}
                      >
                        {summary.label}
                      </span>
                    ) : null;
                  })()}
                </div>
              </div>
            )}

            {/* Uploaded image cards */}
            <div className="space-y-3">
              {images.map((img) => {
                const res = results[img.id];
                const previewDims = computeTargetDimensions(img.width, img.height, options);
                const sizeChange = res ? formatPercentChange(img.size, res.size) : null;

                return (
                  <div
                    key={img.id}
                    className="flex flex-col gap-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs transition hover:border-slate-300 sm:flex-row sm:items-center"
                  >
                    {/* Thumbnail */}
                    <div className="bg-checkerboard relative h-24 w-full shrink-0 overflow-hidden rounded-xl border border-slate-200 sm:h-20 sm:w-24">
                      <img
                        src={res ? res.url : img.previewUrl}
                        alt={img.name}
                        className="h-full w-full object-contain"
                      />
                    {img.hasTransparency && (
                        <span className="absolute right-1 bottom-1 rounded bg-slate-900/75 px-1.5 py-0.5 text-[9px] font-semibold text-white">
                          See-through
                        </span>
                      )}
                    </div>

                    {/* Metadata */}
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-semibold text-slate-900" title={img.name}>
                        {img.name}
                      </p>
                      <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500">
                        <span>
                          Original:{' '}
                          <strong className="font-medium text-slate-700">
                            {img.width}×{img.height}
                          </strong>{' '}
                          ({formatBytes(img.size)})
                        </span>
                        {res ? (
                          <span className="text-indigo-700">
                            Output:{' '}
                            <strong className="font-semibold">
                              {res.width}×{res.height}
                            </strong>{' '}
                            ({formatBytes(res.size)} {getLabelForFormat(res.format)})
                          </span>
                        ) : (
                          <span className="text-slate-400">
                            Target: {previewDims.width}×{previewDims.height} px
                          </span>
                        )}
                      </div>

                      {sizeChange && !sizeChange.isSame && (
                        <span
                          className={`mt-1.5 inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                            sizeChange.isSmaller
                              ? 'bg-emerald-50 text-emerald-700'
                              : 'bg-amber-50 text-amber-700'
                          }`}
                        >
                          {sizeChange.label}
                        </span>
                      )}
                    </div>

                    {/* Item actions */}
                    <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                      {res && (
                        <>
                          <button
                            type="button"
                            onClick={() => setCompareTarget({ original: img, result: res })}
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 transition hover:border-indigo-300 hover:bg-indigo-50 hover:text-indigo-700"
                            title="Before and after comparison"
                          >
                            <Eye className="h-3.5 w-3.5" />
                            Compare
                          </button>
                          <button
                            type="button"
                            onClick={() => triggerDownload(res.url, res.outputFilename)}
                            className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-2.5 py-1.5 text-xs font-semibold text-white transition hover:bg-indigo-700"
                            title="Download resized image"
                          >
                            <Download className="h-3.5 w-3.5" />
                            Save
                          </button>
                        </>
                      )}
                      <button
                        type="button"
                        onClick={() => handleRemoveImage(img.id)}
                        disabled={isProcessing}
                        className="rounded-lg p-1.5 text-slate-400 transition hover:bg-rose-50 hover:text-rose-600 disabled:opacity-40"
                        aria-label={`Remove ${img.name}`}
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Right column: Settings panel */}
          <aside className="lg:col-span-4">
            <div className="sticky top-20 space-y-5 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
              <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
                  <Sliders className="h-4 w-4 text-indigo-600" />
                  1. Choose Size
                </div>
                <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600">
                  <ImageIcon className="h-3 w-3" />
                  {images.length} selected
                </span>
              </div>

              {/* Mode tabs */}
              <div className="grid grid-cols-3 gap-1 rounded-xl bg-slate-100 p-1">
                {(
                  [
                    { id: 'dimensions', label: 'Dimensions' },
                    { id: 'percentage', label: 'Percent' },
                    { id: 'preset', label: 'Presets' },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setOptions((prev) => ({ ...prev, mode: tab.id }))}
                    className={`rounded-lg py-1.5 text-xs font-semibold transition ${
                      options.mode === tab.id
                        ? 'bg-white text-indigo-700 shadow-2xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              {/* Custom Dimensions */}
              {options.mode === 'dimensions' && (
                <div className="space-y-3">
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label
                        htmlFor="resize-width"
                        className="mb-1 block text-xs font-semibold text-slate-700"
                      >
                        Width (px)
                      </label>
                      <input
                        id="resize-width"
                        type="number"
                        min={1}
                        max={16000}
                        value={options.width || ''}
                        onChange={(e) => handleWidthChange(e.target.value)}
                        className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm font-medium text-slate-900 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="resize-height"
                        className="mb-1 block text-xs font-semibold text-slate-700"
                      >
                        Height (px)
                      </label>
                      <input
                        id="resize-height"
                        type="number"
                        min={1}
                        max={16000}
                        value={options.height || ''}
                        onChange={(e) => handleHeightChange(e.target.value)}
                        className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm font-medium text-slate-900 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20"
                      />
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={handleToggleAspectRatio}
                    className={`flex w-full items-center justify-center gap-2 rounded-xl border px-3 py-2 text-xs font-semibold transition ${
                      options.maintainAspectRatio
                        ? 'border-indigo-200 bg-indigo-50 text-indigo-700'
                        : 'border-slate-200 bg-slate-50 text-slate-600'
                    }`}
                  >
                    {options.maintainAspectRatio ? (
                      <>
                        <Lock className="h-3.5 w-3.5" />
                        Maintain Aspect Ratio (Locked)
                      </>
                    ) : (
                      <>
                        <Unlock className="h-3.5 w-3.5" />
                        Aspect Ratio Unlocked (Free Resize)
                      </>
                    )}
                  </button>
                </div>
              )}

              {/* Percentage Scaling */}
              {options.mode === 'percentage' && (
                <div>
                  <label className="mb-2 block text-xs font-semibold text-slate-700">
                    Scale Percentage
                  </label>
                  <div className="grid grid-cols-4 gap-2">
                    {PERCENTAGE_OPTIONS.map((pct) => (
                      <button
                        key={pct}
                        type="button"
                        onClick={() => handleApplyPercentage(pct)}
                        className={`rounded-xl border py-2 text-xs font-semibold transition ${
                          options.percentage === pct
                            ? 'border-indigo-500 bg-indigo-600 text-white shadow-2xs'
                            : 'border-slate-200 bg-white text-slate-700 hover:border-indigo-300 hover:bg-indigo-50'
                        }`}
                      >
                        {pct}%
                      </button>
                    ))}
                  </div>
                  {referenceImage && (
                    <p className="mt-2.5 text-[11px] text-slate-500">
                      First image preview:{' '}
                      <strong className="text-slate-700">
                        {Math.max(1, Math.round((referenceImage.width * options.percentage) / 100))}
                        ×
                        {Math.max(1, Math.round((referenceImage.height * options.percentage) / 100))}
                      </strong>{' '}
                      px
                    </p>
                  )}
                </div>
              )}

              {/* Preset Dimensions */}
              {options.mode === 'preset' && (
                <div className="space-y-3">
                  <div className="grid grid-cols-3 gap-2">
                    {PRESET_DIMENSIONS.map((preset) => {
                      const active =
                        options.width === preset.width && options.height === preset.height;
                      return (
                        <button
                          key={preset.label}
                          type="button"
                          onClick={() => handleApplyPreset(preset.width, preset.height)}
                          className={`rounded-xl border px-2 py-2 text-center transition ${
                            active
                              ? 'border-indigo-500 bg-indigo-600 text-white shadow-2xs'
                              : 'border-slate-200 bg-white text-slate-700 hover:border-indigo-300 hover:bg-indigo-50'
                          }`}
                        >
                          <span className="block text-xs font-bold">{preset.label}</span>
                          <span
                            className={`block text-[10px] ${
                              active ? 'text-indigo-100' : 'text-slate-400'
                            }`}
                          >
                            {preset.category}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                  <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-600">
                    <input
                      type="checkbox"
                      checked={options.maintainAspectRatio}
                      onChange={handleToggleAspectRatio}
                      className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                    />
                    Fit inside preset while maintaining aspect ratio
                  </label>
                </div>
              )}

              {/* Output Format */}
              <div className="border-t border-slate-100 pt-4">
                <label className="mb-2 block text-sm font-bold text-slate-900">
                  2. File Type &amp; Quality
                </label>
                <div className="grid grid-cols-3 gap-2">
                  {FORMAT_OPTIONS.map((fmt) => {
                    const active = options.outputFormat === fmt.value;
                    return (
                      <button
                        key={fmt.value}
                        type="button"
                        onClick={() => setOptions((prev) => ({ ...prev, outputFormat: fmt.value }))}
                        className={`rounded-xl border px-2 py-2 text-center transition ${
                          active
                            ? 'border-indigo-500 bg-indigo-50 text-indigo-700 ring-1 ring-indigo-500'
                            : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300'
                        }`}
                      >
                        <span className="block text-xs font-bold">{fmt.label}</span>
                        <span className="block text-[10px] text-slate-500">{fmt.hint}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Compression Quality or Target KB / MB Size */}
              <div className="space-y-3">
                <div className="grid grid-cols-2 gap-1 rounded-xl bg-slate-100 p-1">
                  <button
                    type="button"
                    onClick={() =>
                      setOptions((prev) => ({ ...prev, compressionMode: 'quality' }))
                    }
                    className={`rounded-lg py-1.5 text-xs font-semibold transition ${
                      options.compressionMode === 'quality'
                        ? 'bg-white text-indigo-700 shadow-2xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Quality (%)
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setOptions((prev) => ({ ...prev, compressionMode: 'target-size' }))
                    }
                    className={`rounded-lg py-1.5 text-xs font-semibold transition ${
                      options.compressionMode === 'target-size'
                        ? 'bg-white text-indigo-700 shadow-2xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Max Size (KB / MB)
                  </button>
                </div>

                {options.compressionMode === 'quality' ? (
                  <div>
                    <div className="mb-1.5 flex items-center justify-between text-xs">
                      <label htmlFor="quality-slider" className="font-semibold text-slate-700">
                        Compression Quality
                      </label>
                      <span className="rounded-md bg-indigo-50 px-2 py-0.5 font-bold text-indigo-700">
                        {options.quality}%
                      </span>
                    </div>
                    <input
                      id="quality-slider"
                      type="range"
                      min={1}
                      max={100}
                      value={options.quality}
                      onChange={(e) =>
                        setOptions((prev) => ({ ...prev, quality: Number(e.target.value) }))
                      }
                      className="w-full cursor-pointer"
                    />
                    <div className="mt-1 flex justify-between text-[10px] text-slate-400">
                      <span>1% (Smallest)</span>
                      <span>
                        {options.outputFormat === 'image/png'
                          ? 'PNG is lossless'
                          : '100% (Best quality)'}
                      </span>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-2.5 rounded-xl border border-slate-200 bg-slate-50/70 p-3">
                    <label
                      htmlFor="target-size-input"
                      className="block text-xs font-semibold text-slate-700"
                    >
                      Target File Size (Under)
                    </label>
                    <div className="flex items-center gap-2">
                      <input
                        id="target-size-input"
                        type="number"
                        min={0}
                        step="any"
                        placeholder={options.sizeUnit === 'MB' ? 'e.g. 1' : 'e.g. 500'}
                        value={options.targetFileSize ?? ''}
                        onChange={(e) => {
                          const raw = e.target.value;
                          if (raw === '') {
                            setOptions((prev) => ({ ...prev, targetFileSize: null }));
                            return;
                          }
                          const num = Number(raw);
                          if (!Number.isNaN(num) && num >= 0) {
                            setOptions((prev) => ({ ...prev, targetFileSize: num }));
                          }
                        }}
                        className="min-w-0 flex-1 rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-900 placeholder:text-slate-400 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20"
                      />
                      <div className="inline-flex rounded-xl border border-slate-300 bg-white p-0.5">
                        {(['KB', 'MB'] as FileSizeUnit[]).map((unit) => (
                          <button
                            key={unit}
                            type="button"
                            onClick={() =>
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
                              }))
                            }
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
                        { label: '100 KB', value: 100, unit: 'KB' as FileSizeUnit },
                        { label: '250 KB', value: 250, unit: 'KB' as FileSizeUnit },
                        { label: '500 KB', value: 500, unit: 'KB' as FileSizeUnit },
                        { label: '1 MB', value: 1, unit: 'MB' as FileSizeUnit },
                        { label: '2 MB', value: 2, unit: 'MB' as FileSizeUnit },
                      ].map((chip) => {
                        const active =
                          options.targetFileSize === chip.value && options.sizeUnit === chip.unit;
                        return (
                          <button
                            key={chip.label}
                            type="button"
                            onClick={() =>
                              setOptions((prev) => ({
                                ...prev,
                                targetFileSize: chip.value,
                                sizeUnit: chip.unit,
                              }))
                            }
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

              {/* Background color for JPG */}
              {options.outputFormat === 'image/jpeg' && (
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5">
                  <div className="flex items-center justify-between">
                    <label
                      htmlFor="bg-color-picker"
                      className="text-xs font-semibold text-slate-700"
                    >
                      JPG Background Color
                    </label>
                    <span className="font-mono text-[11px] uppercase text-slate-500">
                      {options.backgroundColor}
                    </span>
                  </div>
                  <p className="mt-0.5 text-[11px] text-slate-500">
                    {hasAnyTransparent
                      ? 'Transparent areas detected — choose a fill color.'
                      : 'Used when converting transparent images to JPG.'}
                  </p>
                  <div className="mt-2.5 flex items-center gap-2">
                    {BG_SWATCHES.map((swatch) => (
                      <button
                        key={swatch.color}
                        type="button"
                        onClick={() =>
                          setOptions((prev) => ({ ...prev, backgroundColor: swatch.color }))
                        }
                        title={swatch.label}
                        className={`h-6 w-6 rounded-full border transition ${
                          options.backgroundColor.toLowerCase() === swatch.color.toLowerCase()
                            ? 'scale-110 border-indigo-600 ring-2 ring-indigo-500/30'
                            : 'border-slate-300'
                        }`}
                        style={{ backgroundColor: swatch.color }}
                        aria-label={`Set background color to ${swatch.label}`}
                      />
                    ))}
                    <label className="ml-auto inline-flex cursor-pointer items-center gap-1 rounded-lg border border-slate-300 bg-white px-2 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-50">
                      <Plus className="h-3 w-3" />
                      Custom
                      <input
                        id="bg-color-picker"
                        type="color"
                        value={options.backgroundColor}
                        onChange={(e) =>
                          setOptions((prev) => ({ ...prev, backgroundColor: e.target.value }))
                        }
                        className="sr-only"
                      />
                    </label>
                  </div>
                </div>
              )}

              {/* Primary Action */}
              <button
                type="button"
                onClick={handleProcessAll}
                disabled={isProcessing || images.length === 0}
                className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-5 py-3 text-sm font-semibold text-white shadow-md shadow-indigo-600/20 transition hover:bg-indigo-700 disabled:opacity-60"
              >
                {isProcessing ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Processing...
                  </>
                ) : (
                  <>
                    <Sparkles className="h-4 w-4" />
                    Resize {images.length} Image{images.length > 1 ? 's' : ''}
                  </>
                )}
              </button>
            </div>
          </aside>
        </div>
      )}

      {compareTarget && (
        <BeforeAfterPreview
          original={compareTarget.original}
          result={compareTarget.result}
          onClose={() => setCompareTarget(null)}
        />
      )}
    </div>
  );
}
