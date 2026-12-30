import { useEffect, useState } from 'react';
import { X, Download, SplitSquareHorizontal, Columns2, ArrowRight } from 'lucide-react';
import { ResizedResult, UploadedImage } from '../types/image';
import {
  formatBytes,
  formatPercentChange,
  getLabelForFormat,
  triggerDownload,
} from '../utils/format';

interface BeforeAfterPreviewProps {
  original: UploadedImage;
  result: ResizedResult;
  onClose: () => void;
}

export function BeforeAfterPreview({
  original,
  result,
  onClose,
}: BeforeAfterPreviewProps) {
  const [viewMode, setViewMode] = useState<'side-by-side' | 'slider'>('side-by-side');
  const [sliderPos, setSliderPos] = useState(50);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const change = formatPercentChange(original.size, result.size);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/70 p-4 backdrop-blur-xs"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Before and after image comparison"
    >
      <div
        className="flex max-h-[92vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-4">
          <div className="min-w-0">
            <h2 className="truncate text-base font-bold text-slate-900">
              Before &amp; After Preview
            </h2>
            <p className="truncate text-xs text-slate-500">{original.name}</p>
          </div>
          <div className="flex items-center gap-2">
            <div className="inline-flex rounded-lg border border-slate-200 bg-slate-100 p-0.5">
              <button
                type="button"
                onClick={() => setViewMode('side-by-side')}
                className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-semibold transition ${
                  viewMode === 'side-by-side'
                    ? 'bg-white text-slate-900 shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Columns2 className="h-3.5 w-3.5" />
                Side by Side
              </button>
              <button
                type="button"
                onClick={() => setViewMode('slider')}
                className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-semibold transition ${
                  viewMode === 'slider'
                    ? 'bg-white text-slate-900 shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <SplitSquareHorizontal className="h-3.5 w-3.5" />
                Split Slider
              </button>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
              aria-label="Close preview"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Comparison Canvas */}
        <div className="flex-1 overflow-auto bg-slate-100 p-5">
          {viewMode === 'side-by-side' ? (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <div className="flex flex-col overflow-hidden rounded-xl border border-slate-200 bg-white">
                <div className="flex items-center justify-between border-b border-slate-100 px-3.5 py-2 text-xs">
                  <span className="font-bold text-slate-700">Original</span>
                  <span className="font-medium text-slate-500">
                    {original.width} × {original.height} px &bull; {formatBytes(original.size)}
                  </span>
                </div>
                <div className="bg-checkerboard flex min-h-[260px] flex-1 items-center justify-center p-4">
                  <img
                    src={original.previewUrl}
                    alt={`Original ${original.name}`}
                    className="max-h-[50vh] w-auto rounded object-contain"
                  />
                </div>
              </div>

              <div className="flex flex-col overflow-hidden rounded-xl border border-indigo-200 bg-white">
                <div className="flex items-center justify-between border-b border-indigo-100 bg-indigo-50/50 px-3.5 py-2 text-xs">
                  <span className="font-bold text-indigo-700">
                    Processed ({getLabelForFormat(result.format)})
                  </span>
                  <span className="font-medium text-indigo-700">
                    {result.width} × {result.height} px &bull; {formatBytes(result.size)}
                  </span>
                </div>
                <div className="bg-checkerboard flex min-h-[260px] flex-1 items-center justify-center p-4">
                  <img
                    src={result.url}
                    alt={`Processed ${result.outputFilename}`}
                    className="max-h-[50vh] w-auto rounded object-contain"
                  />
                </div>
              </div>
            </div>
          ) : (
            <div className="mx-auto max-w-3xl">
              <div className="relative overflow-hidden rounded-xl border border-slate-300 bg-checkerboard select-none">
                {/* Processed (Full background) */}
                <img
                  src={result.url}
                  alt="Processed"
                  className="block max-h-[55vh] w-full object-contain"
                />
                {/* Original (Clipped overlay) */}
                <div
                  className="pointer-events-none absolute inset-0 overflow-hidden"
                  style={{ clipPath: `inset(0 ${100 - sliderPos}% 0 0)` }}
                >
                  <img
                    src={original.previewUrl}
                    alt="Original"
                    className="block h-full max-h-[55vh] w-full object-contain"
                  />
                </div>
                {/* Divider line */}
                <div
                  className="pointer-events-none absolute inset-y-0 w-0.5 bg-white shadow-[0_0_8px_rgba(0,0,0,0.45)]"
                  style={{ left: `${sliderPos}%` }}
                >
                  <div className="absolute top-1/2 left-1/2 flex h-8 w-8 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border-2 border-white bg-indigo-600 text-white shadow-md">
                    <SplitSquareHorizontal className="h-4 w-4" />
                  </div>
                </div>
                {/* Badges */}
                <span className="pointer-events-none absolute top-3 left-3 rounded-md bg-slate-900/75 px-2 py-1 text-[11px] font-semibold text-white">
                  Original ({formatBytes(original.size)})
                </span>
                <span className="pointer-events-none absolute top-3 right-3 rounded-md bg-indigo-600/90 px-2 py-1 text-[11px] font-semibold text-white">
                  After ({formatBytes(result.size)})
                </span>
              </div>
              <div className="mt-4 flex items-center gap-3">
                <span className="text-xs font-semibold text-slate-600">Original</span>
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={sliderPos}
                  onChange={(e) => setSliderPos(Number(e.target.value))}
                  className="flex-1 cursor-pointer"
                  aria-label="Compare original and processed image"
                />
                <span className="text-xs font-semibold text-indigo-600">Processed</span>
              </div>
            </div>
          )}
        </div>

        {/* Footer summary */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 bg-white px-5 py-3.5">
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
            <span className="font-semibold text-slate-900">
              {original.width}×{original.height}
            </span>
            <ArrowRight className="h-3.5 w-3.5 text-slate-400" />
            <span className="font-semibold text-indigo-700">
              {result.width}×{result.height}
            </span>
            <span className="text-slate-300">|</span>
            <span>{formatBytes(original.size)}</span>
            <ArrowRight className="h-3.5 w-3.5 text-slate-400" />
            <span className="font-semibold text-slate-900">{formatBytes(result.size)}</span>
            {!change.isSame && (
              <span
                className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                  change.isSmaller
                    ? 'bg-emerald-50 text-emerald-700'
                    : 'bg-amber-50 text-amber-700'
                }`}
              >
                {change.label}
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={() => triggerDownload(result.url, result.outputFilename)}
            className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white transition hover:bg-indigo-700"
          >
            <Download className="h-3.5 w-3.5" />
            Download {getLabelForFormat(result.format)}
          </button>
        </div>
      </div>
    </div>
  );
}
