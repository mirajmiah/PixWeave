import { useCallback, useMemo, useRef, useState } from 'react';
import {
  FolderPlus,
  FolderArchive,
  Folder,
  FolderOpen,
  File as FileIcon,
  FileImage,
  FileText,
  FileSpreadsheet,
  Presentation,
  UploadCloud,
  Download,
  Trash2,
  Pencil,
  FolderInput,
  Search,
  ChevronRight,
  Loader2,
  CheckCircle2,
  AlertCircle,
  Plus,
  Archive,
  X,
} from 'lucide-react';
import {
  COMPRESSION_PRESETS,
  CreatedZipResult,
  CreatorFileItem,
  ZipCompressionLevel,
  buildItemsFromFiles,
  createZipArchive,
  estimateCompressedBytes,
  normalizeFolderPath,
  readDroppedEntries,
} from '../utils/zipCreatorUtils';
import { formatBytes, triggerBlobDownload } from '../utils/format';

interface ZipCreatorPageProps {
  onNotify: (type: 'success' | 'error' | 'info' | 'warning', title: string, description?: string) => void;
}

function getIconForExt(ext: string) {
  if (['jpg', 'jpeg', 'png', 'webp', 'gif', 'svg'].includes(ext)) {
    return <FileImage className="h-4 w-4 text-fuchsia-600" />;
  }
  if (['pdf', 'doc', 'docx', 'txt'].includes(ext)) {
    return <FileText className="h-4 w-4 text-blue-600" />;
  }
  if (['xls', 'xlsx', 'csv'].includes(ext)) {
    return <FileSpreadsheet className="h-4 w-4 text-emerald-600" />;
  }
  if (['ppt', 'pptx'].includes(ext)) {
    return <Presentation className="h-4 w-4 text-amber-600" />;
  }
  return <FileIcon className="h-4 w-4 text-slate-500" />;
}

