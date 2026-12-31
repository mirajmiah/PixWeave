import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ScanText,
  Download,
  Copy,
  Trash2,
  RotateCw,
  RotateCcw,
  RefreshCw,
  Loader2,
  CheckCircle2,
  AlertCircle,
  Plus,
  Crop,
  FileText,
  CheckSquare,
} from 'lucide-react';
import { ImageRotation, UploadedImage } from '../types/image';
import { validateAndLoadImages } from '../utils/imageUtils';
import { formatBytes, triggerBlobDownload } from '../utils/format';
import {
  DEFAULT_OCR_EDIT,
  OCR_LANGUAGES,
  OcrEditSettings,
  OcrImageResult,
  OcrLayoutMode,
  buildTextPdf,
  combineOcrResults,
  convertPipeTablesToTsv,
  exportTextAsDocx,
  exportTextAsTxt,
  runOcrOnImages,
} from '../utils/ocrUtils';
import { Dropzone } from '../components/Dropzone';
import { InteractiveCropBox } from '../components/InteractiveCropBox';
import { StraightenRuler } from '../components/StraightenRuler';
import { PdfPreviewModal } from '../components/PdfPreviewModal';

interface OcrPageProps {
  onNotify: (type: 'success' | 'error' | 'info' | 'warning', title: string, description?: string) => void;
}

