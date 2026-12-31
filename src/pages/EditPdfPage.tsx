import { useCallback, useEffect, useRef, useState } from 'react';
import { PDFDocument, StandardFonts, degrees, rgb } from 'pdf-lib';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
import {
  MousePointer2,
  Type,
  Image as ImageIcon,
  Square,
  Circle,
  Minus,
  MoveRight,
  PenTool,
  Highlighter,
  Stamp,
  StickyNote,
  PenLine,
  Undo2,
  Redo2,
  RotateCw,
  RotateCcw,
  Trash2,
  Copy,
  Download,
  ZoomIn,
  ZoomOut,
  ArrowUp,
  ArrowDown,
  Loader2,
  AlertCircle,
  X,
} from 'lucide-react';
import { createId, formatBytes, sanitizeFilename, stripExtension, triggerBlobDownload } from '../utils/format';
import { Dropzone } from '../components/Dropzone';
import { PdfPreviewModal } from '../components/PdfPreviewModal';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

interface EditPdfPageProps {
  onNotify: (type: 'success' | 'error' | 'info' | 'warning', title: string, description?: string) => void;
}

type ToolType =
  | 'select'
  | 'text'
  | 'rect'
  | 'circle'
  | 'line'
  | 'arrow'
  | 'draw'
  | 'highlight'
  | 'note';

interface EditorElement {
  id: string;
  pageId: string;
  type: 'text' | 'image' | 'rect' | 'circle' | 'line' | 'arrow' | 'draw' | 'highlight' | 'stamp' | 'note';
  /** Normalized coordinates 0..1 relative to rendered page */
  x: number;
  y: number;
  w: number;
  h: number;
  text?: string;
  color: string;
  fontSize?: number;
  bold?: boolean;
  italic?: boolean;
  fontFamily?: 'Helvetica' | 'TimesRoman' | 'Courier';
  strokeWidth?: number;
  opacity?: number;
  imageUrl?: string;
  imageType?: string;
  points?: { x: number; y: number }[];
}

interface EditorPage {
  id: string;
  srcPageIndex: number; // 0-indexed in original PDF
  widthPt: number;
  heightPt: number;
  rotation: number; // additional deg
  thumbUrl: string;
}

function hexToRgb(hex: string) {
  const clean = hex.replace('#', '');
  const r = parseInt(clean.slice(0, 2), 16) / 255 || 0;
  const g = parseInt(clean.slice(2, 4), 16) / 255 || 0;
  const b = parseInt(clean.slice(4, 6), 16) / 255 || 0;
  return rgb(r, g, b);
}

const STAMPS = ['APPROVED', 'REJECTED', 'DRAFT', 'CONFIDENTIAL'];

