import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { PDFDocument } from 'pdf-lib';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
import {
  Undo2,
  Redo2,
  ZoomIn,
  ZoomOut,
  Download,
  Loader2,
  AlertCircle,
  ChevronLeft,
  ChevronRight,
  Ruler,
  RotateCcw,
  Wrench,
  Layers,
  FileStack,
  SlidersHorizontal,
  X,
  FolderOpen,
  Sparkles,
} from 'lucide-react';
import {
  EditorElement,
  EditorFontFamily,
  EditorPage,
  EditorTool,
  HistorySnapshot,
} from '../types/pdfEditor';
import { detectPageElements, runPageOcr } from '../utils/pdfEditorDetect';
import { buildEditedPdf, extractSelectedPagesPdf } from '../utils/pdfEditorExport';
import {
  createId,
  formatBytes,
  sanitizeFilename,
  stripExtension,
  triggerBlobDownload,
} from '../utils/format';
import { Dropzone } from '../components/Dropzone';
import { PdfPreviewModal } from '../components/PdfPreviewModal';
import { EditorWorkspace } from '../components/pdf-editor/EditorWorkspace';
import {
  EditorLeftSidebar,
  LeftSidebarTab,
} from '../components/pdf-editor/EditorLeftSidebar';
import { EditorRightSidebar } from '../components/pdf-editor/EditorRightSidebar';
import { SignatureModal } from '../components/pdf-editor/SignatureModal';
import { ImageCropMiniModal } from '../components/pdf-editor/ImageCropMiniModal';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

interface EditPdfPageProps {
  onNotify: (
    type: 'success' | 'error' | 'info' | 'warning',
    title: string,
    description?: string
  ) => void;
}

type MobileSheet = 'none' | 'tools' | 'layers' | 'pages' | 'properties';

async function bakeCroppedDataUrl(
  imageUrl: string,
  crop: { x: number; y: number; w: number; h: number }
): Promise<string> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      const sx = Math.max(0, Math.round(crop.x * img.naturalWidth));
      const sy = Math.max(0, Math.round(crop.y * img.naturalHeight));
      const sw = Math.max(
        1,
        Math.min(img.naturalWidth - sx, Math.round(crop.w * img.naturalWidth))
      );
      const sh = Math.max(
        1,
        Math.min(img.naturalHeight - sy, Math.round(crop.h * img.naturalHeight))
      );
      const c = document.createElement('canvas');
      c.width = sw;
      c.height = sh;
      const ctx = c.getContext('2d');
      if (!ctx) {
        reject(new Error('Canvas unavailable'));
        return;
      }
      ctx.drawImage(img, sx, sy, sw, sh, 0, 0, sw, sh);
      const out = c.toDataURL('image/png');
      c.width = 0;
      c.height = 0;
      resolve(out);
    };
    img.onerror = () => reject(new Error('Could not load image to crop.'));
    img.src = imageUrl;
  });
}

async function readImageFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const raw = String(reader.result || '');
      if (file.type === 'image/png' || file.type === 'image/jpeg' || file.type === 'image/jpg') {
        resolve(raw);
        return;
      }
      // Convert WebP/GIF/BMP to PNG data URL for universal PDF embedding
      const img = new Image();
      img.onload = () => {
        const c = document.createElement('canvas');
        c.width = img.naturalWidth || 1;
        c.height = img.naturalHeight || 1;
        const ctx = c.getContext('2d')!;
        ctx.drawImage(img, 0, 0);
        const png = c.toDataURL('image/png');
        c.width = 0;
        c.height = 0;
        resolve(png);
      };
      img.onerror = () => resolve(raw);
      img.src = raw;
    };
    reader.onerror = () => reject(new Error('Failed to read image file.'));
    reader.readAsDataURL(file);
  });
}

