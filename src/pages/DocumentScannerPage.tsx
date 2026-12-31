import { useCallback, useEffect, useRef, useState } from 'react';
import JSZip from 'jszip';
import {
  Camera,
  Archive,
  Trash2,
  RotateCw,
  RotateCcw,
  RefreshCw,
  Crop,
  Loader2,
  AlertCircle,
  GripVertical,
  Plus,
  X,
  SwitchCamera,
  Sparkles,
  CheckCircle2,
  Eye,
  Maximize2,
} from 'lucide-react';
import { ImageRotation } from '../types/image';
import { validateAndLoadImages } from '../utils/imageUtils';
import {
  createId,
  formatBytes,
  triggerBlobDownload,
} from '../utils/format';
import {
  DEFAULT_CORNERS,
  DEFAULT_SCAN_ADJUSTMENTS,
  FULL_IMAGE_CORNERS,
  DocumentCorners,
  QuadPoint,
  SCAN_FILTER_OPTIONS,
  ScanAdjustments,
  ScanFilter,
  detectDocumentCorners,
  exportScannedPagesToPdf,
  renderScannedPage,
} from '../utils/scannerUtils';
import { Dropzone } from '../components/Dropzone';
import { PdfPreviewModal } from '../components/PdfPreviewModal';

interface ScannerPageProps {
  onNotify: (type: 'success' | 'error' | 'info' | 'warning', title: string, description?: string) => void;
}

interface ScannedPageItem {
  id: string;
  name: string;
  rawUrl: string;
  corners: DocumentCorners;
  rotation: ImageRotation;
  filter: ScanFilter;
  adjustments: ScanAdjustments;
  previewUrl: string | null;
  renderedBlob: Blob | null;
  renderedWidth: number;
  renderedHeight: number;
}

