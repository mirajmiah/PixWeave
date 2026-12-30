import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Wand2,
  Download,
  Trash2,
  Loader2,
  CheckCircle2,
  AlertCircle,
  Palette,
  Plus,
  Columns2,
  Eraser,
  Paintbrush,
  Crop,
  RotateCcw,
} from 'lucide-react';
import { SupportedOutputFormat, UploadedImage } from '../types/image';
import { loadImageElement, validateAndLoadImages } from '../utils/imageUtils';
import {
  formatBytes,
  getExtensionForFormat,
  sanitizeFilename,
  stripExtension,
  triggerBlobDownload,
} from '../utils/format';
import { Dropzone } from '../components/Dropzone';
import { InteractiveCropBox } from '../components/InteractiveCropBox';

interface BgRemoverPageProps {
  onNotify: (type: 'success' | 'error' | 'info' | 'warning', title: string, description?: string) => void;
}

interface BgColorPreset {
  id: string;
  label: string;
  value: string | 'transparent';
}

const BG_COLOR_PRESETS: BgColorPreset[] = [
  { id: 'transparent', label: 'Transparent', value: 'transparent' },
  { id: 'white', label: 'White', value: '#ffffff' },
  { id: 'passport-blue', label: 'Passport Blue', value: '#2563eb' },
  { id: 'sky-blue', label: 'Sky Blue', value: '#60a5fa' },
  { id: 'light-blue', label: 'Light Blue', value: '#dbeafe' },
  { id: 'passport-red', label: 'Passport Red', value: '#dc2626' },
  { id: 'light-gray', label: 'Light Gray', value: '#e5e7eb' },
  { id: 'studio-gray', label: 'Studio Gray', value: '#64748b' },
  { id: 'cream', label: 'Cream', value: '#fef3c7' },
  { id: 'black', label: 'Black', value: '#000000' },
];

type SizePresetKey = 'original' | 'passport-in' | 'passport-us' | 'square';

const SIZE_PRESETS: {
  key: SizePresetKey;
  label: string;
  hint: string;
  width?: number;
  height?: number;
}[] = [
  { key: 'original', label: 'Original Size', hint: 'Keep original dimensions' },
  { key: 'passport-in', label: 'Passport (35×45 mm)', hint: '413 × 531 px', width: 413, height: 531 },
  { key: 'passport-us', label: 'US Passport (2×2 in)', hint: '600 × 600 px', width: 600, height: 600 },
  { key: 'square', label: 'Square Profile', hint: '500 × 500 px', width: 500, height: 500 },
];

type BrushMode = 'none' | 'erase' | 'restore';