export function EditPdfPage({ onNotify }: EditPdfPageProps) {
  const [pdfName, setPdfName] = useState('');
  const [sources, setSources] = useState<Record<string, Uint8Array>>({});
  const [pages, setPages] = useState<EditorPage[]>([]);
  const [activePageIdx, setActivePageIdx] = useState(0);
  const [elements, setElements] = useState<EditorElement[]>([]);
  const [initialSnapshot, setInitialSnapshot] = useState<HistorySnapshot | null>(null);
  const [history, setHistory] = useState<HistorySnapshot[]>([]);
  const [future, setFuture] = useState<HistorySnapshot[]>([]);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [clipboard, setClipboard] = useState<EditorElement[]>([]);
  const [editingTextId, setEditingTextId] = useState<string | null>(null);

  const [tool, setTool] = useState<EditorTool>('select');
  const [leftTab, setLeftTab] = useState<LeftSidebarTab>('tools');
  const [mobileSheet, setMobileSheet] = useState<MobileSheet>('none');
  const [showRulers, setShowRulers] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [outputName, setOutputName] = useState('edited-document');
  const [extractIndices, setExtractIndices] = useState<number[]>([]);

  const [defaults, setDefaults] = useState<{
    fontSize: number;
    fontFamily: EditorFontFamily;
    color: string;
    strokeWidth: number;
    opacity: number;
  }>({
    fontSize: 15,
    fontFamily: 'Helvetica',
    color: '#1d4ed8',
    strokeWidth: 2,
    opacity: 1,
  });

  const [ocrLang, setOcrLang] = useState('eng');
  const [isOcrRunning, setIsOcrRunning] = useState(false);
  const [ocrProgress, setOcrProgress] = useState<{ pct: number; status: string } | null>(null);

  const [showSigModal, setShowSigModal] = useState(false);
  const [cropTargetId, setCropTargetId] = useState<string | null>(null);
  const [replaceTargetId, setReplaceTargetId] = useState<string | null>(null);

  const [isLoading, setIsLoading] = useState(false);
  const [loadStatus, setLoadStatus] = useState('');
  const [isAnalyzingPage, setIsAnalyzingPage] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [previewPdf, setPreviewPdf] = useState<{ blob: Blob; filename: string } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const addImgInputRef = useRef<HTMLInputElement | null>(null);
  const replaceImgInputRef = useRef<HTMLInputElement | null>(null);
  const mergePdfInputRef = useRef<HTMLInputElement | null>(null);
  const pagesCleanupRef = useRef<EditorPage[]>([]);
  const analyzingIdsRef = useRef<Set<string>>(new Set());
  pagesCleanupRef.current = pages;

  useEffect(() => {
    return () => {
      pagesCleanupRef.current.forEach((p) => {
        if (p.thumbUrl && p.thumbUrl.startsWith('blob:')) {
          URL.revokeObjectURL(p.thumbUrl);
        }
      });
    };
  }, []);

  const activePage = pages[activePageIdx] ?? null;

  const pageElements = useMemo(
    () => (activePage ? elements.filter((el) => el.pageId === activePage.id) : []),
    [elements, activePage]
  );

  const selectedElements = useMemo(
    () => pageElements.filter((el) => selectedIds.includes(el.id) && !el.deleted),
    [pageElements, selectedIds]
  );

  const pushHistory = useCallback(() => {
    setHistory((h) => [
      ...h.slice(-39),
      { elements: elements.map((e) => ({ ...e })), pages: pages.map((p) => ({ ...p })) },
    ]);
    setFuture([]);
  }, [elements, pages]);

  const handleUndo = useCallback(() => {
    setHistory((h) => {
      if (h.length === 0) return h;
      const prev = h[h.length - 1];
      setFuture((f) => [
        { elements: elements.map((e) => ({ ...e })), pages: pages.map((p) => ({ ...p })) },
        ...f.slice(0, 39),
      ]);
      setElements(prev.elements);
      setPages(prev.pages);
      setSelectedIds([]);
      setEditingTextId(null);
      return h.slice(0, -1);
    });
  }, [elements, pages]);

  const handleRedo = useCallback(() => {
    setFuture((f) => {
      if (f.length === 0) return f;
      const next = f[0];
      setHistory((h) => [
        ...h.slice(-39),
        { elements: elements.map((e) => ({ ...e })), pages: pages.map((p) => ({ ...p })) },
      ]);
      setElements(next.elements);
      setPages(next.pages);
      setSelectedIds([]);
      setEditingTextId(null);
      return f.slice(1);
    });
  }, [elements, pages]);

  // Automatic per-page element detection helper
  const analyzePageIfNeeded = useCallback(
    async (page: EditorPage, srcBytes: Uint8Array) => {
      if (page.analyzed || page.sourceId === 'blank' || page.srcPageIndex < 0) return;
      if (analyzingIdsRef.current.has(page.id)) return;
      analyzingIdsRef.current.add(page.id);
      setIsAnalyzingPage(true);
      let task: ReturnType<typeof pdfjsLib.getDocument> | null = null;
      try {
        task = pdfjsLib.getDocument({ data: srcBytes.slice() });
        const jsDoc = await task.promise;
        const jsPage = await jsDoc.getPage(page.srcPageIndex + 1);
        const res = await detectPageElements(
          jsPage,
          page.id,
          page.rotation,
          srcBytes,
          page.srcPageIndex
        );

        setElements((prev) => {
          // Avoid duplicate injection if already analyzed
          if (prev.some((el) => el.pageId === page.id && el.source === 'native')) return prev;
          return [...res.elements, ...prev];
        });
        setPages((prev) =>
          prev.map((p) =>
            p.id === page.id
              ? {
                  ...p,
                  analyzed: true,
                  isScanned: res.isScanned,
                  annotations: res.annotations,
                  detectedSummary: res.summary,
                }
              : p
          )
        );
      } catch {
        setPages((prev) => prev.map((p) => (p.id === page.id ? { ...p, analyzed: true } : p)));
      } finally {
        analyzingIdsRef.current.delete(page.id);
        setIsAnalyzingPage(false);
        if (task && typeof task.destroy === 'function') {
          await task.destroy().catch(() => {});
        }
      }
    },
    []
  );

  // Ensure active page is automatically analyzed whenever user switches pages
  useEffect(() => {
    if (!activePage || activePage.analyzed || activePage.sourceId === 'blank') return;
    const src = sources[activePage.sourceId];
    if (src) void analyzePageIfNeeded(activePage, src);
  }, [activePage, sources, analyzePageIfNeeded]);

  const loadPdfSourcePages = useCallback(
    async (file: File, sourceId: string) => {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const libDoc = await PDFDocument.load(bytes);
      const count = libDoc.getPageCount();
      const task = pdfjsLib.getDocument({ data: bytes.slice() });
      const jsDoc = await task.promise;
      const loadedPages: EditorPage[] = [];

      for (let i = 0; i < count; i++) {
        setLoadStatus(`Loading page ${i + 1} of ${count}…`);
        const libPage = libDoc.getPage(i);
        const { width, height } = libPage.getSize();
        const jsPage = await jsDoc.getPage(i + 1);
        const vp1 = jsPage.getViewport({ scale: 1 });
        const vp = jsPage.getViewport({
          scale: Math.min(0.65, 130 / Math.max(vp1.width, vp1.height, 1)),
        });
        const c = document.createElement('canvas');
        c.width = Math.max(1, Math.round(vp.width));
        c.height = Math.max(1, Math.round(vp.height));
        const ctx = c.getContext('2d')!;
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, c.width, c.height);
        await jsPage.render({ canvas: c, canvasContext: ctx, viewport: vp }).promise;
        const b = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/jpeg', 0.72));
        c.width = 0;
        c.height = 0;

        loadedPages.push({
          id: createId(),
          sourceId,
          srcPageIndex: i,
          widthPt: width,
          heightPt: height,
          rotation: 0,
          thumbUrl: b ? URL.createObjectURL(b) : '',
          analyzed: false,
          isScanned: false,
          ocrDone: false,
          annotations: [],
        });
      }
      if (typeof task.destroy === 'function') await task.destroy().catch(() => {});
      return { bytes, loadedPages, count };
    },
    []
  );

  const handleUploadPdf = useCallback(
    async (files: File[]) => {
      const f = files[0];
      if (!f) return;
      setIsLoading(true);
      setLoadStatus('Opening PDF…');
      setError(null);
      try {
        const sourceId = createId();
        const { bytes, loadedPages, count } = await loadPdfSourcePages(f, sourceId);

        setLoadStatus('Detecting text, images, tables & shapes on page 1…');
        const firstTask = pdfjsLib.getDocument({ data: bytes.slice() });
        const firstJsDoc = await firstTask.promise;
        const firstJsPage = await firstJsDoc.getPage(1);
        const firstDetect = await detectPageElements(firstJsPage, loadedPages[0].id, 0, bytes, 0);
        if (typeof firstTask.destroy === 'function') await firstTask.destroy().catch(() => {});

        loadedPages[0] = {
          ...loadedPages[0],
          analyzed: true,
          isScanned: firstDetect.isScanned,
          annotations: firstDetect.annotations,
          detectedSummary: firstDetect.summary,
        };

        // Clean up old thumbs
        pagesCleanupRef.current.forEach((p) => {
          if (p.thumbUrl && p.thumbUrl.startsWith('blob:')) URL.revokeObjectURL(p.thumbUrl);
        });

        setPdfName(f.name);
        setOutputName(`${stripExtension(f.name)}-edited`);
        setSources({ [sourceId]: bytes });
        setPages(loadedPages);
        setElements(firstDetect.elements);
        setInitialSnapshot({
          elements: firstDetect.elements.map((e) => ({ ...e })),
          pages: loadedPages.map((p) => ({ ...p })),
        });
        setHistory([]);
        setFuture([]);
        setActivePageIdx(0);
        setSelectedIds([]);
        setExtractIndices([]);
        setEditingTextId(null);
        setZoom(1);
        onNotify(
          'success',
          'PDF analyzed & ready to edit',
          `${f.name} (${count} page${count > 1 ? 's' : ''}) • Detected ${firstDetect.summary.texts} text blocks, ${firstDetect.summary.images} images, ${firstDetect.summary.tables} tables.`
        );
      } catch (err) {
        const rawMsg = err instanceof Error ? err.message : 'Unable to open PDF.';
        const friendly = /encrypt|password/i.test(rawMsg)
          ? 'This PDF is password-protected or encrypted. Please unlock it before editing.'
          : 'Unable to read this PDF. It may be corrupted or not a valid PDF file.';
        setError(friendly);
        onNotify('error', 'Could not open PDF', friendly);
      } finally {
        setIsLoading(false);
        setLoadStatus('');
      }
    },
    [loadPdfSourcePages, onNotify]
  );

  const handleMergeAdditionalPdf = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setIsLoading(true);
    setLoadStatus(`Merging ${file.name}…`);
    try {
      const sourceId = createId();
      const { bytes, loadedPages, count } = await loadPdfSourcePages(file, sourceId);
      pushHistory();
      setSources((prev) => ({ ...prev, [sourceId]: bytes }));
      setPages((prev) => [...prev, ...loadedPages]);
      onNotify('success', 'PDF merged into editor', `Added ${count} page${count > 1 ? 's' : ''} from ${file.name}.`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not merge PDF.';
      onNotify('error', 'Merge failed', /encrypt|password/i.test(msg) ? 'Merged PDF is password-protected.' : msg);
    } finally {
      setIsLoading(false);
      setLoadStatus('');
    }
  };

  const handleClearOcr = useCallback(() => {
    if (!activePage) return;
    pushHistory();
    setElements((prev) => prev.filter((e) => !(e.pageId === activePage.id && e.source === 'ocr')));
    setPages((prev) =>
      prev.map((p) =>
        p.id === activePage.id
          ? { ...p, ocrDone: false, ocrLanguage: undefined, ocrConfidence: undefined }
          : p
      )
    );
    setSelectedIds([]);
    onNotify('info', 'OCR overlay cleared', 'Only native PDF elements remain on this page.');
  }, [activePage, pushHistory, onNotify]);

  const handleEraseArea = useCallback(
    (x: number, y: number, w: number, h: number, bgHex: string) => {
      if (!activePage) return;
      pushHistory();
      const id = createId();
      setElements((prev) => [
        ...prev,
        {
          id,
          pageId: activePage.id,
          kind: 'rect',
          source: 'user',
          label: 'Erased Spot',
          x,
          y,
          w,
          h,
          color: bgHex,
          fillColor: bgHex,
          strokeColor: 'transparent',
          strokeWidth: 0,
          opacity: 1,
        },
      ]);
      onNotify('success', 'Area erased', 'Drag another spot or press Ctrl+Z to undo.');
    },
    [activePage, pushHistory, onNotify]
  );

  const handleRunOcr = useCallback(async () => {
    if (!activePage || activePage.sourceId === 'blank') return;
    const src = sources[activePage.sourceId];
    if (!src) return;
    setIsOcrRunning(true);
    setOcrProgress({ pct: 5, status: 'Initializing…' });
    let task: ReturnType<typeof pdfjsLib.getDocument> | null = null;
    try {
      task = pdfjsLib.getDocument({ data: src.slice() });
      const jsDoc = await task.promise;
      const jsPage = await jsDoc.getPage(activePage.srcPageIndex + 1);
      const { elements: ocrEls, avgConfidence } = await runPageOcr(
        jsPage,
        activePage.id,
        activePage.rotation,
        ocrLang,
        (pct, status) => setOcrProgress({ pct, status })
      );
      pushHistory();
      setElements((prev) => [
        ...prev.filter((e) => !(e.pageId === activePage.id && e.source === 'ocr')),
        ...ocrEls,
      ]);
      setPages((prev) =>
        prev.map((p) =>
          p.id === activePage.id
            ? { ...p, ocrDone: true, ocrLanguage: ocrLang, ocrConfidence: avgConfidence }
            : p
        )
      );
      onNotify(
        'success',
        'OCR complete',
        `Recognized ${ocrEls.length} editable text lines (${avgConfidence}% avg confidence).`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'OCR failed.';
      onNotify('error', 'OCR failed', msg);
    } finally {
      setIsOcrRunning(false);
      setOcrProgress(null);
      if (task && typeof task.destroy === 'function') await task.destroy().catch(() => {});
    }
  }, [activePage, sources, ocrLang, pushHistory, onNotify]);

  const handleUpdateElement = useCallback(
    (id: string, patch: Partial<EditorElement>, recordHistory = false) => {
      if (recordHistory) pushHistory();
      setElements((prev) =>
        prev.map((el) => (el.id === id ? { ...el, ...patch } : el))
      );
    },
    [pushHistory]
  );

  const handleCreateElementAt = useCallback(
    (x: number, y: number, w?: number, h?: number): string | null => {
      if (!activePage) return null;
      pushHistory();
      const id = createId();

      if (tool === 'text') {
        const boxW = w ?? 0.44;
        const boxH = h ?? 0.08;
        const el: EditorElement = {
          id,
          pageId: activePage.id,
          kind: 'text',
          source: 'user',
          label: 'Text Box',
          textRole: 'custom',
          x: Math.max(0.02, Math.min(0.98 - boxW, x)),
          y: Math.max(0.02, Math.min(0.95 - boxH, y)),
          w: boxW,
          h: boxH,
          text: '',
          color: defaults.color,
          fontSize: defaults.fontSize,
          fontFamily: defaults.fontFamily,
          bold: false,
          italic: false,
          underline: false,
          align: 'left',
          lineHeight: 1.25,
          letterSpacing: 0,
          opacity: defaults.opacity,
        };
        setElements((prev) => [...prev, el]);
        setSelectedIds([id]);
        return id;
      }

      if (tool === 'table') {
        const rows = 3;
        const cols = 3;
        const el: EditorElement = {
          id,
          pageId: activePage.id,
          kind: 'table',
          source: 'user',
          label: 'Table (3×3)',
          x: Math.min(0.45, x),
          y: Math.min(0.72, y),
          w: 0.52,
          h: 0.2,
          color: '#0f172a',
          opacity: 1,
          table: {
            rows,
            cols,
            cells: Array.from({ length: rows }, (_, r) =>
              Array.from({ length: cols }, (_, c) => ({
                text: r === 0 ? `Header ${c + 1}` : `Cell ${r},${c + 1}`,
                color: '#0f172a',
                bgColor: r === 0 ? '#eef2ff' : 'transparent',
                fontSize: 9.5,
                bold: r === 0,
                align: 'left',
              }))
            ),
            colWidths: [1 / 3, 1 / 3, 1 / 3],
            rowHeights: [1 / 3, 1 / 3, 1 / 3],
            borderColor: '#94a3b8',
            borderWidth: 1,
          },
        };
        setElements((prev) => [...prev, el]);
        setSelectedIds([id]);
        return id;
      }

      if (tool === 'note') {
        const el: EditorElement = {
          id,
          pageId: activePage.id,
          kind: 'note',
          source: 'user',
          label: 'Comment Note',
          x: Math.min(0.76, x),
          y: Math.min(0.88, y),
          w: 0.22,
          h: 0.1,
          text: 'Write a comment…',
          color: '#1e293b',
          fillColor: '#fef08a',
          opacity: 0.96,
        };
        setElements((prev) => [...prev, el]);
        setSelectedIds([id]);
        return id;
      }

      if (tool === 'highlight') {
        const el: EditorElement = {
          id,
          pageId: activePage.id,
          kind: 'highlight',
          source: 'user',
          label: 'Highlight',
          x: Math.min(0.75, x),
          y: Math.min(0.95, y),
          w: 0.24,
          h: 0.032,
          color: '#facc15',
          fillColor: '#facc15',
          opacity: 0.36,
        };
        setElements((prev) => [...prev, el]);
        setSelectedIds([id]);
        return id;
      }

      if (
        tool === 'rect' ||
        tool === 'circle' ||
        tool === 'line' ||
        tool === 'arrow' ||
        tool === 'triangle' ||
        tool === 'diamond' ||
        tool === 'star'
      ) {
        const isLinear = tool === 'line' || tool === 'arrow';
        const el: EditorElement = {
          id,
          pageId: activePage.id,
          kind: tool,
          source: 'user',
          label: tool.charAt(0).toUpperCase() + tool.slice(1),
          x: Math.min(0.78, x),
          y: Math.min(0.88, y),
          w: isLinear ? 0.24 : 0.18,
          h: isLinear ? 0.025 : 0.12,
          color: defaults.color,
          fillColor: '',
          strokeColor: defaults.color,
          strokeWidth: defaults.strokeWidth,
          opacity: defaults.opacity,
        };
        setElements((prev) => [...prev, el]);
        setSelectedIds([id]);
        return id;
      }

      return null;
    },
    [activePage, tool, defaults, pushHistory]
  );

  const handleBeginDrawPoint = useCallback(
    (x: number, y: number): string | null => {
      if (!activePage) return null;
      pushHistory();
      const id = createId();
      setElements((prev) => [
        ...prev,
        {
          id,
          pageId: activePage.id,
          kind: 'draw',
          source: 'user',
          label: 'Freehand Drawing',
          x: 0,
          y: 0,
          w: 0,
          h: 0,
          color: defaults.color,
          strokeColor: defaults.color,
          strokeWidth: defaults.strokeWidth,
          opacity: defaults.opacity,
          points: [{ x, y }],
        },
      ]);
      return id;
    },
    [activePage, defaults, pushHistory]
  );

  const handleAppendDrawPoint = useCallback((id: string, x: number, y: number) => {
    setElements((prev) =>
      prev.map((el) =>
        el.id === id ? { ...el, points: [...(el.points || []), { x, y }] } : el
      )
    );
  }, []);

  const handleDeleteIds = useCallback(
    (ids: string[]) => {
      if (ids.length === 0) return;
      pushHistory();
      setElements((prev) =>
        prev
          .map((el) => {
            if (!ids.includes(el.id)) return el;
            // Native / OCR items become tombstones so export genuinely strips them from the PDF stream!
            if (el.source === 'native' || el.source === 'ocr') {
              return { ...el, deleted: true };
            }
            return null;
          })
          .filter((el): el is EditorElement => el !== null)
      );
      setSelectedIds((prev) => prev.filter((id) => !ids.includes(id)));
      setEditingTextId(null);
    },
    [pushHistory]
  );

  const handleDuplicateSelected = useCallback(() => {
    if (selectedElements.length === 0) return;
    pushHistory();
    const copies = selectedElements.map((el) => ({
      ...el,
      id: createId(),
      source: 'user' as const,
      original: undefined,
      modified: false,
      deleted: false,
      locked: false,
      label: `${el.label} Copy`,
      x: Math.min(0.92, el.x + 0.025),
      y: Math.min(0.92, el.y + 0.025),
    }));
    setElements((prev) => [...prev, ...copies]);
    setSelectedIds(copies.map((c) => c.id));
  }, [selectedElements, pushHistory]);

  const handleCopySelected = useCallback(() => {
    if (selectedElements.length === 0) return;
    setClipboard(selectedElements.map((e) => ({ ...e })));
    onNotify('info', 'Copied', `${selectedElements.length} item(s) copied.`);
  }, [selectedElements, onNotify]);

  const handlePasteClipboard = useCallback(() => {
    if (!activePage || clipboard.length === 0) return;
    pushHistory();
    const pasted = clipboard.map((el) => ({
      ...el,
      id: createId(),
      pageId: activePage.id,
      source: 'user' as const,
      original: undefined,
      modified: false,
      deleted: false,
      locked: false,
      x: Math.min(0.92, el.x + 0.03),
      y: Math.min(0.92, el.y + 0.03),
    }));
    setElements((prev) => [...prev, ...pasted]);
    setSelectedIds(pasted.map((p) => p.id));
  }, [activePage, clipboard, pushHistory]);

  const handleReorderSelected = useCallback(
    (dir: 'front' | 'back') => {
      if (selectedIds.length === 0) return;
      pushHistory();
      setElements((prev) => {
        const picked = prev.filter((e) => selectedIds.includes(e.id));
        const rest = prev.filter((e) => !selectedIds.includes(e.id));
        return dir === 'front' ? [...rest, ...picked] : [...picked, ...rest];
      });
    },
    [selectedIds, pushHistory]
  );

  const handleToggleLockSelected = useCallback(() => {
    if (selectedIds.length === 0) return;
    pushHistory();
    const anyUnlocked = selectedElements.some((e) => !e.locked);
    setElements((prev) =>
      prev.map((e) => (selectedIds.includes(e.id) ? { ...e, locked: anyUnlocked } : e))
    );
  }, [selectedIds, selectedElements, pushHistory]);

  const handleAddImageFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !activePage) return;
    try {
      const dataUrl = await readImageFileAsDataUrl(file);
      pushHistory();
      const id = createId();
      setElements((prev) => [
        ...prev,
        {
          id,
          pageId: activePage.id,
          kind: 'image',
          source: 'user',
          label: file.name.slice(0, 24),
          imageRole: 'image',
          x: 0.22,
          y: 0.22,
          w: 0.34,
          h: 0.22,
          color: '#000000',
          imageUrl: dataUrl,
          imageType: file.type === 'image/jpeg' ? 'image/jpeg' : 'image/png',
          opacity: 1,
          aspectLocked: true,
        },
      ]);
      setSelectedIds([id]);
      setTool('select');
    } catch {
      onNotify('error', 'Image failed', 'Could not load that image file.');
    }
  };

  const handleReplaceImageFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    const targetId = replaceTargetId;
    setReplaceTargetId(null);
    if (!file || !targetId) return;
    try {
      const dataUrl = await readImageFileAsDataUrl(file);
      pushHistory();
      // Keep original position & dimensions by default!
      setElements((prev) =>
        prev.map((el) =>
          el.id === targetId
            ? {
                ...el,
                imageUrl: dataUrl,
                imageType: file.type === 'image/jpeg' ? 'image/jpeg' : 'image/png',
                crop: undefined,
                modified: true,
              }
            : el
        )
      );
      onNotify('success', 'Image replaced', 'Kept the original position and size.');
    } catch {
      onNotify('error', 'Replace failed', 'Could not load replacement image.');
    }
  };

  const handleApplyCrop = async (crop: { x: number; y: number; w: number; h: number }) => {
    const targetId = cropTargetId;
    setCropTargetId(null);
    if (!targetId) return;
    const el = elements.find((item) => item.id === targetId);
    if (!el || !el.imageUrl) return;
    try {
      const croppedUrl = await bakeCroppedDataUrl(el.imageUrl, crop);
      pushHistory();
      setElements((prev) =>
        prev.map((item) =>
          item.id === targetId
            ? {
                ...item,
                imageUrl: croppedUrl,
                imageType: 'image/png',
                crop: undefined,
                modified: true,
              }
            : item
        )
      );
      onNotify('success', 'Image cropped');
    } catch {
      onNotify('error', 'Crop failed', 'Unable to crop that image.');
    }
  };

  const handleAddStamp = (label: string, chosenColor?: string) => {
    if (!activePage) return;
    pushHistory();
    const id = createId();
    const color =
      chosenColor ??
      (label === 'APPROVED' ? '#16a34a' : label === 'REJECTED' ? '#dc2626' : '#4f46e5');
    setElements((prev) => [
      ...prev,
      {
        id,
        pageId: activePage.id,
        kind: 'stamp',
        source: 'user',
        label: `Stamp: ${label}`,
        x: 0.3,
        y: 0.14,
        w: 0.28,
        h: 0.065,
        text: label,
        color,
        fontSize: 18,
        bold: true,
        opacity: 0.9,
      },
    ]);
    setSelectedIds([id]);
    setMobileSheet('none');
  };

  const handleInsertSignature = (dataUrl: string) => {
    if (!activePage) return;
    pushHistory();
    const id = createId();
    setElements((prev) => [
      ...prev,
      {
        id,
        pageId: activePage.id,
        kind: 'image',
        source: 'user',
        label: 'Signature',
        imageRole: 'signature',
        x: 0.56,
        y: 0.78,
        w: 0.28,
        h: 0.1,
        color: '#000000',
        imageUrl: dataUrl,
        imageType: 'image/png',
        opacity: 1,
        aspectLocked: true,
      },
    ]);
    setSelectedIds([id]);
    setShowSigModal(false);
    setMobileSheet('none');
  };

  // Page management helpers
  const handleAddBlankPage = () => {
    pushHistory();
    const refPage = activePage;
    const newPage: EditorPage = {
      id: createId(),
      sourceId: 'blank',
      srcPageIndex: -1,
      widthPt: refPage?.widthPt ?? 595.28,
      heightPt: refPage?.heightPt ?? 841.89,
      rotation: 0,
      thumbUrl: '',
      analyzed: true,
      isScanned: false,
      ocrDone: false,
      annotations: [],
      bgColor: '#ffffff',
    };
    setPages((prev) => {
      const next = [...prev];
      next.splice(activePageIdx + 1, 0, newPage);
      return next;
    });
    setActivePageIdx(activePageIdx + 1);
    setSelectedIds([]);
  };

  const rotatePage = (idx: number, delta: number) => {
    pushHistory();
    setPages((prev) =>
      prev.map((p, i) =>
        i === idx
          ? {
              ...p,
              rotation: (((p.rotation + delta) % 360) + 360) % 360,
              analyzed: p.sourceId === 'blank',
            }
          : p
      )
    );
  };

  const flipPageOrientation = (idx: number) => {
    rotatePage(idx, 90);
  };

  const duplicatePage = (idx: number) => {
    pushHistory();
    const src = pages[idx];
    const copyId = createId();
    const copy: EditorPage = { ...src, id: copyId };
    const srcEls = elements.filter((e) => e.pageId === src.id);
    const copiedEls = srcEls.map((e) => ({ ...e, id: createId(), pageId: copyId }));
    setPages((prev) => {
      const next = [...prev];
      next.splice(idx + 1, 0, copy);
      return next;
    });
    setElements((prev) => [...prev, ...copiedEls]);
    setActivePageIdx(idx + 1);
  };

  const deletePage = (idx: number) => {
    if (pages.length <= 1) {
      onNotify('warning', 'Cannot delete the last remaining page.');
      return;
    }
    pushHistory();
    const target = pages[idx];
    setPages((prev) => prev.filter((_, i) => i !== idx));
    setElements((prev) => prev.filter((e) => e.pageId !== target.id));
    setExtractIndices((prev) => prev.filter((i) => i !== idx).map((i) => (i > idx ? i - 1 : i)));
    setActivePageIdx(Math.max(0, idx - 1));
    setSelectedIds([]);
  };

  const movePage = (idx: number, dir: -1 | 1) => {
    const target = idx + dir;
    if (target < 0 || target >= pages.length) return;
    pushHistory();
    setPages((prev) => {
      const next = [...prev];
      const [m] = next.splice(idx, 1);
      next.splice(target, 0, m);
      return next;
    });
    setActivePageIdx(target);
  };

  const handleExtractSelected = async () => {
    if (extractIndices.length === 0) return;
    setIsSaving(true);
    try {
      const sorted = [...extractIndices].sort((a, b) => a - b);
      const blob = await extractSelectedPagesPdf(sources, pages, sorted, elements);
      const fname = `${sanitizeFilename(outputName, 'edited')}-extracted.pdf`;
      setPreviewPdf({ blob, filename: fname });
      onNotify('success', 'Selected pages ready', `${sorted.length} page(s) • ${formatBytes(blob.size)}`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Extract failed.';
      onNotify('error', 'Extract failed', msg);
    } finally {
      setIsSaving(false);
    }
  };

  const handleResetAll = () => {
    if (!initialSnapshot) return;
    pushHistory();
    setElements(initialSnapshot.elements.map((e) => ({ ...e })));
    setPages(initialSnapshot.pages.map((p) => ({ ...p })));
    setSelectedIds([]);
    setEditingTextId(null);
    setActivePageIdx(0);
    onNotify('info', 'Changes reset', 'Restored the PDF to its initial loaded state.');
  };

  const handleSavePdf = async () => {
    if (pages.length === 0) return;
    setIsSaving(true);
    setEditingTextId(null);
    try {
      const { blob, stats } = await buildEditedPdf(sources, pages, elements);
      const filename = `${sanitizeFilename(outputName, 'edited')}.pdf`;
      setPreviewPdf({ blob, filename });

      const parts: string[] = [];
      if (stats.streamTextRemoved > 0) parts.push(`${stats.streamTextRemoved} text stream edit(s)`);
      if (stats.streamImagesRemoved > 0) parts.push(`${stats.streamImagesRemoved} image stream edit(s)`);
      if (stats.streamShapesRemoved > 0) parts.push(`${stats.streamShapesRemoved} shape edit(s)`);
      if (stats.streamTextFallback > 0) parts.push(`${stats.streamTextFallback} safe fallback mask(s)`);
      const detail =
        parts.length > 0
          ? `${filename} • ${formatBytes(blob.size)} (${parts.join(', ')})`
          : `${filename} • ${formatBytes(blob.size)}`;
      onNotify('success', 'Edited PDF ready to view', detail);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to save PDF.';
      setError(msg);
      onNotify('error', 'Save failed', msg);
    } finally {
      setIsSaving(false);
    }
  };

  // Keyboard shortcuts
  useEffect(() => {
    if (pages.length === 0) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      const isTyping = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        if (isTyping) return;
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        if (isTyping) return;
        e.preventDefault();
        handleRedo();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'c' && !isTyping) {
        handleCopySelected();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'v' && !isTyping) {
        handlePasteClipboard();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'd' && !isTyping) {
        e.preventDefault();
        handleDuplicateSelected();
        return;
      }
      if ((e.key === 'Delete' || e.key === 'Backspace') && !isTyping && selectedIds.length > 0) {
        e.preventDefault();
        handleDeleteIds(selectedIds);
        return;
      }
      if (e.key === 'Escape') {
        setSelectedIds([]);
        setEditingTextId(null);
        setMobileSheet('none');
      }
      if (!isTyping && selectedIds.length > 0 && ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)) {
        e.preventDefault();
        const step = e.shiftKey ? 0.02 : 0.005;
        const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
        const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
        setElements((prev) =>
          prev.map((el) =>
            selectedIds.includes(el.id) && !el.locked
              ? {
                  ...el,
                  x: Math.min(0.98, Math.max(0, el.x + dx)),
                  y: Math.min(0.98, Math.max(0, el.y + dy)),
                  modified: true,
                }
              : el
          )
        );
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    pages.length,
    selectedIds,
    handleUndo,
    handleRedo,
    handleCopySelected,
    handlePasteClipboard,
    handleDuplicateSelected,
    handleDeleteIds,
  ]);

  const cropTarget = cropTargetId ? elements.find((e) => e.id === cropTargetId) : null;

  const sidebarSharedProps = {
    activeTab: leftTab,
    onChangeTab: setLeftTab,
    tool,
    onSelectTool: (t: EditorTool) => {
      setTool(t);
      if (t === 'edit-text' || t === 'edit-image' || t === 'draw' || t === 'text' || t === 'table' || t === 'highlight' || t === 'note' || t === 'eraser' || t === 'rect' || t === 'circle' || t === 'line' || t === 'arrow' || t === 'triangle' || t === 'diamond' || t === 'star') {
        setMobileSheet('none');
      }
    },
    onTriggerAddImage: () => addImgInputRef.current?.click(),
    onTriggerAddStamp: handleAddStamp,
    onOpenSignature: () => setShowSigModal(true),
    onAddBlankPage: handleAddBlankPage,
    onTriggerMergePdf: () => mergePdfInputRef.current?.click(),
    onRunOcr: () => void handleRunOcr(),
    onClearOcr: handleClearOcr,
    ocrLang,
    onChangeOcrLang: setOcrLang,
    isOcrRunning,
    ocrProgress,
    activePage,
    pageElements,
    selectedIds,
    onSelectElement: (id: string) => {
      setSelectedIds([id]);
      setMobileSheet('properties');
    },
    onToggleLock: (id: string) => {
      pushHistory();
      setElements((prev) => prev.map((e) => (e.id === id ? { ...e, locked: !e.locked } : e)));
    },
    onToggleHide: (id: string) => {
      pushHistory();
      setElements((prev) => prev.map((e) => (e.id === id ? { ...e, hidden: !e.hidden } : e)));
    },
    onDeleteElement: (id: string) => handleDeleteIds([id]),
    pages,
    activePageIdx,
    onSelectPage: (idx: number) => {
      setActivePageIdx(idx);
      setSelectedIds([]);
      setEditingTextId(null);
      setMobileSheet('none');
    },
    onRotatePage: rotatePage,
    onDuplicatePage: duplicatePage,
    onDeletePage: deletePage,
    onMovePage: movePage,
    onFlipPageOrientation: flipPageOrientation,
    extractIndices,
    onToggleExtractIndex: (idx: number) =>
      setExtractIndices((prev) =>
        prev.includes(idx) ? prev.filter((i) => i !== idx) : [...prev, idx]
      ),
    onExtractSelected: () => void handleExtractSelected(),
  };

  const rightPanelNode = (
    <EditorRightSidebar
      page={activePage}
      selectedElements={selectedElements}
      defaultFontSize={defaults.fontSize}
      defaultFontFamily={defaults.fontFamily}
      defaultColor={defaults.color}
      defaultStrokeWidth={defaults.strokeWidth}
      defaultOpacity={defaults.opacity}
      onChangeDefaults={(patch) => setDefaults((d) => ({ ...d, ...patch }))}
      onUpdateElement={handleUpdateElement}
      onDuplicateSelected={handleDuplicateSelected}
      onDeleteSelected={() => handleDeleteIds(selectedIds)}
      onToggleLockSelected={handleToggleLockSelected}
      onReorderSelected={handleReorderSelected}
      onOpenCropImage={(id) => setCropTargetId(id)}
      onTriggerReplaceImage={(id) => {
        setReplaceTargetId(id);
        replaceImgInputRef.current?.click();
      }}
    />
  );

  return (
    <div className="mx-auto max-w-[1520px] px-3 py-5 pb-24 sm:px-6 sm:py-6 lg:pb-8">
      <input
        ref={addImgInputRef}
        type="file"
        accept=".jpg,.jpeg,.png,.webp,.gif,.bmp,image/*"
        onChange={handleAddImageFile}
        className="sr-only"
      />
      <input
        ref={replaceImgInputRef}
        type="file"
        accept=".jpg,.jpeg,.png,.webp,.gif,.bmp,image/*"
        onChange={handleReplaceImageFile}
        className="sr-only"
      />
      <input
        ref={mergePdfInputRef}
        type="file"
        accept=".pdf,application/pdf"
        onChange={handleMergeAdditionalPdf}
        className="sr-only"
      />

      {showSigModal && (
        <SignatureModal
          onClose={() => setShowSigModal(false)}
          onInsert={handleInsertSignature}
        />
      )}

      {cropTarget && cropTarget.imageUrl && (
        <ImageCropMiniModal
          imageUrl={cropTarget.imageUrl}
          initialCrop={cropTarget.crop}
          onClose={() => setCropTargetId(null)}
          onApply={(c) => void handleApplyCrop(c)}
        />
      )}

      {pages.length === 0 ? (
        <div className="mx-auto max-w-3xl py-8">
          <div className="mb-3 inline-flex items-center gap-1.5 rounded-full border border-indigo-200 bg-indigo-50 px-3 py-1 text-xs font-semibold text-indigo-700">
            <Sparkles className="h-3.5 w-3.5" />
            Smart Element Detection + OCR
          </div>
          <h1 className="mb-2 text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl">
            Edit PDF
          </h1>
          <p className="mb-6 text-sm leading-relaxed text-slate-600">
            Click directly on existing PDF text, images, shapes, and tables to edit, move, crop,
            replace, or delete them — plus OCR support for scanned documents.
          </p>
          {error && (
            <div className="mb-4 flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}
          <Dropzone
            accept=".pdf,application/pdf"
            multiple={false}
            onFilesSelected={handleUploadPdf}
            disabled={isLoading}
            title={isLoading ? loadStatus || 'Analyzing PDF…' : 'Drop a PDF file here to start editing'}
            subtitle="Automatically detects headings, paragraphs, images, tables, vector boxes & scanned pages — 100% private in your browser"
          />
          <div className="mt-6 grid grid-cols-2 gap-3 text-xs text-slate-600 sm:grid-cols-4">
            {[
              { title: 'Edit Text', desc: 'Click & edit existing words directly' },
              { title: 'Edit Images', desc: 'Move, crop, flip or replace images' },
              { title: 'Tables & Shapes', desc: 'Edit cells, borders & vector boxes' },
              { title: 'Scanned OCR', desc: 'Recognize text on scanned PDFs' },
            ].map((item) => (
              <div key={item.title} className="rounded-xl border border-slate-200 bg-white p-3">
                <p className="font-bold text-slate-900">{item.title}</p>
                <p className="mt-0.5 text-[11px] text-slate-500">{item.desc}</p>
              </div>
            ))}
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          {/* Top Compact Bar */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-slate-200 bg-white p-2.5 shadow-sm">
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  setPages([]);
                  setElements([]);
                  setSources({});
                  setSelectedIds([]);
                  setHistory([]);
                  setFuture([]);
                  setError(null);
                }}
                title="Open another PDF"
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
              >
                <FolderOpen className="h-3.5 w-3.5" />
                <span className="hidden max-w-[140px] truncate sm:inline">{pdfName || 'Open'}</span>
              </button>

              <span className="h-5 w-px bg-slate-200" />

              <button
                type="button"
                onClick={handleUndo}
                disabled={history.length === 0}
                title="Undo (Ctrl+Z)"
                className="rounded-lg p-1.5 text-slate-600 hover:bg-slate-100 disabled:opacity-35"
              >
                <Undo2 className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={handleRedo}
                disabled={future.length === 0}
                title="Redo (Ctrl+Y)"
                className="rounded-lg p-1.5 text-slate-600 hover:bg-slate-100 disabled:opacity-35"
              >
                <Redo2 className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={handleResetAll}
                title="Reset all changes"
                className="rounded-lg p-1.5 text-slate-600 hover:bg-slate-100"
              >
                <RotateCcw className="h-4 w-4" />
              </button>

              <span className="hidden h-5 w-px bg-slate-200 sm:inline-block" />

              <div className="flex items-center gap-0.5">
                <button
                  type="button"
                  onClick={() => setZoom((z) => Math.max(0.45, Math.round((z - 0.15) * 100) / 100))}
                  className="rounded-lg p-1.5 text-slate-600 hover:bg-slate-100"
                  title="Zoom out"
                >
                  <ZoomOut className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setZoom(1)}
                  className="min-w-[44px] rounded-lg px-1 py-1 text-center text-[11px] font-semibold text-slate-700 hover:bg-slate-100"
                  title="Reset zoom"
                >
                  {Math.round(zoom * 100)}%
                </button>
                <button
                  type="button"
                  onClick={() => setZoom((z) => Math.min(2.5, Math.round((z + 0.15) * 100) / 100))}
                  className="rounded-lg p-1.5 text-slate-600 hover:bg-slate-100"
                  title="Zoom in"
                >
                  <ZoomIn className="h-4 w-4" />
                </button>
              </div>

              <button
                type="button"
                onClick={() => setShowRulers((r) => !r)}
                title="Toggle page rulers"
                className={`hidden rounded-lg p-1.5 sm:inline-flex ${
                  showRulers
                    ? 'bg-indigo-50 text-indigo-700'
                    : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                <Ruler className="h-4 w-4" />
              </button>

              <span className="hidden h-5 w-px bg-slate-200 md:inline-block" />

              {/* Page stepper */}
              <div className="flex items-center gap-0.5 text-xs font-semibold text-slate-700">
                <button
                  type="button"
                  disabled={activePageIdx <= 0}
                  onClick={() => {
                    setActivePageIdx((i) => Math.max(0, i - 1));
                    setSelectedIds([]);
                  }}
                  className="rounded-lg p-1 hover:bg-slate-100 disabled:opacity-35"
                  title="Previous page"
                >
                  <ChevronLeft className="h-4 w-4" />
                </button>
                <span className="px-1 text-[11px]">
                  {activePageIdx + 1} / {pages.length}
                </span>
                <button
                  type="button"
                  disabled={activePageIdx >= pages.length - 1}
                  onClick={() => {
                    setActivePageIdx((i) => Math.min(pages.length - 1, i + 1));
                    setSelectedIds([]);
                  }}
                  className="rounded-lg p-1 hover:bg-slate-100 disabled:opacity-35"
                  title="Next page"
                >
                  <ChevronRight className="h-4 w-4" />
                </button>
              </div>

              {isAnalyzingPage && (
                <span className="inline-flex items-center gap-1 rounded-full bg-indigo-50 px-2 py-0.5 text-[10px] font-semibold text-indigo-700">
                  <Loader2 className="h-3 w-3 animate-spin" />
                  Detecting…
                </span>
              )}
            </div>

            <div className="flex items-center gap-2">
              <input
                type="text"
                value={outputName}
                onChange={(e) => setOutputName(e.target.value)}
                aria-label="Output PDF filename"
                className="hidden w-40 rounded-xl border border-slate-300 px-2.5 py-1.5 text-xs outline-none focus:border-indigo-500 xl:block"
              />
              <button
                type="button"
                onClick={handleSavePdf}
                disabled={isSaving}
                className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white shadow-xs hover:bg-indigo-700 disabled:opacity-60"
              >
                {isSaving ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Download className="h-3.5 w-3.5" />
                )}
                <span className="hidden sm:inline">Preview &amp; Save PDF</span>
                <span className="sm:hidden">Save</span>
              </button>
            </div>
          </div>

          {/* 3-Panel Desktop / Prominent Workspace Mobile-Tablet */}
          <div className="flex flex-col gap-3 lg:flex-row lg:items-start">
            {/* Desktop Left Sidebar */}
            <aside className="hidden h-[calc(100vh-11rem)] w-64 shrink-0 overflow-hidden rounded-2xl border border-slate-200 bg-white p-3 shadow-sm lg:flex lg:flex-col xl:w-72">
              <EditorLeftSidebar {...sidebarSharedProps} />
            </aside>

            {/* Center Workspace */}
            <div className="min-w-0 flex-1">
              <EditorWorkspace
                sources={sources}
                page={activePage}
                elements={pageElements}
                selectedIds={selectedIds}
                tool={tool}
                zoom={zoom}
                showRulers={showRulers}
                editingTextId={editingTextId}
                onSetZoom={setZoom}
                onSelect={setSelectedIds}
                onStartEditText={setEditingTextId}
                onUpdateElement={handleUpdateElement}
                onBeforeMutate={pushHistory}
                onCreateElementAt={handleCreateElementAt}
                onDeleteElement={(id) => handleDeleteIds([id])}
                onEraseArea={handleEraseArea}
                onBeginDrawPoint={handleBeginDrawPoint}
                onAppendDrawPoint={handleAppendDrawPoint}
                onSelectTool={setTool}
                onRunOcr={() => void handleRunOcr()}
                isOcrRunning={isOcrRunning}
                ocrProgress={ocrProgress}
              />
            </div>

            {/* Desktop Right Properties Sidebar */}
            <aside className="hidden h-[calc(100vh-11rem)] w-64 shrink-0 overflow-y-auto rounded-2xl border border-slate-200 bg-white p-3.5 shadow-sm lg:block xl:w-72">
              <h2 className="mb-3 text-sm font-bold text-slate-900">Properties</h2>
              {rightPanelNode}
            </aside>
          </div>
        </div>
      )}

      {/* Mobile / Tablet Bottom Toolbar & Collapsible Bottom Sheets (< 1024px) */}
      {pages.length > 0 && (
        <>
          <div className="fixed inset-x-0 bottom-0 z-30 border-t border-slate-200 bg-white/95 px-2 pt-2 pb-[calc(0.5rem+env(safe-area-inset-bottom))] shadow-[0_-4px_20px_rgba(15,23,42,0.08)] backdrop-blur-sm lg:hidden">
            <div className="mx-auto grid max-w-lg grid-cols-5 gap-1">
              {(
                [
                  { id: 'tools', label: 'Tools', icon: Wrench },
                  { id: 'layers', label: 'Layers', icon: Layers },
                  { id: 'pages', label: 'Pages', icon: FileStack },
                  { id: 'properties', label: selectedIds.length > 0 ? 'Edit' : 'Style', icon: SlidersHorizontal },
                ] as { id: MobileSheet; label: string; icon: typeof Wrench }[]
              ).map((item) => {
                const Icon = item.icon;
                const active = mobileSheet === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      if (item.id === 'tools' || item.id === 'layers' || item.id === 'pages') {
                        setLeftTab(item.id);
                      }
                      setMobileSheet((prev) => (prev === item.id ? 'none' : item.id));
                    }}
                    className={`flex flex-col items-center justify-center gap-0.5 rounded-xl py-1.5 text-[10px] font-semibold transition ${
                      active
                        ? 'bg-indigo-50 text-indigo-700'
                        : 'text-slate-600 hover:bg-slate-100'
                    }`}
                  >
                    <Icon className="h-4 w-4" />
                    {item.label}
                  </button>
                );
              })}

              <button
                type="button"
                onClick={handleSavePdf}
                disabled={isSaving}
                className="flex flex-col items-center justify-center gap-0.5 rounded-xl bg-indigo-600 py-1.5 text-[10px] font-semibold text-white hover:bg-indigo-700 disabled:opacity-60"
              >
                {isSaving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
                Save
              </button>
            </div>
          </div>

          {mobileSheet !== 'none' && (
            <>
              <div
                aria-hidden="true"
                onClick={() => setMobileSheet('none')}
                className="fixed inset-0 z-[45] bg-slate-950/35 lg:hidden"
              />
              <div className="fixed inset-x-0 bottom-0 z-[46] flex max-h-[70dvh] flex-col rounded-t-3xl border-t border-slate-200 bg-white px-4 pt-3 pb-[calc(1rem+env(safe-area-inset-bottom))] shadow-2xl lg:hidden">
                <div className="mb-2 flex items-center justify-between">
                  <span className="text-sm font-bold text-slate-900 capitalize">
                    {mobileSheet === 'properties' ? 'Properties' : mobileSheet}
                  </span>
                  <button
                    type="button"
                    onClick={() => setMobileSheet('none')}
                    className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100"
                    aria-label="Close panel"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
                <div className="flex-1 overflow-y-auto overscroll-contain">
                  {mobileSheet === 'properties' ? (
                    rightPanelNode
                  ) : (
                    <EditorLeftSidebar {...sidebarSharedProps} />
                  )}
                </div>
              </div>
            </>
          )}
        </>
      )}

      {previewPdf && (
        <PdfPreviewModal
          blob={previewPdf.blob}
          filename={previewPdf.filename}
          title="Edited PDF Preview"
          onClose={() => setPreviewPdf(null)}
          onDownload={() => {
            triggerBlobDownload(previewPdf.blob, previewPdf.filename);
            onNotify(
              'success',
              'Edited PDF downloaded',
              `${previewPdf.filename} • ${formatBytes(previewPdf.blob.size)}`
            );
          }}
        />
      )}
    </div>
  );
}