export function ZipCreatorPage({ onNotify }: ZipCreatorPageProps) {
  const [items, setItems] = useState<CreatorFileItem[]>([]);
  const [folders, setFolders] = useState<string[]>([]);
  const [currentFolder, setCurrentFolder] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [isDragging, setIsDragging] = useState(false);

  // Settings
  const [outputName, setOutputName] = useState('my-archive');
  const [compressionLevel, setCompressionLevel] = useState<ZipCompressionLevel>('normal');
  const [includeHiddenFiles, setIncludeHiddenFiles] = useState(true);

  // Modals / Inline actions
  const [newFolderOpen, setNewFolderOpen] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [renameTarget, setRenameTarget] = useState<{
    kind: 'file' | 'folder';
    id: string;
    value: string;
  } | null>(null);
  const [moveTargetId, setMoveTargetId] = useState<string | null>(null);
  const [moveDestFolder, setMoveDestFolder] = useState('');

  // Status
  const [isCreating, setIsCreating] = useState(false);
  const [progressPct, setProgressPct] = useState(0);
  const [progressText, setProgressText] = useState('');
  const [result, setResult] = useState<CreatedZipResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);

  const mergeAdded = useCallback(
    (newItems: CreatorFileItem[], newFolders: string[]) => {
      if (newItems.length > 0) setItems((prev) => [...prev, ...newItems]);
      if (newFolders.length > 0) {
        setFolders((prev) => Array.from(new Set([...prev, ...newFolders])).sort());
      }
      setResult(null);
      setError(null);
      if (newItems.length > 0 || newFolders.length > 0) {
        onNotify(
          'success',
          `Added ${newItems.length} file${newItems.length !== 1 ? 's' : ''}`,
          newFolders.length > 0 ? `Including ${newFolders.length} folder(s).` : undefined
        );
      }
    },
    [onNotify]
  );

  const handleFilesInput = (e: React.ChangeEvent<HTMLInputElement>) => {
    const list = Array.from(e.target.files || []);
    e.target.value = '';
    if (list.length === 0) return;
    const { items: added, folders: addedFolders } = buildItemsFromFiles(list, currentFolder);
    mergeAdded(added, addedFolders);
  };

  const handleFolderInput = (e: React.ChangeEvent<HTMLInputElement>) => {
    const list = Array.from(e.target.files || []);
    e.target.value = '';
    if (list.length === 0) return;
    const { items: added, folders: addedFolders } = buildItemsFromFiles(list, currentFolder);
    mergeAdded(added, addedFolders);
  };

  const handleDrop = async (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
    try {
      const { items: added, folders: addedFolders } = await readDroppedEntries(
        e.dataTransfer,
        currentFolder
      );
      mergeAdded(added, addedFolders);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to read dropped files.';
      setError(msg);
      onNotify('error', 'Drop failed', msg);
    }
  };

  const handleCreateFolder = () => {
    const clean = normalizeFolderPath(newFolderName);
    if (!clean) return;
    const full = currentFolder ? `${currentFolder}/${clean}` : clean;
    setFolders((prev) => Array.from(new Set([...prev, full])).sort());
    setNewFolderName('');
    setNewFolderOpen(false);
    setResult(null);
    onNotify('success', `Folder "${clean}" created`);
  };

  const handleApplyRename = () => {
    if (!renameTarget) return;
    const trimmed = renameTarget.value.replace(/[\\/]/g, '_').trim();
    if (!trimmed) return;

    if (renameTarget.kind === 'file') {
      setItems((prev) =>
        prev.map((item) =>
          item.id === renameTarget.id ? { ...item, name: trimmed, isHidden: trimmed.startsWith('.') || item.folder.split('/').some((s) => s.startsWith('.')) } : item
        )
      );
    } else {
      const oldPath = renameTarget.id;
      const parts = oldPath.split('/');
      parts[parts.length - 1] = trimmed;
      const newPath = parts.join('/');

      setFolders((prev) =>
        prev
          .map((f) =>
            f === oldPath ? newPath : f.startsWith(`${oldPath}/`) ? `${newPath}${f.slice(oldPath.length)}` : f
          )
          .sort()
      );
      setItems((prev) =>
        prev.map((it) =>
          it.folder === oldPath
            ? { ...it, folder: newPath }
            : it.folder.startsWith(`${oldPath}/`)
            ? { ...it, folder: `${newPath}${it.folder.slice(oldPath.length)}` }
            : it
        )
      );
      if (currentFolder === oldPath || currentFolder.startsWith(`${oldPath}/`)) {
        setCurrentFolder(
          currentFolder === oldPath ? newPath : `${newPath}${currentFolder.slice(oldPath.length)}`
        );
      }
    }

    setRenameTarget(null);
    setResult(null);
  };

  const handleMoveConfirm = () => {
    if (!moveTargetId) return;
    const dest = normalizeFolderPath(moveDestFolder);
    setItems((prev) =>
      prev.map((it) => (it.id === moveTargetId ? { ...it, folder: dest } : it))
    );
    setMoveTargetId(null);
    setResult(null);
    onNotify('success', `Moved to ${dest || 'Root'}`);
  };

  const handleRemoveFile = (id: string) => {
    setItems((prev) => prev.filter((it) => it.id !== id));
    setResult(null);
  };

  const handleRemoveFolder = (folderPath: string) => {
    setFolders((prev) => prev.filter((f) => f !== folderPath && !f.startsWith(`${folderPath}/`)));
    setItems((prev) =>
      prev.filter((it) => it.folder !== folderPath && !it.folder.startsWith(`${folderPath}/`))
    );
    if (currentFolder === folderPath || currentFolder.startsWith(`${folderPath}/`)) {
      setCurrentFolder('');
    }
    setResult(null);
  };

  const handleClearAll = () => {
    setItems([]);
    setFolders([]);
    setCurrentFolder('');
    setSearchQuery('');
    setResult(null);
    setError(null);
  };

  const handleCreateZip = async () => {
    setIsCreating(true);
    setError(null);
    setProgressPct(5);
    setProgressText('Preparing files...');
    try {
      const created = await createZipArchive(
        items,
        folders,
        { filename: outputName, compressionLevel, includeHiddenFiles },
        (pct, status) => {
          setProgressPct(pct);
          setProgressText(status);
        }
      );
      setResult(created);
      onNotify(
        'success',
        'ZIP archive created!',
        `${created.filename} (${formatBytes(created.compressedSize)})`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to create ZIP archive.';
      setError(msg);
      onNotify('error', 'ZIP creation failed', msg);
    } finally {
      setIsCreating(false);
    }
  };

  // Filtered view
  const childFolders = useMemo(() => {
    if (searchQuery.trim()) return [];
    const prefix = currentFolder ? `${currentFolder}/` : '';
    const seen = new Set<string>();
    const out: string[] = [];
    for (const f of folders) {
      if (!f.startsWith(prefix)) continue;
      const rem = f.slice(prefix.length);
      if (!rem) continue;
      const seg = rem.split('/')[0];
      const child = prefix + seg;
      if (!seen.has(child)) {
        seen.add(child);
        out.push(child);
      }
    }
    return out.sort((a, b) => a.localeCompare(b));
  }, [folders, currentFolder, searchQuery]);

  const visibleItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = q
      ? items.filter((it) => `${it.folder}/${it.name}`.toLowerCase().includes(q))
      : items.filter((it) => it.folder === currentFolder);
    return list;
  }, [items, currentFolder, searchQuery]);

  const totalOriginalSize = useMemo(
    () =>
      items
        .filter((it) => includeHiddenFiles || !it.isHidden)
        .reduce((sum, it) => sum + it.size, 0),
    [items, includeHiddenFiles]
  );

  const estimatedSize = useMemo(
    () => estimateCompressedBytes(items, { filename: outputName, compressionLevel, includeHiddenFiles }),
    [items, outputName, compressionLevel, includeHiddenFiles]
  );

  const breadcrumbs = currentFolder ? currentFolder.split('/') : [];

  return (
    <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 sm:py-10 lg:px-8">
      {/* Hidden inputs */}
      <input
        ref={fileInputRef}
        type="file"
        multiple
        onChange={handleFilesInput}
        className="sr-only"
      />
      <input
        ref={folderInputRef}
        type="file"
        multiple
        onChange={handleFolderInput}
        className="sr-only"
        {...({ webkitdirectory: '', directory: '' } as React.InputHTMLAttributes<HTMLInputElement>)}
      />

      {/* Header */}
      <div className="mb-8 flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl">
            ZIP Creator
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Combine multiple files and folders into one organized ZIP archive — processed privately
            in your browser.
          </p>
        </div>

        {(items.length > 0 || folders.length > 0) && (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              <Plus className="h-3.5 w-3.5" />
              Add Files
            </button>
            <button
              type="button"
              onClick={() => folderInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              <FolderPlus className="h-3.5 w-3.5" />
              Add Folder
            </button>
            <button
              type="button"
              onClick={handleClearAll}
              disabled={isCreating}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:border-rose-300 hover:bg-rose-50 hover:text-rose-700 disabled:opacity-50"
            >
              <Trash2 className="h-3.5 w-3.5" />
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

      {/* Move Modal */}
      {moveTargetId && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4"
          onClick={() => setMoveTargetId(null)}
        >
          <div
            className="w-full max-w-sm rounded-2xl bg-white p-5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-sm font-bold text-slate-900">Move File to Folder</h2>
              <button type="button" onClick={() => setMoveTargetId(null)}>
                <X className="h-4 w-4 text-slate-400" />
              </button>
            </div>
            <select
              value={moveDestFolder}
              onChange={(e) => setMoveDestFolder(e.target.value)}
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm outline-none focus:border-indigo-500"
            >
              <option value="">Root (/)</option>
              {folders.map((f) => (
                <option key={f} value={f}>
                  /{f}
                </option>
              ))}
            </select>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setMoveTargetId(null)}
                className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-600"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleMoveConfirm}
                className="rounded-lg bg-indigo-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700"
              >
                Move
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Initial empty dropzone */}
      {items.length === 0 && folders.length === 0 ? (
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setIsDragging(true);
          }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={handleDrop}
          className={`mx-auto max-w-3xl rounded-2xl border-2 border-dashed p-12 text-center transition ${
            isDragging
              ? 'border-indigo-500 bg-indigo-50/70'
              : 'border-slate-300 bg-white hover:border-indigo-400'
          }`}
        >
          <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-2xl bg-lime-50 text-lime-700">
            <UploadCloud className="h-8 w-8" />
          </div>
          <p className="text-lg font-semibold text-slate-900">
            Drop files or entire folders here
          </p>
          <p className="mt-1.5 text-sm text-slate-500">
            Preserves nested folder structure, supports all file types &amp; custom DEFLATE
            compression.
          </p>
          <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-2 rounded-xl bg-lime-600 px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-lime-700"
            >
              <Plus className="h-4 w-4" />
              Select Files
            </button>
            <button
              type="button"
              onClick={() => folderInputRef.current?.click()}
              className="inline-flex items-center gap-2 rounded-xl border border-slate-300 bg-white px-5 py-2.5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50"
            >
              <FolderPlus className="h-4 w-4" />
              Select Folder
            </button>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Left: File Manager */}
          <div
            className="space-y-4 lg:col-span-8"
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={handleDrop}
          >
            {/* Result banner */}
            {result && !isCreating && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-emerald-200 bg-emerald-50 p-4">
                <div className="flex items-start gap-3">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-600 text-white">
                    <CheckCircle2 className="h-5 w-5" />
                  </div>
                  <div>
                    <p className="text-sm font-bold text-emerald-900">{result.filename}</p>
                    <p className="text-xs text-emerald-800">
                      {result.filesAdded} files &bull; {formatBytes(result.originalSize)} →{' '}
                      <strong>{formatBytes(result.compressedSize)}</strong>
                      {result.compressionRatioPct > 0 && (
                        <span className="ml-1.5 rounded-full bg-emerald-200/80 px-2 py-0.5 text-[10px] font-bold">
                          {result.compressionRatioPct}% saved
                        </span>
                      )}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => triggerBlobDownload(result.blob, result.filename)}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
                  >
                    <Download className="h-3.5 w-3.5" />
                    Download ZIP
                  </button>
                  <button
                    type="button"
                    onClick={handleClearAll}
                    className="rounded-xl border border-emerald-300 bg-white px-3 py-2 text-xs font-semibold text-emerald-800 hover:bg-emerald-100"
                  >
                    New ZIP
                  </button>
                </div>
              </div>
            )}

            {/* Progress bar */}
            {isCreating && (
              <div className="rounded-xl border border-lime-200 bg-lime-50 p-4">
                <div className="flex justify-between text-xs font-semibold text-lime-900">
                  <span className="flex items-center gap-2 truncate">
                    <Loader2 className="h-4 w-4 shrink-0 animate-spin" />
                    {progressText}
                  </span>
                  <span>{progressPct}%</span>
                </div>
                <div className="mt-2 h-2 overflow-hidden rounded-full bg-lime-100">
                  <div
                    className="h-full rounded-full bg-lime-600 transition-all"
                    style={{ width: `${progressPct}%` }}
                  />
                </div>
              </div>
            )}

            {/* Summary bar */}
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white px-4 py-3 text-xs shadow-2xs">
              <div className="flex items-center gap-2 font-semibold text-slate-800">
                <FolderArchive className="h-4 w-4 text-lime-600" />
                <span>
                  {items.length} file{items.length !== 1 ? 's' : ''} &bull; {folders.length} folder
                  {folders.length !== 1 ? 's' : ''} &bull; {formatBytes(totalOriginalSize)}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setNewFolderOpen((p) => !p)}
                className="inline-flex items-center gap-1 rounded-lg bg-lime-50 px-2.5 py-1 font-semibold text-lime-800 hover:bg-lime-100"
              >
                <FolderPlus className="h-3.5 w-3.5" />
                New Folder
              </button>
            </div>

            {newFolderOpen && (
              <div className="flex items-center gap-2 rounded-xl border border-lime-200 bg-lime-50/70 p-3">
                <input
                  type="text"
                  value={newFolderName}
                  onChange={(e) => setNewFolderName(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && handleCreateFolder()}
                  placeholder={`Folder name inside /${currentFolder || ''}`}
                  className="flex-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs outline-none focus:border-lime-600"
                />
                <button
                  type="button"
                  onClick={handleCreateFolder}
                  className="rounded-lg bg-lime-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-lime-700"
                >
                  Create
                </button>
                <button
                  type="button"
                  onClick={() => setNewFolderOpen(false)}
                  className="rounded-lg p-1 text-slate-500 hover:bg-slate-200"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            )}

            {/* File Manager Box */}
            <div
              className={`overflow-hidden rounded-2xl border bg-white shadow-sm transition ${
                isDragging ? 'border-lime-500 ring-2 ring-lime-500/25' : 'border-slate-200'
              }`}
            >
              {/* Breadcrumbs + Search */}
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 bg-slate-50 px-4 py-3">
                <div className="flex flex-wrap items-center gap-1 text-xs font-semibold text-slate-600">
                  <button
                    type="button"
                    onClick={() => {
                      setCurrentFolder('');
                      setSearchQuery('');
                    }}
                    className="rounded px-1.5 py-0.5 hover:bg-slate-200"
                  >
                    Root
                  </button>
                  {!searchQuery &&
                    breadcrumbs.map((seg, idx) => {
                      const path = breadcrumbs.slice(0, idx + 1).join('/');
                      return (
                        <span key={path} className="inline-flex items-center gap-1">
                          <ChevronRight className="h-3.5 w-3.5 text-slate-400" />
                          <button
                            type="button"
                            onClick={() => setCurrentFolder(path)}
                            className="rounded px-1.5 py-0.5 hover:bg-slate-200"
                          >
                            {seg}
                          </button>
                        </span>
                      );
                    })}
                </div>

                <div className="relative w-full sm:w-52">
                  <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search files..."
                    className="w-full rounded-lg border border-slate-300 bg-white py-1.5 pr-3 pl-8 text-xs outline-none focus:border-lime-600"
                  />
                </div>
              </div>

              <div className="max-h-[480px] divide-y divide-slate-100 overflow-y-auto">
                {/* Folders */}
                {childFolders.map((fp) => {
                  const name = fp.split('/').pop()!;
                  const isRenaming = renameTarget?.kind === 'folder' && renameTarget.id === fp;
                  const count = items.filter(
                    (it) => it.folder === fp || it.folder.startsWith(`${fp}/`)
                  ).length;

                  return (
                    <div
                      key={fp}
                      className="flex items-center justify-between gap-2 px-4 py-2.5 hover:bg-slate-50"
                    >
                      <div className="flex min-w-0 flex-1 items-center gap-2.5">
                        <Folder className="h-4.5 w-4.5 shrink-0 text-amber-500" />
                        {isRenaming ? (
                          <div className="flex flex-1 items-center gap-1.5">
                            <input
                              type="text"
                              autoFocus
                              value={renameTarget.value}
                              onChange={(e) =>
                                setRenameTarget({ ...renameTarget, value: e.target.value })
                              }
                              onKeyDown={(e) => e.key === 'Enter' && handleApplyRename()}
                              className="flex-1 rounded border border-indigo-400 px-2 py-0.5 text-xs outline-none"
                            />
                            <button
                              type="button"
                              onClick={handleApplyRename}
                              className="rounded bg-indigo-600 px-2 py-0.5 text-[10px] font-bold text-white"
                            >
                              Save
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setCurrentFolder(fp)}
                            className="flex min-w-0 flex-1 items-center gap-2 text-left"
                          >
                            <span className="truncate text-sm font-semibold text-slate-800">
                              {name}
                            </span>
                            <span className="text-[11px] text-slate-400">({count})</span>
                          </button>
                        )}
                      </div>

                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => setCurrentFolder(fp)}
                          className="rounded-lg border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-100"
                          title="Open folder"
                        >
                          <FolderOpen className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setRenameTarget({ kind: 'folder', id: fp, value: name })
                          }
                          className="rounded-lg border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-100"
                          title="Rename folder"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleRemoveFolder(fp)}
                          className="rounded-lg border border-slate-200 p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                          title="Delete folder"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}

                {/* Files */}
                {visibleItems.map((it) => {
                  const isRenaming = renameTarget?.kind === 'file' && renameTarget.id === it.id;
                  return (
                    <div
                      key={it.id}
                      className="flex items-center justify-between gap-2 px-4 py-2.5 hover:bg-slate-50"
                    >
                      <div className="flex min-w-0 flex-1 items-center gap-2.5">
                        {getIconForExt(it.extension)}
                        {isRenaming ? (
                          <div className="flex flex-1 items-center gap-1.5">
                            <input
                              type="text"
                              autoFocus
                              value={renameTarget.value}
                              onChange={(e) =>
                                setRenameTarget({ ...renameTarget, value: e.target.value })
                              }
                              onKeyDown={(e) => e.key === 'Enter' && handleApplyRename()}
                              className="flex-1 rounded border border-indigo-400 px-2 py-0.5 text-xs outline-none"
                            />
                            <button
                              type="button"
                              onClick={handleApplyRename}
                              className="rounded bg-indigo-600 px-2 py-0.5 text-[10px] font-bold text-white"
                            >
                              Save
                            </button>
                          </div>
                        ) : (
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-xs font-semibold text-slate-900">
                              {searchQuery && it.folder ? `${it.folder}/${it.name}` : it.name}
                            </p>
                            <p className="text-[10px] text-slate-500">
                              {it.extension ? it.extension.toUpperCase() : 'FILE'} &bull;{' '}
                              {formatBytes(it.size)}
                              {it.isHidden && (
                                <span className="ml-1.5 rounded bg-slate-200 px-1 py-0.2 text-[9px] font-semibold">
                                  Hidden
                                </span>
                              )}
                            </p>
                          </div>
                        )}
                      </div>

                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => {
                            setMoveTargetId(it.id);
                            setMoveDestFolder(it.folder);
                          }}
                          className="rounded-lg border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-100"
                          title="Move to folder"
                        >
                          <FolderInput className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setRenameTarget({ kind: 'file', id: it.id, value: it.name })
                          }
                          className="rounded-lg border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-100"
                          title="Rename file"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleRemoveFile(it.id)}
                          className="rounded-lg border border-slate-200 p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                          title="Remove file"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}

                {childFolders.length === 0 && visibleItems.length === 0 && (
                  <p className="py-10 text-center text-xs text-slate-400">
                    This folder is empty. Drop files here or click Add Files.
                  </p>
                )}
              </div>
            </div>
          </div>

          {/* Right: Compression Settings */}
          <aside className="lg:col-span-4">
            <div className="sticky top-20 space-y-5 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
              <div className="flex items-center gap-2 border-b border-slate-100 pb-3 text-sm font-bold text-slate-900">
                <Archive className="h-4 w-4 text-lime-600" />
                ZIP Settings
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                  Archive Filename
                </label>
                <div className="flex items-center overflow-hidden rounded-xl border border-slate-300 bg-white focus-within:border-lime-600 focus-within:ring-2 focus-within:ring-lime-500/20">
                  <input
                    type="text"
                    value={outputName}
                    onChange={(e) => setOutputName(e.target.value)}
                    placeholder="my-archive"
                    className="min-w-0 flex-1 px-3 py-2 text-sm text-slate-900 outline-none"
                  />
                  <span className="border-l border-slate-200 bg-slate-50 px-2.5 py-2 text-xs font-semibold text-slate-500">
                    .zip
                  </span>
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="mb-1 block text-xs font-semibold text-slate-700">
                  Compression Level
                </label>
                {(Object.keys(COMPRESSION_PRESETS) as ZipCompressionLevel[]).map((key) => {
                  const preset = COMPRESSION_PRESETS[key];
                  const active = compressionLevel === key;
                  return (
                    <button
                      key={key}
                      type="button"
                      onClick={() => {
                        setCompressionLevel(key);
                        setResult(null);
                      }}
                      className={`flex w-full items-start justify-between rounded-xl border px-3 py-2 text-left transition ${
                        active
                          ? 'border-lime-500 bg-lime-50 ring-1 ring-lime-500'
                          : 'border-slate-200 bg-white hover:border-slate-300'
                      }`}
                    >
                      <div>
                        <span className="block text-xs font-bold text-slate-900">
                          {preset.label}
                        </span>
                        <span className="block text-[10px] text-slate-500">
                          {preset.description}
                        </span>
                      </div>
                      <span
                        className={`mt-1 h-3.5 w-3.5 shrink-0 rounded-full border-2 ${
                          active ? 'border-lime-600 bg-lime-600' : 'border-slate-300'
                        }`}
                      />
                    </button>
                  );
                })}
              </div>

              <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-700">
                <input
                  type="checkbox"
                  checked={includeHiddenFiles}
                  onChange={(e) => {
                    setIncludeHiddenFiles(e.target.checked);
                    setResult(null);
                  }}
                  className="rounded border-slate-300 text-lime-600"
                />
                Include hidden files (e.g. dotfiles)
              </label>

              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs text-slate-600">
                <div className="flex justify-between">
                  <span>Original total:</span>
                  <span className="font-semibold text-slate-900">
                    {formatBytes(totalOriginalSize)}
                  </span>
                </div>
                <div className="mt-1 flex justify-between">
                  <span>Estimated ZIP:</span>
                  <span className="font-semibold text-lime-700">~{formatBytes(estimatedSize)}</span>
                </div>
              </div>

              <button
                type="button"
                onClick={handleCreateZip}
                disabled={isCreating}
                className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-lime-600 px-5 py-3 text-sm font-semibold text-white shadow-md shadow-lime-600/20 transition hover:bg-lime-700 disabled:opacity-60"
              >
                {isCreating ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Creating ZIP ({progressPct}%)...
                  </>
                ) : (
                  <>
                    <Archive className="h-4 w-4" />
                    Create ZIP ({items.length} {items.length === 1 ? 'File' : 'Files'})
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
