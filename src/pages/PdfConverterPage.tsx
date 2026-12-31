import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  RotateCw,
  RotateCcw,
  RefreshCw,
  Trash2,
  GripVertical,
  Download,
  Eye,
  Loader2,
  CheckCircle2,
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Sliders,
} from 'lucide-react';
import {
  ImageRotation,
  PdfImageItem,
  PdfMarginPreset,
  PdfOrientation,
  PdfPageSizeKey,
  PdfPlacement,
  PdfQualityPreset,
  PdfSettings,
} from '../types/image';
import { getRotatedDimensions, validateAndLoadImages } from '../utils/imageUtils';
import {
  GeneratedPdfResult,
  PAGE_SIZE_DIMENSIONS_MM,
  QUALITY_SETTINGS,
  computeImagePlacement,
  generateMultiPagePdf,
  getMarginPt,
  getPageSizePt,
} from '../utils/pdfUtils';
import { formatBytes, triggerBlobDownload } from '../utils/format';
import { Dropzone } from '../components/Dropzone';
import { PdfPagePreview } from '../components/PdfPagePreview';
import { PdfPreviewModal } from '../components/PdfPreviewModal';

interface PdfConverterPageProps {
  onNotify: (type: 'success' | 'error' | 'info' | 'warning', title: string, description?: string) => void;
}

const PAGE_SIZE_OPTIONS: { value: PdfPageSizeKey; label: string }[] = [
  { value: 'A4', label: 'A4 (210 × 297 mm)' },
  { value: 'A3', label: 'A3 (297 × 420 mm)' },
  { value: 'A5', label: 'A5 (148 × 210 mm)' },
  { value: 'Letter', label: 'Letter (8.5 × 11 in)' },
  { value: 'Legal', label: 'Legal (8.5 × 14 in)' },
  { value: 'Original', label: 'Original Image Size' },
  { value: 'Custom', label: 'Custom Size (mm)' },
];

const ORIENTATION_OPTIONS: { value: PdfOrientation; label: string }[] = [
  { value: 'auto', label: 'Auto' },
  { value: 'portrait', label: 'Portrait' },
  { value: 'landscape', label: 'Landscape' },
];

const PLACEMENT_OPTIONS: { value: PdfPlacement; label: string }[] = [
  { value: 'fit', label: 'Fit to Page' },
  { value: 'fill', label: 'Fill Page (Cover)' },
  { value: 'center', label: 'Center Image' },
  { value: 'maintain-aspect', label: 'Maintain Original Aspect Ratio' },
  { value: 'stretch', label: 'Stretch to Page' },
];

const MARGIN_OPTIONS: { value: PdfMarginPreset; label: string; mm?: string }[] = [
  { value: 'none', label: 'None', mm: '0' },
  { value: 'small', label: 'Small', mm: '6mm' },
  { value: 'medium', label: 'Medium', mm: '12.7mm' },
  { value: 'large', label: 'Large', mm: '25.4mm' },
  { value: 'custom', label: 'Custom' },
];

function MiniPageThumbnail({
  item,
  settings,
}: {
  item: PdfImageItem;
  settings: PdfSettings;
}) {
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

  const safeMargin = Math.min(marginPt, pageSize.width * 0.4, pageSize.height * 0.4);
  const isSwapped = item.rotation === 90 || item.rotation === 270;

  const scale = Math.min(130 / pageSize.width, 130 / pageSize.height);
  const boxW = Math.max(36, Math.round(pageSize.width * scale));
  const boxH = Math.max(36, Math.round(pageSize.height * scale));

  const leftPx = rect.x;
  const topPx = pageSize.height - rect.y - rect.height;
  const innerW = isSwapped ? (rect.height / Math.max(1, rect.width)) * 100 : 100;
  const innerH = isSwapped ? (rect.width / Math.max(1, rect.height)) * 100 : 100;

  const clipStyle = {
    left: `${(safeMargin / pageSize.width) * 100}%`,
    top: `${(safeMargin / pageSize.height) * 100}%`,
    width: `${((pageSize.width - safeMargin * 2) / pageSize.width) * 100}%`,
    height: `${((pageSize.height - safeMargin * 2) / pageSize.height) * 100}%`,
  };

  return (
    <div
      className="relative overflow-hidden bg-white shadow-sm ring-1 ring-slate-200"
      style={{ width: `${boxW}px`, height: `${boxH}px` }}
    >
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
                ? `${(rect.width / Math.max(1, pageSize.width - safeMargin * 2)) * 100}%`
                : `${(rect.width / pageSize.width) * 100}%`,
            height:
              settings.placement === 'fill'
                ? `${(rect.height / Math.max(1, pageSize.height - safeMargin * 2)) * 100}%`
                : `${(rect.height / pageSize.height) * 100}%`,
          }}
        >
          <img
            src={item.previewUrl}
            alt={item.name}
            draggable={false}
            className="max-w-none shrink-0"
            style={{
              width: `${innerW}%`,
              height: `${innerH}%`,
              objectFit: settings.placement === 'stretch' ? 'fill' : 'contain',
              transform: `rotate(${item.rotation}deg)`,
            }}
          />
        </div>
      </div>
    </div>
  );
}

