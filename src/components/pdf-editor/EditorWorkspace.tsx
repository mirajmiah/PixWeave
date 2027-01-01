import React, { useEffect, useRef, useState } from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import { Lock, RotateCw, ScanText } from 'lucide-react';
import {
  EditorElement,
  EditorFontFamily,
  EditorPage,
  EditorTool,
} from '../../types/pdfEditor';
import { parseClipboardHtmlToRichParagraphs } from '../../utils/richTextPaste';

interface EditorWorkspaceProps {
  sources: Record<string, Uint8Array>;
  page: EditorPage | null;
  elements: EditorElement[];
  selectedIds: string[];
  tool: EditorTool;
  zoom: number;
  showRulers: boolean;
  editingTextId: string | null;
  onSetZoom: (z: number) => void;
  onSelect: (ids: string[]) => void;
  onStartEditText: (id: string | null) => void;
  onUpdateElement: (id: string, patch: Partial<EditorElement>, recordHistory?: boolean) => void;
  onBeforeMutate: () => void;
  onCreateElementAt: (x: number, y: number, w?: number, h?: number) => string | null;
  onDeleteElement: (id: string) => void;
  onEraseArea: (x: number, y: number, w: number, h: number, bgHex: string) => void;
  onBeginDrawPoint: (x: number, y: number) => string | null;
  onAppendDrawPoint: (id: string, x: number, y: number) => void;
  onSelectTool: (t: EditorTool) => void;
  onRunOcr?: () => void;
  isOcrRunning?: boolean;
  ocrProgress?: { pct: number; status: string } | null;
}

type HandleDir = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';

const FONT_CSS_MAP: Record<EditorFontFamily, string> = {
  Helvetica: 'Arial, Helvetica, sans-serif',
  TimesRoman: '"Times New Roman", Times, Georgia, serif',
  Courier: '"Courier New", Courier, monospace',
};

function polygonSvgPoints(kind: 'triangle' | 'diamond' | 'star'): string {
  if (kind === 'triangle') return '50,4 96,96 4,96';
  if (kind === 'diamond') return '50,4 96,50 50,96 4,50';
  const pts: string[] = [];
  for (let i = 0; i < 10; i++) {
    const angle = -Math.PI / 2 + (i * Math.PI) / 5;
    const r = i % 2 === 0 ? 46 : 20;
    pts.push(`${(50 + Math.cos(angle) * r).toFixed(1)},${(50 + Math.sin(angle) * r).toFixed(1)}`);
  }
  return pts.join(' ');
}

