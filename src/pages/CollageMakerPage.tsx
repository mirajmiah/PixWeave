import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  LayoutGrid,
  Download,
  Trash2,
  Plus,
  Loader2,
  RefreshCw,
  Sliders,
  Move,
  Image as ImageIcon,
  ArrowLeftRight,
} from 'lucide-react';
import { SupportedOutputFormat, UploadedImage } from '../types/image';
import { validateAndLoadImages } from '../utils/imageUtils';
import {
  formatBytes,
  getExtensionForFormat,
  triggerBlobDownload,
} from '../utils/format';
import {
  COLLAGE_CANVAS_PRESETS,
  COLLAGE_LAYOUTS,
  CellTransform,
  CollageFitMode,
  CollageSettings,
  buildGridCells,
  exportCollageBlob,
  renderCollageToCanvas,
} from '../utils/collageUtils';
import { Dropzone } from '../components/Dropzone';

interface CollageMakerPageProps {
  onNotify: (type: 'success' | 'error' | 'info' | 'warning', title: string, description?: string) => void;
}

const LAYOUT_CATEGORIES = ['2', '3', '4', '5', '6', '8', '9', 'custom'] as const;
const COLOR_SWATCHES = ['#ffffff', '#000000', '#f1f5f9', '#e2e8f0', '#fef3c7', '#dbeafe', '#fce7f3'];

