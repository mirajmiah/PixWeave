import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import JSZip from 'jszip';
import {
  Crop,
  Download,
  Archive,
  Trash2,
  RotateCw,
  RotateCcw,
  FlipHorizontal2,
  FlipVertical2,
  ZoomIn,
  ZoomOut,
  Undo2,
  Plus,
  RefreshCw,
  Loader2,
  AlertCircle,
  Lock,
  Unlock,
  Sliders,
  Check,
  X,
  Pencil,
} from 'lucide-react';
import { ImageRotation, UploadedImage } from '../types/image';
import { validateAndLoadImages } from '../utils/imageUtils';
import { formatBytes, stripExtension, triggerBlobDownload } from '../utils/format';
import {
  ASPECT_PRESETS,
  CropperOutputFormat,
  DEFAULT_CROP_STATE,
  ImageCropState,
  computeAspectCrop,
  getTransformedDims,
  renderCroppedImage,
  yieldForBatch,
} from '../utils/cropperUtils';
import { Dropzone } from '../components/Dropzone';
import { InteractiveCropBox } from '../components/InteractiveCropBox';
import { StraightenRuler } from '../components/StraightenRuler';

interface ImageCropperPageProps {
  onNotify: (type: 'success' | 'error' | 'info' | 'warning', title: string, description?: string) => void;
}