export function DocumentScannerPage({ onNotify }: ScannerPageProps) {
  const [pages, setPages] = useState<ScannedPageItem[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [editMode, setEditMode] = useState<'crop' | 'result'>('crop');

  // Camera state
  const [cameraOpen, setCameraOpen] = useState(false);
  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [cameraError, setCameraError] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  // Drag reorder state
  const [dragIdx, setDragIdx] = useState<number | null>(null);
  const [dragOverIdx, setDragOverIdx] = useState<number | null>(null);

  // Corner dragging state
  const cropBoxRef = useRef<HTMLDivElement | null>(null);
  const [draggingCorner, setDraggingCorner] = useState<number | null>(null);

  // PDF Export Settings (default Fit to Image + Auto orientation + 0mm margin so there are zero white gaps)
  const [pdfPageSize, setPdfPageSize] = useState<'fit' | 'A4' | 'A3' | 'Letter' | 'Legal'>('fit');
  const [pdfOrientation, setPdfOrientation] = useState<'auto' | 'portrait' | 'landscape'>('auto');
  const [pdfMarginMm, setPdfMarginMm] = useState<number>(0);

  const [isProcessing, setIsProcessing] = useState(false);
  const [isApplyingAll, setIsApplyingAll] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [previewPdf, setPreviewPdf] = useState<{ blob: Blob; filename: string; pageCount: number } | null>(null);
  const replaceInputRef = useRef<HTMLInputElement | null>(null);
  const replaceTargetIdRef = useRef<string | null>(null);
  const canvasStageRef = useRef<HTMLDivElement | null>(null);
  const pagesRef = useRef<ScannedPageItem[]>([]);
  pagesRef.current = pages;

  const stopCamera = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setCameraOpen(false);
  }, []);

  useEffect(() => {
    return () => {
      stopCamera();
      pagesRef.current.forEach((p) => {
        URL.revokeObjectURL(p.rawUrl);
        if (p.previewUrl) URL.revokeObjectURL(p.previewUrl);
      });
    };
  }, [stopCamera]);

  const startCamera = useCallback(
    async (mode: 'environment' | 'user' = facingMode) => {
      setCameraError(null);
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        const msg = 'Camera capture is not supported in this browser or requires HTTPS.';
        setCameraError(msg);
        onNotify('error', 'Camera unavailable', msg);
        return;
      }
      try {
        stopCamera();
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: mode, width: { ideal: 1920 }, height: { ideal: 1080 } },
          audio: false,
        });
        streamRef.current = stream;
        setCameraOpen(true);
        setTimeout(() => {
          if (videoRef.current) {
            videoRef.current.srcObject = stream;
            videoRef.current.play().catch(() => {});
          }
        }, 50);
      } catch (err) {
        const msg =
          err instanceof Error
            ? `Camera permission denied or unavailable: ${err.message}`
            : 'Camera access was denied.';
        setCameraError(msg);
        onNotify('error', 'Camera error', msg);
      }
    },
    [facingMode, onNotify, stopCamera]
  );

  const addRawImageUrlAsPage = useCallback(
    async (rawUrl: string, name: string) => {
      setIsProcessing(true);
      try {
        const detected = await detectDocumentCorners(rawUrl);
        const rendered = await renderScannedPage(
          rawUrl,
          detected,
          0,
          'document',
          DEFAULT_SCAN_ADJUSTMENTS
        );
        const newPage: ScannedPageItem = {
          id: createId(),
          name,
          rawUrl,
          corners: detected,
          rotation: 0,
          filter: 'document',
          adjustments: { ...DEFAULT_SCAN_ADJUSTMENTS },
          previewUrl: rendered.url,
          renderedBlob: rendered.blob,
          renderedWidth: rendered.width,
          renderedHeight: rendered.height,
        };
        setPages((prev) => [...prev, newPage]);
        setActiveId(newPage.id);
        setEditMode('crop');
      } finally {
        setIsProcessing(false);
      }
    },
    []
  );

  const handleCapturePhoto = async () => {
    const video = videoRef.current;
    if (!video || video.videoWidth === 0) return;

    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(video, 0, 0);

    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, 'image/jpeg', 0.94)
    );
    canvas.width = 0;
    canvas.height = 0;
    if (!blob) return;

    const rawUrl = URL.createObjectURL(blob);
    stopCamera();
    await addRawImageUrlAsPage(rawUrl, `scan-page-${pages.length + 1}.jpg`);
    onNotify('success', 'Photo captured', 'Adjust the 4 corners if needed, then apply.');
  };

  const handleFilesSelected = useCallback(
    async (files: File[]) => {
      if (files.length === 0) return;
      const outcome = await validateAndLoadImages(files);
      if (outcome.errors.length > 0) {
        onNotify('warning', `${outcome.errors.length} file(s) skipped`, outcome.errors[0]);
      }
      for (const img of outcome.valid) {
        await addRawImageUrlAsPage(img.previewUrl, img.name);
      }
      if (outcome.valid.length > 0) {
        onNotify(
          'success',
          `Added ${outcome.valid.length} page${outcome.valid.length > 1 ? 's' : ''}`,
          'Corners auto-detected. Drag them to fine-tune or switch to Scanned View.'
        );
      }
    },
    [addRawImageUrlAsPage, onNotify]
  );

  const activePage = pages.find((p) => p.id === activeId) ?? pages[0] ?? null;

  const rerenderPage = useCallback(
    async (page: ScannedPageItem) => {
      setIsProcessing(true);
      try {
        const res = await renderScannedPage(
          page.rawUrl,
          page.corners,
          page.rotation,
          page.filter,
          page.adjustments
        );
        setPages((prev) =>
          prev.map((p) => {
            if (p.id !== page.id) return p;
            if (p.previewUrl) URL.revokeObjectURL(p.previewUrl);
            return {
              ...p,
              previewUrl: res.url,
              renderedBlob: res.blob,
              renderedWidth: res.width,
              renderedHeight: res.height,
            };
          })
        );
      } finally {
        setIsProcessing(false);
      }
    },
    []
  );

  const handleApplyAndViewScan = async () => {
    if (!activePage) return;
    const targetFilter = activePage.filter;
    const targetAdjustments = { ...activePage.adjustments };
    const applyFullToAll = isFullImageSelected;
    const filterLabel =
      SCAN_FILTER_OPTIONS.find((f) => f.id === targetFilter)?.label ?? targetFilter;

    setIsApplyingAll(true);
    setIsProcessing(true);
    try {
      const snapshot = pagesRef.current;
      // Apply active page's filter + adjustments (and Fit to Full Image if selected) to all pages
      for (const page of snapshot) {
        const nextCorners =
          page.id === activePage.id
            ? page.corners
            : applyFullToAll
            ? (FULL_IMAGE_CORNERS.map((p) => ({ ...p })) as DocumentCorners)
            : page.corners;
        const res = await renderScannedPage(
          page.rawUrl,
          nextCorners,
          page.rotation,
          targetFilter,
          targetAdjustments
        );
        setPages((prev) =>
          prev.map((p) => {
            if (p.id !== page.id) return p;
            if (p.previewUrl) URL.revokeObjectURL(p.previewUrl);
            return {
              ...p,
              corners: nextCorners,
              filter: targetFilter,
              adjustments: { ...targetAdjustments },
              previewUrl: res.url,
              renderedBlob: res.blob,
              renderedWidth: res.width,
              renderedHeight: res.height,
            };
          })
        );
      }
      setEditMode('result');
      if (window.innerWidth < 1024) {
        setTimeout(() => {
          canvasStageRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }, 80);
      }
      if (snapshot.length > 1) {
        onNotify(
          'success',
          `Applied "${filterLabel}"${applyFullToAll ? ' + Full Image' : ''} to all ${snapshot.length} pages`,
          'You can still pick any page and change its color or crop individually.'
        );
      }
    } catch (err) {
      onNotify(
        'error',
        'Could not apply scan settings',
        err instanceof Error ? err.message : undefined
      );
    } finally {
      setIsApplyingAll(false);
      setIsProcessing(false);
    }
  };

  const updateActivePage = (patch: Partial<ScannedPageItem>, rerender = true) => {
    if (!activePage) return;
    const updated: ScannedPageItem = { ...activePage, ...patch };
    setPages((prev) => prev.map((p) => (p.id === activePage.id ? updated : p)));
    if (rerender) {
      rerenderPage(updated);
    }
  };

  const handleAutoDetect = async () => {
    if (!activePage) return;
    const detected = await detectDocumentCorners(activePage.rawUrl);
    updateActivePage({ corners: detected }, true);
    onNotify('success', 'Document edges auto-detected');
  };

  const handleFullFrame = () => {
    if (!activePage) return;
    updateActivePage({ corners: DEFAULT_CORNERS }, true);
  };

  const handleSelectFullImage = () => {
    if (!activePage) return;
    updateActivePage(
      {
        corners: FULL_IMAGE_CORNERS.map((p) => ({ ...p })) as DocumentCorners,
      },
      true
    );
    onNotify('success', 'Full image selected');
  };

  const isFullImageSelected = Boolean(
    activePage &&
      activePage.corners.every(
        (pt, idx) =>
          Math.abs(pt.x - FULL_IMAGE_CORNERS[idx].x) < 0.005 &&
          Math.abs(pt.y - FULL_IMAGE_CORNERS[idx].y) < 0.005
      )
  );

  // Drag corner pointer handling (edge-safe 0..1 + always reads latest corners on release)
  const handleCornerPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (draggingCorner === null || !cropBoxRef.current || !activePage) return;
    const rect = cropBoxRef.current.getBoundingClientRect();
    const x = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
    const y = Math.min(1, Math.max(0, (e.clientY - rect.top) / rect.height));
    const nextCorners = [...activePage.corners] as DocumentCorners;
    nextCorners[draggingCorner] = { x, y };
    setPages((prev) =>
      prev.map((p) => (p.id === activePage.id ? { ...p, corners: nextCorners } : p))
    );
  };

  const handleCornerPointerUp = () => {
    if (draggingCorner !== null && activePage) {
      const latest = pagesRef.current.find((p) => p.id === activePage.id) ?? activePage;
      setDraggingCorner(null);
      rerenderPage(latest);
    }
  };

  const handleClearAll = () => {
    pagesRef.current.forEach((p) => {
      URL.revokeObjectURL(p.rawUrl);
      if (p.previewUrl) URL.revokeObjectURL(p.previewUrl);
    });
    setPages([]);
    setActiveId(null);
    setEditMode('crop');
    setPreviewPdf(null);
  };

  const handleReplaceFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    const targetId = replaceTargetIdRef.current;
    e.target.value = '';
    if (!file || !targetId) return;

    const outcome = await validateAndLoadImages([file]);
    if (outcome.errors.length > 0 || outcome.valid.length === 0) {
      onNotify('error', 'Could not replace page', outcome.errors[0] || 'Invalid file.');
      return;
    }
    const img = outcome.valid[0];
    const detected = await detectDocumentCorners(img.previewUrl);
    const rendered = await renderScannedPage(
      img.previewUrl,
      detected,
      0,
      'document',
      DEFAULT_SCAN_ADJUSTMENTS
    );
    setPages((prev) =>
      prev.map((p) => {
        if (p.id !== targetId) return p;
        URL.revokeObjectURL(p.rawUrl);
        if (p.previewUrl) URL.revokeObjectURL(p.previewUrl);
        return {
          ...p,
          name: img.name,
          rawUrl: img.previewUrl,
          corners: detected,
          rotation: 0,
          previewUrl: rendered.url,
          renderedBlob: rendered.blob,
          renderedWidth: rendered.width,
          renderedHeight: rendered.height,
        };
      })
    );
    onNotify('success', 'Page replaced');
  };

  const handleDeletePage = (id: string) => {
    setPages((prev) => {
      const target = prev.find((p) => p.id === id);
      if (target) {
        URL.revokeObjectURL(target.rawUrl);
        if (target.previewUrl) URL.revokeObjectURL(target.previewUrl);
      }
      const next = prev.filter((p) => p.id !== id);
      if (activeId === id) setActiveId(next[0]?.id ?? null);
      return next;
    });
  };

  const movePage = (from: number, to: number) => {
    if (from === to) return;
    setPages((prev) => {
      const copy = [...prev];
      const [item] = copy.splice(from, 1);
      copy.splice(to, 0, item);
      return copy;
    });
  };

  const handleExportPdf = async () => {
    if (pages.length === 0) return;
    setIsExporting(true);
    try {
      const ready = pages.filter((p) => p.renderedBlob);
      const result = await exportScannedPagesToPdf(
        ready.map((p) => ({
          blob: p.renderedBlob!,
          width: p.renderedWidth,
          height: p.renderedHeight,
        })),
        {
          pageSize: pdfPageSize,
          orientation: pdfOrientation,
          marginMm: pdfMarginMm,
        }
      );
      const filename = `pixweave-scan-${result.pageCount}pages.pdf`;
      setPreviewPdf({ blob: result.blob, filename, pageCount: result.pageCount });
      onNotify(
        'success',
        `Scanned PDF ready (${result.pageCount} pages)`,
        `${formatBytes(result.blob.size)} — review pages before downloading.`
      );
    } catch (err) {
      onNotify('error', 'PDF export failed', err instanceof Error ? err.message : undefined);
    } finally {
      setIsExporting(false);
    }
  };

  const handleExportZip = async (fmt: 'jpg' | 'png') => {
    if (pages.length === 0) return;
    setIsExporting(true);
    try {
      const zip = new JSZip();
      for (let i = 0; i < pages.length; i++) {
        const p = pages[i];
        if (!p.renderedBlob) continue;
        let outBlob = p.renderedBlob;
        if (fmt === 'png' && p.previewUrl) {
          const canvas = document.createElement('canvas');
          const img = new Image();
          img.src = p.previewUrl;
          await new Promise((r) => (img.onload = r));
          canvas.width = img.naturalWidth;
          canvas.height = img.naturalHeight;
          canvas.getContext('2d')!.drawImage(img, 0, 0);
          outBlob = await new Promise<Blob>((resolve) =>
            canvas.toBlob((b) => resolve(b!), 'image/png')
          );
          canvas.width = 0;
          canvas.height = 0;
        }
        zip.file(`scanned-page-${i + 1}.${fmt}`, outBlob);
      }
      const zipBlob = await zip.generateAsync({ type: 'blob' });
      triggerBlobDownload(zipBlob, `pixweave-scans-${pages.length}pages-${fmt}.zip`);
      onNotify('success', `ZIP downloaded (${pages.length} ${fmt.toUpperCase()} images)`);
    } catch (err) {
      onNotify('error', 'ZIP export failed', err instanceof Error ? err.message : undefined);
    } finally {
      setIsExporting(false);
    }
  };

  const polygonPoints = activePage
    ? activePage.corners.map((p: QuadPoint) => `${p.x * 100},${p.y * 100}`).join(' ')
    : '';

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
            Document Scanner
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Scan with your camera or upload photos, straighten edges, apply filters, and export one
            multi-page PDF.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => startCamera(facingMode)}
            className="inline-flex items-center gap-1.5 rounded-xl bg-rose-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-rose-700"
          >
            <Camera className="h-4 w-4" />
            Use Camera
          </button>
          {pages.length > 0 && (
            <button
              type="button"
              onClick={handleClearAll}
              disabled={isProcessing || isExporting}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm font-semibold text-slate-700 transition hover:border-rose-300 hover:bg-rose-50 hover:text-rose-700 disabled:opacity-50"
            >
              <Trash2 className="h-4 w-4" />
              Clear All
            </button>
          )}
        </div>
      </div>

      {cameraError && (
        <div className="mb-6 flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 p-4 text-xs text-rose-800">
          <AlertCircle className="mt-0.5 h-4.5 w-4.5 shrink-0 text-rose-600" />
          <p className="font-medium">{cameraError}</p>
        </div>
      )}

      {/* Camera Capture Modal */}
      {cameraOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/90 p-4">
          <div className="relative flex w-full max-w-2xl flex-col overflow-hidden rounded-2xl bg-slate-900 shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-800 px-4 py-3 text-white">
              <span className="text-sm font-bold">Camera Scanner</span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    const next = facingMode === 'environment' ? 'user' : 'environment';
                    setFacingMode(next);
                    startCamera(next);
                  }}
                  className="inline-flex items-center gap-1 rounded-lg bg-slate-800 px-2.5 py-1.5 text-xs font-semibold hover:bg-slate-700"
                >
                  <SwitchCamera className="h-4 w-4" />
                  Flip
                </button>
                <button
                  type="button"
                  onClick={stopCamera}
                  className="rounded-lg bg-slate-800 p-1.5 hover:bg-slate-700"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>
            <video
              ref={videoRef}
              playsInline
              muted
              className="max-h-[65vh] w-full bg-black object-contain"
            />
            <div className="flex justify-center bg-slate-900 p-4">
              <button
                type="button"
                onClick={handleCapturePhoto}
                className="inline-flex items-center gap-2 rounded-full bg-rose-600 px-8 py-3 text-sm font-bold text-white shadow-lg transition hover:bg-rose-700"
              >
                <Camera className="h-5 w-5" />
                Capture Page
              </button>
            </div>
          </div>
        </div>
      )}

      {pages.length === 0 ? (
        <div className="mx-auto max-w-3xl">
          <Dropzone
            accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp"
            onFilesSelected={handleFilesSelected}
            disabled={isProcessing}
            title={
              isProcessing
                ? 'Detecting document edges...'
                : 'Drop document photos here, or click to upload'
            }
            subtitle="Supports multi-page scanning, automatic 4-corner straightening, document filters & single PDF export"
          />
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Left: Interactive Crop / Preview + Multi-page strip */}
          <div className="space-y-4 lg:col-span-8">
            {activePage && (
              <div
                ref={canvasStageRef}
                className="scroll-mt-20 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-4 py-2.5 text-xs">
                  <div className="inline-flex rounded-lg bg-slate-100 p-0.5">
                    <button
                      type="button"
                      onClick={() => setEditMode('crop')}
                      className={`inline-flex items-center gap-1 rounded-md px-3 py-1 font-semibold transition ${
                        editMode === 'crop' ? 'bg-white text-indigo-700 shadow-2xs' : 'text-slate-600'
                      }`}
                    >
                      <Crop className="h-3.5 w-3.5" />
                      Crop Corners
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditMode('result')}
                      className={`inline-flex items-center gap-1 rounded-md px-3 py-1 font-semibold transition ${
                        editMode === 'result' ? 'bg-white text-indigo-700 shadow-2xs' : 'text-slate-600'
                      }`}
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      Scanned Preview
                    </button>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={handleAutoDetect}
                      className="rounded-lg border border-slate-200 px-2.5 py-1 text-[11px] font-semibold text-indigo-700 hover:bg-indigo-50"
                    >
                      Auto-Detect
                    </button>
                    <button
                      type="button"
                      onClick={handleFullFrame}
                      className="rounded-lg border border-slate-200 px-2.5 py-1 text-[11px] font-semibold text-slate-600 hover:bg-slate-50"
                    >
                      Reset
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        updateActivePage({
                          rotation: ((((activePage.rotation - 90) % 360) + 360) % 360) as ImageRotation,
                        })
                      }
                      className="rounded-lg border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-50"
                      title="Rotate left"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        updateActivePage({
                          rotation: ((activePage.rotation + 90) % 360) as ImageRotation,
                        })
                      }
                      className="rounded-lg border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-50"
                      title="Rotate right"
                    >
                      <RotateCw className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                <div className="flex min-h-[380px] items-center justify-center bg-slate-100 p-5 select-none">
                  {editMode === 'crop' ? (
                    <div
                      ref={cropBoxRef}
                      onPointerMove={handleCornerPointerMove}
                      onPointerUp={handleCornerPointerUp}
                      onPointerLeave={handleCornerPointerUp}
                      className="relative inline-block max-w-full touch-none overflow-hidden rounded-lg shadow-md"
                    >
                      <img
                        src={activePage.rawUrl}
                        alt={activePage.name}
                        draggable={false}
                        className="block max-h-[55vh] w-auto max-w-full"
                      />
                      <svg
                        viewBox="0 0 100 100"
                        preserveAspectRatio="none"
                        className="pointer-events-none absolute inset-0 h-full w-full"
                      >
                        <polygon
                          points={polygonPoints}
                          fill="rgba(79,70,229,0.18)"
                          stroke="#4f46e5"
                          strokeWidth="0.7"
                        />
                      </svg>
                      {activePage.corners.map((pt, idx) => (
                        <div
                          key={idx}
                          onPointerDown={(e) => {
                            e.currentTarget.setPointerCapture(e.pointerId);
                            setDraggingCorner(idx);
                          }}
                          className="absolute h-6 w-6 -translate-x-1/2 -translate-y-1/2 cursor-grab rounded-full border-2 border-white bg-indigo-600 shadow-md active:cursor-grabbing"
                          style={{ left: `${pt.x * 100}%`, top: `${pt.y * 100}%` }}
                          title={`Corner ${idx + 1}: drag to adjust`}
                        />
                      ))}
                    </div>
                  ) : (
                    <div className="relative flex items-center justify-center">
                      {isProcessing && (
                        <div className="absolute inset-0 z-10 flex items-center justify-center rounded-lg bg-white/70">
                          <Loader2 className="h-8 w-8 animate-spin text-indigo-600" />
                        </div>
                      )}
                      {activePage.previewUrl && (
                        <img
                          src={activePage.previewUrl}
                          alt={`Scanned ${activePage.name}`}
                          className="max-h-[55vh] w-auto rounded-lg bg-white shadow-lg ring-1 ring-slate-200"
                        />
                      )}
                    </div>
                  )}
                </div>

                {editMode === 'crop' && (
                  <div className="flex items-center justify-between border-t border-slate-100 bg-slate-50/80 px-4 py-2.5 text-xs text-slate-500">
                    <span>
                      Drag the 4 blue dots onto your document corners, then pick a filter and click{' '}
                      <strong className="text-slate-700">Apply &amp; View Scan</strong>.
                    </span>
                  </div>
                )}
              </div>
            )}

            {/* Multi-page session strip (drag to reorder) */}
            <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-bold text-slate-900">
                  Scanned Pages ({pages.length}) — drag to reorder
                </span>
                <label className="inline-flex cursor-pointer items-center gap-1 rounded-lg bg-indigo-50 px-3 py-1.5 text-xs font-semibold text-indigo-700 hover:bg-indigo-100">
                  <Plus className="h-3.5 w-3.5" />
                  Add Page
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
              <div className="flex gap-3 overflow-x-auto pb-1">
                {pages.map((p, idx) => (
                  <div
                    key={p.id}
                    draggable
                    onDragStart={() => setDragIdx(idx)}
                    onDragOver={(e) => {
                      e.preventDefault();
                      setDragOverIdx(idx);
                    }}
                    onDrop={(e) => {
                      e.preventDefault();
                      if (dragIdx !== null && dragIdx !== idx) movePage(dragIdx, idx);
                      setDragIdx(null);
                      setDragOverIdx(null);
                    }}
                    onDragEnd={() => {
                      setDragIdx(null);
                      setDragOverIdx(null);
                    }}
                    className={`group relative w-28 shrink-0 overflow-hidden rounded-xl border bg-slate-50 transition ${
                      dragOverIdx === idx && dragIdx !== idx
                        ? 'border-indigo-500 ring-2 ring-indigo-500/30'
                        : activePage?.id === p.id
                        ? 'border-indigo-500 ring-2 ring-indigo-500/20'
                        : 'border-slate-200'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => setActiveId(p.id)}
                      className="block w-full"
                    >
                      <img
                        src={p.previewUrl ?? p.rawUrl}
                        alt={`Page ${idx + 1}`}
                        className="h-28 w-full object-contain bg-slate-100 p-1"
                      />
                    </button>
                    <div className="flex items-center justify-between border-t border-slate-100 bg-white px-2 py-1 text-[10px] font-bold text-slate-700">
                      <span className="inline-flex items-center gap-0.5">
                        <GripVertical className="h-3 w-3 text-slate-400" />
                        P{idx + 1}
                      </span>
                      <div className="flex gap-1">
                        <button
                          type="button"
                          onClick={() => {
                            replaceTargetIdRef.current = p.id;
                            replaceInputRef.current?.click();
                          }}
                          title="Replace page"
                          className="text-slate-400 hover:text-indigo-600"
                        >
                          <RefreshCw className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeletePage(p.id)}
                          title="Delete page"
                          className="text-slate-400 hover:text-rose-600"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Right: Filters & Export */}
          <aside className="lg:col-span-4">
            <div className="sticky top-20 space-y-5 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
              {/* Filters */}
              {activePage && (
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="text-sm font-bold text-slate-900">1. Scan Filter</h2>
                  </div>

                  {/* Quick Crop Selection: Fit to Full Image */}
                  <button
                    type="button"
                    onClick={handleSelectFullImage}
                    className={`inline-flex w-full items-center justify-center gap-2 rounded-xl border px-3 py-2 text-xs font-semibold transition ${
                      isFullImageSelected
                        ? 'border-indigo-500 bg-indigo-50 text-indigo-700 ring-1 ring-indigo-500'
                        : 'border-slate-200 bg-white text-slate-700 hover:border-indigo-300 hover:bg-indigo-50/40'
                    }`}
                  >
                    <Maximize2 className="h-3.5 w-3.5" />
                    Fit to Full Image
                  </button>

                  <div className="grid grid-cols-2 gap-2">
                    {SCAN_FILTER_OPTIONS.map((f) => (
                      <button
                        key={f.id}
                        type="button"
                        onClick={() => updateActivePage({ filter: f.id }, true)}
                        className={`rounded-xl border px-2.5 py-2 text-xs font-semibold transition ${
                          activePage.filter === f.id
                            ? 'border-indigo-500 bg-indigo-50 text-indigo-700 ring-1 ring-indigo-500'
                            : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300'
                        }`}
                      >
                        {f.label}
                      </button>
                    ))}
                  </div>

                  <div className="space-y-2.5 pt-2">
                    <div>
                      <div className="mb-1 flex justify-between text-[11px] text-slate-600">
                        <span>Brightness</span>
                        <span className="font-semibold">{activePage.adjustments.brightness}</span>
                      </div>
                      <input
                        type="range"
                        min={-50}
                        max={50}
                        value={activePage.adjustments.brightness}
                        onChange={(e) =>
                          updateActivePage(
                            {
                              adjustments: {
                                ...activePage.adjustments,
                                brightness: Number(e.target.value),
                              },
                            },
                            false
                          )
                        }
                        onMouseUp={() => rerenderPage(activePage)}
                        onTouchEnd={() => rerenderPage(activePage)}
                        className="w-full cursor-pointer"
                      />
                    </div>
                    <div>
                      <div className="mb-1 flex justify-between text-[11px] text-slate-600">
                        <span>Contrast</span>
                        <span className="font-semibold">{activePage.adjustments.contrast}</span>
                      </div>
                      <input
                        type="range"
                        min={-50}
                        max={100}
                        value={activePage.adjustments.contrast}
                        onChange={(e) =>
                          updateActivePage(
                            {
                              adjustments: {
                                ...activePage.adjustments,
                                contrast: Number(e.target.value),
                              },
                            },
                            false
                          )
                        }
                        onMouseUp={() => rerenderPage(activePage)}
                        onTouchEnd={() => rerenderPage(activePage)}
                        className="w-full cursor-pointer"
                      />
                    </div>
                    <div>
                      <div className="mb-1 flex justify-between text-[11px] text-slate-600">
                        <span>Sharpness</span>
                        <span className="font-semibold">{activePage.adjustments.sharpness}%</span>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={100}
                        value={activePage.adjustments.sharpness}
                        onChange={(e) =>
                          updateActivePage(
                            {
                              adjustments: {
                                ...activePage.adjustments,
                                sharpness: Number(e.target.value),
                              },
                            },
                            false
                          )
                        }
                        onMouseUp={() => rerenderPage(activePage)}
                        onTouchEnd={() => rerenderPage(activePage)}
                        className="w-full cursor-pointer"
                      />
                    </div>
                  </div>

                  {/* Single clean Apply button right beside the controls it applies */}
                  <div className="space-y-1.5 pt-1">
                    <button
                      type="button"
                      onClick={handleApplyAndViewScan}
                      disabled={isProcessing || isApplyingAll}
                      className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-slate-900 px-4 py-2.5 text-xs font-semibold text-white shadow-sm transition hover:bg-indigo-600 disabled:opacity-60"
                    >
                      {isApplyingAll ? (
                        <>
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          Applying ({pages.length})...
                        </>
                      ) : (
                        <>
                          <Sparkles className="h-3.5 w-3.5" />
                          {pages.length > 1
                            ? `Apply & View Scan (${pages.length} Pages)`
                            : 'Apply & View Scan'}
                        </>
                      )}
                    </button>
                    {pages.length > 1 && (
                      <p className="text-center text-[10px] leading-snug text-slate-500">
                        Applies filter{isFullImageSelected ? ' + Full Image' : ''} to all pages — edit
                        any page individually after.
                      </p>
                    )}
                  </div>
                </div>
              )}

              {/* PDF Export Settings */}
              <div className="space-y-3 border-t border-slate-100 pt-4">
                <h2 className="text-sm font-bold text-slate-900">2. Export Options</h2>
                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-slate-600">
                      PDF Size
                    </label>
                    <select
                      value={pdfPageSize}
                      onChange={(e) => setPdfPageSize(e.target.value as typeof pdfPageSize)}
                      className="w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs outline-none focus:border-indigo-500"
                    >
                      <option value="fit">Fit to Image (No Gap)</option>
                      <option value="A4">A4</option>
                      <option value="A3">A3</option>
                      <option value="Letter">Letter</option>
                      <option value="Legal">Legal</option>
                    </select>
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-slate-600">
                      Orientation
                    </label>
                    <select
                      value={pdfOrientation}
                      onChange={(e) => setPdfOrientation(e.target.value as typeof pdfOrientation)}
                      className="w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs outline-none focus:border-indigo-500"
                    >
                      <option value="auto">Auto (Match Image)</option>
                      <option value="portrait">Portrait</option>
                      <option value="landscape">Landscape</option>
                    </select>
                  </div>
                </div>

                <div>
                  <div className="mb-1 flex justify-between text-[11px] text-slate-600">
                    <span>PDF Margin</span>
                    <span className="font-semibold">{pdfMarginMm} mm</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={25}
                    value={pdfMarginMm}
                    onChange={(e) => setPdfMarginMm(Number(e.target.value))}
                    className="w-full cursor-pointer"
                  />
                </div>

                <button
                  type="button"
                  onClick={handleExportPdf}
                  disabled={isExporting || isProcessing}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-3 text-sm font-semibold text-white shadow-md transition hover:bg-indigo-700 disabled:opacity-60"
                >
                  <Eye className="h-4 w-4" />
                  Preview &amp; Download PDF ({pages.length} {pages.length === 1 ? 'Page' : 'Pages'})
                </button>

                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => handleExportZip('jpg')}
                    disabled={isExporting}
                    className="inline-flex items-center justify-center gap-1 rounded-xl border border-slate-300 bg-white py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    <Archive className="h-3.5 w-3.5" />
                    JPG ZIP
                  </button>
                  <button
                    type="button"
                    onClick={() => handleExportZip('png')}
                    disabled={isExporting}
                    className="inline-flex items-center justify-center gap-1 rounded-xl border border-slate-300 bg-white py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    <Archive className="h-3.5 w-3.5" />
                    PNG ZIP
                  </button>
                </div>
              </div>
            </div>
          </aside>
        </div>
      )}

      {previewPdf && (
        <PdfPreviewModal
          blob={previewPdf.blob}
          filename={previewPdf.filename}
          title="Scanned PDF Preview"
          onClose={() => setPreviewPdf(null)}
          onDownload={() => {
            triggerBlobDownload(previewPdf.blob, previewPdf.filename);
            onNotify(
              'success',
              `Scanned PDF downloaded (${previewPdf.pageCount} pages)`,
              formatBytes(previewPdf.blob.size)
            );
          }}
        />
      )}
    </div>
  );
}
