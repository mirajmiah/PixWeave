import { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, X, FileText } from 'lucide-react';
import { PdfImageItem, PdfSettings } from '../types/image';
import { getRotatedDimensions } from '../utils/imageUtils';
import { computeImagePlacement, getMarginPt, getPageSizePt } from '../utils/pdfUtils';

interface PdfPagePreviewProps {
  items: PdfImageItem[];
  settings: PdfSettings;
  initialIndex?: number;
  onClose: () => void;
}

export function PdfPagePreview({
  items,
  settings,
  initialIndex = 0,
  onClose,
}: PdfPagePreviewProps) {
  const [pageIndex, setPageIndex] = useState(
    Math.min(Math.max(0, initialIndex), Math.max(0, items.length - 1))
  );

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      if (e.key === 'ArrowRight') {
        setPageIndex((prev) => Math.min(items.length - 1, prev + 1));
      }
      if (e.key === 'ArrowLeft') {
        setPageIndex((prev) => Math.max(0, prev - 1));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [items.length, onClose]);

  const item = items[pageIndex];
  if (!item) return null;

  const rotatedDims = getRotatedDimensions(item.width, item.height, item.rotation);
  const pageSize = getPageSizePt(rotatedDims.width, rotatedDims.height, settings);
  const marginPt = getMarginPt(settings);
  const rect = computeImagePlacement(
    pageSize.width,
    pageSize.height,
    rotatedDims.width,
    rotatedDims.height,
    marginPt,
    settings.placement
  );

  // Convert PDF bottom-left origin to CSS top-left percentages
  const safeMargin = Math.min(marginPt, pageSize.width * 0.4, pageSize.height * 0.4);
  const clipStyle = {
    left: `${(safeMargin / pageSize.width) * 100}%`,
    top: `${(safeMargin / pageSize.height) * 100}%`,
    width: `${((pageSize.width - safeMargin * 2) / pageSize.width) * 100}%`,
    height: `${((pageSize.height - safeMargin * 2) / pageSize.height) * 100}%`,
  };

  // Placement relative to full page
  const isSwapped = item.rotation === 90 || item.rotation === 270;
  const drawW = rect.width;
  const drawH = rect.height;
  const leftPx = rect.x;
  const topPx = pageSize.height - rect.y - rect.height;

  // Inner unrotated image dimensions inside the rotated frame
  const imgWPercent = isSwapped ? (drawH / Math.max(1, drawW)) * 100 : 100;
  const imgHPercent = isSwapped ? (drawW / Math.max(1, drawH)) * 100 : 100;

  // Scale preview frame to fit nicely on screen
  const maxPreviewW = 540;
  const maxPreviewH = 540;
  const scale = Math.min(maxPreviewW / pageSize.width, maxPreviewH / pageSize.height);
  const displayW = Math.round(pageSize.width * scale);
  const displayH = Math.round(pageSize.height * scale);

  const pageWidthMm = Math.round((pageSize.width / 72) * 25.4);
  const pageHeightMm = Math.round((pageSize.height / 72) * 25.4);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/75 p-4 backdrop-blur-xs"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="PDF page preview"
    >
      <div
        className="flex max-h-[94vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-violet-100 text-violet-700">
              <FileText className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <h2 className="truncate text-sm font-bold text-slate-900">
                PDF Page Preview — Page {pageIndex + 1} of {items.length}
              </h2>
              <p className="truncate text-xs text-slate-500">
                {item.name} &bull; {pageWidthMm} × {pageHeightMm} mm &bull; Rotation {item.rotation}°
              </p>
            </div>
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

        <div className="flex flex-1 flex-col items-center justify-center overflow-auto bg-slate-200/80 p-6">
          <div
            className="relative shrink-0 overflow-hidden bg-white shadow-xl ring-1 ring-slate-300"
            style={{ width: `${displayW}px`, height: `${displayH}px` }}
          >
            {/* Margin guide */}
            {safeMargin > 0 && (
              <div
                className="pointer-events-none absolute border border-dashed border-violet-300/70"
                style={clipStyle}
              />
            )}

            {/* Image placement box */}
            <div
              className="absolute overflow-hidden"
              style={
                settings.placement === 'fill'
                  ? clipStyle
                  : { left: 0, top: 0, width: '100%', height: '100%' }
              }
            >
              <div
                className="absolute flex items-center justify-center"
                style={{
                  left:
                    settings.placement === 'fill'
                      ? `${((leftPx - safeMargin) / Math.max(1, pageSize.width - safeMargin * 2)) * 100}%`
                      : `${(leftPx / pageSize.width) * 100}%`,
                  top:
                    settings.placement === 'fill'
                      ? `${((topPx - safeMargin) / Math.max(1, pageSize.height - safeMargin * 2)) * 100}%`
                      : `${(topPx / pageSize.height) * 100}%`,
                  width:
                    settings.placement === 'fill'
                      ? `${(drawW / Math.max(1, pageSize.width - safeMargin * 2)) * 100}%`
                      : `${(drawW / pageSize.width) * 100}%`,
                  height:
                    settings.placement === 'fill'
                      ? `${(drawH / Math.max(1, pageSize.height - safeMargin * 2)) * 100}%`
                      : `${(drawH / pageSize.height) * 100}%`,
                }}
              >
                <img
                  src={item.previewUrl}
                  alt={item.name}
                  className="max-w-none shrink-0"
                  style={{
                    width: `${imgWPercent}%`,
                    height: `${imgHPercent}%`,
                    objectFit: settings.placement === 'stretch' ? 'fill' : 'contain',
                    transform: `rotate(${item.rotation}deg)`,
                  }}
                />
              </div>
            </div>
          </div>

          {/* Page navigation */}
          <div className="mt-5 flex items-center gap-3">
            <button
              type="button"
              onClick={() => setPageIndex((prev) => Math.max(0, prev - 1))}
              disabled={pageIndex === 0}
              className="inline-flex items-center gap-1 rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 shadow-2xs transition hover:bg-slate-50 disabled:opacity-40"
            >
              <ChevronLeft className="h-4 w-4" />
              Previous
            </button>
            <span className="rounded-lg bg-white px-3 py-1.5 text-xs font-bold text-slate-800 shadow-2xs">
              {pageIndex + 1} / {items.length}
            </span>
            <button
              type="button"
              onClick={() => setPageIndex((prev) => Math.min(items.length - 1, prev + 1))}
              disabled={pageIndex === items.length - 1}
              className="inline-flex items-center gap-1 rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 shadow-2xs transition hover:bg-slate-50 disabled:opacity-40"
            >
              Next
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