export function EditorWorkspace({
  sources,
  page,
  elements,
  selectedIds,
  tool,
  zoom,
  showRulers,
  editingTextId,
  onSetZoom,
  onSelect,
  onStartEditText,
  onUpdateElement,
  onBeforeMutate,
  onCreateElementAt,
  onDeleteElement,
  onEraseArea,
  onBeginDrawPoint,
  onAppendDrawPoint,
  onSelectTool,
  onRunOcr,
  isOcrRunning,
  ocrProgress,
}: EditorWorkspaceProps) {
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const pageFrameRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [pageDisplaySize, setPageDisplaySize] = useState<{ w: number; h: number }>({ w: 612, h: 792 });
  const [guides, setGuides] = useState<{ vx?: number; hy?: number }>({});
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [eraserMode, setEraserMode] = useState<'area' | 'element'>('area');
  const [eraseRect, setEraseRect] = useState<{ x: number; y: number; w: number; h: number } | null>(null);

  const interactionRef = useRef<
    | {
        mode: 'drag';
        id: string;
        startX: number;
        startY: number;
        origMap: Map<string, { x: number; y: number }>;
      }
    | {
        mode: 'resize';
        id: string;
        dir: HandleDir;
        startX: number;
        startY: number;
        origX: number;
        origY: number;
        origW: number;
        origH: number;
        aspectLocked: boolean;
      }
    | {
        mode: 'rotate';
        id: string;
        cx: number;
        cy: number;
      }
    | {
        mode: 'draw';
        id: string;
      }
    | {
        mode: 'erase-area';
        startX: number;
        startY: number;
        curX: number;
        curY: number;
      }
    | null
  >(null);

  const pinchRef = useRef<{ startDist: number; startZoom: number } | null>(null);

  // Render active page cleanly to HiDPI canvas (responsive cap for mobile memory!)
  useEffect(() => {
    if (!page || !canvasRef.current) return;
    const isBlank = page.sourceId === 'blank' || page.srcPageIndex < 0;
    const isRotated = ((page.rotation % 180) + 180) % 180 === 90;
    const baseW = isRotated ? page.heightPt : page.widthPt;
    const baseH = isRotated ? page.widthPt : page.heightPt;
    const containerW = scrollContainerRef.current?.clientWidth ?? 800;
    const fitScale = Math.min(1.3, Math.max(0.42, (containerW - 40) / Math.max(1, baseW)));
    const cssScale = fitScale * zoom;
    const dispW = Math.max(200, Math.round(baseW * cssScale));
    const dispH = Math.max(200, Math.round(baseH * cssScale));
    setPageDisplaySize({ w: dispW, h: dispH });

    const dpr = Math.min(window.devicePixelRatio || 1, window.innerWidth < 768 ? 1.75 : 2);
    const canvas = canvasRef.current;

    if (isBlank) {
      canvas.width = Math.max(1, Math.round(dispW * dpr));
      canvas.height = Math.max(1, Math.round(dispH * dpr));
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.fillStyle = page.bgColor || '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
      }
      return;
    }

    const bytes = sources[page.sourceId];
    if (!bytes) return;

    let cancelled = false;
    let loadingTask: ReturnType<typeof pdfjsLib.getDocument> | null = null;
    (async () => {
      try {
        loadingTask = pdfjsLib.getDocument({ data: bytes.slice() });
        const jsDoc = await loadingTask.promise;
        if (cancelled) return;
        const jsPage = await jsDoc.getPage(page.srcPageIndex + 1);
        if (cancelled) return;
        const renderScale = Math.min(2.6, (dispW * dpr) / Math.max(1, baseW));
        const vp = jsPage.getViewport({ scale: renderScale, rotation: page.rotation });
        canvas.width = Math.max(1, Math.round(vp.width));
        canvas.height = Math.max(1, Math.round(vp.height));
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        await jsPage.render({ canvas, canvasContext: ctx, viewport: vp }).promise;
      } catch {
        // Ignore cancelled render
      } finally {
        if (loadingTask && typeof loadingTask.destroy === 'function') {
          await loadingTask.destroy().catch(() => {});
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [sources, page, zoom]);

  // Ctrl/Cmd + Wheel Zoom
  useEffect(() => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        const delta = e.deltaY > 0 ? -0.1 : 0.1;
        onSetZoom(Math.min(2.5, Math.max(0.45, Math.round((zoom + delta) * 100) / 100)));
      }
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [zoom, onSetZoom]);

  const toNormPoint = (clientX: number, clientY: number) => {
    const rect = pageFrameRef.current?.getBoundingClientRect();
    if (!rect || rect.width === 0 || rect.height === 0) return { x: 0, y: 0 };
    return {
      x: Math.min(0.99, Math.max(0, (clientX - rect.left) / rect.width)),
      y: Math.min(0.99, Math.max(0, (clientY - rect.top) / rect.height)),
    };
  };

  // Global touch pinch-to-zoom handlers on workspace
  const handleTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    if (e.touches.length === 2) {
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      pinchRef.current = { startDist: Math.hypot(dx, dy), startZoom: zoom };
    }
  };

  const handleTouchMove = (e: React.TouchEvent<HTMLDivElement>) => {
    if (e.touches.length === 2 && pinchRef.current && pinchRef.current.startDist > 10) {
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      const dist = Math.hypot(dx, dy);
      const next = pinchRef.current.startZoom * (dist / pinchRef.current.startDist);
      onSetZoom(Math.min(2.5, Math.max(0.45, Math.round(next * 100) / 100)));
    }
  };

  const handleTouchEnd = () => {
    pinchRef.current = null;
  };

  const sampleLocalBgHex = (nx: number, ny: number, nw: number, nh: number): string => {
    const c = canvasRef.current;
    if (!c || c.width < 2 || c.height < 2) return '#ffffff';
    const ctx = c.getContext('2d', { willReadFrequently: true });
    if (!ctx) return '#ffffff';
    const px = Math.max(0, Math.min(c.width - 1, Math.round(nx * c.width)));
    const py = Math.max(0, Math.min(c.height - 1, Math.round(ny * c.height)));
    const pw = Math.max(1, Math.min(c.width - px, Math.round(nw * c.width)));
    const ph = Math.max(1, Math.min(c.height - py, Math.round(nh * c.height)));
    const pts: [number, number][] = [
      [Math.max(0, px - 2), py + Math.floor(ph / 2)],
      [Math.min(c.width - 1, px + pw + 2), py + Math.floor(ph / 2)],
      [px + Math.floor(pw / 2), Math.max(0, py - 2)],
      [px + Math.floor(pw / 2), Math.min(c.height - 1, py + ph + 2)],
    ];
    const rs: number[] = [];
    const gs: number[] = [];
    const bs: number[] = [];
    for (const [sx, sy] of pts) {
      try {
        const d = ctx.getImageData(sx, sy, 1, 1).data;
        rs.push(d[0]);
        gs.push(d[1]);
        bs.push(d[2]);
      } catch {
        // ignore read error
      }
    }
    if (rs.length === 0) return '#ffffff';
    const med = (arr: number[]) => [...arr].sort((a, b) => a - b)[Math.floor(arr.length / 2)];
    const toH = (v: number) => Math.min(255, Math.max(0, v)).toString(16).padStart(2, '0');
    return `#${toH(med(rs))}${toH(med(gs))}${toH(med(bs))}`;
  };

  const handleCanvasPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!page || e.button === 2) return;
    const pt = toNormPoint(e.clientX, e.clientY);

    if (tool === 'eraser' && eraserMode === 'area') {
      onSelect([]);
      onStartEditText(null);
      e.currentTarget.setPointerCapture(e.pointerId);
      interactionRef.current = {
        mode: 'erase-area',
        startX: pt.x,
        startY: pt.y,
        curX: pt.x,
        curY: pt.y,
      };
      setEraseRect({ x: pt.x, y: pt.y, w: 0, h: 0 });
      return;
    }

    if (tool === 'select' || tool === 'edit-text' || tool === 'edit-image' || tool === 'eraser') {
      onSelect([]);
      onStartEditText(null);
      return;
    }

    if (tool === 'draw') {
      e.currentTarget.setPointerCapture(e.pointerId);
      const id = onBeginDrawPoint(pt.x, pt.y);
      if (id) {
        interactionRef.current = { mode: 'draw', id };
      }
      return;
    }

    const newId = onCreateElementAt(pt.x, pt.y);
    if (newId) {
      if (tool === 'text') {
        // Prevent canvas pointerdown from immediately stealing focus from the new textarea
        e.preventDefault();
        onStartEditText(newId);
      }
      onSelectTool('select');
    }
  };

  const handleElementPointerDown = (
    e: React.PointerEvent<HTMLDivElement>,
    el: EditorElement
  ) => {
    // Allow placement tools (Add Text, Shapes, Table, Highlight, Draw, Note) to place
    // right on top of ANY element — even inside empty space of a large text box!
    const isPlacementTool =
      tool === 'text' ||
      tool === 'table' ||
      tool === 'rect' ||
      tool === 'circle' ||
      tool === 'line' ||
      tool === 'arrow' ||
      tool === 'triangle' ||
      tool === 'diamond' ||
      tool === 'star' ||
      tool === 'highlight' ||
      tool === 'note' ||
      tool === 'draw';
    if (isPlacementTool) return;

    e.stopPropagation();
    if (editingTextId === el.id) return;

    if (tool === 'eraser') {
      if (eraserMode === 'area') {
        // In spot/area erase mode, dragging starts an exact region erase right over text/images
        const pt = toNormPoint(e.clientX, e.clientY);
        onSelect([]);
        onStartEditText(null);
        pageFrameRef.current?.setPointerCapture(e.pointerId);
        interactionRef.current = {
          mode: 'erase-area',
          startX: pt.x,
          startY: pt.y,
          curX: pt.x,
          curY: pt.y,
        };
        setEraseRect({ x: pt.x, y: pt.y, w: 0, h: 0 });
        return;
      }
      onSelect([]);
      onStartEditText(null);
      onDeleteElement(el.id);
      return;
    }

    if (tool === 'edit-text' && el.kind === 'text') {
      onSelect([el.id]);
      if (!el.locked) onStartEditText(el.id);
      return;
    }

    // Shift+Click multi-select
    let nextSelected: string[];
    if (e.shiftKey) {
      nextSelected = selectedIds.includes(el.id)
        ? selectedIds.filter((id) => id !== el.id)
        : [...selectedIds, el.id];
    } else {
      nextSelected = selectedIds.includes(el.id) ? selectedIds : [el.id];
    }
    onSelect(nextSelected);
    onStartEditText(null);

    if (el.locked) return;
    const pt = toNormPoint(e.clientX, e.clientY);
    const origMap = new Map<string, { x: number; y: number }>();
    elements.forEach((item) => {
      if (nextSelected.includes(item.id) && !item.locked) {
        origMap.set(item.id, { x: item.x, y: item.y });
      }
    });

    onBeforeMutate();
    e.currentTarget.setPointerCapture(e.pointerId);
    interactionRef.current = {
      mode: 'drag',
      id: el.id,
      startX: pt.x,
      startY: pt.y,
      origMap,
    };
  };

  const handleResizePointerDown = (
    e: React.PointerEvent<HTMLDivElement>,
    el: EditorElement,
    dir: HandleDir
  ) => {
    e.stopPropagation();
    if (el.locked) return;
    const pt = toNormPoint(e.clientX, e.clientY);
    onBeforeMutate();
    e.currentTarget.setPointerCapture(e.pointerId);
    interactionRef.current = {
      mode: 'resize',
      id: el.id,
      dir,
      startX: pt.x,
      startY: pt.y,
      origX: el.x,
      origY: el.y,
      origW: el.w,
      origH: el.h,
      aspectLocked: Boolean(el.aspectLocked && el.kind === 'image') && !e.shiftKey,
    };
  };

  const handleRotatePointerDown = (e: React.PointerEvent<HTMLDivElement>, el: EditorElement) => {
    e.stopPropagation();
    if (el.locked || !pageFrameRef.current) return;
    const rect = pageFrameRef.current.getBoundingClientRect();
    const cx = rect.left + (el.x + el.w / 2) * rect.width;
    const cy = rect.top + (el.y + el.h / 2) * rect.height;
    onBeforeMutate();
    e.currentTarget.setPointerCapture(e.pointerId);
    interactionRef.current = { mode: 'rotate', id: el.id, cx, cy };
  };

  const handleGlobalPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const inter = interactionRef.current;
    if (!inter) return;

    if (inter.mode === 'erase-area') {
      const pt = toNormPoint(e.clientX, e.clientY);
      inter.curX = pt.x;
      inter.curY = pt.y;
      setEraseRect({
        x: Math.min(inter.startX, pt.x),
        y: Math.min(inter.startY, pt.y),
        w: Math.abs(pt.x - inter.startX),
        h: Math.abs(pt.y - inter.startY),
      });
      return;
    }

    if (inter.mode === 'draw') {
      const pt = toNormPoint(e.clientX, e.clientY);
      onAppendDrawPoint(inter.id, pt.x, pt.y);
      return;
    }

    if (inter.mode === 'rotate') {
      const angle = (Math.atan2(e.clientY - inter.cy, e.clientX - inter.cx) * 180) / Math.PI + 90;
      const snapped = Math.abs(angle % 45) < 4 ? Math.round(angle / 45) * 45 : Math.round(angle);
      onUpdateElement(inter.id, { rotation: ((snapped % 360) + 360) % 360 }, false);
      return;
    }

    const pt = toNormPoint(e.clientX, e.clientY);
    const dx = pt.x - inter.startX;
    const dy = pt.y - inter.startY;

    if (inter.mode === 'drag') {
      const nextGuides: { vx?: number; hy?: number } = {};
      inter.origMap.forEach((orig, id) => {
        const el = elements.find((item) => item.id === id);
        if (!el) return;
        let nx = Math.min(0.98, Math.max(0, orig.x + dx));
        let ny = Math.min(0.98, Math.max(0, orig.y + dy));

        // Subtle snap guides at page center
        if (id === inter.id) {
          const cx = nx + el.w / 2;
          const cy = ny + el.h / 2;
          if (Math.abs(cx - 0.5) < 0.012) {
            nx = 0.5 - el.w / 2;
            nextGuides.vx = 50;
          }
          if (Math.abs(cy - 0.5) < 0.012) {
            ny = 0.5 - el.h / 2;
            nextGuides.hy = 50;
          }
        }
        onUpdateElement(id, { x: nx, y: ny }, false);
      });
      setGuides(nextGuides);
      return;
    }

    if (inter.mode === 'resize') {
      let x = inter.origX;
      let y = inter.origY;
      let w = inter.origW;
      let h = inter.origH;
      if (inter.dir.includes('e')) w = Math.max(0.025, Math.min(1 - x, inter.origW + dx));
      if (inter.dir.includes('s')) h = Math.max(0.016, Math.min(1 - y, inter.origH + dy));
      if (inter.dir.includes('w')) {
        const nx = Math.max(0, Math.min(inter.origX + inter.origW - 0.025, inter.origX + dx));
        w = inter.origW + (inter.origX - nx);
        x = nx;
      }
      if (inter.dir.includes('n')) {
        const ny = Math.max(0, Math.min(inter.origY + inter.origH - 0.016, inter.origY + dy));
        h = inter.origH + (inter.origY - ny);
        y = ny;
      }
      if (inter.aspectLocked && inter.origW > 0 && inter.origH > 0) {
        const ratio = inter.origW / inter.origH;
        if (inter.dir === 'e' || inter.dir === 'w' || inter.dir === 'ne' || inter.dir === 'nw' || inter.dir === 'se' || inter.dir === 'sw') {
          h = Math.max(0.016, Math.min(1 - y, w / ratio));
        } else {
          w = Math.max(0.025, Math.min(1 - x, h * ratio));
        }
      }
      onUpdateElement(inter.id, { x, y, w, h }, false);
    }
  };

  const handleGlobalPointerUp = () => {
    const inter = interactionRef.current;
    if (inter?.mode === 'erase-area') {
      const x = Math.min(inter.startX, inter.curX);
      const y = Math.min(inter.startY, inter.curY);
      const w = Math.abs(inter.curX - inter.startX);
      const h = Math.abs(inter.curY - inter.startY);
      setEraseRect(null);
      if (w >= 0.006 && h >= 0.005) {
        const bgHex = sampleLocalBgHex(x, y, w, h);
        onEraseArea(x, y, w, h, bgHex);
      }
    }
    interactionRef.current = null;
    setGuides({});
  };

  if (!page) {
    return (
      <div className="flex min-h-[55vh] items-center justify-center rounded-2xl border border-slate-200 bg-slate-100 p-6 text-sm text-slate-500">
        No page selected.
      </div>
    );
  }

  const pxScale = pageDisplaySize.w / Math.max(1, page.widthPt);

  // Scanned page prompt banner
  const showScanBanner = page.isScanned && !page.ocrDone;

  return (
    <div className="flex flex-col gap-2">
      {/* Keep OCR banner & tool hint pinned centered above the scroll area */}
      {showScanBanner && onRunOcr && (
        <div className="flex w-full flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900 shadow-xs">
          <div className="flex items-center gap-2">
            <ScanText className="h-4 w-4 shrink-0 text-amber-700" />
            <span>
              <strong>Scanned page detected.</strong> Run OCR to recognize and edit text.
            </span>
          </div>
          <button
            type="button"
            onClick={onRunOcr}
            disabled={isOcrRunning}
            className="inline-flex items-center gap-1.5 rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-700 disabled:opacity-60"
          >
            {isOcrRunning ? `${ocrProgress?.pct ?? 0}% ${ocrProgress?.status ?? 'Working…'}` : 'Run OCR'}
          </button>
        </div>
      )}

      {tool !== 'select' && (
        <div className="flex flex-wrap items-center justify-center gap-2">
          <div className="rounded-full bg-indigo-600 px-3 py-1 text-[11px] font-semibold text-white shadow-sm">
            {tool === 'edit-text'
              ? 'Tap any text box on the page to edit it'
              : tool === 'edit-image'
                ? 'Tap any image on the page to move, crop, or replace it'
                : tool === 'eraser'
                  ? eraserMode === 'area'
                    ? 'Drag over any exact word or spot to erase it'
                    : 'Tap a single element to delete it'
                  : tool === 'draw'
                    ? 'Drag on the page to draw freehand'
                    : `Tap anywhere on the page to place ${tool}`}
          </div>
          {tool === 'eraser' && (
            <div className="inline-flex rounded-full border border-slate-300 bg-white p-0.5 text-[10px] font-semibold shadow-sm">
              <button
                type="button"
                onClick={() => setEraserMode('area')}
                className={`rounded-full px-2.5 py-0.5 transition ${
                  eraserMode === 'area' ? 'bg-rose-600 text-white' : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                Erase Area
              </button>
              <button
                type="button"
                onClick={() => setEraserMode('element')}
                className={`rounded-full px-2.5 py-0.5 transition ${
                  eraserMode === 'element' ? 'bg-rose-600 text-white' : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                Delete Item
              </button>
            </div>
          )}
        </div>
      )}

      {/* Scrollable viewport: items-start + mx-auto shrink-0 prevents left-edge clipping when zoomed! */}
      <div
        ref={scrollContainerRef}
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
        className="relative flex h-[68dvh] min-h-[420px] w-full flex-col items-start overflow-auto overscroll-contain rounded-2xl border border-slate-200 bg-slate-200/80 p-3 sm:p-5 lg:h-[calc(100vh-11rem)]"
      >
        <div className={`relative mx-auto shrink-0 ${showRulers ? 'sm:pl-7' : ''}`}>
        {/* Optional subtle rulers */}
        {showRulers && (
          <>
            <div
              className="mb-0.5 flex justify-between text-[9px] font-medium text-slate-500 select-none"
              style={{ width: pageDisplaySize.w }}
            >
              {[0, 25, 50, 75, 100].map((pct) => (
                <span key={pct}>{pct}%</span>
              ))}
            </div>
            <div
              className="pointer-events-none absolute top-4 left-0 hidden flex-col justify-between text-[9px] font-medium text-slate-500 select-none sm:flex"
              style={{ height: pageDisplaySize.h }}
            >
              {[0, 25, 50, 75, 100].map((pct) => (
                <span key={pct}>{pct}%</span>
              ))}
            </div>
          </>
        )}

        <div
          ref={pageFrameRef}
          onPointerDown={handleCanvasPointerDown}
          onPointerMove={handleGlobalPointerMove}
          onPointerUp={handleGlobalPointerUp}
          onPointerCancel={handleGlobalPointerUp}
          className="paper-white relative overflow-visible bg-white shadow-2xl select-none"
          style={{
            width: pageDisplaySize.w,
            height: pageDisplaySize.h,
            cursor:
              tool === 'draw'
                ? 'crosshair'
                : tool === 'eraser'
                  ? eraserMode === 'area'
                    ? 'crosshair'
                    : 'not-allowed'
                  : tool === 'select' || tool === 'edit-text' || tool === 'edit-image'
                    ? 'default'
                    : 'crosshair',
            touchAction:
              tool === 'draw' || (tool === 'eraser' && eraserMode === 'area')
                ? 'none'
                : 'pan-x pan-y',
          }}
        >
          {/* Crisp rendered PDF page */}
          <canvas ref={canvasRef} className="block h-full w-full" />

          {/* Live area-erase selection preview */}
          {eraseRect && (
            <div
              className="pointer-events-none absolute z-30 border-2 border-dashed border-rose-500 bg-rose-400/20"
              style={{
                left: `${eraseRect.x * 100}%`,
                top: `${eraseRect.y * 100}%`,
                width: `${eraseRect.w * 100}%`,
                height: `${eraseRect.h * 100}%`,
              }}
            />
          )}

          {/* Alignment snap guides */}
          {guides.vx !== undefined && (
            <div
              className="pointer-events-none absolute inset-y-0 z-20 border-l border-dashed border-indigo-500"
              style={{ left: `${guides.vx}%` }}
            />
          )}
          {guides.hy !== undefined && (
            <div
              className="pointer-events-none absolute inset-x-0 z-20 border-t border-dashed border-indigo-500"
              style={{ top: `${guides.hy}%` }}
            />
          )}

          {/* Annotations / links hint layer */}
          {page.annotations.map(
            (a) =>
              a.url && (
                <a
                  key={a.id}
                  href={a.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={(e) => e.stopPropagation()}
                  title={`Link: ${a.url}`}
                  className="pointer-events-auto absolute z-10 rounded-xs border border-sky-400/50 bg-sky-400/5 hover:bg-sky-400/15"
                  style={{
                    left: `${a.x * 100}%`,
                    top: `${a.y * 100}%`,
                    width: `${Math.max(0.02, a.w) * 100}%`,
                    height: `${Math.max(0.015, a.h) * 100}%`,
                  }}
                />
              )
          )}

          {/* Local background masks ONLY for modified/deleted native or OCR items (instant honest visual preview!) */}
          {elements.map((el) => {
            if (el.source === 'user' || (!el.modified && !el.deleted) || !el.original) return null;
            if (el.kind === 'rect' || el.kind === 'highlight') return null;
            return (
              <div
                key={`mask-${el.id}`}
                className="pointer-events-none absolute z-[5]"
                style={{
                  left: `${Math.max(0, el.original.x * 100 - 0.15)}%`,
                  top: `${Math.max(0, el.original.y * 100 - 0.15)}%`,
                  width: `${Math.min(100, el.original.w * 100 + 0.3)}%`,
                  height: `${Math.min(100, el.original.h * 100 + 0.3)}%`,
                  backgroundColor:
                    el.kind === 'image' ? '#ffffff' : el.original.bgSampleHex || '#ffffff',
                }}
              />
            );
          })}

          {/* Interactive elements */}
          {elements.map((el) => {
            if (el.deleted || el.hidden) return null;

            const isSelected = selectedIds.includes(el.id);
            const isHovered = hoveredId === el.id;
            const isEditingThisText = editingTextId === el.id && el.kind === 'text';
            const isUnmodifiedNative = el.source === 'native' && !el.modified;
            const isUnmodifiedOcr = el.source === 'ocr' && !el.modified;
            const emphasizeDetect =
              (tool === 'edit-text' && el.kind === 'text') ||
              (tool === 'edit-image' && el.kind === 'image');

            // Freehand drawing path
            if (el.kind === 'draw' && el.points) {
              const pts = el.points.map((p) => `${p.x * 100},${p.y * 100}`).join(' ');
              return (
                <svg
                  key={el.id}
                  viewBox="0 0 100 100"
                  preserveAspectRatio="none"
                  className="pointer-events-none absolute inset-0 z-10 h-full w-full"
                >
                  <polyline
                    points={pts}
                    fill="none"
                    stroke={el.strokeColor || el.color}
                    strokeWidth={Math.max(0.25, (el.strokeWidth ?? 2) * 0.22)}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeOpacity={el.opacity ?? 1}
                  />
                </svg>
              );
            }

            const fontSizePx = Math.max(8, (el.fontSize ?? 14) * pxScale);

            const ringClass = isSelected
              ? 'z-20 ring-2 ring-indigo-600'
              : isHovered
                ? el.source === 'ocr'
                  ? 'z-20 ring-1 ring-amber-500 bg-amber-400/10'
                  : 'z-20 ring-1 ring-indigo-500 bg-indigo-400/10'
                : emphasizeDetect
                  ? el.source === 'ocr'
                    ? 'z-10 ring-1 ring-dashed ring-amber-400/45'
                    : 'z-10 ring-1 ring-dashed ring-indigo-400/40'
                  : 'z-10';

            return (
              <div
                key={el.id}
                onPointerDown={(e) => handleElementPointerDown(e, el)}
                onPointerEnter={() => setHoveredId(el.id)}
                onPointerLeave={() => setHoveredId((prev) => (prev === el.id ? null : prev))}
                onDoubleClick={(e) => {
                  e.stopPropagation();
                  if (el.kind === 'text' && !el.locked) {
                    onSelect([el.id]);
                    onStartEditText(el.id);
                  }
                }}
                title={
                  el.locked
                    ? `${el.label} (Locked)`
                    : el.source === 'ocr'
                      ? `${el.label} • OCR ${el.ocrConfidence ?? 0}% (double-click to edit)`
                      : el.kind === 'text'
                        ? `${el.label} (double-click to edit)`
                        : el.label
                }
                className={`absolute transition-shadow ${
                  el.locked ? 'cursor-default' : tool === 'eraser' ? 'cursor-not-allowed' : 'cursor-move'
                } ${isSelected || isEditingThisText ? 'touch-none' : ''} ${ringClass}`}
                style={{
                  left: `${el.x * 100}%`,
                  top: `${el.y * 100}%`,
                  width: `${el.w * 100}%`,
                  height: `${el.h * 100}%`,
                  opacity: isUnmodifiedNative || isUnmodifiedOcr ? 1 : el.opacity ?? 1,
                  transform: el.rotation ? `rotate(${el.rotation}deg)` : undefined,
                  transformOrigin: 'center center',
                }}
              >
                {/* Tiny badge when selected or hovered for OCR / locked state */}
                {(isSelected || isHovered) && (el.source === 'ocr' || el.locked) && (
                  <div className="pointer-events-none absolute -top-5 left-0 flex items-center gap-1 whitespace-nowrap rounded bg-slate-900/90 px-1.5 py-0.5 text-[9px] font-semibold text-white shadow">
                    {el.source === 'ocr' && (
                      <span className="text-amber-300">OCR {el.ocrConfidence ?? 0}%</span>
                    )}
                    {el.locked && <Lock className="h-2.5 w-2.5" />}
                  </div>
                )}

                {/* Visual body — unmodified native/OCR elements stay transparent so original PDF renders crisp */}
                {el.kind === 'text' && (
                  isEditingThisText ? (
                    <textarea
                      autoFocus
                      placeholder="Type or paste text…"
                      value={el.text || ''}
                      onPointerDown={(e) => e.stopPropagation()}
                      onPaste={(e) => {
                        const html = e.clipboardData.getData('text/html');
                        if (!html) return;
                        const parsed = parseClipboardHtmlToRichParagraphs(html, {
                          color: el.color || '#000000',
                          fontSize: el.fontSize ?? 12,
                          fontFamily: el.fontFamily ?? 'Helvetica',
                        });
                        if (parsed) {
                          e.preventDefault();
                          const estLines = parsed.paragraphs.reduce(
                            (sum, p) => sum + Math.max(1, Math.ceil((p.spans.map((s) => s.text).join('').length || 1) / 55)),
                            0
                          );
                          const neededH = Math.min(0.92 - el.y, Math.max(el.h, (estLines * ((el.fontSize ?? 12) * 1.45)) / Math.max(1, page.heightPt)));
                          onUpdateElement(
                            el.id,
                            {
                              text: parsed.plainText,
                              richParagraphs: parsed.paragraphs,
                              h: neededH,
                              modified: true,
                            },
                            true
                          );
                        }
                      }}
                      onChange={(e) => {
                        onUpdateElement(
                          el.id,
                          { text: e.target.value, richParagraphs: undefined, modified: true },
                          false
                        );
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Escape' || (e.key === 'Enter' && (e.ctrlKey || e.metaKey))) {
                          e.preventDefault();
                          onStartEditText(null);
                        }
                      }}
                      onBlur={() => onStartEditText(null)}
                      className="paper-white h-full w-full resize-none overflow-auto rounded-xs border border-indigo-500 p-1 placeholder:text-slate-400 outline-none"
                      style={{
                        backgroundColor:
                          /^#(f[a-f0-9]|e[a-f0-9]){3}$/i.test(el.color || '') ||
                          el.color?.toLowerCase() === '#ffffff'
                            ? '#0f172a'
                            : 'rgba(255, 255, 255, 0.96)',
                        color: el.color,
                        fontFamily: FONT_CSS_MAP[el.fontFamily ?? 'Helvetica'],
                        fontSize: `${fontSizePx}px`,
                        fontWeight: el.bold ? 700 : 400,
                        fontStyle: el.italic ? 'italic' : 'normal',
                        textDecoration: el.underline ? 'underline' : 'none',
                        textAlign: el.align ?? 'left',
                        lineHeight: el.lineHeight ?? 1.25,
                        letterSpacing: `${(el.letterSpacing ?? 0) * pxScale}px`,
                      }}
                    />
                  ) : !isUnmodifiedNative && !isUnmodifiedOcr ? (
                    el.richParagraphs && el.richParagraphs.length > 0 ? (
                      <div
                        className="h-full w-full overflow-visible break-words p-0.5"
                        style={{
                          color: el.color,
                          fontFamily: FONT_CSS_MAP[el.fontFamily ?? 'Helvetica'],
                          fontSize: `${fontSizePx}px`,
                          textAlign: el.align ?? 'left',
                          lineHeight: el.lineHeight ?? 1.25,
                        }}
                      >
                        {el.richParagraphs.map((para, pIdx) => (
                          <p
                            key={pIdx}
                            style={{
                              textAlign: para.align ?? el.align ?? 'left',
                              paddingLeft: para.indentPt ? `${para.indentPt * pxScale}px` : undefined,
                              marginBottom: para.spaceAfterPt ? `${para.spaceAfterPt * pxScale}px` : '2px',
                              minHeight: para.spans.every((s) => !s.text.trim()) ? `${fontSizePx * 0.7}px` : undefined,
                            }}
                          >
                            {para.listPrefix && <span>{para.listPrefix}</span>}
                            {para.spans.map((sp, sIdx) => (
                              <span
                                key={sIdx}
                                style={{
                                  color: sp.color ?? el.color,
                                  fontFamily: sp.fontFamily ? FONT_CSS_MAP[sp.fontFamily] : undefined,
                                  fontSize: sp.fontSize ? `${Math.max(8, sp.fontSize * pxScale)}px` : undefined,
                                  fontWeight: (sp.bold ?? el.bold) ? 700 : 400,
                                  fontStyle: (sp.italic ?? el.italic) ? 'italic' : 'normal',
                                  textDecoration: (sp.underline ?? el.underline) ? 'underline' : 'none',
                                }}
                              >
                                {sp.text}
                              </span>
                            ))}
                          </p>
                        ))}
                      </div>
                    ) : (
                      <div
                        className="h-full w-full overflow-visible whitespace-pre-wrap break-words p-0.5"
                        style={{
                          color: el.color,
                          fontFamily: FONT_CSS_MAP[el.fontFamily ?? 'Helvetica'],
                          fontSize: `${fontSizePx}px`,
                          fontWeight: el.bold ? 700 : 400,
                          fontStyle: el.italic ? 'italic' : 'normal',
                          textDecoration: el.underline ? 'underline' : 'none',
                          textAlign: el.align ?? 'left',
                          lineHeight: el.lineHeight ?? 1.25,
                          letterSpacing: `${(el.letterSpacing ?? 0) * pxScale}px`,
                        }}
                      >
                        {el.text || (isSelected ? '' : '')}
                      </div>
                    )
                  ) : null
                )}

                {el.kind === 'stamp' && (
                  <div
                    className="flex h-full w-full items-center justify-center rounded border-2 font-extrabold tracking-widest"
                    style={{
                      borderColor: el.color,
                      color: el.color,
                      fontSize: `${Math.max(9, fontSizePx * 0.72)}px`,
                    }}
                  >
                    {el.text}
                  </div>
                )}

                {el.kind === 'note' && (
                  <div
                    className="h-full w-full overflow-hidden rounded border border-yellow-500 p-1.5 text-slate-900 shadow"
                    style={{
                      backgroundColor: el.fillColor || '#fef08a',
                      fontSize: `${Math.max(9, 10 * pxScale)}px`,
                    }}
                  >
                    {el.text}
                  </div>
                )}

                {el.kind === 'highlight' && !isUnmodifiedNative && (
                  <div
                    className="h-full w-full rounded-xs"
                    style={{ backgroundColor: el.fillColor || el.color || '#facc15' }}
                  />
                )}

                {el.kind === 'rect' && !isUnmodifiedNative && (
                  <div
                    className="h-full w-full"
                    style={{
                      backgroundColor:
                        el.fillColor && el.fillColor !== 'transparent' ? el.fillColor : 'transparent',
                      border:
                        el.strokeColor !== 'transparent' && (el.strokeWidth ?? 2) > 0
                          ? `${Math.max(1, (el.strokeWidth ?? 2) * pxScale)}px solid ${el.strokeColor || el.color}`
                          : 'none',
                    }}
                  />
                )}

                {el.kind === 'circle' && (
                  <div
                    className="h-full w-full rounded-full"
                    style={{
                      backgroundColor:
                        el.fillColor && el.fillColor !== 'transparent' ? el.fillColor : 'transparent',
                      border:
                        el.strokeColor !== 'transparent' && (el.strokeWidth ?? 2) > 0
                          ? `${Math.max(1, (el.strokeWidth ?? 2) * pxScale)}px solid ${el.strokeColor || el.color}`
                          : 'none',
                    }}
                  />
                )}

                {(el.kind === 'triangle' || el.kind === 'diamond' || el.kind === 'star') && (
                  <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="h-full w-full">
                    <polygon
                      points={polygonSvgPoints(el.kind)}
                      fill={el.fillColor && el.fillColor !== 'transparent' ? el.fillColor : 'none'}
                      stroke={el.strokeColor || el.color}
                      strokeWidth={Math.max(2, (el.strokeWidth ?? 2) * 1.4)}
                    />
                  </svg>
                )}

                {(el.kind === 'line' || el.kind === 'arrow') && (
                  <svg viewBox="0 0 100 24" preserveAspectRatio="none" className="h-full w-full">
                    <line
                      x1="0"
                      y1="12"
                      x2={el.kind === 'arrow' ? '92' : '100'}
                      y2="12"
                      stroke={el.strokeColor || el.color}
                      strokeWidth={Math.max(2, (el.strokeWidth ?? 2) * 1.5)}
                    />
                    {el.kind === 'arrow' && (
                      <polygon
                        points="100,12 88,4 88,20"
                        fill={el.strokeColor || el.color}
                      />
                    )}
                  </svg>
                )}

                {el.kind === 'image' && el.imageUrl && !isUnmodifiedNative && (
                  <div className="h-full w-full overflow-hidden">
                    <img
                      src={el.imageUrl}
                      alt={el.label}
                      draggable={false}
                      className="h-full w-full object-fill"
                      style={{
                        transform: `${el.flipX ? 'scaleX(-1) ' : ''}${el.flipY ? 'scaleY(-1)' : ''}`.trim() || undefined,
                        objectPosition: el.crop
                          ? `${el.crop.x * 100}% ${el.crop.y * 100}%`
                          : undefined,
                      }}
                    />
                  </div>
                )}

                {el.kind === 'table' && el.table && !isUnmodifiedNative && (
                  <table
                    className="h-full w-full table-fixed border-collapse bg-white"
                    style={{ borderColor: el.table.borderColor }}
                  >
                    <tbody>
                      {el.table.cells.map((row, rIdx) => (
                        <tr key={rIdx} style={{ height: `${(el.table!.rowHeights[rIdx] ?? 1 / el.table!.rows) * 100}%` }}>
                          {row.map((cell, cIdx) => (
                            <td
                              key={cIdx}
                              className="overflow-hidden border px-1 py-0.5 align-top"
                              style={{
                                width: `${(el.table!.colWidths[cIdx] ?? 1 / el.table!.cols) * 100}%`,
                                borderColor: el.table!.borderColor,
                                borderWidth: `${Math.max(1, el.table!.borderWidth * pxScale)}px`,
                                backgroundColor:
                                  cell.bgColor && cell.bgColor !== 'transparent'
                                    ? cell.bgColor
                                    : undefined,
                                color: cell.color,
                                fontSize: `${Math.max(7, cell.fontSize * pxScale)}px`,
                                fontWeight: cell.bold ? 700 : 400,
                                textAlign: cell.align ?? 'left',
                              }}
                            >
                              {cell.text}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}

                {/* Selection handles (8-point resize + rotate stalk) */}
                {isSelected && !el.locked && !isEditingThisText && selectedIds.length === 1 && (
                  <>
                    {(
                      [
                        { dir: 'nw', cls: '-top-1.5 -left-1.5 cursor-nwse-resize' },
                        { dir: 'n', cls: '-top-1.5 left-1/2 -translate-x-1/2 cursor-ns-resize' },
                        { dir: 'ne', cls: '-top-1.5 -right-1.5 cursor-nesw-resize' },
                        { dir: 'e', cls: 'top-1/2 -right-1.5 -translate-y-1/2 cursor-ew-resize' },
                        { dir: 'se', cls: '-right-1.5 -bottom-1.5 cursor-nwse-resize' },
                        { dir: 's', cls: '-bottom-1.5 left-1/2 -translate-x-1/2 cursor-ns-resize' },
                        { dir: 'sw', cls: '-bottom-1.5 -left-1.5 cursor-nesw-resize' },
                        { dir: 'w', cls: 'top-1/2 -left-1.5 -translate-y-1/2 cursor-ew-resize' },
                      ] as { dir: HandleDir; cls: string }[]
                    ).map((h) => (
                      <div
                        key={h.dir}
                        onPointerDown={(e) => handleResizePointerDown(e, el, h.dir)}
                        className={`absolute h-3 w-3 touch-none rounded-full border-2 border-white bg-indigo-600 shadow-sm ${h.cls}`}
                      />
                    ))}

                    {/* Rotate stalk */}
                    {el.kind !== 'table' && (
                      <div
                        onPointerDown={(e) => handleRotatePointerDown(e, el)}
                        title="Drag to rotate"
                        className="absolute -top-7 left-1/2 flex h-5 w-5 -translate-x-1/2 cursor-grab touch-none items-center justify-center rounded-full border border-indigo-400 bg-white text-indigo-600 shadow-sm"
                      >
                        <RotateCw className="h-3 w-3" />
                      </div>
                    )}
                  </>
                )}
              </div>
            );
          })}
        </div>
      </div>
      </div>
    </div>
  );
}