export function ImageCropperPage({ onNotify }: ImageCropperPageProps) {
  const [images, setImages] = useState<UploadedImage[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [statesById, setStatesById] = useState<Record<string, ImageCropState>>({});
  const [historyById, setHistoryById] = useState<Record<string, ImageCropState[]>>({});
  const [activePresetId, setActivePresetId] = useState<string>('free');
  const [customRatioW, setCustomRatioW] = useState('16');
  const [customRatioH, setCustomRatioH] = useState('9');
  const [zoom, setZoom] = useState(1);

  // Output settings
  const [outputFormat, setOutputFormat] = useState<CropperOutputFormat>('image/png');
  const [extLabel, setExtLabel] = useState<'jpg' | 'jpeg' | 'png' | 'webp'>('png');
  const [quality, setQuality] = useState(92);
  const [filenameBase, setFilenameBase] = useState('');
  const [outWidth, setOutWidth] = useState<string>('');
  const [outHeight, setOutHeight] = useState<string>('');
  const [lockAspect, setLockAspect] = useState(true);

  const [isLoadingFiles, setIsLoadingFiles] = useState(false);
  const [isEditing, setIsEditing] = useState(false);
  const [isApplying, setIsApplying] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [progress, setProgress] = useState({ current: 0, total: 0 });
  const [error, setError] = useState<string | null>(null);
  const [appliedIds, setAppliedIds] = useState<Record<string, boolean>>({});

  const replaceInputRef = useRef<HTMLInputElement | null>(null);
  const replaceTargetIdRef = useRef<string | null>(null);
  const imagesRef = useRef<UploadedImage[]>([]);
  imagesRef.current = images;
  const originalBackupsRef = useRef<Record<string, UploadedImage>>({});
  const ownedBlobUrlsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    return () => {
      imagesRef.current.forEach((img) => URL.revokeObjectURL(img.previewUrl));
      Object.values(originalBackupsRef.current).forEach((orig) =>
        URL.revokeObjectURL(orig.previewUrl)
      );
      ownedBlobUrlsRef.current.forEach((u) => URL.revokeObjectURL(u));
    };
  }, []);

  const activeImage = useMemo(
    () => images.find((i) => i.id === activeId) ?? images[0] ?? null,
    [images, activeId]
  );

  const activeState: ImageCropState = activeImage
    ? statesById[activeImage.id] ?? DEFAULT_CROP_STATE
    : DEFAULT_CROP_STATE;

  const rotDims = activeImage
    ? getTransformedDims(activeImage.width, activeImage.height, activeState.rotation)
    : { width: 1, height: 1 };

  const cropX = Math.round((activeState.crop.left / 100) * rotDims.width);
  const cropY = Math.round((activeState.crop.top / 100) * rotDims.height);
  const cropW = Math.max(
    1,
    Math.round(rotDims.width - cropX - (activeState.crop.right / 100) * rotDims.width)
  );
  const cropH = Math.max(
    1,
    Math.round(rotDims.height - cropY - (activeState.crop.bottom / 100) * rotDims.height)
  );

  const updateState = useCallback(
    (patch: Partial<ImageCropState>, recordUndo = false) => {
      if (!activeImage) return;
      const cur = statesById[activeImage.id] ?? DEFAULT_CROP_STATE;
      if (recordUndo) {
        setHistoryById((h) => ({
          ...h,
          [activeImage.id]: [...(h[activeImage.id] ?? []).slice(-19), cur],
        }));
      }
      setStatesById((prev) => ({
        ...prev,
        [activeImage.id]: { ...cur, ...patch },
      }));
    },
    [activeImage, statesById]
  );

  const handleUndo = () => {
    if (!activeImage) return;
    const hist = historyById[activeImage.id] ?? [];
    if (hist.length === 0) return;
    const prev = hist[hist.length - 1];
    setHistoryById((h) => ({ ...h, [activeImage.id]: hist.slice(0, -1) }));
    setStatesById((s) => ({ ...s, [activeImage.id]: prev }));
  };

  const handleFilesSelected = useCallback(
    async (files: File[]) => {
      if (files.length === 0) return;
      setIsLoadingFiles(true);
      setError(null);
      try {
        const outcome = await validateAndLoadImages(files);
        if (outcome.errors.length > 0) {
          onNotify('warning', `${outcome.errors.length} file(s) skipped`, outcome.errors[0]);
        }
        if (outcome.valid.length > 0) {
          setImages((prev) => {
            const next = [...prev, ...outcome.valid];
            if (!activeId) {
              setActiveId(outcome.valid[0].id);
              setFilenameBase(`${stripExtension(outcome.valid[0].name)}-cropped`);
            }
            return next;
          });
          onNotify(
            'success',
            `Added ${outcome.valid.length} image${outcome.valid.length > 1 ? 's' : ''}`,
            'Drag handles on the image or pick an aspect ratio preset.'
          );
        }
      } finally {
        setIsLoadingFiles(false);
      }
    },
    [activeId, onNotify]
  );

  const handleReplaceFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    const targetId = replaceTargetIdRef.current;
    e.target.value = '';
    if (!f || !targetId) return;
    const outcome = await validateAndLoadImages([f]);
    if (outcome.errors.length > 0 || outcome.valid.length === 0) {
      onNotify('error', 'Could not replace image', outcome.errors[0] || 'Invalid file.');
      return;
    }
    const rep = outcome.valid[0];
    setImages((prev) =>
      prev.map((img) => {
        if (img.id === targetId) {
          const orig = originalBackupsRef.current[targetId];
          if (orig) {
            URL.revokeObjectURL(orig.previewUrl);
            delete originalBackupsRef.current[targetId];
          }
          if (img.previewUrl) {
            URL.revokeObjectURL(img.previewUrl);
            ownedBlobUrlsRef.current.delete(img.previewUrl);
          }
          return rep;
        }
        return img;
      })
    );
    setAppliedIds((prev) => {
      const next = { ...prev };
      delete next[targetId];
      return next;
    });
    if (activeId === targetId) {
      setActiveId(rep.id);
      setIsEditing(false);
    }
    onNotify('success', 'Image replaced', rep.name);
  };

  const handleRemoveImage = (id: string) => {
    const orig = originalBackupsRef.current[id];
    if (orig) {
      URL.revokeObjectURL(orig.previewUrl);
      delete originalBackupsRef.current[id];
    }
    setAppliedIds((prev) => {
      const next = { ...prev };
      delete next[id];
      return next;
    });
    setImages((prev) => {
      const target = prev.find((i) => i.id === id);
      if (target) {
        URL.revokeObjectURL(target.previewUrl);
        ownedBlobUrlsRef.current.delete(target.previewUrl);
      }
      const next = prev.filter((i) => i.id !== id);
      if (activeId === id) setActiveId(next[0]?.id ?? null);
      return next;
    });
  };

  const handleClearAll = () => {
    images.forEach((img) => {
      URL.revokeObjectURL(img.previewUrl);
      ownedBlobUrlsRef.current.delete(img.previewUrl);
    });
    Object.values(originalBackupsRef.current).forEach((orig) =>
      URL.revokeObjectURL(orig.previewUrl)
    );
    originalBackupsRef.current = {};
    ownedBlobUrlsRef.current.clear();
    setAppliedIds({});
    setIsEditing(false);
    setImages([]);
    setActiveId(null);
    setStatesById({});
    setHistoryById({});
    setOutWidth('');
    setOutHeight('');
    setFilenameBase('');
    setError(null);
  };

  const applyPreset = (presetId: string) => {
    setActivePresetId(presetId);
    if (!activeImage) return;
    const preset = ASPECT_PRESETS.find((p) => p.id === presetId);
    if (!preset || preset.ratio === null) {
      setOutWidth('');
      setOutHeight('');
      return;
    }
    setIsEditing(true);
    const nextCrop = computeAspectCrop(rotDims.width, rotDims.height, preset.ratio);
    updateState({ crop: nextCrop }, true);
    if (preset.outputW && preset.outputH) {
      setOutWidth(String(preset.outputW));
      setOutHeight(String(preset.outputH));
    } else {
      setOutWidth('');
      setOutHeight('');
    }
  };

  const applyCustomRatio = () => {
    if (!activeImage) return;
    const rw = Number(customRatioW);
    const rh = Number(customRatioH);
    if (!rw || !rh || rw <= 0 || rh <= 0) return;
    setActivePresetId('custom');
    setIsEditing(true);
    const nextCrop = computeAspectCrop(rotDims.width, rotDims.height, rw / rh);
    updateState({ crop: nextCrop }, true);
  };

  const applyToAllImages = () => {
    if (images.length <= 1 || !activeImage) return;
    const preset = ASPECT_PRESETS.find((p) => p.id === activePresetId);
    const ratio =
      activePresetId === 'custom'
        ? Number(customRatioW) / Math.max(0.01, Number(customRatioH))
        : preset?.ratio ?? null;

    setStatesById((prev) => {
      const next = { ...prev };
      for (const img of images) {
        const dims = getTransformedDims(img.width, img.height, activeState.rotation);
        const crop = ratio ? computeAspectCrop(dims.width, dims.height, ratio) : activeState.crop;
        next[img.id] = {
          ...activeState,
          crop,
        };
      }
      return next;
    });
    onNotify('success', `Applied settings to all ${images.length} images`);
  };

  const handleApplyCrop = async () => {
    if (!activeImage) return;
    const st = activeState;
    const hasChanges =
      st.crop.top > 0 ||
      st.crop.right > 0 ||
      st.crop.bottom > 0 ||
      st.crop.left > 0 ||
      st.rotation !== 0 ||
      (st.straightenAngle || 0) !== 0 ||
      st.flipH ||
      st.flipV ||
      st.brightness !== 100 ||
      st.contrast !== 100 ||
      st.saturation !== 100 ||
      st.grayscale ||
      Boolean(outWidth) ||
      Boolean(outHeight);

    if (!hasChanges) {
      setIsEditing(false);
      return;
    }

    setIsApplying(true);
    setError(null);
    try {
      // Commit losslessly as PNG so quality is never degraded before final export
      const res = await renderCroppedImage(activeImage, st, {
        format: 'image/png',
        extLabel: 'png',
        quality: 100,
        filenameBase: stripExtension(activeImage.name),
        outWidth: outWidth ? Number(outWidth) : null,
        outHeight: outHeight ? Number(outHeight) : null,
        lockAspect,
      });

      const id = activeImage.id;
      const oldUrl = activeImage.previewUrl;
      if (!originalBackupsRef.current[id]) {
        originalBackupsRef.current[id] = activeImage;
      } else if (oldUrl !== originalBackupsRef.current[id].previewUrl) {
        URL.revokeObjectURL(oldUrl);
        ownedBlobUrlsRef.current.delete(oldUrl);
      }
      ownedBlobUrlsRef.current.add(res.url);

      const updated: UploadedImage = {
        ...activeImage,
        previewUrl: res.url,
        width: res.width,
        height: res.height,
        size: res.size,
      };

      setImages((prev) => prev.map((img) => (img.id === id ? updated : img)));
      setStatesById((prev) => ({ ...prev, [id]: { ...DEFAULT_CROP_STATE } }));
      setHistoryById((prev) => ({ ...prev, [id]: [] }));
      setAppliedIds((prev) => ({ ...prev, [id]: true }));
      setActivePresetId('free');
      setZoom(1);
      setOutWidth('');
      setOutHeight('');
      setIsEditing(false);

      onNotify(
        'success',
        `Crop applied (${res.width}×${res.height} px)`,
        'Tap Crop & Download whenever you are ready to save.'
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to apply crop.';
      setError(msg);
      onNotify('error', 'Crop failed', msg);
    } finally {
      setIsApplying(false);
    }
  };

  const handleCancelEdit = () => {
    if (!activeImage) {
      setIsEditing(false);
      return;
    }
    const id = activeImage.id;
    setStatesById((prev) => ({ ...prev, [id]: { ...DEFAULT_CROP_STATE } }));
    setHistoryById((prev) => ({ ...prev, [id]: [] }));
    setActivePresetId('free');
    setZoom(1);
    setOutWidth('');
    setOutHeight('');
    setIsEditing(false);
  };

  const handleResetActive = () => {
    if (!activeImage) return;
    const id = activeImage.id;
    const orig = originalBackupsRef.current[id];
    if (orig) {
      if (activeImage.previewUrl !== orig.previewUrl) {
        URL.revokeObjectURL(activeImage.previewUrl);
        ownedBlobUrlsRef.current.delete(activeImage.previewUrl);
      }
      delete originalBackupsRef.current[id];
      setImages((prev) => prev.map((img) => (img.id === id ? orig : img)));
      setAppliedIds((prev) => {
        const next = { ...prev };
        delete next[id];
        return next;
      });
      setStatesById((prev) => ({ ...prev, [id]: { ...DEFAULT_CROP_STATE } }));
      setHistoryById((prev) => ({ ...prev, [id]: [] }));
      onNotify('info', 'Reset to original image');
    } else {
      updateState({ ...DEFAULT_CROP_STATE }, true);
    }
    setActivePresetId('free');
    setZoom(1);
    setOutWidth('');
    setOutHeight('');
    setIsEditing(false);
  };

  const handleDownloadCurrent = async () => {
    if (!activeImage) return;
    setIsExporting(true);
    setError(null);
    try {
      const res = await renderCroppedImage(activeImage, activeState, {
        format: outputFormat,
        extLabel,
        quality,
        filenameBase: filenameBase || `${stripExtension(activeImage.name)}-cropped`,
        outWidth: outWidth ? Number(outWidth) : null,
        outHeight: outHeight ? Number(outHeight) : null,
        lockAspect,
      });
      triggerBlobDownload(res.blob, res.filename);
      setTimeout(() => URL.revokeObjectURL(res.url), 4000);
      onNotify('success', `Downloaded ${res.filename}`, `${res.width}×${res.height} px • ${formatBytes(res.size)}`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Export failed.';
      setError(msg);
      onNotify('error', 'Export failed', msg);
    } finally {
      setIsExporting(false);
    }
  };

  const handleDownloadAllZip = async () => {
    if (images.length === 0) return;
    setIsExporting(true);
    setError(null);
    setProgress({ current: 0, total: images.length });
    try {
      const zip = new JSZip();
      for (let i = 0; i < images.length; i++) {
        const img = images[i];
        setProgress({ current: i + 1, total: images.length });
        const st = statesById[img.id] ?? DEFAULT_CROP_STATE;
        const res = await renderCroppedImage(
          img,
          st,
          {
            format: outputFormat,
            extLabel,
            quality,
            filenameBase: `${stripExtension(img.name)}-cropped`,
            outWidth: outWidth ? Number(outWidth) : null,
            outHeight: outHeight ? Number(outHeight) : null,
            lockAspect,
          },
          `${stripExtension(img.name)}-cropped`
        );
        zip.file(res.filename, res.blob);
        URL.revokeObjectURL(res.url);
        await yieldForBatch();
      }
      const zipBlob = await zip.generateAsync({ type: 'blob' });
      triggerBlobDownload(zipBlob, `pixweave-cropped-${images.length}images.zip`);
      onNotify('success', `ZIP downloaded (${images.length} images)`, formatBytes(zipBlob.size));
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Batch ZIP failed.';
      setError(msg);
      onNotify('error', 'Batch export failed', msg);
    } finally {
      setIsExporting(false);
    }
  };

  const cssFilter = [
    `brightness(${activeState.brightness}%)`,
    `contrast(${activeState.contrast}%)`,
    `saturate(${activeState.saturation}%)`,
    activeState.grayscale ? 'grayscale(100%)' : '',
  ]
    .filter(Boolean)
    .join(' ');

  const canUndo = activeImage ? (historyById[activeImage.id]?.length ?? 0) > 0 : false;

  return (
    <div className="mx-auto max-w-7xl px-4 py-8 pb-24 sm:px-6 sm:py-10 lg:px-8 lg:pb-10">
      <input
        ref={replaceInputRef}
        type="file"
        accept=".jpg,.jpeg,.png,.webp,.gif,.bmp,image/*"
        onChange={handleReplaceFile}
        className="sr-only"
      />

      {/* Header */}
      <div className="mb-8 flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl">
            Image Cropper
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Crop photos with draggable 8-handle framing, aspect presets, rotate/flip, adjustments
            &amp; batch ZIP export.
          </p>
        </div>

        {images.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            {images.length > 1 && (
              <button
                type="button"
                onClick={handleDownloadAllZip}
                disabled={isExporting}
                className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-emerald-700 disabled:opacity-60"
              >
                <Archive className="h-4 w-4" />
                Download All (ZIP)
              </button>
            )}
            <button
              type="button"
              onClick={handleClearAll}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm font-semibold text-slate-700 hover:border-rose-300 hover:bg-rose-50 hover:text-rose-700"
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

      {!activeImage ? (
        <div className="mx-auto max-w-3xl">
          <Dropzone
            accept=".jpg,.jpeg,.png,.webp,.gif,.bmp,image/*"
            onFilesSelected={handleFilesSelected}
            disabled={isLoadingFiles}
            title={
              isLoadingFiles
                ? 'Loading images...'
                : 'Drop one or multiple images here to crop'
            }
            subtitle="Supports JPG, JPEG, PNG, WebP, GIF & BMP — 100% private in your browser"
          />
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Left: Interactive Crop Canvas + Thumbnail Strip */}
          <div className="space-y-4 lg:col-span-8">
            <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
              {/* Top quick toolbar */}
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-4 py-2.5 text-xs">
                <div className="min-w-0">
                  <p className="truncate font-semibold text-slate-900">{activeImage.name}</p>
                  <p className="text-[11px] text-slate-500">
                    Original: {activeImage.width}×{activeImage.height} &bull; Crop:{' '}
                    <strong className="text-indigo-700">
                      {cropW}×{cropH} px
                    </strong>{' '}
                    &bull; {formatBytes(activeImage.size)}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-1">
                  <button
                    type="button"
                    onClick={() => {
                      setIsEditing(true);
                      updateState(
                        {
                          rotation: ((((activeState.rotation - 90) % 360) + 360) % 360) as ImageRotation,
                        },
                        true
                      );
                    }}
                    className="rounded-lg border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-50"
                    title="Rotate 90° left"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setIsEditing(true);
                      updateState({ rotation: ((activeState.rotation + 90) % 360) as ImageRotation }, true);
                    }}
                    className="rounded-lg border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-50"
                    title="Rotate 90° right"
                  >
                    <RotateCw className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setIsEditing(true);
                      updateState({ flipH: !activeState.flipH }, true);
                    }}
                    className={`rounded-lg border p-1.5 ${
                      activeState.flipH
                        ? 'border-indigo-500 bg-indigo-50 text-indigo-700'
                        : 'border-slate-200 text-slate-600 hover:bg-slate-50'
                    }`}
                    title="Flip horizontal"
                  >
                    <FlipHorizontal2 className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setIsEditing(true);
                      updateState({ flipV: !activeState.flipV }, true);
                    }}
                    className={`rounded-lg border p-1.5 ${
                      activeState.flipV
                        ? 'border-indigo-500 bg-indigo-50 text-indigo-700'
                        : 'border-slate-200 text-slate-600 hover:bg-slate-50'
                    }`}
                    title="Flip vertical"
                  >
                    <FlipVertical2 className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setZoom((z) => Math.max(0.5, z - 0.15))}
                    className="rounded-lg border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-50"
                    title="Zoom out"
                  >
                    <ZoomOut className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setZoom((z) => Math.min(2.5, z + 0.15))}
                    className="rounded-lg border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-50"
                    title="Zoom in"
                  >
                    <ZoomIn className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={handleUndo}
                    disabled={!canUndo}
                    className="rounded-lg border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-50 disabled:opacity-30"
                    title="Undo"
                  >
                    <Undo2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>

              {/* Crop Stage */}
              <div className="flex min-h-[400px] flex-col items-center justify-center gap-4 overflow-auto bg-slate-950 p-6">
                <div
                  className="bg-checkerboard relative inline-block overflow-hidden rounded shadow-2xl"
                  style={{
                    transform: `scale(${zoom})`,
                    transformOrigin: 'center center',
                  }}
                >
                  <img
                    src={activeImage.previewUrl}
                    alt={activeImage.name}
                    draggable={false}
                    className="block max-h-[48vh] w-auto max-w-full lg:max-h-[55vh]"
                    style={{
                      filter: cssFilter,
                      transform: `rotate(${activeState.rotation + (activeState.straightenAngle || 0)}deg) scale(${activeState.flipH ? -1 : 1}, ${activeState.flipV ? -1 : 1})`,
                    }}
                  />
                  {isEditing && (
                    <InteractiveCropBox
                      crop={activeState.crop}
                      onChange={(nextCrop) => updateState({ crop: nextCrop })}
                    />
                  )}
                </div>

                {isEditing ? (
                  <>
                    {/* Fine-angle Straighten / Tilt Dial */}
                    <StraightenRuler
                      angle={activeState.straightenAngle || 0}
                      onChange={(nextAngle) => updateState({ straightenAngle: nextAngle })}
                    />

                    {/* Framing Action Row: Cancel (×) • Dimensions • Apply (✓) */}
                    <div className="flex w-full max-w-md items-center justify-between gap-3 pt-1">
                      <button
                        type="button"
                        onClick={handleCancelEdit}
                        disabled={isApplying}
                        title="Cancel edit"
                        aria-label="Cancel edit"
                        className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-white/10 text-slate-200 ring-1 ring-white/15 transition hover:bg-white/20 hover:text-white active:scale-95 disabled:opacity-50"
                      >
                        <X className="h-5 w-5" />
                      </button>

                      <div className="text-center leading-tight">
                        <span className="block text-[11px] font-semibold tracking-wide text-slate-300 uppercase">
                          Framing
                        </span>
                        <span className="font-mono text-xs font-bold text-white">
                          {cropW} × {cropH} px
                        </span>
                      </div>

                      <button
                        type="button"
                        onClick={handleApplyCrop}
                        disabled={isApplying || isExporting}
                        title="Apply crop (keeps image open until you click Crop & Download)"
                        aria-label="Apply crop"
                        className="flex h-11 shrink-0 items-center justify-center gap-1.5 rounded-full bg-indigo-500 px-4 text-xs font-bold text-white shadow-lg shadow-indigo-500/35 ring-1 ring-indigo-300/40 transition hover:bg-indigo-400 active:scale-95 disabled:opacity-60"
                      >
                        {isApplying ? (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        ) : (
                          <Check className="h-4.5 w-4.5 stroke-[2.5]" />
                        )}
                        <span className="hidden sm:inline">Apply</span>
                      </button>
                    </div>
                  </>
                ) : (
                  <div className="flex flex-col items-center gap-2 pt-2">
                    <button
                      type="button"
                      onClick={() => setIsEditing(true)}
                      title="Edit / Crop image"
                      aria-label="Edit or crop image"
                      className="flex h-14 w-14 items-center justify-center rounded-full bg-rose-200 text-slate-900 shadow-lg shadow-black/40 ring-1 ring-white/20 transition hover:scale-105 hover:bg-rose-100 active:scale-95"
                    >
                      <Pencil className="h-5.5 w-5.5 stroke-[2]" />
                    </button>
                    <span className="text-[11px] font-medium text-slate-300">
                      {appliedIds[activeImage.id]
                        ? `Cropped • ${activeImage.width}×${activeImage.height} px — tap to edit again`
                        : 'Tap to crop or straighten'}
                    </span>
                  </div>
                )}
              </div>

              {/* Action bar below crop stage */}
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 bg-slate-50 px-4 py-2.5 text-xs">
                <span className="text-slate-500">
                  Drag handles to resize crop &bull; Drag inside box to move &bull; Zoom:{' '}
                  {Math.round(zoom * 100)}%
                </span>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={handleResetActive}
                    disabled={isApplying}
                    className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50"
                  >
                    {appliedIds[activeImage.id] ? 'Reset to Original' : 'Reset'}
                  </button>
                  {images.length > 1 && (
                    <button
                      type="button"
                      onClick={applyToAllImages}
                      className="rounded-lg border border-indigo-300 bg-indigo-50 px-3 py-1.5 font-semibold text-indigo-700 hover:bg-indigo-100"
                    >
                      Apply to All ({images.length})
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={handleDownloadCurrent}
                    disabled={isExporting || isApplying}
                    className="hidden items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 py-1.5 font-semibold text-white shadow-sm transition hover:bg-indigo-700 disabled:opacity-60 lg:inline-flex"
                  >
                    {isExporting ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Download className="h-3.5 w-3.5" />
                    )}
                    Crop &amp; Download
                  </button>
                </div>
              </div>
            </div>

            {isExporting && progress.total > 1 && (
              <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3.5 text-xs font-semibold text-emerald-800">
                <div className="flex justify-between">
                  <span className="flex items-center gap-2">
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Cropping {progress.current} of {progress.total}...
                  </span>
                  <span>{Math.round((progress.current / progress.total) * 100)}%</span>
                </div>
              </div>
            )}

            {/* Thumbnail Strip */}
            <div className="rounded-2xl border border-slate-200 bg-white p-3.5 shadow-2xs">
              <div className="mb-2.5 flex items-center justify-between">
                <span className="text-xs font-bold text-slate-800">
                  Uploaded Images ({images.length})
                </span>
                <label className="inline-flex cursor-pointer items-center gap-1 rounded-lg bg-indigo-50 px-2.5 py-1 text-xs font-semibold text-indigo-700 hover:bg-indigo-100">
                  <Plus className="h-3.5 w-3.5" />
                  Add More
                  <input
                    type="file"
                    accept=".jpg,.jpeg,.png,.webp,.gif,.bmp,image/*"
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
              <div className="flex gap-2 overflow-x-auto pb-1">
                {images.map((img) => {
                  const isActive = img.id === activeImage.id;
                  return (
                    <div
                      key={img.id}
                      className={`group relative w-20 shrink-0 overflow-hidden rounded-xl border transition ${
                        isActive ? 'border-indigo-500 ring-2 ring-indigo-500/25' : 'border-slate-200'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setActiveId(img.id);
                          setFilenameBase(`${stripExtension(img.name)}-cropped`);
                          setIsEditing(false);
                        }}
                        className="block w-full"
                      >
                        <img src={img.previewUrl} alt={img.name} className="h-16 w-full object-cover" />
                      </button>
                      <div className="absolute top-0.5 right-0.5 flex gap-0.5 opacity-0 transition group-hover:opacity-100">
                        <button
                          type="button"
                          onClick={() => {
                            replaceTargetIdRef.current = img.id;
                            replaceInputRef.current?.click();
                          }}
                          className="rounded bg-white/90 p-0.5 text-slate-700 shadow hover:bg-indigo-600 hover:text-white"
                          title="Replace"
                        >
                          <RefreshCw className="h-2.5 w-2.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleRemoveImage(img.id)}
                          className="rounded bg-white/90 p-0.5 text-slate-700 shadow hover:bg-rose-600 hover:text-white"
                          title="Remove"
                        >
                          <Trash2 className="h-2.5 w-2.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Right: Presets, Adjustments & Export */}
          <aside className="lg:col-span-4">
            <div className="sticky top-20 space-y-5 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
              {/* Aspect Ratio Presets */}
              <div>
                <div className="mb-2 flex items-center gap-1.5 text-sm font-bold text-slate-900">
                  <Crop className="h-4 w-4 text-indigo-600" />
                  1. Aspect Ratio &amp; Presets
                </div>
                <div className="grid grid-cols-3 gap-1.5">
                  {ASPECT_PRESETS.filter((p) => p.category === 'ratio').map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => applyPreset(p.id)}
                      className={`rounded-lg border py-1.5 text-[11px] font-bold transition ${
                        activePresetId === p.id
                          ? 'border-indigo-500 bg-indigo-600 text-white'
                          : 'border-slate-200 bg-white text-slate-700 hover:border-indigo-300'
                      }`}
                    >
                      {p.label}
                    </button>
                  ))}
                </div>

                <div className="mt-2 grid grid-cols-2 gap-1.5">
                  {ASPECT_PRESETS.filter((p) => p.category === 'social').map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => applyPreset(p.id)}
                      className={`rounded-lg border px-2 py-1.5 text-left text-[11px] font-semibold transition ${
                        activePresetId === p.id
                          ? 'border-indigo-500 bg-indigo-50 text-indigo-700 ring-1 ring-indigo-500'
                          : 'border-slate-200 bg-white text-slate-700 hover:border-indigo-300'
                      }`}
                    >
                      <span className="block truncate">{p.label}</span>
                      <span className="block text-[9px] text-slate-400">
                        {p.outputW}×{p.outputH}
                      </span>
                    </button>
                  ))}
                </div>

                {/* Custom Ratio */}
                <div className="mt-2.5 flex items-center gap-1.5">
                  <input
                    type="number"
                    min={1}
                    value={customRatioW}
                    onChange={(e) => setCustomRatioW(e.target.value)}
                    className="w-16 rounded-lg border border-slate-300 px-2 py-1 text-xs outline-none"
                    placeholder="W"
                  />
                  <span className="text-xs font-bold text-slate-400">:</span>
                  <input
                    type="number"
                    min={1}
                    value={customRatioH}
                    onChange={(e) => setCustomRatioH(e.target.value)}
                    className="w-16 rounded-lg border border-slate-300 px-2 py-1 text-xs outline-none"
                    placeholder="H"
                  />
                  <button
                    type="button"
                    onClick={applyCustomRatio}
                    className="flex-1 rounded-lg bg-slate-800 py-1 text-xs font-semibold text-white hover:bg-slate-900"
                  >
                    Apply Ratio
                  </button>
                </div>
              </div>

              {/* Output Dimensions */}
              <div className="border-t border-slate-100 pt-4">
                <div className="mb-2 flex items-center justify-between text-xs">
                  <span className="font-bold text-slate-900">Output Size (optional)</span>
                  <button
                    type="button"
                    onClick={() => setLockAspect((l) => !l)}
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-indigo-600"
                  >
                    {lockAspect ? <Lock className="h-3 w-3" /> : <Unlock className="h-3 w-3" />}
                    {lockAspect ? 'Locked' : 'Unlocked'}
                  </button>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="number"
                    min={1}
                    placeholder={`W (${cropW})`}
                    value={outWidth}
                    onChange={(e) => {
                      setOutWidth(e.target.value);
                      if (lockAspect && e.target.value && cropH > 0) {
                        setOutHeight(String(Math.max(1, Math.round((Number(e.target.value) / cropW) * cropH))));
                      }
                    }}
                    className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs outline-none focus:border-indigo-500"
                  />
                  <input
                    type="number"
                    min={1}
                    placeholder={`H (${cropH})`}
                    value={outHeight}
                    onChange={(e) => {
                      setOutHeight(e.target.value);
                      if (lockAspect && e.target.value && cropW > 0) {
                        setOutWidth(String(Math.max(1, Math.round((Number(e.target.value) / cropH) * cropW))));
                      }
                    }}
                    className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs outline-none focus:border-indigo-500"
                  />
                </div>
              </div>

              {/* Adjustments */}
              <div className="space-y-2.5 border-t border-slate-100 pt-4">
                <div className="flex items-center gap-1.5 text-sm font-bold text-slate-900">
                  <Sliders className="h-4 w-4 text-indigo-600" />
                  2. Adjustments
                </div>
                {(
                  [
                    { key: 'brightness', label: 'Brightness', min: 50, max: 150 },
                    { key: 'contrast', label: 'Contrast', min: 50, max: 150 },
                    { key: 'saturation', label: 'Saturation', min: 0, max: 200 },
                  ] as const
                ).map((adj) => (
                  <div key={adj.key}>
                    <div className="mb-0.5 flex justify-between text-[11px] text-slate-600">
                      <span>{adj.label}</span>
                      <span className="font-semibold">{activeState[adj.key]}%</span>
                    </div>
                    <input
                      type="range"
                      min={adj.min}
                      max={adj.max}
                      value={activeState[adj.key]}
                      onChange={(e) => updateState({ [adj.key]: Number(e.target.value) })}
                      className="w-full cursor-pointer"
                    />
                  </div>
                ))}
                <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-700">
                  <input
                    type="checkbox"
                    checked={activeState.grayscale}
                    onChange={(e) => updateState({ grayscale: e.target.checked })}
                    className="rounded border-slate-300 text-indigo-600"
                  />
                  Grayscale
                </label>
              </div>

              {/* Format & Export */}
              <div className="space-y-3 border-t border-slate-100 pt-4">
                <input
                  type="text"
                  value={filenameBase}
                  onChange={(e) => setFilenameBase(e.target.value)}
                  placeholder="Output filename"
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs outline-none focus:border-indigo-500"
                />
                <div className="grid grid-cols-4 gap-1.5">
                  {(
                    [
                      { mime: 'image/png', label: 'png' },
                      { mime: 'image/jpeg', label: 'jpg' },
                      { mime: 'image/jpeg', label: 'jpeg' },
                      { mime: 'image/webp', label: 'webp' },
                    ] as const
                  ).map((f) => (
                    <button
                      key={f.label}
                      type="button"
                      onClick={() => {
                        setOutputFormat(f.mime);
                        setExtLabel(f.label);
                      }}
                      className={`rounded-lg border py-1.5 text-[11px] font-bold uppercase transition ${
                        extLabel === f.label
                          ? 'border-indigo-500 bg-indigo-50 text-indigo-700 ring-1 ring-indigo-500'
                          : 'border-slate-200 bg-white text-slate-700'
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>

                {outputFormat !== 'image/png' && (
                  <div>
                    <div className="mb-1 flex justify-between text-[11px] text-slate-600">
                      <span>Quality</span>
                      <span className="font-semibold">{quality}%</span>
                    </div>
                    <input
                      type="range"
                      min={10}
                      max={100}
                      value={quality}
                      onChange={(e) => setQuality(Number(e.target.value))}
                      className="w-full cursor-pointer"
                    />
                  </div>
                )}

                <button
                  type="button"
                  onClick={handleDownloadCurrent}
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
                      Crop &amp; Download
                    </>
                  )}
                </button>
              </div>
            </div>
          </aside>

          {/* Sticky mobile action bar so Crop & Download is always 1 tap away */}
          <div className="sticky bottom-3 z-30 col-span-1 lg:hidden">
            <div className="flex items-center justify-between gap-2 rounded-2xl border border-slate-200/90 bg-white/95 p-2.5 shadow-xl shadow-slate-900/15 backdrop-blur-md">
              <div className="min-w-0 pl-1 leading-tight">
                <span className="block truncate text-[10px] font-semibold text-slate-500 uppercase">
                  {extLabel} &bull; {outputFormat === 'image/png' ? 'Lossless' : `${quality}%`}
                </span>
                <span className="font-mono text-xs font-bold text-slate-900">
                  {cropW}×{cropH} px
                </span>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                <button
                  type="button"
                  onClick={handleResetActive}
                  disabled={isApplying}
                  className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                >
                  Reset
                </button>
                <button
                  type="button"
                  onClick={handleDownloadCurrent}
                  disabled={isExporting || isApplying}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-indigo-700 disabled:opacity-60"
                >
                  {isExporting ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Download className="h-3.5 w-3.5" />
                  )}
                  Crop &amp; Download
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