export function PdfConverterPage({ onNotify }: PdfConverterPageProps) {
  const [items, setItems] = useState<PdfImageItem[]>([]);
  const [errors, setErrors] = useState<string[]>([]);
  const [isLoadingFiles, setIsLoadingFiles] = useState(false);
  const [isGenerating, setIsGenerating] = useState(false);
  const [progress, setProgress] = useState({ current: 0, total: 0, label: '' });
  const [generatedPdf, setGeneratedPdf] = useState<GeneratedPdfResult | null>(null);
  const [previewIndex, setPreviewIndex] = useState<number | null>(null);
  const [showConvertedPdfPreview, setShowConvertedPdfPreview] = useState(false);

  // Drag-and-drop reorder state
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [dragOverIndex, setDragOverIndex] = useState<number | null>(null);

  const [settings, setSettings] = useState<PdfSettings>({
    pageSize: 'A4',
    customWidthMm: 210,
    customHeightMm: 297,
    orientation: 'auto',
    placement: 'fit',
    marginPreset: 'small',
    customMarginMm: 10,
    quality: 'high',
    filename: 'images-combined',
  });

  const itemsRef = useRef<PdfImageItem[]>([]);
  itemsRef.current = items;

  useEffect(() => {
    return () => {
      itemsRef.current.forEach((item) => URL.revokeObjectURL(item.previewUrl));
    };
  }, []);

  // Any structural/setting change invalidates the previously generated PDF snapshot
  const invalidateGenerated = useCallback(() => {
    setGeneratedPdf(null);
    setShowConvertedPdfPreview(false);
  }, []);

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
          const pdfItems: PdfImageItem[] = outcome.valid.map((img) => ({
            ...img,
            rotation: 0,
          }));
          setItems((prev) => [...prev, ...pdfItems]);
          invalidateGenerated();
          onNotify(
            'success',
            `Added ${pdfItems.length} image${pdfItems.length > 1 ? 's' : ''}`,
            'All images will be combined into one single multi-page PDF.'
          );
        }
      } finally {
        setIsLoadingFiles(false);
      }
    },
    [invalidateGenerated, onNotify]
  );

  const rotateItem = (id: string, delta: 90 | -90 | 180) => {
    setItems((prev) =>
      prev.map((item) => {
        if (item.id !== id) return item;
        const next = (((item.rotation + delta) % 360) + 360) % 360;
        return { ...item, rotation: next as ImageRotation };
      })
    );
    invalidateGenerated();
  };

  const removeItem = (id: string) => {
    setItems((prev) => {
      const target = prev.find((i) => i.id === id);
      if (target) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((i) => i.id !== id);
    });
    invalidateGenerated();
  };

  const clearAll = () => {
    items.forEach((item) => URL.revokeObjectURL(item.previewUrl));
    setItems([]);
    setErrors([]);
    setGeneratedPdf(null);
    setPreviewIndex(null);
  };

  const moveItem = (fromIdx: number, toIdx: number) => {
    if (fromIdx === toIdx || toIdx < 0 || toIdx >= items.length) return;
    setItems((prev) => {
      const copy = [...prev];
      const [moved] = copy.splice(fromIdx, 1);
      copy.splice(toIdx, 0, moved);
      return copy;
    });
    invalidateGenerated();
  };

  const handleDragStart = (index: number, e: React.DragEvent<HTMLDivElement>) => {
    setDragIndex(index);
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', String(index));
  };

  const handleDragOver = (index: number, e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    if (dragOverIndex !== index) {
      setDragOverIndex(index);
    }
  };

  const handleDrop = (targetIndex: number, e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    const fromIndex =
      dragIndex !== null ? dragIndex : parseInt(e.dataTransfer.getData('text/plain'), 10);
    if (!Number.isNaN(fromIndex) && fromIndex !== targetIndex) {
      moveItem(fromIndex, targetIndex);
    }
    setDragIndex(null);
    setDragOverIndex(null);
  };

  const handleDragEnd = () => {
    setDragIndex(null);
    setDragOverIndex(null);
  };

  const handleGeneratePdf = async () => {
    if (items.length === 0) return;
    setIsGenerating(true);
    setErrors([]);
    setProgress({ current: 0, total: items.length, label: 'Initializing PDF document...' });

    try {
      const result = await generateMultiPagePdf(items, settings, (current, total, name) => {
        setProgress({ current, total, label: name });
      });
      setGeneratedPdf(result);
      setShowConvertedPdfPreview(true);
      onNotify(
        'success',
        `PDF ready to view (${result.pageCount} ${result.pageCount === 1 ? 'page' : 'pages'})`,
        `${result.filename} • ${formatBytes(result.size)} — review before downloading.`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to generate PDF.';
      setErrors([msg]);
      onNotify('error', 'PDF generation failed', msg);
    } finally {
      setIsGenerating(false);
    }
  };

  const handleDownloadPdf = () => {
    if (!generatedPdf) return;
    triggerBlobDownload(generatedPdf.blob, generatedPdf.filename);
    onNotify(
      'success',
      'Downloading PDF',
      `${generatedPdf.filename} (${generatedPdf.pageCount} pages)`
    );
  };

  const handleGenerateAndDownload = async () => {
    if (items.length === 0) return;
    setIsGenerating(true);
    setErrors([]);
    setProgress({ current: 0, total: items.length, label: 'Building multi-page PDF...' });

    try {
      const result = await generateMultiPagePdf(items, settings, (current, total, name) => {
        setProgress({ current, total, label: name });
      });
      setGeneratedPdf(result);
      triggerBlobDownload(result.blob, result.filename);
      onNotify(
        'success',
        `PDF downloaded (${result.pageCount} pages)`,
        `${result.filename} • ${formatBytes(result.size)}`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to generate PDF.';
      setErrors([msg]);
      onNotify('error', 'PDF generation failed', msg);
    } finally {
      setIsGenerating(false);
    }
  };

  const totalInputBytes = useMemo(
    () => items.reduce((sum, item) => sum + item.size, 0),
    [items]
  );

  const updateSetting = <K extends keyof PdfSettings>(key: K, value: PdfSettings[K]) => {
    setSettings((prev) => ({ ...prev, [key]: value }));
    invalidateGenerated();
  };

  return (
    <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 sm:py-10 lg:px-8">
      {/* Header */}
      <div className="mb-8 flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl">
            Image to PDF
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            All uploaded images combine into <strong>one single PDF</strong> — one page per image.
          </p>
        </div>

        {items.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setPreviewIndex(0)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm font-semibold text-slate-700 transition hover:border-violet-300 hover:bg-violet-50 hover:text-violet-700"
            >
              <Eye className="h-4 w-4" />
              Preview Pages
            </button>
            <button
              type="button"
              onClick={clearAll}
              disabled={isGenerating}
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
              <p className="font-semibold">Notice:</p>
              <ul className="mt-1 list-inside list-disc space-y-0.5">
                {errors.map((err, idx) => (
                  <li key={idx}>{err}</li>
                ))}
              </ul>
            </div>
          </div>
        </div>
      )}

      {/* Empty upload state */}
      {items.length === 0 ? (
        <div className="mx-auto max-w-3xl">
          <Dropzone
            onFilesSelected={handleFilesSelected}
            disabled={isLoadingFiles}
            title={
              isLoadingFiles
                ? 'Validating and loading images...'
                : 'Drop images here to combine into one PDF'
            }
            subtitle="Upload 1 or multiple JPG, PNG, WEBP, or BMP files — e.g. 10 images create 1 PDF with 10 pages"
          />
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Left: Ordered Thumbnail Grid */}
          <div className="space-y-4 lg:col-span-8">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex-1">
                <Dropzone
                  compact
                  onFilesSelected={handleFilesSelected}
                  disabled={isLoadingFiles || isGenerating}
                  title={isLoadingFiles ? 'Adding images...' : 'Add more images'}
                  subtitle={`${items.length} ${items.length === 1 ? 'page' : 'pages'} in 1 PDF • ${formatBytes(totalInputBytes)} total`}
                />
              </div>
            </div>

            {/* Generated PDF Banner */}
            {generatedPdf && !isGenerating && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-emerald-200 bg-emerald-50 p-4">
                <div className="flex items-start gap-3">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-600 text-white">
                    <CheckCircle2 className="h-5 w-5" />
                  </div>
                  <div>
                    <p className="text-sm font-bold text-emerald-900">
                      Ready: {generatedPdf.filename}
                    </p>
                    <p className="text-xs text-emerald-700">
                      <strong>
                        {generatedPdf.pageCount}{' '}
                        {generatedPdf.pageCount === 1 ? 'page' : 'pages'}
                      </strong>{' '}
                      in 1 single PDF &bull; {formatBytes(generatedPdf.size)}
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setShowConvertedPdfPreview(true)}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-300 bg-white px-4 py-2.5 text-sm font-semibold text-emerald-800 transition hover:bg-emerald-100"
                  >
                    <Eye className="h-4 w-4" />
                    View PDF
                  </button>
                  <button
                    type="button"
                    onClick={handleDownloadPdf}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-emerald-700"
                  >
                    <Download className="h-4 w-4" />
                    Download PDF
                  </button>
                </div>
              </div>
            )}

            {/* Progress bar */}
            {isGenerating && (
              <div className="rounded-xl border border-violet-200 bg-violet-50/80 p-4">
                <div className="flex items-center justify-between text-xs font-semibold text-violet-800">
                  <span className="flex items-center gap-2">
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Adding page {progress.current} of {progress.total}: {progress.label}
                  </span>
                  <span>
                    {Math.round((progress.current / Math.max(1, progress.total)) * 100)}%
                  </span>
                </div>
                <div className="mt-2 h-2 overflow-hidden rounded-full bg-violet-100">
                  <div
                    className="h-full rounded-full bg-violet-600 transition-all duration-200"
                    style={{
                      width: `${Math.round((progress.current / Math.max(1, progress.total)) * 100)}%`,
                    }}
                  />
                </div>
              </div>
            )}

            <p className="text-xs text-slate-500">
              Drag cards to change page order, or use the arrows on each card.
            </p>

            {/* Draggable page grid */}
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
              {items.map((item, idx) => {
                const isDraggingThis = dragIndex === idx;
                const isDragTarget = dragOverIndex === idx && dragIndex !== idx;
                const rotatedDims = getRotatedDimensions(item.width, item.height, item.rotation);

                return (
                  <div
                    key={item.id}
                    draggable={!isGenerating}
                    onDragStart={(e) => handleDragStart(idx, e)}
                    onDragOver={(e) => handleDragOver(idx, e)}
                    onDragLeave={() => setDragOverIndex(null)}
                    onDrop={(e) => handleDrop(idx, e)}
                    onDragEnd={handleDragEnd}
                    className={`group relative flex flex-col overflow-hidden rounded-2xl border bg-white shadow-2xs transition-all ${
                      isDraggingThis
                        ? 'scale-[0.98] border-violet-400 opacity-50'
                        : isDragTarget
                        ? 'border-violet-500 ring-2 ring-violet-500/30'
                        : 'border-slate-200 hover:border-violet-300 hover:shadow-md'
                    }`}
                  >
                    {/* Card top bar: page number + drag handle + remove */}
                    <div className="flex items-center justify-between border-b border-slate-100 bg-slate-50/70 px-3 py-2">
                      <div className="flex items-center gap-1.5">
                        <span
                          className="cursor-grab text-slate-400 active:cursor-grabbing"
                          title="Drag to reorder"
                        >
                          <GripVertical className="h-4 w-4" />
                        </span>
                        <span className="inline-flex items-center rounded-md bg-violet-600 px-2 py-0.5 text-[11px] font-bold text-white">
                          Page {idx + 1}
                        </span>
                        {item.rotation !== 0 && (
                          <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                            {item.rotation}°
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-0.5">
                        <button
                          type="button"
                          onClick={() => setPreviewIndex(idx)}
                          className="rounded-md p-1 text-slate-400 transition hover:bg-violet-50 hover:text-violet-700"
                          title={`Preview page ${idx + 1}`}
                          aria-label={`Preview page ${idx + 1}`}
                        >
                          <Eye className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => removeItem(item.id)}
                          disabled={isGenerating}
                          className="rounded-md p-1 text-slate-400 transition hover:bg-rose-50 hover:text-rose-600 disabled:opacity-40"
                          title={`Remove ${item.name}`}
                          aria-label={`Remove ${item.name}`}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>

                    {/* Live page miniature */}
                    <div
                      onClick={() => setPreviewIndex(idx)}
                      className="flex h-40 cursor-pointer items-center justify-center bg-slate-100/90 p-3"
                      title="Click to inspect full page preview"
                    >
                      <MiniPageThumbnail item={item} settings={settings} />
                    </div>

                    {/* File info */}
                    <div className="border-t border-slate-100 px-3 pt-2.5 pb-2">
                      <p className="truncate text-xs font-semibold text-slate-900" title={item.name}>
                        {item.name}
                      </p>
                      <p className="mt-0.5 text-[11px] text-slate-500">
                        {rotatedDims.width} × {rotatedDims.height} px &bull; {formatBytes(item.size)}
                      </p>
                    </div>

                    {/* Rotation & Reorder buttons */}
                    <div className="flex items-center justify-between border-t border-slate-100 bg-slate-50/50 px-2.5 py-2">
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => rotateItem(item.id, -90)}
                          className="rounded-lg border border-slate-200 bg-white p-1.5 text-slate-600 transition hover:border-violet-300 hover:bg-violet-50 hover:text-violet-700"
                          title="Rotate 90° anticlockwise"
                          aria-label="Rotate 90 degrees anticlockwise"
                        >
                          <RotateCcw className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => rotateItem(item.id, 90)}
                          className="rounded-lg border border-slate-200 bg-white p-1.5 text-slate-600 transition hover:border-violet-300 hover:bg-violet-50 hover:text-violet-700"
                          title="Rotate 90° clockwise"
                          aria-label="Rotate 90 degrees clockwise"
                        >
                          <RotateCw className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => rotateItem(item.id, 180)}
                          className="inline-flex items-center gap-0.5 rounded-lg border border-slate-200 bg-white px-1.5 py-1.5 text-[10px] font-bold text-slate-600 transition hover:border-violet-300 hover:bg-violet-50 hover:text-violet-700"
                          title="Rotate 180°"
                          aria-label="Rotate 180 degrees"
                        >
                          <RefreshCw className="h-3 w-3" />
                          180°
                        </button>
                      </div>

                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => moveItem(idx, idx - 1)}
                          disabled={idx === 0}
                          className="rounded-lg border border-slate-200 bg-white p-1.5 text-slate-600 transition hover:bg-slate-100 disabled:opacity-30"
                          title="Move earlier"
                          aria-label="Move page earlier"
                        >
                          <ArrowLeft className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => moveItem(idx, idx + 1)}
                          disabled={idx === items.length - 1}
                          className="rounded-lg border border-slate-200 bg-white p-1.5 text-slate-600 transition hover:bg-slate-100 disabled:opacity-30"
                          title="Move later"
                          aria-label="Move page later"
                        >
                          <ArrowRight className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Right: PDF Settings Panel */}
          <aside className="lg:col-span-4">
            <div className="sticky top-20 space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
              <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
                  <Sliders className="h-4 w-4 text-violet-600" />
                  PDF Options
                </div>
                <span className="rounded-full bg-violet-50 px-2.5 py-0.5 text-[11px] font-bold text-violet-700">
                  1 PDF &bull; {items.length} {items.length === 1 ? 'Page' : 'Pages'}
                </span>
              </div>

              {/* Filename */}
              <div>
                <label
                  htmlFor="pdf-filename"
                  className="mb-1.5 block text-xs font-semibold text-slate-700"
                >
                  PDF Filename
                </label>
                <div className="flex items-center overflow-hidden rounded-xl border border-slate-300 bg-white focus-within:border-violet-500 focus-within:ring-2 focus-within:ring-violet-500/20">
                  <input
                    id="pdf-filename"
                    type="text"
                    value={settings.filename}
                    onChange={(e) => updateSetting('filename', e.target.value)}
                    placeholder="images-combined"
                    className="min-w-0 flex-1 px-3 py-2 text-sm text-slate-900 outline-none"
                  />
                  <span className="border-l border-slate-200 bg-slate-50 px-2.5 py-2 text-xs font-semibold text-slate-500">
                    .pdf
                  </span>
                </div>
              </div>

              {/* Page Size */}
              <div>
                <label
                  htmlFor="pdf-pagesize"
                  className="mb-1.5 block text-xs font-semibold text-slate-700"
                >
                  Page Size
                </label>
                <select
                  id="pdf-pagesize"
                  value={settings.pageSize}
                  onChange={(e) => updateSetting('pageSize', e.target.value as PdfPageSizeKey)}
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-violet-500 focus:ring-2 focus:ring-violet-500/20"
                >
                  {PAGE_SIZE_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
                {settings.pageSize === 'Custom' && (
                  <div className="mt-2.5 grid grid-cols-2 gap-2.5">
                    <div>
                      <label className="mb-1 block text-[11px] font-medium text-slate-600">
                        Width (mm)
                      </label>
                      <input
                        type="number"
                        min={20}
                        max={2000}
                        value={settings.customWidthMm}
                        onChange={(e) =>
                          updateSetting('customWidthMm', Math.max(20, Number(e.target.value) || 210))
                        }
                        className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs outline-none focus:border-violet-500"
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
                        value={settings.customHeightMm}
                        onChange={(e) =>
                          updateSetting(
                            'customHeightMm',
                            Math.max(20, Number(e.target.value) || 297)
                          )
                        }
                        className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs outline-none focus:border-violet-500"
                      />
                    </div>
                  </div>
                )}
                {settings.pageSize !== 'Original' && settings.pageSize !== 'Custom' && (
                  <p className="mt-1 text-[11px] text-slate-400">
                    Standard: {PAGE_SIZE_DIMENSIONS_MM[settings.pageSize].label}
                  </p>
                )}
              </div>

              {/* Orientation */}
              <div>
                <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                  Orientation
                </label>
                <div className="grid grid-cols-3 gap-1.5 rounded-xl bg-slate-100 p-1">
                  {ORIENTATION_OPTIONS.map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => updateSetting('orientation', opt.value)}
                      className={`rounded-lg py-1.5 text-xs font-semibold transition ${
                        settings.orientation === opt.value
                          ? 'bg-white text-violet-700 shadow-2xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Image Placement */}
              <div>
                <label
                  htmlFor="pdf-placement"
                  className="mb-1.5 block text-xs font-semibold text-slate-700"
                >
                  How images fit on each page
                </label>
                <select
                  id="pdf-placement"
                  value={settings.placement}
                  onChange={(e) => updateSetting('placement', e.target.value as PdfPlacement)}
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-violet-500 focus:ring-2 focus:ring-violet-500/20"
                >
                  {PLACEMENT_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>

              {/* Margins */}
              <div>
                <label className="mb-1.5 block text-xs font-semibold text-slate-700">Margins</label>
                <div className="grid grid-cols-5 gap-1">
                  {MARGIN_OPTIONS.map((opt) => {
                    const active = settings.marginPreset === opt.value;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => updateSetting('marginPreset', opt.value)}
                        className={`rounded-lg border px-1 py-1.5 text-center text-[11px] font-semibold transition ${
                          active
                            ? 'border-violet-500 bg-violet-600 text-white'
                            : 'border-slate-200 bg-white text-slate-600 hover:border-violet-300'
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
                {settings.marginPreset === 'custom' && (
                  <div className="mt-2 flex items-center gap-2">
                    <label
                      htmlFor="custom-margin"
                      className="text-[11px] font-medium text-slate-600"
                    >
                      Margin (mm):
                    </label>
                    <input
                      id="custom-margin"
                      type="number"
                      min={0}
                      max={100}
                      step={0.5}
                      value={settings.customMarginMm}
                      onChange={(e) =>
                        updateSetting(
                          'customMarginMm',
                          Math.max(0, Math.min(100, Number(e.target.value) || 0))
                        )
                      }
                      className="w-24 rounded-lg border border-slate-300 px-2.5 py-1 text-xs outline-none focus:border-violet-500"
                    />
                  </div>
                )}
              </div>

              {/* PDF Quality */}
              <div>
                <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                  PDF Quality
                </label>
                <div className="space-y-1.5">
                  {(Object.keys(QUALITY_SETTINGS) as PdfQualityPreset[]).map((qKey) => {
                    const info = QUALITY_SETTINGS[qKey];
                    const active = settings.quality === qKey;
                    return (
                      <button
                        key={qKey}
                        type="button"
                        onClick={() => updateSetting('quality', qKey)}
                        className={`flex w-full items-center justify-between rounded-xl border px-3 py-2 text-left transition ${
                          active
                            ? 'border-violet-500 bg-violet-50 ring-1 ring-violet-500'
                            : 'border-slate-200 bg-white hover:border-slate-300'
                        }`}
                      >
                        <div>
                          <span
                            className={`block text-xs font-bold ${
                              active ? 'text-violet-800' : 'text-slate-800'
                            }`}
                          >
                            {info.label}
                          </span>
                          <span className="block text-[11px] text-slate-500">
                            {info.description}
                          </span>
                        </div>
                        <div
                          className={`h-4 w-4 rounded-full border-2 ${
                            active
                              ? 'border-violet-600 bg-violet-600'
                              : 'border-slate-300 bg-white'
                          }`}
                        />
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Actions */}
              <div className="space-y-2 border-t border-slate-100 pt-4">
                <button
                  type="button"
                  onClick={handleGeneratePdf}
                  disabled={isGenerating || items.length === 0}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-violet-600 px-5 py-3 text-sm font-semibold text-white shadow-md shadow-violet-600/20 transition hover:bg-violet-700 disabled:opacity-60"
                >
                  {isGenerating ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      Creating PDF ({progress.current}/{progress.total})...
                    </>
                  ) : (
                    <>
                      <Eye className="h-4 w-4" />
                      Convert &amp; Preview PDF ({items.length}{' '}
                      {items.length === 1 ? 'Page' : 'Pages'})
                    </>
                  )}
                </button>

                <button
                  type="button"
                  onClick={handleGenerateAndDownload}
                  disabled={isGenerating || items.length === 0}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"
                >
                  <Download className="h-3.5 w-3.5" />
                  Convert &amp; Download Directly
                </button>
              </div>
            </div>
          </aside>
        </div>
      )}

      {previewIndex !== null && items.length > 0 && (
        <PdfPagePreview
          items={items}
          settings={settings}
          initialIndex={previewIndex}
          onClose={() => setPreviewIndex(null)}
        />
      )}

      {showConvertedPdfPreview && generatedPdf && (
        <PdfPreviewModal
          blob={generatedPdf.blob}
          filename={generatedPdf.filename}
          title="Converted PDF Preview"
          onClose={() => setShowConvertedPdfPreview(false)}
          onDownload={handleDownloadPdf}
        />
      )}
    </div>
  );
}
