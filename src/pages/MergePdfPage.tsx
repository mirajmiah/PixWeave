import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  FilePlus2,
  Download,
  Trash2,
  ArrowUp,
  ArrowDown,
  GripVertical,
  RotateCw,
  RotateCcw,
  RefreshCw,
  Loader2,
  CheckCircle2,
  AlertCircle,
  Eye,
  X,
  Check,
  Layers,
  Files,
  Grid,
} from 'lucide-react';
import { ImageRotation } from '../types/image';
import { formatBytes, triggerBlobDownload } from '../utils/format';
import { parsePageRange } from '../utils/pdfToImageUtils';
import {
  MergeSourceFile,
  MergeSourcePage,
  MergedPdfResult,
  loadPdfForMerge,
  mergePdfPages,
} from '../utils/mergePdfUtils';
import { Dropzone } from '../components/Dropzone';

interface MergePdfPageProps {
  onNotify: (type: 'success' | 'error' | 'info' | 'warning', title: string, description?: string) => void;
}

export function MergePdfPage({ onNotify }: MergePdfPageProps) {
  const [files, setFiles] = useState<MergeSourceFile[]>([]);
  const [pages, setPages] = useState<MergeSourcePage[]>([]);
  const [viewMode, setViewMode] = useState<'files' | 'pages'>('files');

  const [outputFilename, setOutputFilename] = useState('merged-document');
  const [preserveMetadata, setPreserveMetadata] = useState(true);
  const [addBookmarks, setAddBookmarks] = useState(true);

  const [dragIdx, setDragIdx] = useState<number | null>(null);
  const [dragOverIdx, setDragOverIdx] = useState<number | null>(null);

  const [isLoadingFiles, setIsLoadingFiles] = useState(false);
  const [isMerging, setIsMerging] = useState(false);
  const [progress, setProgress] = useState({ current: 0, total: 0, label: '' });
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<MergedPdfResult | null>(null);
  const [showPdfPreview, setShowPdfPreview] = useState(false);

  const replaceInputRef = useRef<HTMLInputElement | null>(null);
  const replaceFileIdRef = useRef<string | null>(null);
  const pagesRef = useRef<MergeSourcePage[]>([]);
  const resultUrlRef = useRef<string | null>(null);
  pagesRef.current = pages;
  resultUrlRef.current = result?.url ?? null;

  useEffect(() => {
    return () => {
      pagesRef.current.forEach((p) => p.thumbnailUrl && URL.revokeObjectURL(p.thumbnailUrl));
      if (resultUrlRef.current) URL.revokeObjectURL(resultUrlRef.current);
    };
  }, []);

  const invalidateResult = useCallback(() => {
    setResult((prev) => {
      if (prev?.url) URL.revokeObjectURL(prev.url);
      return null;
    });
    setShowPdfPreview(false);
  }, []);

  const handleFilesSelected = useCallback(
    async (incoming: File[]) => {
      if (incoming.length === 0) return;
      setIsLoadingFiles(true);
      setError(null);
      invalidateResult();

      const addedFiles: MergeSourceFile[] = [];
      const addedPages: MergeSourcePage[] = [];
      const errs: string[] = [];

      try {
        for (const f of incoming) {
          setProgress({ current: 0, total: 1, label: `Reading "${f.name}"...` });
          try {
            const loaded = await loadPdfForMerge(f, (cur, tot) => {
              setProgress({ current: cur, total: tot, label: `Loading "${f.name}" (${cur}/${tot})` });
            });
            addedFiles.push(loaded.sourceFile);
            addedPages.push(...loaded.pages);
          } catch (err) {
            errs.push(err instanceof Error ? err.message : `Failed to read "${f.name}".`);
          }
        }

        if (addedFiles.length > 0) {
          setFiles((prev) => [...prev, ...addedFiles]);
          setPages((prev) => [...prev, ...addedPages]);
          onNotify(
            'success',
            `Added ${addedFiles.length} PDF${addedFiles.length > 1 ? 's' : ''}`,
            `${addedPages.length} pages ready to merge.`
          );
        }
        if (errs.length > 0) {
          setError(errs.join(' '));
          onNotify('warning', `${errs.length} file(s) skipped`, errs[0]);
        }
      } finally {
        setIsLoadingFiles(false);
      }
    },
    [invalidateResult, onNotify]
  );

  const handleReplaceFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const newFile = e.target.files?.[0];
    const targetId = replaceFileIdRef.current;
    e.target.value = '';
    if (!newFile || !targetId) return;

    setIsLoadingFiles(true);
    setError(null);
    invalidateResult();
    try {
      const loaded = await loadPdfForMerge(newFile);
      setFiles((prev) => prev.map((f) => (f.id === targetId ? loaded.sourceFile : f)));
      setPages((prev) => {
        prev.forEach((p) => {
          if (p.fileId === targetId && p.thumbnailUrl) URL.revokeObjectURL(p.thumbnailUrl);
        });
        const firstPos = prev.findIndex((p) => p.fileId === targetId);
        const without = prev.filter((p) => p.fileId !== targetId);
        if (firstPos < 0) return [...without, ...loaded.pages];
        without.splice(firstPos, 0, ...loaded.pages);
        return without;
      });
      onNotify('success', 'PDF replaced', `${newFile.name} (${loaded.sourceFile.pageCount} pages)`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not replace PDF.';
      setError(msg);
      onNotify('error', 'Replace failed', msg);
    } finally {
      setIsLoadingFiles(false);
    }
  };

  const handleRemoveFile = (fileId: string) => {
    setFiles((prev) => prev.filter((f) => f.id !== fileId));
    setPages((prev) => {
      prev.forEach((p) => {
        if (p.fileId === fileId && p.thumbnailUrl) URL.revokeObjectURL(p.thumbnailUrl);
      });
      return prev.filter((p) => p.fileId !== fileId);
    });
    invalidateResult();
  };

  const handleClearAll = () => {
    pages.forEach((p) => p.thumbnailUrl && URL.revokeObjectURL(p.thumbnailUrl));
    invalidateResult();
    setFiles([]);
    setPages([]);
    setError(null);
  };

  const moveFile = (fromIdx: number, toIdx: number) => {
    if (fromIdx === toIdx || toIdx < 0 || toIdx >= files.length) return;
    setFiles((prev) => {
      const next = [...prev];
      const [moved] = next.splice(fromIdx, 1);
      next.splice(toIdx, 0, moved);
      // Re-group pages to match the new file order
      setPages((prevPages) => {
        const grouped: MergeSourcePage[] = [];
        for (const f of next) {
          grouped.push(...prevPages.filter((p) => p.fileId === f.id));
        }
        return grouped;
      });
      return next;
    });
    invalidateResult();
  };

  const movePage = (fromIdx: number, toIdx: number) => {
    if (fromIdx === toIdx || toIdx < 0 || toIdx >= pages.length) return;
    setPages((prev) => {
      const next = [...prev];
      const [moved] = next.splice(fromIdx, 1);
      next.splice(toIdx, 0, moved);
      return next;
    });
    invalidateResult();
  };

  const applyRangeToFile = (fileId: string, rawRange: string) => {
    setFiles((prev) => prev.map((f) => (f.id === fileId ? { ...f, rangeInput: rawRange } : f)));
    const file = files.find((f) => f.id === fileId);
    if (!file) return;
    const parsed = parsePageRange(rawRange, file.pageCount);
    if (!parsed.error) {
      const set = new Set(parsed.pages);
      setPages((prev) =>
        prev.map((p) => (p.fileId === fileId ? { ...p, selected: set.has(p.pageNumber) } : p))
      );
      invalidateResult();
    }
  };

  const togglePageSelected = (pageId: string) => {
    setPages((prev) => prev.map((p) => (p.id === pageId ? { ...p, selected: !p.selected } : p)));
    invalidateResult();
  };

  const rotatePage = (pageId: string, delta: 90 | -90) => {
    setPages((prev) =>
      prev.map((p) => {
        if (p.id !== pageId) return p;
        const next = (((p.rotation + delta) % 360) + 360) % 360;
        return { ...p, rotation: next as ImageRotation };
      })
    );
    invalidateResult();
  };

  const removePage = (pageId: string) => {
    setPages((prev) => {
      const target = prev.find((p) => p.id === pageId);
      if (target?.thumbnailUrl) URL.revokeObjectURL(target.thumbnailUrl);
      return prev.filter((p) => p.id !== pageId);
    });
    invalidateResult();
  };

  const selectAllPages = (flag: boolean) => {
    setPages((prev) => prev.map((p) => ({ ...p, selected: flag })));
    invalidateResult();
  };

  const selectedCount = useMemo(() => pages.filter((p) => p.selected).length, [pages]);
  const totalFileSize = useMemo(() => files.reduce((s, f) => s + f.size, 0), [files]);

  const handleMerge = async () => {
    if (selectedCount === 0) {
      setError('Please select at least one page to merge.');
      return;
    }
    setIsMerging(true);
    setError(null);
    invalidateResult();
    setProgress({ current: 0, total: selectedCount, label: 'Starting merge...' });

    try {
      const merged = await mergePdfPages(
        files,
        pages,
        { outputFilename, preserveMetadata, addBookmarks },
        (cur, tot, label) => setProgress({ current: cur, total: tot, label })
      );
      setResult(merged);
      onNotify(
        'success',
        `Merged into 1 PDF (${merged.pageCount} pages)`,
        `${merged.filename} • ${formatBytes(merged.size)}`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'PDF merge failed.';
      setError(msg);
      onNotify('error', 'Merge failed', msg);
    } finally {
      setIsMerging(false);
    }
  };

  return (
    <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 sm:py-10 lg:px-8">
      <input
        ref={replaceInputRef}
        type="file"
        accept=".pdf,application/pdf"
        onChange={handleReplaceFile}
        className="sr-only"
      />

      {/* Header */}
      <div className="mb-8 flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl">
            Merge PDF
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Combine multiple PDF files into <strong>one single PDF</strong> — lossless, exact order,
            with page selection &amp; bookmarks.
          </p>
        </div>

        {files.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleClearAll}
              disabled={isMerging}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm font-semibold text-slate-700 transition hover:border-rose-300 hover:bg-rose-50 hover:text-rose-700 disabled:opacity-50"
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

      {/* Preview Modal */}
      {showPdfPreview && result && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/75 p-4"
          onClick={() => setShowPdfPreview(false)}
        >
          <div
            className="flex h-[88vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
              <div>
                <p className="text-sm font-bold text-slate-900">{result.filename}</p>
                <p className="text-xs text-slate-500">
                  {result.pageCount} pages &bull; {formatBytes(result.size)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowPdfPreview(false)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <iframe
              src={result.url}
              title="Merged PDF Preview"
              className="h-full w-full flex-1 bg-slate-100"
            />
          </div>
        </div>
      )}

      {files.length === 0 ? (
        <div className="mx-auto max-w-3xl space-y-4">
          <Dropzone
            accept=".pdf,application/pdf"
            multiple
            onFilesSelected={handleFilesSelected}
            disabled={isLoadingFiles}
            title={
              isLoadingFiles
                ? progress.label || 'Reading PDF files...'
                : 'Drop 2 or more PDF files here, or click to upload'
            }
            subtitle="Combine multiple PDFs losslessly — keeps text, images, hyperlinks & original page sizes"
          />
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Left: File Order / Individual Pages */}
          <div className="space-y-4 lg:col-span-8">
            <Dropzone
              compact
              accept=".pdf,application/pdf"
              multiple
              onFilesSelected={handleFilesSelected}
              disabled={isLoadingFiles || isMerging}
              title={isLoadingFiles ? progress.label || 'Adding PDFs...' : 'Add more PDF files'}
              subtitle={`${files.length} files • ${selectedCount} of ${pages.length} pages selected • ${formatBytes(totalFileSize)}`}
            />

            {/* Result Banner */}
            {result && !isMerging && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-emerald-200 bg-emerald-50 p-4">
                <div className="flex items-start gap-3">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-600 text-white">
                    <CheckCircle2 className="h-5 w-5" />
                  </div>
                  <div>
                    <p className="text-sm font-bold text-emerald-900">{result.filename}</p>
                    <p className="text-xs text-emerald-700">
                      <strong>{result.pageCount} pages</strong> in 1 merged PDF &bull;{' '}
                      {formatBytes(result.size)}
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setShowPdfPreview(true)}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-300 bg-white px-3.5 py-2 text-xs font-semibold text-emerald-800 hover:bg-emerald-100"
                  >
                    <Eye className="h-3.5 w-3.5" />
                    Preview
                  </button>
                  <button
                    type="button"
                    onClick={() => triggerBlobDownload(result.blob, result.filename)}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
                  >
                    <Download className="h-3.5 w-3.5" />
                    Download PDF
                  </button>
                </div>
              </div>
            )}

            {/* Progress */}
            {isMerging && (
              <div className="rounded-xl border border-indigo-200 bg-indigo-50 p-4">
                <div className="flex justify-between text-xs font-semibold text-indigo-800">
                  <span className="flex items-center gap-2">
                    <Loader2 className="h-4 w-4 animate-spin" />
                    {progress.label}
                  </span>
                  <span>
                    {Math.round((progress.current / Math.max(1, progress.total)) * 100)}%
                  </span>
                </div>
                <div className="mt-2 h-2 overflow-hidden rounded-full bg-indigo-100">
                  <div
                    className="h-full rounded-full bg-indigo-600 transition-all"
                    style={{
                      width: `${Math.round((progress.current / Math.max(1, progress.total)) * 100)}%`,
                    }}
                  />
                </div>
              </div>
            )}

            {/* View Toggle */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="inline-flex rounded-xl bg-slate-200/70 p-1">
                <button
                  type="button"
                  onClick={() => setViewMode('files')}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                    viewMode === 'files'
                      ? 'bg-white text-indigo-700 shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Files className="h-3.5 w-3.5" />
                  PDF Files ({files.length})
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode('pages')}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                    viewMode === 'pages'
                      ? 'bg-white text-indigo-700 shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Grid className="h-3.5 w-3.5" />
                  All Pages ({pages.length})
                </button>
              </div>

              <div className="flex items-center gap-2 text-xs">
                <button
                  type="button"
                  onClick={() => selectAllPages(true)}
                  className="font-semibold text-indigo-600 hover:underline"
                >
                  Select All
                </button>
                <span className="text-slate-300">|</span>
                <button
                  type="button"
                  onClick={() => selectAllPages(false)}
                  className="font-semibold text-slate-600 hover:underline"
                >
                  Deselect All
                </button>
              </div>
            </div>

            {viewMode === 'files' ? (
              <div className="space-y-3">
                {files.map((f, idx) => {
                  const filePages = pages.filter((p) => p.fileId === f.id);
                  const selectedInFile = filePages.filter((p) => p.selected).length;
                  return (
                    <div
                      key={f.id}
                      draggable
                      onDragStart={() => setDragIdx(idx)}
                      onDragOver={(e) => {
                        e.preventDefault();
                        setDragOverIdx(idx);
                      }}
                      onDrop={(e) => {
                        e.preventDefault();
                        if (dragIdx !== null && dragIdx !== idx) moveFile(dragIdx, idx);
                        setDragIdx(null);
                        setDragOverIdx(null);
                      }}
                      onDragEnd={() => {
                        setDragIdx(null);
                        setDragOverIdx(null);
                      }}
                      className={`flex flex-col gap-3 rounded-2xl border bg-white p-4 shadow-2xs transition sm:flex-row sm:items-center ${
                        dragOverIdx === idx && dragIdx !== idx
                          ? 'border-indigo-500 ring-2 ring-indigo-500/25'
                          : 'border-slate-200 hover:border-slate-300'
                      }`}
                    >
                      <div className="flex items-center gap-3">
                        <span className="cursor-grab text-slate-400 active:cursor-grabbing">
                          <GripVertical className="h-5 w-5" />
                        </span>
                        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-indigo-600 text-xs font-bold text-white">
                          {idx + 1}
                        </span>
                        <div className="flex h-16 w-12 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-slate-200 bg-slate-100">
                          {f.thumbnailUrl ? (
                            <img
                              src={f.thumbnailUrl}
                              alt={f.name}
                              className="h-full w-full object-contain"
                            />
                          ) : (
                            <FilePlus2 className="h-5 w-5 text-slate-400" />
                          )}
                        </div>
                      </div>

                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-bold text-slate-900" title={f.name}>
                          {f.name}
                        </p>
                        <p className="text-xs text-slate-500">
                          {f.pageCount} {f.pageCount === 1 ? 'page' : 'pages'} &bull;{' '}
                          {formatBytes(f.size)} &bull;{' '}
                          <span className="font-semibold text-indigo-700">
                            {selectedInFile} selected
                          </span>
                        </p>
                        <div className="mt-2 flex items-center gap-2">
                          <label className="text-[11px] font-semibold text-slate-600">
                            Pages:
                          </label>
                          <input
                            type="text"
                            value={f.rangeInput}
                            onChange={(e) => applyRangeToFile(f.id, e.target.value)}
                            placeholder={`e.g. 1-${f.pageCount}`}
                            className="w-36 rounded-lg border border-slate-300 px-2 py-1 text-xs outline-none focus:border-indigo-500"
                          />
                        </div>
                      </div>

                      <div className="flex shrink-0 items-center gap-1">
                        <button
                          type="button"
                          onClick={() => moveFile(idx, idx - 1)}
                          disabled={idx === 0}
                          className="rounded-lg border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-50 disabled:opacity-30"
                          title="Move up"
                        >
                          <ArrowUp className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => moveFile(idx, idx + 1)}
                          disabled={idx === files.length - 1}
                          className="rounded-lg border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-50 disabled:opacity-30"
                          title="Move down"
                        >
                          <ArrowDown className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            replaceFileIdRef.current = f.id;
                            replaceInputRef.current?.click();
                          }}
                          className="rounded-lg border border-slate-200 p-1.5 text-slate-600 hover:bg-indigo-50 hover:text-indigo-700"
                          title="Replace PDF"
                        >
                          <RefreshCw className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleRemoveFile(f.id)}
                          className="rounded-lg border border-slate-200 p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                          title="Remove PDF"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">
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
                    className={`overflow-hidden rounded-xl border bg-white p-2 transition ${
                      dragOverIdx === idx && dragIdx !== idx
                        ? 'border-indigo-500 ring-2 ring-indigo-500/30'
                        : p.selected
                        ? 'border-indigo-300'
                        : 'border-slate-200 opacity-55'
                    }`}
                  >
                    <div className="mb-1.5 flex items-center justify-between text-[10px]">
                      <span className="inline-flex items-center gap-0.5 font-bold text-slate-700">
                        <GripVertical className="h-3 w-3 text-slate-400" />#{idx + 1}
                      </span>
                      <button
                        type="button"
                        onClick={() => togglePageSelected(p.id)}
                        className={`flex h-4 w-4 items-center justify-center rounded border ${
                          p.selected
                            ? 'border-indigo-600 bg-indigo-600 text-white'
                            : 'border-slate-300 bg-white'
                        }`}
                      >
                        {p.selected && <Check className="h-3 w-3" />}
                      </button>
                    </div>
                    <div className="flex h-28 items-center justify-center overflow-hidden rounded-lg bg-slate-100">
                      {p.thumbnailUrl ? (
                        <img
                          src={p.thumbnailUrl}
                          alt={`${p.fileName} p${p.pageNumber}`}
                          className="max-h-full max-w-full object-contain transition-transform"
                          style={{ transform: `rotate(${p.rotation}deg)` }}
                        />
                      ) : (
                        <span className="text-[10px] text-slate-400">Page {p.pageNumber}</span>
                      )}
                    </div>
                    <p className="mt-1 truncate text-[10px] font-medium text-slate-600" title={p.fileName}>
                      {p.fileName} (p{p.pageNumber})
                    </p>
                    <div className="mt-1.5 flex items-center justify-between">
                      <div className="flex gap-1">
                        <button
                          type="button"
                          onClick={() => rotatePage(p.id, -90)}
                          className="rounded border border-slate-200 p-1 text-slate-500 hover:bg-slate-50"
                          title="Rotate left"
                        >
                          <RotateCcw className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => rotatePage(p.id, 90)}
                          className="rounded border border-slate-200 p-1 text-slate-500 hover:bg-slate-50"
                          title="Rotate right"
                        >
                          <RotateCw className="h-3 w-3" />
                        </button>
                      </div>
                      <button
                        type="button"
                        onClick={() => removePage(p.id)}
                        className="rounded border border-slate-200 p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                        title="Remove page"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Right: Merge Settings */}
          <aside className="lg:col-span-4">
            <div className="sticky top-20 space-y-5 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
              <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                <span className="inline-flex items-center gap-1.5 text-sm font-bold text-slate-900">
                  <Layers className="h-4 w-4 text-indigo-600" />
                  Merge Settings
                </span>
                <span className="rounded-full bg-indigo-50 px-2.5 py-0.5 text-[11px] font-bold text-indigo-700">
                  {selectedCount} {selectedCount === 1 ? 'Page' : 'Pages'}
                </span>
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                  Output Filename
                </label>
                <div className="flex items-center overflow-hidden rounded-xl border border-slate-300 bg-white focus-within:border-indigo-500 focus-within:ring-2 focus-within:ring-indigo-500/20">
                  <input
                    type="text"
                    value={outputFilename}
                    onChange={(e) => setOutputFilename(e.target.value)}
                    placeholder="merged-document"
                    className="min-w-0 flex-1 px-3 py-2 text-sm text-slate-900 outline-none"
                  />
                  <span className="border-l border-slate-200 bg-slate-50 px-2.5 py-2 text-xs font-semibold text-slate-500">
                    .pdf
                  </span>
                </div>
              </div>

              <div className="space-y-2.5">
                <label className="flex cursor-pointer items-center gap-2.5 text-xs text-slate-700">
                  <input
                    type="checkbox"
                    checked={preserveMetadata}
                    onChange={(e) => setPreserveMetadata(e.target.checked)}
                    className="rounded border-slate-300 text-indigo-600"
                  />
                  Preserve original document metadata
                </label>
                <label className="flex cursor-pointer items-center gap-2.5 text-xs text-slate-700">
                  <input
                    type="checkbox"
                    checked={addBookmarks}
                    onChange={(e) => setAddBookmarks(e.target.checked)}
                    className="rounded border-slate-300 text-indigo-600"
                  />
                  Add bookmarks for each source PDF
                </label>
              </div>

              <p className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-[11px] leading-relaxed text-slate-600">
                Lossless merge preserves original page dimensions, orientation, vector text,
                images, and hyperlinks with zero recompression.
              </p>

              <button
                type="button"
                onClick={handleMerge}
                disabled={isMerging || selectedCount === 0}
                className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-5 py-3 text-sm font-semibold text-white shadow-md shadow-indigo-600/20 transition hover:bg-indigo-700 disabled:opacity-60"
              >
                {isMerging ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Merging ({progress.current}/{progress.total})...
                  </>
                ) : (
                  <>
                    <Layers className="h-4 w-4" />
                    Merge PDF ({selectedCount} {selectedCount === 1 ? 'Page' : 'Pages'})
                  </>
                )}
              </button>

              {result && (
                <button
                  type="button"
                  onClick={handleClearAll}
                  className="w-full rounded-xl border border-slate-300 bg-white py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Start New Merge
                </button>
              )}
            </div>
          </aside>
        </div>
      )}
    </div>
  );
}