export function CollageMakerPage({ onNotify }: CollageMakerPageProps) {
  const [images, setImages] = useState<UploadedImage[]>([]);
  const [activeCategory, setActiveCategory] = useState<(typeof LAYOUT_CATEGORIES)[number]>('4');
  const [layoutId, setLayoutId] = useState<string>('4-grid');
  const [customCols, setCustomCols] = useState(2);
  const [customRows, setCustomRows] = useState(2);
  const [cellImageIds, setCellImageIds] = useState<(string | null)[]>([null, null, null, null]);
  const [transforms, setTransforms] = useState<Record<string, CellTransform>>({});
  const [selectedCell, setSelectedCell] = useState<number>(0);
  const [dragCell, setDragCell] = useState<number | null>(null);
  const [dragOverCell, setDragOverCell] = useState<number | null>(null);

  const [canvasPresetId, setCanvasPresetId] = useState<string>('square');
  const [settings, setSettings] = useState<CollageSettings>({
    canvasWidth: 1200,
    canvasHeight: 1200,
    spacing: 12,
    outerMargin: 16,
    borderWidth: 0,
    borderColor: '#ffffff',
    cornerRadius: 12,
    backgroundColor: '#ffffff',
    transparentBg: false,
    fitMode: 'fill',
    outputFormat: 'image/png',
    quality: 92,
  });

  const [isLoadingFiles, setIsLoadingFiles] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const replaceInputRef = useRef<HTMLInputElement | null>(null);
  const replaceTargetIdRef = useRef<string | null>(null);
  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const imagesRef = useRef<UploadedImage[]>([]);
  imagesRef.current = images;

  useEffect(() => {
    return () => {
      imagesRef.current.forEach((img) => URL.revokeObjectURL(img.previewUrl));
    };
  }, []);

  const cells = useMemo(() => {
    if (activeCategory === 'custom') {
      return buildGridCells(customCols, customRows);
    }
    const found = COLLAGE_LAYOUTS.find((l) => l.id === layoutId);
    return found ? found.cells : buildGridCells(2, 2);
  }, [activeCategory, customCols, customRows, layoutId]);

  // Keep cellImageIds array aligned with current cell count
  useEffect(() => {
    setCellImageIds((prev) => {
      if (prev.length === cells.length) return prev;
      const next: (string | null)[] = new Array(cells.length).fill(null);
      for (let i = 0; i < cells.length; i++) {
        next[i] = prev[i] ?? images[i]?.id ?? null;
      }
      return next;
    });
    if (selectedCell >= cells.length) {
      setSelectedCell(0);
    }
  }, [cells.length, images, selectedCell]);

  const imagesById = useMemo(() => {
    const map = new Map<string, UploadedImage>();
    images.forEach((img) => map.set(img.id, img));
    return map;
  }, [images]);

  // Re-render live preview canvas whenever anything changes
  useEffect(() => {
    const canvas = previewCanvasRef.current;
    if (!canvas || images.length === 0) return;

    // Cap live preview canvas size for smooth 60fps feedback while preserving exact ratio
    const maxPreviewSide = 900;
    const scale = Math.min(1, maxPreviewSide / Math.max(settings.canvasWidth, settings.canvasHeight));
    const previewSettings: CollageSettings = {
      ...settings,
      canvasWidth: Math.round(settings.canvasWidth * scale),
      canvasHeight: Math.round(settings.canvasHeight * scale),
      spacing: settings.spacing * scale,
      outerMargin: settings.outerMargin * scale,
      borderWidth: settings.borderWidth * scale,
      cornerRadius: settings.cornerRadius * scale,
    };

    let cancelled = false;
    renderCollageToCanvas(canvas, cells, cellImageIds, imagesById, transforms, previewSettings).catch(
      () => {
        if (!cancelled) {
          // silently ignore transient preview cancellation
        }
      }
    );
    return () => {
      cancelled = true;
    };
  }, [cells, cellImageIds, images.length, imagesById, settings, transforms]);

  const handleFilesSelected = useCallback(
    async (files: File[]) => {
      if (files.length === 0) return;
      setIsLoadingFiles(true);
      try {
        const outcome = await validateAndLoadImages(files);
        if (outcome.errors.length > 0) {
          onNotify('warning', `${outcome.errors.length} file(s) skipped`, outcome.errors[0]);
        }
        if (outcome.valid.length > 0) {
          setImages((prev) => {
            const combined = [...prev, ...outcome.valid];
            // Fill empty cells automatically
            setCellImageIds((prevCells) => {
              const next = [...prevCells];
              let imgCursor = 0;
              for (let i = 0; i < next.length && imgCursor < outcome.valid.length; i++) {
                if (!next[i]) {
                  next[i] = outcome.valid[imgCursor].id;
                  imgCursor++;
                }
              }
              return next;
            });
            return combined;
          });
          onNotify(
            'success',
            `Added ${outcome.valid.length} image${outcome.valid.length > 1 ? 's' : ''}`,
            'Drag cells or click any photo to adjust zoom and position.'
          );
        }
      } finally {
        setIsLoadingFiles(false);
      }
    },
    [onNotify]
  );

  const handleReplaceFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    const targetId = replaceTargetIdRef.current;
    e.target.value = '';
    if (!file || !targetId) return;

    const outcome = await validateAndLoadImages([file]);
    if (outcome.errors.length > 0 || outcome.valid.length === 0) {
      onNotify('error', 'Could not replace image', outcome.errors[0] || 'Invalid file.');
      return;
    }
    const replacement = outcome.valid[0];
    setImages((prev) =>
      prev.map((img) => {
        if (img.id === targetId) {
          URL.revokeObjectURL(img.previewUrl);
          return replacement;
        }
        return img;
      })
    );
    setCellImageIds((prev) => prev.map((id) => (id === targetId ? replacement.id : id)));
    onNotify('success', 'Image replaced', replacement.name);
  };

  const handleRemoveImage = (id: string) => {
    setImages((prev) => {
      const target = prev.find((i) => i.id === id);
      if (target) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((i) => i.id !== id);
    });
    setCellImageIds((prev) => prev.map((cid) => (cid === id ? null : cid)));
  };

  const handleClearAll = () => {
    images.forEach((img) => URL.revokeObjectURL(img.previewUrl));
    setImages([]);
    setCellImageIds(new Array(cells.length).fill(null));
    setTransforms({});
  };

  const swapCells = (fromIdx: number, toIdx: number) => {
    if (fromIdx === toIdx) return;
    setCellImageIds((prev) => {
      const copy = [...prev];
      const temp = copy[fromIdx];
      copy[fromIdx] = copy[toIdx];
      copy[toIdx] = temp;
      return copy;
    });
    setSelectedCell(toIdx);
  };

  const handleCategoryChange = (cat: (typeof LAYOUT_CATEGORIES)[number]) => {
    setActiveCategory(cat);
    if (cat !== 'custom') {
      const first = COLLAGE_LAYOUTS.find((l) => l.category === cat);
      if (first) setLayoutId(first.id);
    }
  };

  const handleCanvasPresetChange = (presetId: string) => {
    setCanvasPresetId(presetId);
    const preset = COLLAGE_CANVAS_PRESETS.find((p) => p.id === presetId);
    if (preset && preset.id !== 'custom') {
      setSettings((prev) => ({
        ...prev,
        canvasWidth: preset.width,
        canvasHeight: preset.height,
      }));
    }
  };

  const activeTransform: CellTransform = transforms[String(selectedCell)] ?? {
    zoom: 1,
    offsetX: 0,
    offsetY: 0,
  };

  const updateSelectedTransform = (patch: Partial<CellTransform>) => {
    setTransforms((prev) => ({
      ...prev,
      [String(selectedCell)]: {
        ...(prev[String(selectedCell)] ?? { zoom: 1, offsetX: 0, offsetY: 0 }),
        ...patch,
      },
    }));
  };

  const handleExport = async () => {
    if (images.length === 0) return;
    setIsExporting(true);
    try {
      const blob = await exportCollageBlob(
        cells,
        cellImageIds,
        imagesById,
        transforms,
        settings
      );
      const ext = getExtensionForFormat(settings.outputFormat);
      const filename = `pixweave-collage-${settings.canvasWidth}x${settings.canvasHeight}.${ext}`;
      triggerBlobDownload(blob, filename);
      onNotify(
        'success',
        'Collage downloaded',
        `${filename} (${formatBytes(blob.size)})`
      );
    } catch (err) {
      onNotify(
        'error',
        'Export failed',
        err instanceof Error ? err.message : 'Unable to export collage.'
      );
    } finally {
      setIsExporting(false);
    }
  };

  const layoutsForCategory = useMemo(
    () => COLLAGE_LAYOUTS.filter((l) => l.category === activeCategory),
    [activeCategory]
  );

  return (
    <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 sm:py-10 lg:px-8">
      <input
        ref={replaceInputRef}
        type="file"
        accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp"
        onChange={handleReplaceFile}
        className="sr-only"
      />

      <div className="mb-8 flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl">
            Image Collage Maker
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Combine multiple photos into one custom collage with layouts, spacing, borders &amp;
            high-res export.
          </p>
        </div>

        {images.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleExport}
              disabled={isExporting}
              className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-indigo-700 disabled:opacity-60"
            >
              {isExporting ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Download className="h-4 w-4" />
              )}
              Download Collage
            </button>
            <button
              type="button"
              onClick={handleClearAll}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm font-semibold text-slate-700 transition hover:border-rose-300 hover:bg-rose-50 hover:text-rose-700"
            >
              <Trash2 className="h-4 w-4" />
              Clear All
            </button>
          </div>
        )}
      </div>

      {images.length === 0 ? (
        <div className="mx-auto max-w-3xl">
          <Dropzone
            accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp"
            onFilesSelected={handleFilesSelected}
            disabled={isLoadingFiles}
            title={
              isLoadingFiles
                ? 'Loading images...'
                : 'Drop 2 or more images here to start your collage'
            }
            subtitle="Supports JPG, JPEG, PNG & WebP — arrange freely, customize spacing & export high-res"
          />
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Left: Live Collage Canvas + Uploaded Strip */}
          <div className="space-y-5 lg:col-span-8">
            <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-4 py-2.5 text-xs">
                <span className="font-semibold text-slate-700">
                  Live Preview ({settings.canvasWidth} × {settings.canvasHeight} px)
                </span>
                <span className="inline-flex items-center gap-1 text-slate-500">
                  <ArrowLeftRight className="h-3.5 w-3.5" />
                  Drag &amp; drop cells to swap &bull; Click a cell to zoom/pan
                </span>
              </div>

              <div className="flex min-h-[380px] items-center justify-center bg-slate-100 p-4 sm:p-6">
                <div
                  className={`relative max-w-full overflow-hidden rounded-lg shadow-lg ring-1 ring-slate-300 ${
                    settings.transparentBg && settings.outputFormat !== 'image/jpeg'
                      ? 'bg-checkerboard'
                      : ''
                  }`}
                  style={{
                    aspectRatio: `${settings.canvasWidth} / ${settings.canvasHeight}`,
                    width:
                      settings.canvasWidth >= settings.canvasHeight
                        ? 'min(100%, 640px)'
                        : 'min(100%, 440px)',
                  }}
                >
                  <canvas
                    ref={previewCanvasRef}
                    className="block h-full w-full"
                  />

                  {/* Interactive cell overlay for click selection & drag-and-drop swapping */}
                  <div className="absolute inset-0">
                    {cells.map((cell, idx) => {
                      const isSelected = selectedCell === idx;
                      const isTarget = dragOverCell === idx && dragCell !== idx;
                      return (
                        <div
                          key={idx}
                          draggable
                          onClick={() => setSelectedCell(idx)}
                          onDragStart={() => setDragCell(idx)}
                          onDragOver={(e) => {
                            e.preventDefault();
                            setDragOverCell(idx);
                          }}
                          onDragLeave={() => setDragOverCell(null)}
                          onDrop={(e) => {
                            e.preventDefault();
                            if (dragCell !== null && dragCell !== idx) {
                              swapCells(dragCell, idx);
                            }
                            setDragCell(null);
                            setDragOverCell(null);
                          }}
                          onDragEnd={() => {
                            setDragCell(null);
                            setDragOverCell(null);
                          }}
                          title={`Cell ${idx + 1}: Click to adjust or drag to swap`}
                          className={`absolute cursor-pointer transition-all ${
                            isTarget
                              ? 'bg-indigo-500/25 ring-2 ring-inset ring-indigo-600'
                              : isSelected
                              ? 'ring-2 ring-inset ring-indigo-500'
                              : 'hover:ring-2 hover:ring-inset hover:ring-white/80'
                          }`}
                          style={{
                            left: `${cell.x * 100}%`,
                            top: `${cell.y * 100}%`,
                            width: `${cell.w * 100}%`,
                            height: `${cell.h * 100}%`,
                          }}
                        >
                          <span
                            className={`absolute top-1.5 left-1.5 rounded px-1.5 py-0.5 text-[10px] font-bold ${
                              isSelected
                                ? 'bg-indigo-600 text-white'
                                : 'bg-slate-900/50 text-white opacity-0 transition-opacity hover:opacity-100'
                            }`}
                          >
                            {idx + 1}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>

              {/* Selected Cell Zoom / Pan Controls */}
              <div className="border-t border-slate-100 bg-slate-50/70 px-4 py-3">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="inline-flex items-center gap-1.5 font-bold text-slate-800">
                    <Move className="h-3.5 w-3.5 text-indigo-600" />
                    Cell {selectedCell + 1} Position &amp; Zoom
                  </span>
                  <button
                    type="button"
                    onClick={() => updateSelectedTransform({ zoom: 1, offsetX: 0, offsetY: 0 })}
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-indigo-600 hover:underline"
                  >
                    <RefreshCw className="h-3 w-3" />
                    Reset
                  </button>
                </div>
                <div className="mt-2.5 grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div>
                    <div className="mb-1 flex justify-between text-[11px] text-slate-600">
                      <span>Zoom</span>
                      <span className="font-semibold">{activeTransform.zoom.toFixed(1)}×</span>
                    </div>
                    <input
                      type="range"
                      min={1}
                      max={3}
                      step={0.05}
                      value={activeTransform.zoom}
                      onChange={(e) => updateSelectedTransform({ zoom: Number(e.target.value) })}
                      className="w-full cursor-pointer"
                    />
                  </div>
                  <div>
                    <div className="mb-1 flex justify-between text-[11px] text-slate-600">
                      <span>Horizontal</span>
                      <span className="font-semibold">{Math.round(activeTransform.offsetX * 100)}%</span>
                    </div>
                    <input
                      type="range"
                      min={-1}
                      max={1}
                      step={0.05}
                      value={activeTransform.offsetX}
                      onChange={(e) => updateSelectedTransform({ offsetX: Number(e.target.value) })}
                      className="w-full cursor-pointer"
                    />
                  </div>
                  <div>
                    <div className="mb-1 flex justify-between text-[11px] text-slate-600">
                      <span>Vertical</span>
                      <span className="font-semibold">{Math.round(activeTransform.offsetY * 100)}%</span>
                    </div>
                    <input
                      type="range"
                      min={-1}
                      max={1}
                      step={0.05}
                      value={activeTransform.offsetY}
                      onChange={(e) => updateSelectedTransform({ offsetY: Number(e.target.value) })}
                      className="w-full cursor-pointer"
                    />
                  </div>
                </div>
              </div>
            </div>

            {/* Uploaded Photos Strip */}
            <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-sm font-bold text-slate-900">
                  <ImageIcon className="h-4 w-4 text-indigo-600" />
                  Uploaded Photos ({images.length})
                </span>
                <label className="inline-flex cursor-pointer items-center gap-1 rounded-lg bg-indigo-50 px-3 py-1.5 text-xs font-semibold text-indigo-700 transition hover:bg-indigo-100">
                  <Plus className="h-3.5 w-3.5" />
                  Add More
                  <input
                    type="file"
                    accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp"
                    multiple
                    onChange={(e) => {
                      const files = Array.from(e.target.files || []);
                      if (files.length > 0) handleFilesSelected(files);
                      e.target.value = '';
                    }}
                    className="sr-only"
                  />
                </label>
              </div>
              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 md:grid-cols-5">
                {images.map((img) => (
                  <div
                    key={img.id}
                    className="group relative overflow-hidden rounded-xl border border-slate-200 bg-slate-50"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setCellImageIds((prev) => {
                          const copy = [...prev];
                          copy[selectedCell] = img.id;
                          return copy;
                        });
                      }}
                      title={`Assign to Cell ${selectedCell + 1}`}
                      className="block w-full"
                    >
                      <img
                        src={img.previewUrl}
                        alt={img.name}
                        className="h-20 w-full object-cover"
                      />
                    </button>
                    <div className="p-1.5">
                      <p className="truncate text-[10px] font-semibold text-slate-800">{img.name}</p>
                      <p className="text-[9px] text-slate-500">
                        {img.width}×{img.height}
                      </p>
                    </div>
                    <div className="absolute top-1 right-1 flex gap-1 opacity-0 transition group-hover:opacity-100">
                      <button
                        type="button"
                        onClick={() => {
                          replaceTargetIdRef.current = img.id;
                          replaceInputRef.current?.click();
                        }}
                        title="Replace image"
                        className="rounded bg-white/90 p-1 text-slate-700 shadow hover:bg-indigo-600 hover:text-white"
                      >
                        <RefreshCw className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleRemoveImage(img.id)}
                        title="Remove image"
                        className="rounded bg-white/90 p-1 text-slate-700 shadow hover:bg-rose-600 hover:text-white"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
              <p className="mt-2 text-[11px] text-slate-400">
                Click any thumbnail to place it in Cell {selectedCell + 1}.
              </p>
            </div>
          </div>

          {/* Right: Collage Controls */}
          <aside className="lg:col-span-4">
            <div className="sticky top-20 space-y-5 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
              {/* Step 1: Layout */}
              <div>
                <div className="mb-2 flex items-center gap-1.5 text-sm font-bold text-slate-900">
                  <LayoutGrid className="h-4 w-4 text-indigo-600" />
                  1. Layout
                </div>
                <div className="grid grid-cols-4 gap-1 rounded-xl bg-slate-100 p-1">
                  {LAYOUT_CATEGORIES.map((cat) => (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => handleCategoryChange(cat)}
                      className={`rounded-lg py-1 text-[11px] font-bold capitalize transition ${
                        activeCategory === cat
                          ? 'bg-white text-indigo-700 shadow-2xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {cat === 'custom' ? 'Grid' : `${cat} Img`}
                    </button>
                  ))}
                </div>

                {activeCategory === 'custom' ? (
                  <div className="mt-2.5 grid grid-cols-2 gap-2.5">
                    <div>
                      <label className="mb-1 block text-[11px] font-semibold text-slate-600">
                        Columns
                      </label>
                      <input
                        type="number"
                        min={1}
                        max={8}
                        value={customCols}
                        onChange={(e) => setCustomCols(Math.max(1, Math.min(8, Number(e.target.value) || 1)))}
                        className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs outline-none focus:border-indigo-500"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] font-semibold text-slate-600">
                        Rows
                      </label>
                      <input
                        type="number"
                        min={1}
                        max={8}
                        value={customRows}
                        onChange={(e) => setCustomRows(Math.max(1, Math.min(8, Number(e.target.value) || 1)))}
                        className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs outline-none focus:border-indigo-500"
                      />
                    </div>
                  </div>
                ) : (
                  <div className="mt-2.5 grid grid-cols-2 gap-2">
                    {layoutsForCategory.map((layout) => {
                      const active = layoutId === layout.id;
                      return (
                        <button
                          key={layout.id}
                          type="button"
                          onClick={() => setLayoutId(layout.id)}
                          className={`flex items-center gap-2 rounded-xl border p-2 text-left transition ${
                            active
                              ? 'border-indigo-500 bg-indigo-50 text-indigo-800 ring-1 ring-indigo-500'
                              : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300'
                          }`}
                        >
                          <div className="relative h-8 w-8 shrink-0 overflow-hidden rounded bg-slate-200">
                            {layout.cells.map((c, idx) => (
                              <span
                                key={idx}
                                className={`absolute border border-white ${
                                  active ? 'bg-indigo-500' : 'bg-slate-400'
                                }`}
                                style={{
                                  left: `${c.x * 100}%`,
                                  top: `${c.y * 100}%`,
                                  width: `${c.w * 100}%`,
                                  height: `${c.h * 100}%`,
                                }}
                              />
                            ))}
                          </div>
                          <span className="truncate text-[11px] font-semibold">{layout.name}</span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Step 2: Canvas Size */}
              <div className="border-t border-slate-100 pt-4">
                <label className="mb-1.5 block text-sm font-bold text-slate-900">
                  2. Canvas Size
                </label>
                <select
                  value={canvasPresetId}
                  onChange={(e) => handleCanvasPresetChange(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-900 outline-none focus:border-indigo-500"
                >
                  {COLLAGE_CANVAS_PRESETS.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.label} {p.id !== 'custom' ? `(${p.width}×${p.height})` : ''}
                    </option>
                  ))}
                </select>
                {canvasPresetId === 'custom' && (
                  <div className="mt-2.5 grid grid-cols-2 gap-2.5">
                    <div>
                      <label className="mb-1 block text-[11px] text-slate-600">Width (px)</label>
                      <input
                        type="number"
                        min={200}
                        max={6000}
                        value={settings.canvasWidth}
                        onChange={(e) =>
                          setSettings((prev) => ({
                            ...prev,
                            canvasWidth: Math.max(200, Math.min(6000, Number(e.target.value) || 1200)),
                          }))
                        }
                        className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs outline-none focus:border-indigo-500"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] text-slate-600">Height (px)</label>
                      <input
                        type="number"
                        min={200}
                        max={6000}
                        value={settings.canvasHeight}
                        onChange={(e) =>
                          setSettings((prev) => ({
                            ...prev,
                            canvasHeight: Math.max(200, Math.min(6000, Number(e.target.value) || 1200)),
                          }))
                        }
                        className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs outline-none focus:border-indigo-500"
                      />
                    </div>
                  </div>
                )}
              </div>

              {/* Step 3: Spacing, Borders, Style */}
              <div className="space-y-3 border-t border-slate-100 pt-4">
                <div className="flex items-center gap-1.5 text-sm font-bold text-slate-900">
                  <Sliders className="h-4 w-4 text-indigo-600" />
                  3. Style &amp; Spacing
                </div>

                <div>
                  <div className="mb-1 flex justify-between text-[11px] text-slate-600">
                    <span>Spacing between photos</span>
                    <span className="font-semibold">{settings.spacing} px</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={60}
                    value={settings.spacing}
                    onChange={(e) =>
                      setSettings((prev) => ({ ...prev, spacing: Number(e.target.value) }))
                    }
                    className="w-full cursor-pointer"
                  />
                </div>

                <div>
                  <div className="mb-1 flex justify-between text-[11px] text-slate-600">
                    <span>Outer margin</span>
                    <span className="font-semibold">{settings.outerMargin} px</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={80}
                    value={settings.outerMargin}
                    onChange={(e) =>
                      setSettings((prev) => ({ ...prev, outerMargin: Number(e.target.value) }))
                    }
                    className="w-full cursor-pointer"
                  />
                </div>

                <div>
                  <div className="mb-1 flex justify-between text-[11px] text-slate-600">
                    <span>Corner radius</span>
                    <span className="font-semibold">{settings.cornerRadius} px</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={80}
                    value={settings.cornerRadius}
                    onChange={(e) =>
                      setSettings((prev) => ({ ...prev, cornerRadius: Number(e.target.value) }))
                    }
                    className="w-full cursor-pointer"
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <div className="mb-1 flex justify-between text-[11px] text-slate-600">
                      <span>Border</span>
                      <span className="font-semibold">{settings.borderWidth} px</span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={20}
                      value={settings.borderWidth}
                      onChange={(e) =>
                        setSettings((prev) => ({ ...prev, borderWidth: Number(e.target.value) }))
                      }
                      className="w-full cursor-pointer"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] text-slate-600">Border color</label>
                    <input
                      type="color"
                      value={settings.borderColor}
                      onChange={(e) =>
                        setSettings((prev) => ({ ...prev, borderColor: e.target.value }))
                      }
                      className="h-7 w-full cursor-pointer rounded border border-slate-300"
                    />
                  </div>
                </div>

                {/* Fit mode */}
                <div>
                  <label className="mb-1.5 block text-[11px] font-semibold text-slate-700">
                    Image Positioning
                  </label>
                  <div className="grid grid-cols-3 gap-1 rounded-xl bg-slate-100 p-1">
                    {(['fill', 'fit', 'crop'] as CollageFitMode[]).map((mode) => (
                      <button
                        key={mode}
                        type="button"
                        onClick={() => setSettings((prev) => ({ ...prev, fitMode: mode }))}
                        className={`rounded-lg py-1 text-[11px] font-semibold capitalize transition ${
                          settings.fitMode === mode
                            ? 'bg-white text-indigo-700 shadow-2xs'
                            : 'text-slate-600'
                        }`}
                      >
                        {mode}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Background color */}
                <div>
                  <div className="mb-1.5 flex items-center justify-between text-[11px]">
                    <span className="font-semibold text-slate-700">Background Color</span>
                    {settings.outputFormat !== 'image/jpeg' && (
                      <label className="flex cursor-pointer items-center gap-1 text-slate-600">
                        <input
                          type="checkbox"
                          checked={settings.transparentBg}
                          onChange={(e) =>
                            setSettings((prev) => ({ ...prev, transparentBg: e.target.checked }))
                          }
                          className="rounded border-slate-300 text-indigo-600"
                        />
                        Transparent
                      </label>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5">
                    {COLOR_SWATCHES.map((color) => (
                      <button
                        key={color}
                        type="button"
                        onClick={() =>
                          setSettings((prev) => ({
                            ...prev,
                            backgroundColor: color,
                            transparentBg: false,
                          }))
                        }
                        className={`h-6 w-6 rounded-full border transition ${
                          !settings.transparentBg &&
                          settings.backgroundColor.toLowerCase() === color.toLowerCase()
                            ? 'scale-110 border-indigo-600 ring-2 ring-indigo-500/30'
                            : 'border-slate-300'
                        }`}
                        style={{ backgroundColor: color }}
                        aria-label={`Set background ${color}`}
                      />
                    ))}
                    <input
                      type="color"
                      value={settings.backgroundColor}
                      onChange={(e) =>
                        setSettings((prev) => ({
                          ...prev,
                          backgroundColor: e.target.value,
                          transparentBg: false,
                        }))
                      }
                      className="ml-auto h-6 w-8 cursor-pointer rounded border border-slate-300"
                      title="Custom background color"
                    />
                  </div>
                </div>
              </div>

              {/* Step 4: Output Format & Quality */}
              <div className="space-y-3 border-t border-slate-100 pt-4">
                <div className="grid grid-cols-3 gap-2">
                  {(
                    [
                      { value: 'image/png', label: 'PNG' },
                      { value: 'image/jpeg', label: 'JPG' },
                      { value: 'image/webp', label: 'WEBP' },
                    ] as { value: SupportedOutputFormat; label: string }[]
                  ).map((fmt) => (
                    <button
                      key={fmt.value}
                      type="button"
                      onClick={() =>
                        setSettings((prev) => ({
                          ...prev,
                          outputFormat: fmt.value,
                          transparentBg: fmt.value === 'image/jpeg' ? false : prev.transparentBg,
                        }))
                      }
                      className={`rounded-xl border py-1.5 text-xs font-bold transition ${
                        settings.outputFormat === fmt.value
                          ? 'border-indigo-500 bg-indigo-50 text-indigo-700 ring-1 ring-indigo-500'
                          : 'border-slate-200 bg-white text-slate-700'
                      }`}
                    >
                      {fmt.label}
                    </button>
                  ))}
                </div>

                {settings.outputFormat !== 'image/png' && (
                  <div>
                    <div className="mb-1 flex justify-between text-[11px] text-slate-600">
                      <span>Quality</span>
                      <span className="font-semibold">{settings.quality}%</span>
                    </div>
                    <input
                      type="range"
                      min={10}
                      max={100}
                      value={settings.quality}
                      onChange={(e) =>
                        setSettings((prev) => ({ ...prev, quality: Number(e.target.value) }))
                      }
                      className="w-full cursor-pointer"
                    />
                  </div>
                )}

                <button
                  type="button"
                  onClick={handleExport}
                  disabled={isExporting}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-5 py-3 text-sm font-semibold text-white shadow-md shadow-indigo-600/20 transition hover:bg-indigo-700 disabled:opacity-60"
                >
                  {isExporting ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      Exporting...
                    </>
                  ) : (
                    <>
                      <Download className="h-4 w-4" />
                      Export &amp; Download Collage
                    </>
                  )}
                </button>
              </div>
            </div>
          </aside>
        </div>
      )}
    </div>
  );
}
