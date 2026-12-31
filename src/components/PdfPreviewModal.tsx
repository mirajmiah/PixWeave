import { useEffect, useRef, useState } from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
import {
  ChevronLeft,
  ChevronRight,
  Download,
  FileText,
  Layers,
  Loader2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { formatBytes } from '../utils/format';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

interface PdfPreviewModalProps {
  blob: Blob;
  filename: string;
  title?: string;
  onClose: () => void;
  onDownload: () => void;
}

interface PdfPageCanvasProps {
  pdfDoc: pdfjsLib.PDFDocumentProxy;
  pageNumber: number;
  zoom: number;
  totalPages: number;
  eager?: boolean;
}

function PdfPageCanvas({ pdfDoc, pageNumber, zoom, totalPages, eager = false }: PdfPageCanvasProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [visible, setVisible] = useState(eager);
  const [dims, setDims] = useState<{ w: number; h: number } | null>(null);
  const [rendering, setRendering] = useState(false);

  useEffect(() => {
    if (visible) return;
    const el = containerRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') {
      setVisible(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setVisible(true);
          observer.disconnect();
        }
      },
      { rootMargin: '400px 0px' }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [visible]);

  useEffect(() => {
    if (!visible) return;
    let cancelled = false;
    let renderTask: pdfjsLib.RenderTask | null = null;

    const renderPage = async () => {
      setRendering(true);
      try {
        const page = await pdfDoc.getPage(pageNumber);
        if (cancelled) return;
        const baseVp = page.getViewport({ scale: 1 });
        // Fit comfortably inside modal width (~820px max base width) scaled by zoom & DPR
        const fitWidth = Math.min(820, Math.max(280, window.innerWidth - 56));
        const cssScale = (fitWidth / baseVp.width) * zoom;
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const vp = page.getViewport({ scale: cssScale * dpr });

        const canvas = canvasRef.current;
        if (!canvas || cancelled) return;
        canvas.width = Math.max(1, Math.round(vp.width));
        canvas.height = Math.max(1, Math.round(vp.height));
        const cssW = Math.round(vp.width / dpr);
        const cssH = Math.round(vp.height / dpr);
        canvas.style.width = `${cssW}px`;
        canvas.style.height = `${cssH}px`;
        setDims({ w: cssW, h: cssH });

        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);

        renderTask = page.render({ canvas, canvasContext: ctx, viewport: vp });
        await renderTask.promise;
      } catch {
        // ignore cancelled render errors during rapid zoom/page switching
      } finally {
        if (!cancelled) setRendering(false);
      }
    };

    renderPage();

    return () => {
      cancelled = true;
      if (renderTask && typeof renderTask.cancel === 'function') {
        try {
          renderTask.cancel();
        } catch {
          // ignore
        }
      }
    };
  }, [pdfDoc, pageNumber, zoom, visible]);

  useEffect(() => {
    return () => {
      const c = canvasRef.current;
      if (c) {
        c.width = 0;
        c.height = 0;
      }
    };
  }, []);

  return (
    <div ref={containerRef} className="flex flex-col items-center">
      <div
        className="relative overflow-hidden rounded-lg border border-slate-300 bg-white shadow-md"
        style={
          !dims
            ? {
                width: Math.min(820, Math.max(260, window.innerWidth - 56)) * Math.min(zoom, 1),
                height: 420,
              }
            : undefined
        }
      >
        <canvas ref={canvasRef} className="block max-w-full" />
        {(rendering || !visible) && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-white/75">
            <Loader2 className="h-5 w-5 animate-spin text-violet-600" />
          </div>
        )}
      </div>
      <span className="mt-1.5 text-[11px] font-semibold text-slate-400">
        Page {pageNumber} of {totalPages}
      </span>
    </div>
  );
}

/**
 * Reusable mobile- and desktop-safe PDF viewer powered by PDF.js canvas rendering.
 * Lets users visually inspect the actual generated PDF before downloading.
 */