export function BgRemoverPage({ onNotify }: BgRemoverPageProps) {
  const [sourceImage, setSourceImage] = useState<UploadedImage | null>(null);
  const [rawCutoutUrl, setRawCutoutUrl] = useState<string | null>(null);
  const [cutoutBlob, setCutoutBlob] = useState<Blob | null>(null);
  const [bgColor, setBgColor] = useState<string>('transparent');
  const [customColor, setCustomColor] = useState<string>('#3b82f6');
  const [sizePreset, setSizePreset] = useState<SizePresetKey>('original');
  const [outputFormat, setOutputFormat] = useState<SupportedOutputFormat>('image/png');
  const [showOriginal, setShowOriginal] = useState(false);

  // Brush Cleanup (Erase leftover obstacles / Restore missed edges)
  const [brushMode, setBrushMode] = useState<BrushMode>('none');
  const [brushSize, setBrushSize] = useState<number>(32);

  // Crop Controls (interactive drag box, percentages 0..100%)
  const [cropMode, setCropMode] = useState(false);
  const [cropTop, setCropTop] = useState(0);
  const [cropBottom, setCropBottom] = useState(0);
  const [cropLeft, setCropLeft] = useState(0);
  const [cropRight, setCropRight] = useState(0);

  const [isLoadingFile, setIsLoadingFile] = useState(false);
  const [isRemoving, setIsRemoving] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [progressText, setProgressText] = useState('');
  const [progressPct, setProgressPct] = useState(0);
  const [error, setError] = useState<string | null>(null);

  const editCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const origImgRef = useRef<HTMLImageElement | null>(null);
  const isPaintingRef = useRef(false);
  const srcUrlRef = useRef<string | null>(null);
  const cutoutUrlRef = useRef<string | null>(null);
  srcUrlRef.current = sourceImage?.previewUrl ?? null;
  cutoutUrlRef.current = rawCutoutUrl;

  useEffect(() => {
    return () => {
      if (srcUrlRef.current) URL.revokeObjectURL(srcUrlRef.current);
      if (cutoutUrlRef.current) URL.revokeObjectURL(cutoutUrlRef.current);
    };
  }, []);

  // Load cutout & original into the editable canvas whenever a new cutout is produced
  const loadCutoutIntoCanvas = useCallback(async (cutUrl: string, origUrl: string) => {
    const [cutImg, origImg] = await Promise.all([
      loadImageElement(cutUrl),
      loadImageElement(origUrl),
    ]);
    origImgRef.current = origImg;

    const canvas = editCanvasRef.current;
    if (!canvas) return;
    canvas.width = cutImg.naturalWidth;
    canvas.height = cutImg.naturalHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(cutImg, 0, 0);
  }, []);

  useEffect(() => {
    if (rawCutoutUrl && sourceImage) {
      loadCutoutIntoCanvas(rawCutoutUrl, sourceImage.previewUrl).catch(() => {});
    }
  }, [rawCutoutUrl, sourceImage, loadCutoutIntoCanvas]);

  const handleFilesSelected = useCallback(
    async (files: File[]) => {
      const first = files[0];
      if (!first) return;
      setIsLoadingFile(true);
      setError(null);
      try {
        const outcome = await validateAndLoadImages([first]);
        if (outcome.errors.length > 0) {
          setError(outcome.errors[0]);
          onNotify('error', 'Could not load image', outcome.errors[0]);
          return;
        }
        if (outcome.valid.length > 0) {
          if (sourceImage?.previewUrl) URL.revokeObjectURL(sourceImage.previewUrl);
          if (rawCutoutUrl) URL.revokeObjectURL(rawCutoutUrl);
          setRawCutoutUrl(null);
          setCutoutBlob(null);
          setShowOriginal(false);
          setBrushMode('none');
          setCropTop(0);
          setCropBottom(0);
          setCropLeft(0);
          setCropRight(0);
          setSourceImage(outcome.valid[0]);
          onNotify('success', 'Image loaded', 'Click "Remove Background" to begin.');
        }
      } finally {
        setIsLoadingFile(false);
      }
    },
    [onNotify, rawCutoutUrl, sourceImage]
  );

  const handleRemoveBackground = async () => {
    if (!sourceImage) return;
    setIsRemoving(true);
    setError(null);
    setBrushMode('none');
    setProgressPct(5);
    setProgressText('Loading high-accuracy AI model...');

    try {
      const { removeBackground } = await import('@imgly/background-removal');

      // Use high-precision 'isnet' model for cleaner edges and fewer leftover obstacles
      const resultBlob = await removeBackground(sourceImage.file, {
        model: 'isnet',
        output: { format: 'image/png', quality: 1 },
        progress: (key: string, current: number, total: number) => {
          const pct = total > 0 ? Math.min(99, Math.round((current / total) * 100)) : 50;
          setProgressPct(pct);
          if (key.includes('fetch')) {
            setProgressText(`Downloading AI model (${pct}%)...`);
          } else {
            setProgressText(`Removing background (${pct}%)...`);
          }
        },
      });

      if (rawCutoutUrl) URL.revokeObjectURL(rawCutoutUrl);
      const url = URL.createObjectURL(resultBlob);
      setCutoutBlob(resultBlob);
      setRawCutoutUrl(url);
      setProgressPct(100);
      setProgressText('Done!');
      onNotify(
        'success',
        'Background removed!',
        'Use Erase Brush to clean any leftover spots, or Crop & pick a passport color.'
      );
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Background removal failed. Please check your internet connection for the first-time AI model download and try again.';
      setError(msg);
      onNotify('error', 'Background removal failed', msg);
    } finally {
      setIsRemoving(false);
    }
  };

  // Interactive Erase / Restore brush painting on the cutout canvas
  const applyBrushStroke = (clientX: number, clientY: number) => {
    const canvas = editCanvasRef.current;
    if (!canvas || brushMode === 'none') return;
    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.width / Math.max(1, rect.width);
    const scaleY = canvas.height / Math.max(1, rect.height);
    const x = (clientX - rect.left) * scaleX;
    const y = (clientY - rect.top) * scaleY;
    const radius = brushSize * Math.max(scaleX, scaleY) * 0.5;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.save();
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    if (brushMode === 'erase') {
      ctx.globalCompositeOperation = 'destination-out';
      ctx.fillStyle = 'rgba(0,0,0,1)';
      ctx.fill();
    } else if (brushMode === 'restore' && origImgRef.current) {
      ctx.clip();
      ctx.globalCompositeOperation = 'source-over';
      ctx.drawImage(origImgRef.current, 0, 0, canvas.width, canvas.height);
    }
    ctx.restore();
  };

  const handleSelectSizePreset = (key: SizePresetKey) => {
    setSizePreset(key);
    const preset = SIZE_PRESETS.find((p) => p.key === key);
    if (!preset || !preset.width || !preset.height || !sourceImage) {
      // Original Size: restore full uncropped image
      setCropTop(0);
      setCropBottom(0);
      setCropLeft(0);
      setCropRight(0);
      return;
    }

    // Compute exact aspect-ratio auto-crop for the selected preset
    const imgAspect = sourceImage.width / Math.max(1, sourceImage.height);
    const targetAspect = preset.width / preset.height;

    if (imgAspect > targetAspect) {
      // Photo is wider than target -> trim left & right evenly
      const keepWidthPct = (targetAspect / imgAspect) * 100;
      const trimEach = Math.round(((100 - keepWidthPct) / 2) * 10) / 10;
      setCropTop(0);
      setCropBottom(0);
      setCropLeft(trimEach);
      setCropRight(trimEach);
    } else if (imgAspect < targetAspect) {
      // Photo is taller than target -> trim slightly at top (20%) and more at bottom (80%)
      // so head/face stays naturally framed in passport & square photos
      const keepHeightPct = (imgAspect / targetAspect) * 100;
      const excessPct = 100 - keepHeightPct;
      const topTrim = Math.round(excessPct * 0.2 * 10) / 10;
      const bottomTrim = Math.round((excessPct - topTrim) * 10) / 10;
      setCropTop(topTrim);
      setCropBottom(bottomTrim);
      setCropLeft(0);
      setCropRight(0);
    } else {
      setCropTop(0);
      setCropBottom(0);
      setCropLeft(0);
      setCropRight(0);
    }
  };

  const handleSelectBgColor = (color: string) => {
    setBgColor(color);
    if (color === 'transparent' && outputFormat === 'image/jpeg') {
      setOutputFormat('image/png');
    }
  };

  const handleSelectFormat = (fmt: SupportedOutputFormat) => {
    setOutputFormat(fmt);
    if (fmt === 'image/jpeg' && bgColor === 'transparent') {
      setBgColor('#ffffff');
    }
  };

  const handleDownload = async () => {
    const editCanvas = editCanvasRef.current;
    if (!sourceImage || !editCanvas || !rawCutoutUrl) return;
    setIsExporting(true);
    try {
      const fullW = editCanvas.width;
      const fullH = editCanvas.height;

      // Apply crop region in pixels
      const sx = Math.round((cropLeft / 100) * fullW);
      const sy = Math.round((cropTop / 100) * fullH);
      const sw = Math.max(10, Math.round(fullW - sx - (cropRight / 100) * fullW));
      const sh = Math.max(10, Math.round(fullH - sy - (cropBottom / 100) * fullH));

      const preset = SIZE_PRESETS.find((p) => p.key === sizePreset);
      const outW = preset?.width ?? sw;
      const outH = preset?.height ?? sh;

      const outCanvas = document.createElement('canvas');
      outCanvas.width = outW;
      outCanvas.height = outH;
      const ctx = outCanvas.getContext('2d');
      if (!ctx) throw new Error('Could not initialize export canvas.');

      const effectiveBg =
        outputFormat === 'image/jpeg' && bgColor === 'transparent' ? '#ffffff' : bgColor;

      if (effectiveBg !== 'transparent') {
        ctx.fillStyle = effectiveBg;
        ctx.fillRect(0, 0, outW, outH);
      } else {
        ctx.clearRect(0, 0, outW, outH);
      }

      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';

      if (preset?.width && preset?.height) {
        const scale = Math.min(outW / sw, outH / sh);
        const drawW = sw * scale;
        const drawH = sh * scale;
        const drawX = (outW - drawW) / 2;
        const drawY = outH - drawH;
        ctx.drawImage(editCanvas, sx, sy, sw, sh, drawX, drawY, drawW, drawH);
      } else {
        ctx.drawImage(editCanvas, sx, sy, sw, sh, 0, 0, outW, outH);
      }

      const blob = await new Promise<Blob>((resolve, reject) => {
        outCanvas.toBlob(
          (b) => (b ? resolve(b) : reject(new Error('Failed to export image.'))),
          outputFormat,
          outputFormat === 'image/png' ? undefined : 0.94
        );
      });
      outCanvas.width = 0;
      outCanvas.height = 0;

      const base = sanitizeFilename(stripExtension(sourceImage.name), 'photo');
      const ext = getExtensionForFormat(outputFormat);
      const suffix = sizePreset === 'original' ? 'clean' : sizePreset;
      triggerBlobDownload(blob, `${base}-${suffix}.${ext}`);
      onNotify('success', 'Image downloaded', `${base}-${suffix}.${ext} (${formatBytes(blob.size)})`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Download failed.';
      setError(msg);
      onNotify('error', 'Download failed', msg);
    } finally {
      setIsExporting(false);
    }
  };

  const handleClear = () => {
    if (sourceImage?.previewUrl) URL.revokeObjectURL(sourceImage.previewUrl);
    if (rawCutoutUrl) URL.revokeObjectURL(rawCutoutUrl);
    setSourceImage(null);
    setRawCutoutUrl(null);
    setCutoutBlob(null);
    setError(null);
    setShowOriginal(false);
    setBrushMode('none');
    setCropTop(0);
    setCropBottom(0);
    setCropLeft(0);
    setCropRight(0);
    setProgressPct(0);
    setProgressText('');
  };

  const activePreset = SIZE_PRESETS.find((p) => p.key === sizePreset);
  const cropWFrac = Math.max(0.1, (100 - cropLeft - cropRight) / 100);
  const cropHFrac = Math.max(0.1, (100 - cropTop - cropBottom) / 100);
  const hasCrop = cropTop > 0 || cropBottom > 0 || cropLeft > 0 || cropRight > 0;
  const croppedW = sourceImage ? Math.round(sourceImage.width * cropWFrac) : 1;
  const croppedH = sourceImage ? Math.round(sourceImage.height * cropHFrac) : 1;
  const effectiveAspect =
    activePreset?.width && activePreset?.height
      ? `${activePreset.width} / ${activePreset.height}`
      : `${croppedW} / ${croppedH}`;

  return (
    <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6 sm:py-10 lg:px-8">
      <div className="mb-8 flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl">
            Background Remover
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            High-accuracy AI background removal with Erase/Restore brush, Crop &amp; passport
            colors.
          </p>
        </div>

        {sourceImage && (
          <button
            type="button"
            onClick={handleClear}
            disabled={isRemoving}
            className="inline-flex w-fit items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm font-semibold text-slate-700 transition hover:border-rose-300 hover:bg-rose-50 hover:text-rose-700 disabled:opacity-50"
          >
            <Trash2 className="h-4 w-4" />
            Remove Image
          </button>
        )}
      </div>

      {error && (
        <div className="mb-6 flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 p-4 text-xs text-rose-800">
          <AlertCircle className="mt-0.5 h-4.5 w-4.5 shrink-0 text-rose-600" />
          <p className="font-medium">{error}</p>
        </div>
      )}

      {!sourceImage ? (
        <div className="mx-auto max-w-3xl">
          <Dropzone
            multiple={false}
            onFilesSelected={handleFilesSelected}
            disabled={isLoadingFile}
            title={isLoadingFile ? 'Loading image...' : 'Drop a photo here, or click to upload'}
            subtitle="Great for portraits, product shots & passport photos — processed privately in your browser"
          />
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Left: Live Editable Cutout Canvas */}
          <div className="space-y-4 lg:col-span-7">
            <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xs">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-4 py-3 text-xs">
                <div className="min-w-0">
                  <p className="truncate font-semibold text-slate-900">{sourceImage.name}</p>
                  <p className="text-slate-500">
                    {sourceImage.width} × {sourceImage.height} px &bull;{' '}
                    {formatBytes(sourceImage.size)}
                    {cutoutBlob && (
                      <span className="ml-1.5 font-semibold text-emerald-700">
                        &bull; Background removed
                      </span>
                    )}
                  </p>
                </div>

                {rawCutoutUrl && (
                  <button
                    type="button"
                    onClick={() => setShowOriginal((prev) => !prev)}
                    className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition ${
                      showOriginal
                        ? 'border-indigo-500 bg-indigo-50 text-indigo-700'
                        : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <Columns2 className="h-3.5 w-3.5" />
                    {showOriginal ? 'Showing Original' : 'Show Original'}
                  </button>
                )}
              </div>

              {/* Cleanup Brush Toolbar */}
              {rawCutoutUrl && !showOriginal && (
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 bg-slate-50 px-4 py-2 text-xs">
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        setBrushMode('none');
                        setCropMode((c) => !c);
                      }}
                      className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 font-semibold transition ${
                        cropMode
                          ? 'border-indigo-600 bg-indigo-600 text-white'
                          : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-100'
                      }`}
                    >
                      <Crop className="h-3.5 w-3.5" />
                      {cropMode ? 'Done Cropping' : 'Crop'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setBrushMode((m) => (m === 'erase' ? 'none' : 'erase'))}
                      className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 font-semibold transition ${
                        brushMode === 'erase'
                          ? 'border-rose-500 bg-rose-600 text-white'
                          : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-100'
                      }`}
                    >
                      <Eraser className="h-3.5 w-3.5" />
                      Erase Spots
                    </button>
                    <button
                      type="button"
                      onClick={() => setBrushMode((m) => (m === 'restore' ? 'none' : 'restore'))}
                      className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 font-semibold transition ${
                        brushMode === 'restore'
                          ? 'border-emerald-600 bg-emerald-600 text-white'
                          : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-100'
                      }`}
                    >
                      <Paintbrush className="h-3.5 w-3.5" />
                      Restore
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        if (rawCutoutUrl && sourceImage) {
                          loadCutoutIntoCanvas(rawCutoutUrl, sourceImage.previewUrl);
                        }
                      }}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-1 text-slate-600 hover:bg-slate-100"
                      title="Reset brush edits"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      Reset
                    </button>
                  </div>
                  {brushMode !== 'none' && (
                    <div className="flex items-center gap-2">
                      <span className="text-[11px] text-slate-500">Brush: {brushSize}px</span>
                      <input
                        type="range"
                        min={6}
                        max={90}
                        value={brushSize}
                        onChange={(e) => setBrushSize(Number(e.target.value))}
                        className="w-24 cursor-pointer"
                      />
                    </div>
                  )}
                </div>
              )}

              <div className="flex min-h-[340px] items-center justify-center bg-slate-100 p-6">
                <div
                  className={`relative overflow-hidden rounded-xl shadow-sm ring-1 ring-slate-300 transition-colors ${
                    !showOriginal && rawCutoutUrl && bgColor === 'transparent'
                      ? 'bg-checkerboard'
                      : ''
                  }`}
                  style={{
                    backgroundColor:
                      !showOriginal && rawCutoutUrl && bgColor !== 'transparent'
                        ? bgColor
                        : undefined,
                    aspectRatio: cropMode
                      ? `${sourceImage.width} / ${sourceImage.height}`
                      : effectiveAspect,
                    width: (cropMode ? sourceImage.width >= sourceImage.height : croppedW >= croppedH && !activePreset?.width)
                      ? 'min(100%, 480px)'
                      : 'min(100%, 340px)',
                    maxHeight: '58vh',
                  }}
                >
                  {showOriginal || !rawCutoutUrl ? (
                    <img
                      src={sourceImage.previewUrl}
                      alt="Original photo"
                      draggable={false}
                      className="absolute max-w-none max-h-none"
                      style={
                        cropMode
                          ? { width: '100%', height: '100%', left: 0, top: 0, objectFit: 'fill' }
                          : {
                              width: `${100 / cropWFrac}%`,
                              height: `${100 / cropHFrac}%`,
                              left: `${-(cropLeft / (100 * cropWFrac)) * 100}%`,
                              top: `${-(cropTop / (100 * cropHFrac)) * 100}%`,
                              objectFit: 'fill',
                            }
                      }
                    />
                  ) : (
                    <canvas
                      ref={editCanvasRef}
                      onPointerDown={(e) => {
                        if (cropMode || brushMode === 'none') return;
                        isPaintingRef.current = true;
                        e.currentTarget.setPointerCapture(e.pointerId);
                        applyBrushStroke(e.clientX, e.clientY);
                      }}
                      onPointerMove={(e) => {
                        if (cropMode || !isPaintingRef.current || brushMode === 'none') return;
                        applyBrushStroke(e.clientX, e.clientY);
                      }}
                      onPointerUp={() => {
                        isPaintingRef.current = false;
                      }}
                      onPointerLeave={() => {
                        isPaintingRef.current = false;
                      }}
                      className={`absolute max-w-none max-h-none touch-none ${
                        !cropMode && brushMode !== 'none' ? 'cursor-crosshair' : ''
                      }`}
                      style={
                        cropMode
                          ? { width: '100%', height: '100%', left: 0, top: 0, objectFit: 'fill' }
                          : {
                              width: `${100 / cropWFrac}%`,
                              height: `${100 / cropHFrac}%`,
                              left: `${-(cropLeft / (100 * cropWFrac)) * 100}%`,
                              top: `${-(cropTop / (100 * cropHFrac)) * 100}%`,
                              objectFit: 'fill',
                            }
                      }
                    />
                  )}

                  {cropMode && (
                    <InteractiveCropBox
                      crop={{ top: cropTop, right: cropRight, bottom: cropBottom, left: cropLeft }}
                      onChange={(next) => {
                        setCropTop(next.top);
                        setCropRight(next.right);
                        setCropBottom(next.bottom);
                        setCropLeft(next.left);
                      }}
                    />
                  )}
                </div>
              </div>
            </div>

            {isRemoving && (
              <div className="rounded-xl border border-indigo-200 bg-indigo-50/80 p-4">
                <div className="flex items-center justify-between text-xs font-semibold text-indigo-800">
                  <span className="flex items-center gap-2">
                    <Loader2 className="h-4 w-4 animate-spin" />
                    {progressText || 'Removing background...'}
                  </span>
                  <span>{progressPct}%</span>
                </div>
                <div className="mt-2 h-2 overflow-hidden rounded-full bg-indigo-100">
                  <div
                    className="h-full rounded-full bg-indigo-600 transition-all duration-200"
                    style={{ width: `${progressPct}%` }}
                  />
                </div>
                <p className="mt-1.5 text-[11px] text-indigo-700/80">
                  Using the high-accuracy ISNet model — first download is cached locally.
                </p>
              </div>
            )}

            {rawCutoutUrl && !isRemoving && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs">
                <span className="flex items-center gap-2 font-semibold text-emerald-800">
                  <CheckCircle2 className="h-4 w-4" />
                  Tip: Click <strong>Erase Spots</strong> to brush away any leftover objects cleanly!
                </span>
              </div>
            )}
          </div>

          {/* Right: Controls */}
          <aside className="lg:col-span-5">
            <div className="sticky top-20 space-y-5 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
              {/* Step 1: Remove BG */}
              <div>
                <button
                  type="button"
                  onClick={handleRemoveBackground}
                  disabled={isRemoving}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-5 py-3 text-sm font-semibold text-white shadow-md shadow-indigo-600/20 transition hover:bg-indigo-700 disabled:opacity-60"
                >
                  {isRemoving ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      Processing ({progressPct}%)...
                    </>
                  ) : (
                    <>
                      <Wand2 className="h-4 w-4" />
                      {rawCutoutUrl ? 'Re-run Background Remover' : 'Remove Background'}
                    </>
                  )}
                </button>
              </div>

              {/* Step 2: Background Color */}
              <div className="border-t border-slate-100 pt-4">
                <div className="mb-2.5 flex items-center justify-between">
                  <span className="flex items-center gap-1.5 text-sm font-bold text-slate-900">
                    <Palette className="h-4 w-4 text-indigo-600" />
                    Background Color
                  </span>
                  <span className="font-mono text-[11px] uppercase text-slate-500">
                    {bgColor === 'transparent' ? 'None' : bgColor}
                  </span>
                </div>

                <div className="grid grid-cols-5 gap-2">
                  {BG_COLOR_PRESETS.map((preset) => {
                    const active =
                      preset.value === 'transparent'
                        ? bgColor === 'transparent'
                        : bgColor.toLowerCase() === preset.value.toLowerCase();
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        onClick={() => handleSelectBgColor(preset.value)}
                        title={preset.label}
                        className={`flex flex-col items-center gap-1 rounded-xl border p-1.5 transition ${
                          active
                            ? 'border-indigo-500 bg-indigo-50 ring-1 ring-indigo-500'
                            : 'border-slate-200 bg-white hover:border-slate-300'
                        }`}
                      >
                        <span
                          className={`h-7 w-7 rounded-lg border border-slate-300 ${
                            preset.value === 'transparent' ? 'bg-checkerboard' : ''
                          }`}
                          style={
                            preset.value !== 'transparent'
                              ? { backgroundColor: preset.value }
                              : undefined
                          }
                        />
                        <span className="max-w-full truncate text-[9px] font-semibold text-slate-600">
                          {preset.label}
                        </span>
                      </button>
                    );
                  })}
                </div>

                <label className="mt-3 flex cursor-pointer items-center justify-between rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100">
                  <span className="flex items-center gap-2">
                    <Plus className="h-3.5 w-3.5 text-indigo-600" />
                    Pick Custom Color
                  </span>
                  <span className="flex items-center gap-2">
                    <span
                      className="h-5 w-5 rounded-md border border-slate-300"
                      style={{ backgroundColor: customColor }}
                    />
                    <span className="font-mono text-[11px] uppercase text-slate-500">
                      {customColor}
                    </span>
                  </span>
                  <input
                    type="color"
                    value={customColor}
                    onChange={(e) => {
                      setCustomColor(e.target.value);
                      handleSelectBgColor(e.target.value);
                    }}
                    className="sr-only"
                  />
                </label>
              </div>

              {/* Step 3: Crop Image (Always visible Reset + Crop buttons) */}
              <div className="border-t border-slate-100 pt-4">
                <div className="mb-2.5 flex items-center justify-between">
                  <span className="flex items-center gap-1.5 text-sm font-bold text-slate-900">
                    <Crop className="h-4 w-4 text-indigo-600" />
                    Crop Image
                  </span>
                  {hasCrop && (
                    <span className="text-[11px] font-medium text-slate-500">
                      {croppedW} × {croppedH} px
                    </span>
                  )}
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setCropTop(0);
                      setCropBottom(0);
                      setCropLeft(0);
                      setCropRight(0);
                      setCropMode(false);
                    }}
                    className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-100"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    Reset
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setBrushMode('none');
                      setCropMode((c) => !c);
                    }}
                    className={`inline-flex items-center justify-center gap-1.5 rounded-xl px-4 py-2.5 text-xs font-semibold transition ${
                      cropMode
                        ? 'bg-indigo-600 text-white shadow-sm hover:bg-indigo-700'
                        : 'bg-indigo-600 text-white shadow-sm hover:bg-indigo-700'
                    }`}
                  >
                    <Crop className="h-3.5 w-3.5" />
                    {cropMode ? 'Crop ✓' : 'Crop'}
                  </button>
                </div>
                <p className="mt-1.5 text-[11px] text-slate-500">
                  {cropMode
                    ? 'Drag corners/edges on the image, then click Crop.'
                    : 'Click Crop to adjust frame, or Reset to restore full image.'}
                </p>
              </div>

              {/* Step 4: Passport Size Preset */}
              <div className="border-t border-slate-100 pt-4">
                <label className="mb-2 block text-sm font-bold text-slate-900">
                  Passport / Photo Size
                </label>
                <div className="grid grid-cols-2 gap-2">
                  {SIZE_PRESETS.map((preset) => {
                    const active = sizePreset === preset.key;
                    return (
                      <button
                        key={preset.key}
                        type="button"
                        onClick={() => handleSelectSizePreset(preset.key)}
                        className={`rounded-xl border px-3 py-2 text-left transition ${
                          active
                            ? 'border-indigo-500 bg-indigo-50 text-indigo-800 ring-1 ring-indigo-500'
                            : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300'
                        }`}
                      >
                        <span className="block text-xs font-bold">{preset.label}</span>
                        <span className="block text-[10px] text-slate-500">{preset.hint}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Step 5: Format */}
              <div className="border-t border-slate-100 pt-4">
                <label className="mb-2 block text-xs font-semibold text-slate-700">
                  File Format
                </label>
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
                      onClick={() => handleSelectFormat(fmt.value)}
                      className={`rounded-xl border py-2 text-xs font-bold transition ${
                        outputFormat === fmt.value
                          ? 'border-indigo-500 bg-indigo-50 text-indigo-700 ring-1 ring-indigo-500'
                          : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300'
                      }`}
                    >
                      {fmt.label}
                    </button>
                  ))}
                </div>
              </div>

              <button
                type="button"
                onClick={handleDownload}
                disabled={!rawCutoutUrl || isRemoving || isExporting}
                className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 px-5 py-3 text-sm font-semibold text-white shadow-sm transition hover:bg-emerald-700 disabled:opacity-50"
              >
                {isExporting ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Preparing Download...
                  </>
                ) : (
                  <>
                    <Download className="h-4 w-4" />
                    Download Image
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