export function EditPdfPage({ onNotify }: EditPdfPageProps) {
  const [pdfName, setPdfName] = useState('');
  const [pdfBytes, setPdfBytes] = useState<Uint8Array | null>(null);
  const [pages, setPages] = useState<EditorPage[]>([]);
  const [activePageIdx, setActivePageIdx] = useState(0);
  const [elements, setElements] = useState<EditorElement[]>([]);
  const [history, setHistory] = useState<EditorElement[][]>([]);
  const [future, setFuture] = useState<EditorElement[][]>([]);
  const [selectedElId, setSelectedElId] = useState<string | null>(null);

  const [tool, setTool] = useState<ToolType>('select');
  const [activeColor, setActiveColor] = useState('#1d4ed8');
  const [strokeWidth, setStrokeWidth] = useState(3);
  const [opacity, setOpacity] = useState(1);
  const [fontSize, setFontSize] = useState(16);
  const [fontFamily, setFontFamily] = useState<'Helvetica' | 'TimesRoman' | 'Courier'>('Helvetica');
  const [bold, setBold] = useState(false);
  const [italic, setItalic] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [outputName, setOutputName] = useState('edited-document');

  const [showStampMenu, setShowStampMenu] = useState(false);
  const [showSigModal, setShowSigModal] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [previewPdf, setPreviewPdf] = useState<{ blob: Blob; filename: string } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const pageCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const overlayRef = useRef<HTMLDivElement | null>(null);
  const imgInputRef = useRef<HTMLInputElement | null>(null);
  const sigCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const sigDrawingRef = useRef(false);
  const drawingElRef = useRef<string | null>(null);
  const draggingElRef = useRef<{ id: string; startX: number; startY: number; origX: number; origY: number } | null>(null);
  const pagesCleanupRef = useRef<EditorPage[]>([]);
  const elementsCleanupRef = useRef<EditorElement[]>([]);
  pagesCleanupRef.current = pages;
  elementsCleanupRef.current = elements;

  useEffect(() => {
    return () => {
      pagesCleanupRef.current.forEach((p) => p.thumbUrl && URL.revokeObjectURL(p.thumbUrl));
      elementsCleanupRef.current.forEach((el) => {
        if (el.imageUrl && el.imageUrl.startsWith('blob:')) {
          URL.revokeObjectURL(el.imageUrl);
        }
      });
    };
  }, []);

  const pushHistory = useCallback((current: EditorElement[]) => {
    setHistory((h) => [...h.slice(-29), current]);
    setFuture([]);
  }, []);

  const handleUndo = () => {
    if (history.length === 0) return;
    const prev = history[history.length - 1];
    setHistory((h) => h.slice(0, -1));
    setFuture((f) => [elements, ...f]);
    setElements(prev);
  };

  const handleRedo = () => {
    if (future.length === 0) return;
    const next = future[0];
    setFuture((f) => f.slice(1));
    setHistory((h) => [...h, elements]);
    setElements(next);
  };

  const handleUploadPdf = useCallback(
    async (files: File[]) => {
      const f = files[0];
      if (!f) return;
      setIsLoading(true);
      setError(null);
      try {
        const bytes = new Uint8Array(await f.arrayBuffer());
        const libDoc = await PDFDocument.load(bytes);
        const count = libDoc.getPageCount();
        const loadingTask = pdfjsLib.getDocument({ data: bytes.slice() });
        const jsDoc = await loadingTask.promise;
        const loadedPages: EditorPage[] = [];

        for (let i = 0; i < count; i++) {
          const libPage = libDoc.getPage(i);
          const { width, height } = libPage.getSize();
          const jsPage = await jsDoc.getPage(i + 1);
          const vp1 = jsPage.getViewport({ scale: 1 });
          const vp = jsPage.getViewport({ scale: Math.min(0.8, 120 / Math.max(vp1.width, vp1.height, 1)) });
          const c = document.createElement('canvas');
          c.width = Math.max(1, Math.round(vp.width));
          c.height = Math.max(1, Math.round(vp.height));
          const ctx = c.getContext('2d')!;
          ctx.fillStyle = '#fff';
          ctx.fillRect(0, 0, c.width, c.height);
          await jsPage.render({ canvas: c, canvasContext: ctx, viewport: vp }).promise;
          const b = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/jpeg', 0.75));
          c.width = 0;
          c.height = 0;
          loadedPages.push({
            id: createId(),
            srcPageIndex: i,
            widthPt: width,
            heightPt: height,
            rotation: 0,
            thumbUrl: b ? URL.createObjectURL(b) : '',
          });
        }
        if (typeof loadingTask.destroy === 'function') await loadingTask.destroy();

        setPdfName(f.name);
        setOutputName(`${stripExtension(f.name)}-edited`);
        setPdfBytes(bytes);
        setPages(loadedPages);
        setActivePageIdx(0);
        setElements([]);
        setHistory([]);
        setFuture([]);
        onNotify('success', 'PDF loaded for editing', `${f.name} (${count} pages)`);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unable to open PDF.';
        setError(msg);
        onNotify('error', 'Load failed', msg);
      } finally {
        setIsLoading(false);
      }
    },
    [onNotify]
  );

  const activePage = pages[activePageIdx] ?? null;

  // Render active page to main canvas at high resolution
  useEffect(() => {
    if (!pdfBytes || !activePage || !pageCanvasRef.current) return;
    let cancelled = false;
    (async () => {
      const task = pdfjsLib.getDocument({ data: pdfBytes.slice() });
      const jsDoc = await task.promise;
      if (cancelled) {
        if (typeof task.destroy === 'function') await task.destroy();
        return;
      }
      const p = await jsDoc.getPage(activePage.srcPageIndex + 1);
      const vp = p.getViewport({ scale: 1.5 * zoom, rotation: activePage.rotation });
      const canvas = pageCanvasRef.current;
      if (!canvas) return;
      canvas.width = Math.max(1, Math.round(vp.width));
      canvas.height = Math.max(1, Math.round(vp.height));
      const ctx = canvas.getContext('2d')!;
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await p.render({ canvas, canvasContext: ctx, viewport: vp }).promise;
      if (typeof task.destroy === 'function') await task.destroy();
    })();
    return () => {
      cancelled = true;
    };
  }, [pdfBytes, activePage, zoom]);

  const handleOverlayPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!activePage || !overlayRef.current) return;
    const rect = overlayRef.current.getBoundingClientRect();
    const x = Math.min(0.98, Math.max(0.01, (e.clientX - rect.left) / rect.width));
    const y = Math.min(0.98, Math.max(0.01, (e.clientY - rect.top) / rect.height));

    if (tool === 'select') {
      setSelectedElId(null);
      return;
    }

    pushHistory(elements);
    const id = createId();

    if (tool === 'text') {
      const newEl: EditorElement = {
        id,
        pageId: activePage.id,
        type: 'text',
        x,
        y,
        w: 0.28,
        h: 0.06,
        text: 'New Text',
        color: activeColor,
        fontSize,
        fontFamily,
        bold,
        italic,
        opacity,
      };
      setElements((prev) => [...prev, newEl]);
      setSelectedElId(id);
      setTool('select');
    } else if (tool === 'note') {
      const newEl: EditorElement = {
        id,
        pageId: activePage.id,
        type: 'note',
        x,
        y,
        w: 0.22,
        h: 0.1,
        text: 'Note...',
        color: '#fef08a',
        opacity: 0.95,
      };
      setElements((prev) => [...prev, newEl]);
      setSelectedElId(id);
      setTool('select');
    } else if (tool === 'draw') {
      const newEl: EditorElement = {
        id,
        pageId: activePage.id,
        type: 'draw',
        x,
        y,
        w: 0,
        h: 0,
        color: activeColor,
        strokeWidth,
        opacity,
        points: [{ x, y }],
      };
      setElements((prev) => [...prev, newEl]);
      drawingElRef.current = id;
    } else {
      const newEl: EditorElement = {
        id,
        pageId: activePage.id,
        type: tool,
        x,
        y,
        w: 0.16,
        h: tool === 'highlight' ? 0.035 : tool === 'line' || tool === 'arrow' ? 0.01 : 0.08,
        color: tool === 'highlight' ? '#facc15' : activeColor,
        strokeWidth,
        opacity: tool === 'highlight' ? 0.4 : opacity,
      };
      setElements((prev) => [...prev, newEl]);
      setSelectedElId(id);
      setTool('select');
    }
  };

  const handleOverlayPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!overlayRef.current) return;
    const rect = overlayRef.current.getBoundingClientRect();
    const x = Math.min(0.99, Math.max(0.01, (e.clientX - rect.left) / rect.width));
    const y = Math.min(0.99, Math.max(0.01, (e.clientY - rect.top) / rect.height));

    if (drawingElRef.current) {
      const id = drawingElRef.current;
      setElements((prev) =>
        prev.map((el) =>
          el.id === id ? { ...el, points: [...(el.points || []), { x, y }] } : el
        )
      );
      return;
    }

    if (draggingElRef.current) {
      const d = draggingElRef.current;
      const dx = x - d.startX;
      const dy = y - d.startY;
      setElements((prev) =>
        prev.map((el) =>
          el.id === d.id
            ? {
                ...el,
                x: Math.min(0.96, Math.max(0, d.origX + dx)),
                y: Math.min(0.96, Math.max(0, d.origY + dy)),
              }
            : el
        )
      );
    }
  };

  const handleOverlayPointerUp = () => {
    drawingElRef.current = null;
    draggingElRef.current = null;
  };

  const handleInsertImage = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !activePage) return;
    const url = URL.createObjectURL(file);
    pushHistory(elements);
    const id = createId();
    setElements((prev) => [
      ...prev,
      {
        id,
        pageId: activePage.id,
        type: 'image',
        x: 0.25,
        y: 0.25,
        w: 0.3,
        h: 0.22,
        color: '#000',
        imageUrl: url,
        imageType: file.type,
        opacity: 1,
      },
    ]);
    setSelectedElId(id);
    setTool('select');
  };

  const handleAddStamp = (label: string) => {
    if (!activePage) return;
    pushHistory(elements);
    const id = createId();
    const color = label === 'APPROVED' ? '#16a34a' : label === 'REJECTED' ? '#dc2626' : '#4f46e5';
    setElements((prev) => [
      ...prev,
      {
        id,
        pageId: activePage.id,
        type: 'stamp',
        x: 0.32,
        y: 0.14,
        w: 0.26,
        h: 0.06,
        text: label,
        color,
        fontSize: 18,
        bold: true,
        opacity: 0.9,
      },
    ]);
    setSelectedElId(id);
    setShowStampMenu(false);
  };

  const handleInsertSignature = () => {
    const c = sigCanvasRef.current;
    if (!c || !activePage) return;
    const dataUrl = c.toDataURL('image/png');
    pushHistory(elements);
    const id = createId();
    setElements((prev) => [
      ...prev,
      {
        id,
        pageId: activePage.id,
        type: 'image',
        x: 0.6,
        y: 0.78,
        w: 0.28,
        h: 0.11,
        color: '#000',
        imageUrl: dataUrl,
        imageType: 'image/png',
        opacity: 1,
      },
    ]);
    setSelectedElId(id);
    setShowSigModal(false);
  };

  const deleteSelected = () => {
    if (!selectedElId) return;
    pushHistory(elements);
    setElements((prev) => prev.filter((el) => el.id !== selectedElId));
    setSelectedElId(null);
  };

  // Page management
  const rotatePage = (idx: number, delta: number) => {
    setPages((prev) =>
      prev.map((p, i) =>
        i === idx ? { ...p, rotation: (((p.rotation + delta) % 360) + 360) % 360 } : p
      )
    );
  };

  const duplicatePage = (idx: number) => {
    const src = pages[idx];
    const copy: EditorPage = { ...src, id: createId() };
    setPages((prev) => {
      const next = [...prev];
      next.splice(idx + 1, 0, copy);
      return next;
    });
    setActivePageIdx(idx + 1);
  };

  const deletePage = (idx: number) => {
    if (pages.length <= 1) {
      onNotify('warning', 'Cannot delete the last remaining page.');
      return;
    }
    const target = pages[idx];
    setPages((prev) => prev.filter((_, i) => i !== idx));
    setElements((prev) => prev.filter((el) => el.pageId !== target.id));
    setActivePageIdx(Math.max(0, idx - 1));
  };

  const movePage = (idx: number, dir: -1 | 1) => {
    const target = idx + dir;
    if (target < 0 || target >= pages.length) return;
    setPages((prev) => {
      const next = [...prev];
      const [m] = next.splice(idx, 1);
      next.splice(target, 0, m);
      return next;
    });
    setActivePageIdx(target);
  };

  const handleSavePdf = async () => {
    if (!pdfBytes) return;
    setIsSaving(true);
    try {
      const srcDoc = await PDFDocument.load(pdfBytes);
      const outDoc = await PDFDocument.create();
      const fontMap = {
        Helvetica: await outDoc.embedFont(StandardFonts.Helvetica),
        HelveticaBold: await outDoc.embedFont(StandardFonts.HelveticaBold),
        TimesRoman: await outDoc.embedFont(StandardFonts.TimesRoman),
        Courier: await outDoc.embedFont(StandardFonts.Courier),
      };

      for (const ep of pages) {
        const [copied] = await outDoc.copyPages(srcDoc, [ep.srcPageIndex]);
        if (ep.rotation !== 0) {
          const origAngle = copied.getRotation().angle || 0;
          copied.setRotation(degrees((((origAngle + ep.rotation) % 360) + 360) % 360));
        }
        const { width: pW, height: pH } = copied.getSize();
        const pageEls = elements.filter((el) => el.pageId === ep.id);

        for (const el of pageEls) {
          const xPt = el.x * pW;
          const yTopPt = el.y * pH;
          const wPt = el.w * pW;
          const hPt = el.h * pH;
          const yPt = pH - yTopPt - hPt;
          const col = hexToRgb(el.color);

          if (el.type === 'text' || el.type === 'stamp') {
            const fnt = el.bold ? fontMap.HelveticaBold : fontMap[el.fontFamily ?? 'Helvetica'];
            const fSize = el.fontSize ?? 16;
            if (el.type === 'stamp') {
              copied.drawRectangle({
                x: xPt,
                y: yPt,
                width: wPt,
                height: hPt,
                borderColor: col,
                borderWidth: 2,
                opacity: el.opacity ?? 0.9,
              });
            }
            copied.drawText((el.text || '').replace(/[^\x00-\x7F]/g, '?'), {
              x: xPt + (el.type === 'stamp' ? 10 : 0),
              y: pH - yTopPt - fSize,
              size: fSize,
              font: fnt,
              color: col,
              opacity: el.opacity ?? 1,
            });
          } else if (el.type === 'note') {
            copied.drawRectangle({
              x: xPt,
              y: yPt,
              width: wPt,
              height: hPt,
              color: hexToRgb('#fef08a'),
              borderColor: hexToRgb('#eab308'),
              borderWidth: 1,
            });
            copied.drawText((el.text || '').slice(0, 80).replace(/[^\x00-\x7F]/g, '?'), {
              x: xPt + 6,
              y: pH - yTopPt - 14,
              size: 10,
              font: fontMap.Helvetica,
              color: rgb(0.15, 0.15, 0.15),
            });
          } else if (el.type === 'rect' || el.type === 'highlight') {
            copied.drawRectangle({
              x: xPt,
              y: yPt,
              width: wPt,
              height: hPt,
              color: el.type === 'highlight' ? col : undefined,
              borderColor: el.type === 'highlight' ? undefined : col,
              borderWidth: el.type === 'highlight' ? 0 : el.strokeWidth ?? 2,
              opacity: el.opacity ?? (el.type === 'highlight' ? 0.35 : 1),
            });
          } else if (el.type === 'circle') {
            copied.drawEllipse({
              x: xPt + wPt / 2,
              y: yPt + hPt / 2,
              xScale: wPt / 2,
              yScale: hPt / 2,
              borderColor: col,
              borderWidth: el.strokeWidth ?? 2,
              opacity: el.opacity ?? 1,
            });
          } else if (el.type === 'line' || el.type === 'arrow') {
            const yMid = pH - yTopPt;
            const endX = xPt + wPt;
            const thick = el.strokeWidth ?? 2;
            copied.drawLine({
              start: { x: xPt, y: yMid },
              end: { x: endX, y: yMid },
              thickness: thick,
              color: col,
              opacity: el.opacity ?? 1,
            });
            if (el.type === 'arrow') {
              const head = Math.max(6, thick * 3);
              copied.drawLine({
                start: { x: endX, y: yMid },
                end: { x: endX - head, y: yMid + head * 0.6 },
                thickness: thick,
                color: col,
                opacity: el.opacity ?? 1,
              });
              copied.drawLine({
                start: { x: endX, y: yMid },
                end: { x: endX - head, y: yMid - head * 0.6 },
                thickness: thick,
                color: col,
                opacity: el.opacity ?? 1,
              });
            }
          } else if (el.type === 'draw' && el.points && el.points.length > 1) {
            for (let k = 1; k < el.points.length; k++) {
              copied.drawLine({
                start: { x: el.points[k - 1].x * pW, y: pH - el.points[k - 1].y * pH },
                end: { x: el.points[k].x * pW, y: pH - el.points[k].y * pH },
                thickness: el.strokeWidth ?? 2,
                color: col,
                opacity: el.opacity ?? 1,
              });
            }
          } else if (el.type === 'image' && el.imageUrl) {
            try {
              const resp = await fetch(el.imageUrl);
              const bytes = new Uint8Array(await resp.arrayBuffer());
              const embedded =
                el.imageType?.includes('png') || el.imageUrl.startsWith('data:image/png')
                  ? await outDoc.embedPng(bytes)
                  : await outDoc.embedJpg(bytes);
              copied.drawImage(embedded, {
                x: xPt,
                y: yPt,
                width: wPt,
                height: hPt,
                opacity: el.opacity ?? 1,
              });
            } catch {
              // ignore unsupported embedded image
            }
          }
        }

        outDoc.addPage(copied);
      }

      const outBytes = await outDoc.save({ useObjectStreams: true });
      const blob = new Blob([outBytes.slice().buffer as ArrayBuffer], { type: 'application/pdf' });
      const filename = `${sanitizeFilename(outputName, 'edited')}.pdf`;
      setPreviewPdf({ blob, filename });
      onNotify('success', 'Edited PDF ready to view', `${filename} • ${formatBytes(blob.size)}`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to save PDF.';
      setError(msg);
      onNotify('error', 'Save failed', msg);
    } finally {
      setIsSaving(false);
    }
  };

  const selectedEl = elements.find((e) => e.id === selectedElId) ?? null;
  const currentPageElements = activePage ? elements.filter((e) => e.pageId === activePage.id) : [];

  return (
    <div className="mx-auto max-w-[1440px] px-4 py-6 sm:px-6">
      <input
        ref={imgInputRef}
        type="file"
        accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp"
        onChange={handleInsertImage}
        className="sr-only"
      />

      {/* Signature Modal */}
      {showSigModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/70 p-4">
          <div className="w-full max-w-md rounded-2xl bg-white p-5 shadow-2xl">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-sm font-bold text-slate-900">Draw Signature</h2>
              <button type="button" onClick={() => setShowSigModal(false)}>
                <X className="h-4 w-4 text-slate-500" />
              </button>
            </div>
            <canvas
              ref={sigCanvasRef}
              width={400}
              height={160}
              onPointerDown={(e) => {
                sigDrawingRef.current = true;
                const ctx = sigCanvasRef.current!.getContext('2d')!;
                const r = sigCanvasRef.current!.getBoundingClientRect();
                ctx.beginPath();
                ctx.moveTo(e.clientX - r.left, e.clientY - r.top);
              }}
              onPointerMove={(e) => {
                if (!sigDrawingRef.current) return;
                const ctx = sigCanvasRef.current!.getContext('2d')!;
                const r = sigCanvasRef.current!.getBoundingClientRect();
                ctx.lineWidth = 2.5;
                ctx.strokeStyle = '#0f172a';
                ctx.lineCap = 'round';
                ctx.lineTo(e.clientX - r.left, e.clientY - r.top);
                ctx.stroke();
              }}
              onPointerUp={() => (sigDrawingRef.current = false)}
              className="w-full cursor-crosshair rounded-xl border border-slate-300 bg-slate-50 touch-none"
            />
            <div className="mt-3 flex justify-between">
              <button
                type="button"
                onClick={() => {
                  const c = sigCanvasRef.current;
                  c?.getContext('2d')?.clearRect(0, 0, c.width, c.height);
                }}
                className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-600"
              >
                Clear
              </button>
              <button
                type="button"
                onClick={handleInsertSignature}
                className="rounded-lg bg-indigo-600 px-4 py-1.5 text-xs font-semibold text-white"
              >
                Insert Signature
              </button>
            </div>
          </div>
        </div>
      )}

      {!pdfBytes ? (
        <div className="mx-auto max-w-3xl py-8">
          <h1 className="mb-2 text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl">
            Edit PDF
          </h1>
          <p className="mb-6 text-sm text-slate-600">
            Add text, images, shapes, highlights, stamps &amp; signatures — preserves original
            vector PDF quality.
          </p>
          {error && (
            <div className="mb-4 flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800">
              <AlertCircle className="h-4 w-4" />
              {error}
            </div>
          )}
          <Dropzone
            accept=".pdf,application/pdf"
            multiple={false}
            onFilesSelected={handleUploadPdf}
            disabled={isLoading}
            title={isLoading ? 'Loading PDF pages...' : 'Drop a PDF file here to start editing'}
            subtitle="Lossless editing — original selectable text and graphics stay 100% sharp"
          />
        </div>
      ) : (
        <div className="space-y-3">
          {/* Top Toolbar */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-slate-200 bg-white p-2.5 shadow-sm">
            <div className="flex flex-wrap items-center gap-1">
              {(
                [
                  { id: 'select', icon: MousePointer2, label: 'Select' },
                  { id: 'text', icon: Type, label: 'Text' },
                  { id: 'rect', icon: Square, label: 'Rect' },
                  { id: 'circle', icon: Circle, label: 'Circle' },
                  { id: 'line', icon: Minus, label: 'Line' },
                  { id: 'arrow', icon: MoveRight, label: 'Arrow' },
                  { id: 'draw', icon: PenTool, label: 'Draw' },
                  { id: 'highlight', icon: Highlighter, label: 'Highlight' },
                  { id: 'note', icon: StickyNote, label: 'Note' },
                ] as { id: ToolType; icon: typeof Type; label: string }[]
              ).map((t) => {
                const Icon = t.icon;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setTool(t.id)}
                    title={t.label}
                    className={`inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs font-semibold transition ${
                      tool === t.id
                        ? 'bg-indigo-600 text-white'
                        : 'text-slate-600 hover:bg-slate-100'
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" />
                    <span className="hidden xl:inline">{t.label}</span>
                  </button>
                );
              })}

              <button
                type="button"
                onClick={() => imgInputRef.current?.click()}
                className="inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-100"
                title="Insert image"
              >
                <ImageIcon className="h-3.5 w-3.5" />
              </button>

              <div className="relative">
                <button
                  type="button"
                  onClick={() => setShowStampMenu((p) => !p)}
                  className="inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-100"
                  title="Add Stamp"
                >
                  <Stamp className="h-3.5 w-3.5" />
                </button>
                {showStampMenu && (
                  <div className="absolute left-0 z-30 mt-1 w-36 rounded-xl border border-slate-200 bg-white p-1 shadow-lg">
                    {STAMPS.map((s) => (
                      <button
                        key={s}
                        type="button"
                        onClick={() => handleAddStamp(s)}
                        className="block w-full rounded-lg px-2.5 py-1.5 text-left text-xs font-bold text-slate-700 hover:bg-indigo-50"
                      >
                        {s}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <button
                type="button"
                onClick={() => setShowSigModal(true)}
                className="inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-100"
                title="Draw Signature"
              >
                <PenLine className="h-3.5 w-3.5" />
              </button>

              <span className="mx-1 h-5 w-px bg-slate-200" />
              <input
                type="color"
                value={activeColor}
                onChange={(e) => setActiveColor(e.target.value)}
                className="h-7 w-7 cursor-pointer rounded border border-slate-300"
                title="Color"
              />
              <button
                type="button"
                onClick={handleUndo}
                disabled={history.length === 0}
                className="rounded-lg p-1.5 text-slate-600 hover:bg-slate-100 disabled:opacity-30"
                title="Undo"
              >
                <Undo2 className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={handleRedo}
                disabled={future.length === 0}
                className="rounded-lg p-1.5 text-slate-600 hover:bg-slate-100 disabled:opacity-30"
                title="Redo"
              >
                <Redo2 className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => setZoom((z) => Math.max(0.5, z - 0.15))}
                className="rounded-lg p-1.5 text-slate-600 hover:bg-slate-100"
              >
                <ZoomOut className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => setZoom((z) => Math.min(2, z + 0.15))}
                className="rounded-lg p-1.5 text-slate-600 hover:bg-slate-100"
              >
                <ZoomIn className="h-4 w-4" />
              </button>
            </div>

            <div className="flex items-center gap-2">
              <input
                type="text"
                value={outputName}
                onChange={(e) => setOutputName(e.target.value)}
                className="hidden w-36 rounded-lg border border-slate-300 px-2 py-1.5 text-xs outline-none sm:block"
              />
              <button
                type="button"
                onClick={handleSavePdf}
                disabled={isSaving}
                className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-60"
              >
                {isSaving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
                Preview &amp; Save PDF
              </button>
            </div>
          </div>

          {/* Workspace */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
            {/* Thumbnails Sidebar */}
            <aside className="max-h-[75vh] space-y-2 overflow-y-auto rounded-2xl border border-slate-200 bg-white p-3 lg:col-span-2">
              <p className="truncate text-[11px] font-bold text-slate-700" title={pdfName}>
                {pages.length} Pages
              </p>
              {pages.map((p, idx) => (
                <div
                  key={p.id}
                  onClick={() => setActivePageIdx(idx)}
                  className={`cursor-pointer rounded-xl border p-1.5 transition ${
                    idx === activePageIdx
                      ? 'border-indigo-500 bg-indigo-50 ring-1 ring-indigo-500'
                      : 'border-slate-200 hover:border-slate-300'
                  }`}
                >
                  <img
                    src={p.thumbUrl}
                    alt={`Page ${idx + 1}`}
                    className="mx-auto max-h-24 w-auto rounded object-contain"
                    style={{ transform: `rotate(${p.rotation}deg)` }}
                  />
                  <div className="mt-1 flex items-center justify-between text-[10px]">
                    <span className="font-bold text-slate-700">P{idx + 1}</span>
                    <div className="flex gap-0.5" onClick={(e) => e.stopPropagation()}>
                      <button onClick={() => movePage(idx, -1)} className="text-slate-400 hover:text-indigo-600"><ArrowUp className="h-3 w-3" /></button>
                      <button onClick={() => movePage(idx, 1)} className="text-slate-400 hover:text-indigo-600"><ArrowDown className="h-3 w-3" /></button>
                      <button onClick={() => rotatePage(idx, -90)} className="text-slate-400 hover:text-indigo-600"><RotateCcw className="h-3 w-3" /></button>
                      <button onClick={() => rotatePage(idx, 90)} className="text-slate-400 hover:text-indigo-600"><RotateCw className="h-3 w-3" /></button>
                      <button onClick={() => duplicatePage(idx)} className="text-slate-400 hover:text-indigo-600"><Copy className="h-3 w-3" /></button>
                      <button onClick={() => deletePage(idx)} className="text-slate-400 hover:text-rose-600"><Trash2 className="h-3 w-3" /></button>
                    </div>
                  </div>
                </div>
              ))}
            </aside>

            {/* Main Canvas Editor */}
            <main className="flex min-h-[70vh] flex-col items-center overflow-auto rounded-2xl border border-slate-200 bg-slate-200/80 p-4 lg:col-span-7">
              <div
                ref={overlayRef}
                onPointerDown={handleOverlayPointerDown}
                onPointerMove={handleOverlayPointerMove}
                onPointerUp={handleOverlayPointerUp}
                className="relative inline-block bg-white shadow-xl"
                style={{ cursor: tool === 'select' ? 'default' : 'crosshair' }}
              >
                <canvas ref={pageCanvasRef} className="block max-w-full" />

                {/* Interactive Overlay Elements */}
                {currentPageElements.map((el) => {
                  const isSel = el.id === selectedElId;
                  if (el.type === 'draw' && el.points) {
                    const pts = el.points.map((p) => `${p.x * 100},${p.y * 100}`).join(' ');
                    return (
                      <svg
                        key={el.id}
                        viewBox="0 0 100 100"
                        preserveAspectRatio="none"
                        className="pointer-events-none absolute inset-0 h-full w-full"
                      >
                        <polyline
                          points={pts}
                          fill="none"
                          stroke={el.color}
                          strokeWidth={(el.strokeWidth ?? 2) * 0.25}
                          strokeLinecap="round"
                          strokeOpacity={el.opacity ?? 1}
                        />
                      </svg>
                    );
                  }

                  return (
                    <div
                      key={el.id}
                      onPointerDown={(e) => {
                        e.stopPropagation();
                        setSelectedElId(el.id);
                        const rect = overlayRef.current!.getBoundingClientRect();
                        draggingElRef.current = {
                          id: el.id,
                          startX: (e.clientX - rect.left) / rect.width,
                          startY: (e.clientY - rect.top) / rect.height,
                          origX: el.x,
                          origY: el.y,
                        };
                      }}
                      className={`absolute cursor-move ${isSel ? 'ring-2 ring-indigo-500' : ''}`}
                      style={{
                        left: `${el.x * 100}%`,
                        top: `${el.y * 100}%`,
                        width: `${el.w * 100}%`,
                        height: `${el.h * 100}%`,
                        opacity: el.opacity ?? 1,
                      }}
                    >
                      {el.type === 'text' && (
                        <div
                          className="h-full w-full whitespace-pre-wrap"
                          style={{
                            color: el.color,
                            fontSize: `${(el.fontSize ?? 16) * zoom}px`,
                            fontWeight: el.bold ? 700 : 400,
                            fontStyle: el.italic ? 'italic' : 'normal',
                          }}
                        >
                          {el.text}
                        </div>
                      )}
                      {el.type === 'stamp' && (
                        <div
                          className="flex h-full w-full items-center justify-center rounded border-2 font-extrabold tracking-widest"
                          style={{ borderColor: el.color, color: el.color, fontSize: '12px' }}
                        >
                          {el.text}
                        </div>
                      )}
                      {el.type === 'note' && (
                        <div className="h-full w-full overflow-hidden rounded border border-yellow-500 bg-yellow-200 p-1.5 text-[10px] text-slate-900 shadow">
                          {el.text}
                        </div>
                      )}
                      {el.type === 'rect' && (
                        <div
                          className="h-full w-full"
                          style={{ border: `${el.strokeWidth ?? 2}px solid ${el.color}` }}
                        />
                      )}
                      {el.type === 'circle' && (
                        <div
                          className="h-full w-full rounded-full"
                          style={{ border: `${el.strokeWidth ?? 2}px solid ${el.color}` }}
                        />
                      )}
                      {(el.type === 'line' || el.type === 'arrow') && (
                        <div
                          className="w-full"
                          style={{ borderTop: `${el.strokeWidth ?? 2}px solid ${el.color}` }}
                        />
                      )}
                      {el.type === 'highlight' && (
                        <div className="h-full w-full rounded" style={{ backgroundColor: el.color }} />
                      )}
                      {el.type === 'image' && el.imageUrl && (
                        <img
                          src={el.imageUrl}
                          alt="Inserted"
                          draggable={false}
                          className="h-full w-full object-contain"
                        />
                      )}
                    </div>
                  );
                })}
              </div>
            </main>

            {/* Right Properties Panel */}
            <aside className="space-y-4 rounded-2xl border border-slate-200 bg-white p-4 lg:col-span-3">
              <h2 className="text-sm font-bold text-slate-900">Properties</h2>
              {selectedEl ? (
                <div className="space-y-3 text-xs">
                  {(selectedEl.type === 'text' || selectedEl.type === 'note' || selectedEl.type === 'stamp') && (
                    <div>
                      <label className="mb-1 block font-semibold text-slate-600">Text</label>
                      <textarea
                        rows={2}
                        value={selectedEl.text || ''}
                        onChange={(e) =>
                          setElements((prev) =>
                            prev.map((el) =>
                              el.id === selectedEl.id ? { ...el, text: e.target.value } : el
                            )
                          )
                        }
                        className="w-full rounded-lg border border-slate-300 p-2 text-xs outline-none"
                      />
                    </div>
                  )}
                  <div>
                    <label className="mb-1 block font-semibold text-slate-600">Color</label>
                    <input
                      type="color"
                      value={selectedEl.color}
                      onChange={(e) =>
                        setElements((prev) =>
                          prev.map((el) =>
                            el.id === selectedEl.id ? { ...el, color: e.target.value } : el
                          )
                        )
                      }
                      className="h-8 w-full cursor-pointer rounded border border-slate-300"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block font-semibold text-slate-600">
                      Width: {Math.round(selectedEl.w * 100)}%
                    </label>
                    <input
                      type="range"
                      min={5}
                      max={95}
                      value={Math.round(selectedEl.w * 100)}
                      onChange={(e) =>
                        setElements((prev) =>
                          prev.map((el) =>
                            el.id === selectedEl.id ? { ...el, w: Number(e.target.value) / 100 } : el
                          )
                        )
                      }
                      className="w-full"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block font-semibold text-slate-600">
                      Height: {Math.round(selectedEl.h * 100)}%
                    </label>
                    <input
                      type="range"
                      min={2}
                      max={80}
                      value={Math.round(selectedEl.h * 100)}
                      onChange={(e) =>
                        setElements((prev) =>
                          prev.map((el) =>
                            el.id === selectedEl.id ? { ...el, h: Number(e.target.value) / 100 } : el
                          )
                        )
                      }
                      className="w-full"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={deleteSelected}
                    className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 py-2 font-semibold text-rose-700 hover:bg-rose-100"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Delete Element
                  </button>
                </div>
              ) : (
                <div className="space-y-3 text-xs text-slate-600">
                  <p>Select a tool from the top bar and click on the page to add an element.</p>
                  <div>
                    <label className="mb-1 block font-semibold">Font Size: {fontSize}px</label>
                    <input
                      type="range"
                      min={8}
                      max={48}
                      value={fontSize}
                      onChange={(e) => setFontSize(Number(e.target.value))}
                      className="w-full"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block font-semibold">Font Family</label>
                    <select
                      value={fontFamily}
                      onChange={(e) => setFontFamily(e.target.value as typeof fontFamily)}
                      className="w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs"
                    >
                      <option value="Helvetica">Helvetica</option>
                      <option value="TimesRoman">Times Roman</option>
                      <option value="Courier">Courier</option>
                    </select>
                  </div>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => setBold((b) => !b)}
                      className={`flex-1 rounded-lg border py-1 font-bold ${bold ? 'border-indigo-500 bg-indigo-50 text-indigo-700' : 'border-slate-300'}`}
                    >
                      B
                    </button>
                    <button
                      type="button"
                      onClick={() => setItalic((i) => !i)}
                      className={`flex-1 rounded-lg border py-1 italic ${italic ? 'border-indigo-500 bg-indigo-50 text-indigo-700' : 'border-slate-300'}`}
                    >
                      I
                    </button>
                  </div>
                  <div>
                    <label className="mb-1 block font-semibold">Stroke Width: {strokeWidth}px</label>
                    <input
                      type="range"
                      min={1}
                      max={12}
                      value={strokeWidth}
                      onChange={(e) => setStrokeWidth(Number(e.target.value))}
                      className="w-full"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block font-semibold">Opacity: {Math.round(opacity * 100)}%</label>
                    <input
                      type="range"
                      min={10}
                      max={100}
                      value={Math.round(opacity * 100)}
                      onChange={(e) => setOpacity(Number(e.target.value) / 100)}
                      className="w-full"
                    />
                  </div>
                </div>
              )}
            </aside>
          </div>
        </div>
      )}

      {previewPdf && (
        <PdfPreviewModal
          blob={previewPdf.blob}
          filename={previewPdf.filename}
          title="Edited PDF Preview"
          onClose={() => setPreviewPdf(null)}
          onDownload={() => {
            triggerBlobDownload(previewPdf.blob, previewPdf.filename);
            onNotify('success', 'Edited PDF downloaded', `${previewPdf.filename} • ${formatBytes(previewPdf.blob.size)}`);
          }}
        />
      )}
    </div>
  );
}