export function PdfPreviewModal({
  blob,
  filename,
  title = 'Preview Converted PDF',
  onClose,
  onDownload,
}: PdfPreviewModalProps) {
  const [pdfDoc, setPdfDoc] = useState<pdfjsLib.PDFDocumentProxy | null>(null);
  const [numPages, setNumPages] = useState(0);
  const [pageSizeLabel, setPageSizeLabel] = useState('');
  const [viewMode, setViewMode] = useState<'all' | 'single'>('all');
  const [currentPage, setCurrentPage] = useState(1);
  const [zoom, setZoom] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = '';
    };
  }, [onClose]);

  useEffect(() => {
    let cancelled = false;
    let loadingTask: pdfjsLib.PDFDocumentLoadingTask | null = null;

    const load = async () => {
      setLoading(true);
      setError(null);
      try {
        const ab = await blob.arrayBuffer();
        if (cancelled) return;
        loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(ab) });
        const doc = await loadingTask.promise;
        if (cancelled) {
          await loadingTask.destroy();
          return;
        }
        setPdfDoc(doc);
        setNumPages(doc.numPages);
        setCurrentPage(1);

        try {
          const first = await doc.getPage(1);
          const vp = first.getViewport({ scale: 1 });
          const mmW = Math.round((vp.width * 25.4) / 72);
          const mmH = Math.round((vp.height * 25.4) / 72);
          if (!cancelled) setPageSizeLabel(`${mmW} × ${mmH} mm`);
        } catch {
          // ignore
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Unable to preview PDF.');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    load();

    return () => {
      cancelled = true;
      setPdfDoc(null);
      if (loadingTask && typeof loadingTask.destroy === 'function') {
        loadingTask.destroy().catch(() => {});
      }
    };
  }, [blob]);

  const pageNumbers = Array.from({ length: numPages }, (_, i) => i + 1);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-2 backdrop-blur-xs sm:p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <div
        className="flex h-[94vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl bg-slate-900 shadow-2xl ring-1 ring-white/10"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 bg-slate-900 px-3 py-2.5 sm:px-5 sm:py-3">
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-violet-500/20 text-violet-300">
              <FileText className="h-4.5 w-4.5" />
            </div>
            <div className="min-w-0">
              <p className="truncate text-sm font-bold text-white" title={filename}>
                {filename}
              </p>
              <p className="text-[11px] text-slate-400">
                {numPages > 0 ? `${numPages} ${numPages === 1 ? 'page' : 'pages'}` : 'Loading...'}
                {' • '}
                {formatBytes(blob.size)}
                {pageSizeLabel ? ` • ${pageSizeLabel}` : ''}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2">
            {/* View toggle for multi-page PDFs */}
            {numPages > 1 && (
              <div className="hidden items-center rounded-lg bg-white/10 p-0.5 text-[11px] font-semibold text-slate-200 sm:inline-flex">
                <button
                  type="button"
                  onClick={() => setViewMode('all')}
                  className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 transition ${
                    viewMode === 'all' ? 'bg-violet-600 text-white' : 'hover:text-white'
                  }`}
                >
                  <Layers className="h-3 w-3" />
                  All Pages
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode('single')}
                  className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 transition ${
                    viewMode === 'single' ? 'bg-violet-600 text-white' : 'hover:text-white'
                  }`}
                >
                  Single
                </button>
              </div>
            )}

            {/* Zoom controls */}
            <div className="hidden items-center gap-0.5 rounded-lg bg-white/10 px-1 py-0.5 text-slate-200 md:inline-flex">
              <button
                type="button"
                onClick={() => setZoom((z) => Math.max(0.5, Number((z - 0.15).toFixed(2))))}
                className="rounded p-1 hover:bg-white/10"
                title="Zoom out"
                aria-label="Zoom out"
              >
                <ZoomOut className="h-3.5 w-3.5" />
              </button>
              <span className="min-w-[42px] text-center font-mono text-[11px] font-semibold">
                {Math.round(zoom * 100)}%
              </span>
              <button
                type="button"
                onClick={() => setZoom((z) => Math.min(2, Number((z + 0.15).toFixed(2))))}
                className="rounded p-1 hover:bg-white/10"
                title="Zoom in"
                aria-label="Zoom in"
              >
                <ZoomIn className="h-3.5 w-3.5" />
              </button>
            </div>

            <button
              type="button"
              onClick={onDownload}
              className="hidden items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-emerald-500 sm:inline-flex"
            >
              <Download className="h-3.5 w-3.5" />
              Download PDF
            </button>

            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-1.5 text-slate-400 transition hover:bg-white/10 hover:text-white"
              aria-label="Close preview"
              title="Close (Esc)"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Single-page stepper */}
        {viewMode === 'single' && numPages > 1 && (
          <div className="flex items-center justify-center gap-3 border-b border-white/10 bg-slate-800/80 py-1.5 text-xs text-slate-200">
            <button
              type="button"
              onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
              disabled={currentPage <= 1}
              className="rounded-md p-1 hover:bg-white/10 disabled:opacity-35"
              aria-label="Previous page"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <span className="font-semibold">
              Page {currentPage} / {numPages}
            </span>
            <button
              type="button"
              onClick={() => setCurrentPage((p) => Math.min(numPages, p + 1))}
              disabled={currentPage >= numPages}
              className="rounded-md p-1 hover:bg-white/10 disabled:opacity-35"
              aria-label="Next page"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>
        )}

        {/* Scrollable Canvas Stage */}
        <div className="flex-1 overflow-auto bg-slate-800/70 p-4 sm:p-6">
          {loading ? (
            <div className="flex h-full min-h-[260px] flex-col items-center justify-center gap-2 text-slate-300">
              <Loader2 className="h-7 w-7 animate-spin text-violet-400" />
              <p className="text-xs font-medium">Rendering PDF preview...</p>
            </div>
          ) : error ? (
            <div className="flex h-full min-h-[260px] flex-col items-center justify-center gap-2 text-rose-300">
              <p className="text-sm font-semibold">Could not render preview</p>
              <p className="text-xs text-slate-400">{error}</p>
            </div>
          ) : pdfDoc ? (
            <div className="flex flex-col items-center gap-5 pb-4">
              {viewMode === 'single' ? (
                <PdfPageCanvas
                  key={`single-${currentPage}`}
                  pdfDoc={pdfDoc}
                  pageNumber={currentPage}
                  zoom={zoom}
                  totalPages={numPages}
                  eager
                />
              ) : (
                pageNumbers.map((pn) => (
                  <PdfPageCanvas
                    key={`all-${pn}`}
                    pdfDoc={pdfDoc}
                    pageNumber={pn}
                    zoom={zoom}
                    totalPages={numPages}
                    eager={pn <= 3}
                  />
                ))
              )}
            </div>
          ) : null}
        </div>

        {/* Sticky Mobile Bottom Download Bar */}
        <div className="flex items-center justify-between gap-2 border-t border-white/10 bg-slate-900 px-3 py-2.5 sm:hidden">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl border border-white/20 px-4 py-2.5 text-xs font-semibold text-slate-200"
          >
            Back to Edit
          </button>
          <button
            type="button"
            onClick={onDownload}
            className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2.5 text-xs font-semibold text-white shadow-sm"
          >
            <Download className="h-4 w-4" />
            Download PDF ({formatBytes(blob.size)})
          </button>
        </div>
      </div>
    </div>
  );
}