export function OcrPage({ onNotify }: OcrPageProps) {
  const [images, setImages] = useState<UploadedImage[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [editsById, setEditsById] = useState<Record<string, OcrEditSettings>>({});
  const [language, setLanguage] = useState<string>('eng');
  const [extractedText, setExtractedText] = useState<string>('');
  const [results, setResults] = useState<OcrImageResult[]>([]);
  const [showCrop, setShowCrop] = useState(false);

  const [isLoadingFiles, setIsLoadingFiles] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [previewPdf, setPreviewPdf] = useState<{ blob: Blob; filename: string } | null>(null);
  const [progress, setProgress] = useState({ currentImage: 0, totalImages: 0, status: '', pct: 0 });
  const [error, setError] = useState<string | null>(null);

  const textAreaRef = useRef<HTMLTextAreaElement | null>(null);
  const replaceInputRef = useRef<HTMLInputElement | null>(null);
  const replaceTargetIdRef = useRef<string | null>(null);
  const imagesRef = useRef<UploadedImage[]>([]);
  imagesRef.current = images;

  useEffect(() => {
    return () => {
      imagesRef.current.forEach((img) => URL.revokeObjectURL(img.previewUrl));
    };
  }, []);

  const activeImage = images.find((i) => i.id === activeId) ?? images[0] ?? null;
  const activeEdit: OcrEditSettings = activeImage
    ? editsById[activeImage.id] ?? DEFAULT_OCR_EDIT
    : DEFAULT_OCR_EDIT;

  const updateActiveEdit = (patch: Partial<OcrEditSettings>) => {
    if (!activeImage) return;
    setEditsById((prev) => ({
      ...prev,
      [activeImage.id]: {
        ...(prev[activeImage.id] ?? DEFAULT_OCR_EDIT),
        ...patch,
      },
    }));
  };

  const rotateActive = (delta: 90 | -90 | 180) => {
    const next = (((activeEdit.rotation + delta) % 360) + 360) % 360;
    updateActiveEdit({ rotation: next as ImageRotation });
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
            if (!activeId) setActiveId(outcome.valid[0].id);
            return next;
          });
          onNotify(
            'success',
            `Added ${outcome.valid.length} image${outcome.valid.length > 1 ? 's' : ''}`,
            'Select a language and click "Extract Text".'
          );
        }
      } finally {
        setIsLoadingFiles(false);
      }
    },
    [activeId, onNotify]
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
    if (activeId === targetId) setActiveId(replacement.id);
    onNotify('success', 'Image replaced', replacement.name);
  };

  const handleRemoveImage = (id: string) => {
    setImages((prev) => {
      const target = prev.find((i) => i.id === id);
      if (target) URL.revokeObjectURL(target.previewUrl);
      const next = prev.filter((i) => i.id !== id);
      if (activeId === id) setActiveId(next[0]?.id ?? null);
      return next;
    });
  };

  const handleClearAll = () => {
    images.forEach((img) => URL.revokeObjectURL(img.previewUrl));
    setImages([]);
    setActiveId(null);
    setEditsById({});
    setResults([]);
    setExtractedText('');
    setError(null);
  };

  const handleRunOcr = async () => {
    if (images.length === 0) return;
    setIsProcessing(true);
    setError(null);
    setProgress({ currentImage: 0, totalImages: images.length, status: 'Initializing OCR...', pct: 5 });

    try {
      const ocrResults = await runOcrOnImages(images, language, editsById, setProgress);
      setResults(ocrResults);
      const combined = combineOcrResults(ocrResults);
      setExtractedText(combined);
      onNotify(
        'success',
        'Text extracted!',
        `Processed ${ocrResults.length} image${ocrResults.length > 1 ? 's' : ''}.`
      );
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'OCR failed. Please check your internet connection for loading the language pack.';
      setError(msg);
      onNotify('error', 'OCR failed', msg);
    } finally {
      setIsProcessing(false);
    }
  };

  const handleCopy = async () => {
    if (!extractedText) return;
    try {
      await navigator.clipboard.writeText(extractedText);
      onNotify('success', 'Copied to clipboard');
    } catch {
      textAreaRef.current?.select();
      document.execCommand('copy');
      onNotify('success', 'Copied to clipboard');
    }
  };

  const handleCopyTsv = async () => {
    if (!extractedText) return;
    const tsv = convertPipeTablesToTsv(extractedText);
    try {
      await navigator.clipboard.writeText(tsv);
      onNotify('success', 'Copied for Excel / Sheets', 'Paste directly into Excel or Google Sheets.');
    } catch {
      onNotify('error', 'Copy failed');
    }
  };

  const hasDetectedPipeTable = extractedText.split(/\r?\n/).some((l) => {
    const t = l.trim();
    return t.startsWith('|') && t.endsWith('|') && t.includes(' | ');
  });
  const totalTablesDetected = results.reduce((sum, r) => sum + (r.tablesDetected || 0), 0);

  const handleSelectAllText = () => {
    textAreaRef.current?.focus();
    textAreaRef.current?.select();
  };

  const handleExportDocx = async () => {
    if (!extractedText.trim()) return;
    setIsExporting(true);
    try {
      await exportTextAsDocx(extractedText, 'pixweave-ocr-text');
      onNotify('success', 'DOCX downloaded');
    } catch (err) {
      onNotify('error', 'DOCX export failed', err instanceof Error ? err.message : undefined);
    } finally {
      setIsExporting(false);
    }
  };

  const handleExportPdf = async () => {
    if (!extractedText.trim()) return;
    setIsExporting(true);
    try {
      const built = await buildTextPdf(extractedText, 'pixweave-ocr-text');
      setPreviewPdf(built);
    } catch (err) {
      onNotify('error', 'PDF preview failed', err instanceof Error ? err.message : undefined);
    } finally {
      setIsExporting(false);
    }
  };

  const cssFilter = [
    `brightness(${activeEdit.brightness}%)`,
    `contrast(${activeEdit.contrast}%)`,
    activeEdit.grayscale ? 'grayscale(100%)' : '',
  ]
    .filter(Boolean)
    .join(' ');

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
            Image to Text (OCR)
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Extract editable text from images &amp; screenshots in English, Hindi, Bengali &amp;
            more — export as TXT, DOCX, or PDF.
          </p>
        </div>

        {images.length > 0 && (
          <button
            type="button"
            onClick={handleClearAll}
            disabled={isProcessing}
            className="inline-flex w-fit items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm font-semibold text-slate-700 transition hover:border-rose-300 hover:bg-rose-50 hover:text-rose-700 disabled:opacity-50"
          >
            <Trash2 className="h-4 w-4" />
            Clear All
          </button>
        )}
      </div>

      {error && (
        <div className="mb-6 flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 p-4 text-xs text-rose-800">
          <AlertCircle className="mt-0.5 h-4.5 w-4.5 shrink-0 text-rose-600" />
          <p className="font-medium">{error}</p>
        </div>
      )}

      {images.length === 0 ? (
        <div className="mx-auto max-w-3xl">
          <Dropzone
            accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp"
            onFilesSelected={handleFilesSelected}
            disabled={isLoadingFiles}
            title={
              isLoadingFiles
                ? 'Loading images...'
                : 'Drop one or multiple images here to extract text'
            }
            subtitle="Supports JPG, JPEG, PNG & WebP — screenshots, scanned pages, printed text & numbers"
          />
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Left: Image Editor & Thumbnails */}
          <div className="space-y-4 lg:col-span-6">
            {activeImage && (
              <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-4 py-2.5 text-xs">
                  <div className="min-w-0">
                    <p className="truncate font-semibold text-slate-900">{activeImage.name}</p>
                    <p className="text-[11px] text-slate-500">
                      {activeImage.width}×{activeImage.height} px &bull;{' '}
                      {formatBytes(activeImage.size)}
                    </p>
                  </div>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => rotateActive(-90)}
                      className="rounded-lg border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-50"
                      title="Rotate 90° left"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => rotateActive(90)}
                      className="rounded-lg border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-50"
                      title="Rotate 90° right"
                    >
                      <RotateCw className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => rotateActive(180)}
                      className="rounded-lg border border-slate-200 px-2 py-1 text-[10px] font-bold text-slate-600 hover:bg-slate-50"
                      title="Rotate 180°"
                    >
                      180°
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowCrop((p) => !p)}
                      className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-semibold transition ${
                        showCrop
                          ? 'border-indigo-500 bg-indigo-50 text-indigo-700'
                          : 'border-slate-200 text-slate-600 hover:bg-slate-50'
                      }`}
                    >
                      <Crop className="h-3.5 w-3.5" />
                      Crop
                    </button>
                  </div>
                </div>

                {/* Live filtered preview + framing drag crop box */}
                <div
                  className={`flex min-h-[260px] flex-col items-center justify-center gap-3 p-4 transition-colors ${
                    showCrop ? 'bg-slate-950' : 'bg-slate-100'
                  }`}
                >
                  <div className="relative inline-block overflow-hidden rounded-lg bg-white shadow">
                    <img
                      src={activeImage.previewUrl}
                      alt={activeImage.name}
                      draggable={false}
                      className="block max-h-[42vh] w-auto object-contain transition-transform"
                      style={{
                        transform: `rotate(${activeEdit.rotation + (activeEdit.straightenAngle || 0)}deg)`,
                        filter: cssFilter,
                        clipPath: showCrop
                          ? undefined
                          : `inset(${activeEdit.cropTop}% ${activeEdit.cropRight}% ${activeEdit.cropBottom}% ${activeEdit.cropLeft}%)`,
                      }}
                    />
                    {showCrop && (
                      <InteractiveCropBox
                        crop={{
                          top: activeEdit.cropTop,
                          right: activeEdit.cropRight,
                          bottom: activeEdit.cropBottom,
                          left: activeEdit.cropLeft,
                        }}
                        onChange={(next) =>
                          updateActiveEdit({
                            cropTop: next.top,
                            cropRight: next.right,
                            cropBottom: next.bottom,
                            cropLeft: next.left,
                          })
                        }
                      />
                    )}
                  </div>
                  {showCrop && (
                    <StraightenRuler
                      angle={activeEdit.straightenAngle || 0}
                      onChange={(nextAngle) => updateActiveEdit({ straightenAngle: nextAngle })}
                    />
                  )}
                </div>

                {/* Pre-OCR Editing Controls */}
                <div className="space-y-3 border-t border-slate-100 bg-slate-50/70 p-4">
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <div className="mb-1 flex justify-between text-[11px] text-slate-600">
                        <span>Brightness</span>
                        <span className="font-semibold">{activeEdit.brightness}%</span>
                      </div>
                      <input
                        type="range"
                        min={50}
                        max={150}
                        value={activeEdit.brightness}
                        onChange={(e) => updateActiveEdit({ brightness: Number(e.target.value) })}
                        className="w-full cursor-pointer"
                      />
                    </div>
                    <div>
                      <div className="mb-1 flex justify-between text-[11px] text-slate-600">
                        <span>Contrast</span>
                        <span className="font-semibold">{activeEdit.contrast}%</span>
                      </div>
                      <input
                        type="range"
                        min={50}
                        max={200}
                        value={activeEdit.contrast}
                        onChange={(e) => updateActiveEdit({ contrast: Number(e.target.value) })}
                        className="w-full cursor-pointer"
                      />
                    </div>
                  </div>

                  {showCrop && (
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-indigo-200 bg-indigo-50/70 px-3 py-2 text-[11px] font-medium text-indigo-800">
                      <span>Drag the white handles on the image to adjust crop.</span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            updateActiveEdit({
                              cropTop: 0,
                              cropBottom: 0,
                              cropLeft: 0,
                              cropRight: 0,
                              straightenAngle: 0,
                            });
                            setShowCrop(false);
                          }}
                          className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-100"
                        >
                          Reset
                        </button>
                        <button
                          type="button"
                          onClick={() => setShowCrop(false)}
                          className="rounded-lg bg-indigo-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-indigo-700"
                        >
                          Crop
                        </button>
                      </div>
                    </div>
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-3">
                      <label className="flex cursor-pointer items-center gap-1.5 text-xs font-semibold text-slate-700">
                        <input
                          type="checkbox"
                          checked={activeEdit.grayscale}
                          onChange={(e) => updateActiveEdit({ grayscale: e.target.checked })}
                          className="rounded border-slate-300 text-indigo-600"
                        />
                        Grayscale
                      </label>
                      <label className="flex cursor-pointer items-center gap-1.5 text-xs font-semibold text-slate-700">
                        <input
                          type="checkbox"
                          checked={activeEdit.cleanTableGrid}
                          onChange={(e) => updateActiveEdit({ cleanTableGrid: e.target.checked })}
                          className="rounded border-slate-300 text-indigo-600"
                        />
                        Remove Table Lines
                      </label>
                    </div>
                    <div className="flex items-center gap-2">
                      <select
                        value={activeEdit.layoutMode}
                        onChange={(e) =>
                          updateActiveEdit({ layoutMode: e.target.value as OcrLayoutMode })
                        }
                        aria-label="OCR Layout Mode"
                        className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] font-semibold text-slate-700"
                      >
                        <option value="auto">Auto Layout</option>
                        <option value="table">Table / Rows</option>
                      </select>
                      <button
                        type="button"
                        onClick={() => updateActiveEdit(DEFAULT_OCR_EDIT)}
                        className="text-[11px] font-semibold text-indigo-600 hover:underline"
                      >
                        Reset
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* Thumbnail strip */}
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
              <div className="flex gap-2 overflow-x-auto pb-1">
                {images.map((img) => {
                  const isActive = activeImage?.id === img.id;
                  return (
                    <div
                      key={img.id}
                      className={`group relative w-20 shrink-0 overflow-hidden rounded-xl border transition ${
                        isActive ? 'border-indigo-500 ring-2 ring-indigo-500/25' : 'border-slate-200'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => setActiveId(img.id)}
                        className="block w-full"
                      >
                        <img
                          src={img.previewUrl}
                          alt={img.name}
                          className="h-16 w-full object-cover"
                        />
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

            {/* Language + Extract button */}
            <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
                <div className="flex-1">
                  <label
                    htmlFor="ocr-language"
                    className="mb-1.5 block text-xs font-semibold text-slate-700"
                  >
                    Recognition Language
                  </label>
                  <select
                    id="ocr-language"
                    value={language}
                    onChange={(e) => setLanguage(e.target.value)}
                    disabled={isProcessing}
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm font-medium text-slate-900 outline-none focus:border-indigo-500"
                  >
                    {OCR_LANGUAGES.map((lang) => (
                      <option key={lang.code} value={lang.code}>
                        {lang.label} ({lang.nativeName})
                      </option>
                    ))}
                  </select>
                </div>

                <button
                  type="button"
                  onClick={handleRunOcr}
                  disabled={isProcessing}
                  className="inline-flex items-center justify-center gap-2 rounded-xl bg-teal-600 px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-teal-700 disabled:opacity-60"
                >
                  {isProcessing ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      Extracting...
                    </>
                  ) : (
                    <>
                      <ScanText className="h-4 w-4" />
                      Extract Text ({images.length})
                    </>
                  )}
                </button>
              </div>

              {isProcessing && (
                <div className="mt-3 rounded-xl border border-teal-200 bg-teal-50 p-3">
                  <div className="flex justify-between text-xs font-semibold text-teal-800">
                    <span>
                      Image {progress.currentImage}/{progress.totalImages}: {progress.status}
                    </span>
                    <span>{progress.pct}%</span>
                  </div>
                  <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-teal-100">
                    <div
                      className="h-full rounded-full bg-teal-600 transition-all"
                      style={{ width: `${progress.pct}%` }}
                    />
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Right: Extracted Text Editor & Exports */}
          <div className="flex flex-col space-y-4 lg:col-span-6">
            <div className="flex flex-1 flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-4 py-3">
                <div className="flex items-center gap-2">
                  <FileText className="h-4 w-4 text-teal-600" />
                  <h2 className="text-sm font-bold text-slate-900">Extracted Text</h2>
                  {results.length > 0 && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700">
                      <CheckCircle2 className="h-3 w-3" />
                      Done
                      {totalTablesDetected > 0 &&
                        ` • ${totalTablesDetected} ${totalTablesDetected === 1 ? 'Table' : 'Tables'}`}
                    </span>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-1.5 text-xs">
                  <button
                    type="button"
                    onClick={handleSelectAllText}
                    disabled={!extractedText}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                  >
                    <CheckSquare className="h-3.5 w-3.5" />
                    Select All
                  </button>
                  {hasDetectedPipeTable && (
                    <button
                      type="button"
                      onClick={handleCopyTsv}
                      disabled={!extractedText}
                      className="inline-flex items-center gap-1 rounded-lg border border-teal-200 bg-teal-50 px-2.5 py-1 font-semibold text-teal-800 hover:bg-teal-100 disabled:opacity-40"
                    >
                      <Copy className="h-3.5 w-3.5" />
                      Excel (TSV)
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={handleCopy}
                    disabled={!extractedText}
                    className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-2.5 py-1 font-semibold text-white hover:bg-indigo-700 disabled:opacity-40"
                  >
                    <Copy className="h-3.5 w-3.5" />
                    Copy
                  </button>
                  <button
                    type="button"
                    onClick={() => setExtractedText('')}
                    disabled={!extractedText}
                    className="rounded-lg border border-slate-200 px-2.5 py-1 font-semibold text-slate-600 hover:bg-rose-50 hover:text-rose-700 disabled:opacity-40"
                  >
                    Clear
                  </button>
                </div>
              </div>

              <textarea
                ref={textAreaRef}
                value={extractedText}
                onChange={(e) => setExtractedText(e.target.value)}
                wrap={hasDetectedPipeTable ? 'off' : 'soft'}
                placeholder="Extracted text will appear here after you click 'Extract Text'. You can edit it freely before copying or downloading."
                className="min-h-[360px] flex-1 resize-none overflow-x-auto p-4 font-mono text-xs leading-relaxed text-slate-900 outline-none placeholder:font-sans placeholder:text-sm placeholder:text-slate-400 sm:text-[13px]"
              />

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 bg-slate-50/70 px-4 py-3">
                <span className="text-[11px] text-slate-500">
                  {extractedText.length} characters &bull;{' '}
                  {extractedText.trim() ? extractedText.trim().split(/\s+/).length : 0} words
                </span>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => exportTextAsTxt(extractedText, 'pixweave-ocr-text')}
                    disabled={!extractedText.trim()}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                  >
                    <Download className="h-3.5 w-3.5" />
                    TXT
                  </button>
                  <button
                    type="button"
                    onClick={handleExportDocx}
                    disabled={!extractedText.trim() || isExporting}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                  >
                    <Download className="h-3.5 w-3.5" />
                    DOCX
                  </button>
                  <button
                    type="button"
                    onClick={handleExportPdf}
                    disabled={!extractedText.trim() || isExporting}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-teal-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-teal-700 disabled:opacity-40"
                  >
                    <Download className="h-3.5 w-3.5" />
                    PDF
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {previewPdf && (
        <PdfPreviewModal
          blob={previewPdf.blob}
          filename={previewPdf.filename}
          title="OCR PDF Preview"
          onClose={() => setPreviewPdf(null)}
          onDownload={() => {
            triggerBlobDownload(previewPdf.blob, previewPdf.filename);
            onNotify('success', 'PDF downloaded', previewPdf.filename);
          }}
        />
      )}
    </div>
  );
}
