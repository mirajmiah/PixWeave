import { useCallback, useMemo, useState } from 'react';
import {
  FolderArchive,
  Folder,
  FolderOpen,
  File,
  FileImage,
  FileText,
  FileSpreadsheet,
  Presentation,
  Download,
  Archive,
  Trash2,
  Search,
  ChevronRight,
  Loader2,
  CheckCircle2,
  AlertCircle,
  Check,
  HardDriveDownload,
  RefreshCw,
} from 'lucide-react';
import {
  ExtractionSummary,
  LoadedZipArchive,
  ZipEntryInfo,
  downloadEntriesAsNewZip,
  downloadEntriesSeparately,
  extractEntriesToDirectory,
  extractSingleEntryBlob,
  loadAndInspectZip,
  supportsDirectoryPicker,
} from '../utils/zipExtractorUtils';
import { formatBytes, stripExtension, triggerBlobDownload } from '../utils/format';
import { Dropzone } from '../components/Dropzone';

interface ZipExtractorPageProps {
  onNotify: (type: 'success' | 'error' | 'info' | 'warning', title: string, description?: string) => void;
}

function getFileIcon(ext: string) {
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
  return <File className="h-4 w-4 text-slate-500" />;
}

export function ZipExtractorPage({ onNotify }: ZipExtractorPageProps) {
  const [archive, setArchive] = useState<LoadedZipArchive | null>(null);
  const [currentFolder, setCurrentFolder] = useState<string>('');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  const [isLoading, setIsLoading] = useState(false);
  const [isExtracting, setIsExtracting] = useState(false);
  const [progress, setProgress] = useState({ current: 0, total: 0, label: '' });
  const [summary, setSummary] = useState<ExtractionSummary | null>(null);
  const [error, setError] = useState<string | null>(null);

  const canPickFolder = useMemo(() => supportsDirectoryPicker(), []);

  const handleFilesSelected = useCallback(
    async (files: File[]) => {
      const f = files[0];
      if (!f) return;
      setIsLoading(true);
      setError(null);
      setSummary(null);
      try {
        const loaded = await loadAndInspectZip(f);
        setArchive(loaded);
        setCurrentFolder('');
        setSearchQuery('');
        setSelectedIds(new Set(loaded.entries.map((e) => e.id)));
        onNotify(
          'success',
          'ZIP archive loaded',
          `${loaded.fileCount} files in ${loaded.folderCount} folders`
        );
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unable to read ZIP archive.';
        setError(msg);
        onNotify('error', 'Could not open ZIP', msg);
      } finally {
        setIsLoading(false);
      }
    },
    [onNotify]
  );

  // Direct child folders inside currentFolder (when not searching)
  const childFolders = useMemo(() => {
    if (!archive || searchQuery.trim()) return [];
    const prefix = currentFolder ? `${currentFolder}/` : '';
    const seen = new Set<string>();
    const list: string[] = [];

    for (const folder of archive.folders) {
      if (!folder.startsWith(prefix)) continue;
      const remainder = folder.slice(prefix.length);
      if (!remainder) continue;
      const nextSeg = remainder.split('/')[0];
      const childPath = prefix + nextSeg;
      if (!seen.has(childPath)) {
        seen.add(childPath);
        list.push(childPath);
      }
    }
    return list.sort((a, b) => a.localeCompare(b));
  }, [archive, currentFolder, searchQuery]);

  // Visible files inside currentFolder (or all matching search)
  const visibleFiles = useMemo(() => {
    if (!archive) return [];
    const q = searchQuery.trim().toLowerCase();
    if (q) {
      return archive.entries.filter((e) => e.fullPath.toLowerCase().includes(q));
    }
    return archive.entries.filter((e) => e.folder === currentFolder);
  }, [archive, currentFolder, searchQuery]);

  const toggleFileSelection = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleFolderSelection = (folderPath: string) => {
    if (!archive) return;
    const prefix = `${folderPath}/`;
    const folderEntries = archive.entries.filter(
      (e) => e.folder === folderPath || e.folder.startsWith(prefix)
    );
    const allSelected = folderEntries.every((e) => selectedIds.has(e.id));
    setSelectedIds((prev) => {
      const next = new Set(prev);
      for (const e of folderEntries) {
        if (allSelected) next.delete(e.id);
        else next.add(e.id);
      }
      return next;
    });
  };

  const selectAll = () => {
    if (!archive) return;
    setSelectedIds(new Set(archive.entries.map((e) => e.id)));
  };

  const deselectAll = () => {
    setSelectedIds(new Set());
  };

  const handleDownloadSingle = async (entry: ZipEntryInfo) => {
    if (!archive) return;
    try {
      const blob = await extractSingleEntryBlob(archive, entry);
      triggerBlobDownload(blob, entry.name);
      onNotify('success', `Downloaded ${entry.name}`, formatBytes(blob.size));
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Download failed.';
      setError(msg);
      onNotify('error', 'Extraction failed', msg);
    }
  };

  const runExtraction = async (
    mode: 'separate' | 'zip' | 'folder',
    onlySelected: boolean
  ) => {
    if (!archive) return;
    const targetEntries = onlySelected
      ? archive.entries.filter((e) => selectedIds.has(e.id))
      : archive.entries;

    if (targetEntries.length === 0) {
      onNotify('warning', 'No files selected', 'Select at least one file or folder first.');
      return;
    }

    setIsExtracting(true);
    setError(null);
    setSummary(null);
    setProgress({ current: 0, total: targetEntries.length, label: 'Starting extraction...' });

    try {
      let result: ExtractionSummary;
      if (mode === 'folder') {
        result = await extractEntriesToDirectory(archive, targetEntries, (cur, tot, name) =>
          setProgress({ current: cur, total: tot, label: name })
        );
      } else if (mode === 'zip') {
        const outName = `${stripExtension(archive.name)}-selected.zip`;
        result = await downloadEntriesAsNewZip(archive, targetEntries, outName, (cur, tot, name) =>
          setProgress({ current: cur, total: tot, label: name })
        );
      } else {
        result = await downloadEntriesSeparately(archive, targetEntries, (cur, tot, name) =>
          setProgress({ current: cur, total: tot, label: name })
        );
      }

      setSummary(result);
      if (result.succeeded > 0) {
        onNotify(
          'success',
          `Extracted ${result.succeeded} file${result.succeeded > 1 ? 's' : ''}`,
          result.failed > 0 ? `${result.failed} failed.` : 'Done!'
        );
      } else if (result.failed > 0) {
        setError(result.errors[0] || 'Extraction failed.');
        onNotify('error', 'Extraction failed', result.errors[0]);
      }
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        // User canceled directory picker
        return;
      }
      const msg = err instanceof Error ? err.message : 'Extraction failed.';
      setError(msg);
      onNotify('error', 'Extraction failed', msg);
    } finally {
      setIsExtracting(false);
    }
  };

  const handleReset = () => {
    setArchive(null);
    setCurrentFolder('');
    setSearchQuery('');
    setSelectedIds(new Set());
    setSummary(null);
    setError(null);
  };

  const breadcrumbs = currentFolder ? currentFolder.split('/') : [];

  return (
    <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 sm:py-10 lg:px-8">
      <div className="mb-8 flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl">
            ZIP Extractor
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Browse folders inside any ZIP archive and extract all or selected files safely in your
            browser.
          </p>
        </div>

        {archive && (
          <div className="flex flex-wrap items-center gap-2">
            <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50">
              <RefreshCw className="h-4 w-4" />
              Replace ZIP
              <input
                type="file"
                accept=".zip,application/zip"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) handleFilesSelected([f]);
                  e.target.value = '';
                }}
                className="sr-only"
              />
            </label>
            <button
              type="button"
              onClick={handleReset}
              disabled={isExtracting}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm font-semibold text-slate-700 hover:border-rose-300 hover:bg-rose-50 hover:text-rose-700 disabled:opacity-50"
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

      {!archive ? (
        <div className="mx-auto max-w-3xl">
          <Dropzone
            accept=".zip,application/zip,application/x-zip-compressed"
            multiple={false}
            onFilesSelected={handleFilesSelected}
            disabled={isLoading}
            title={
              isLoading ? 'Inspecting ZIP archive...' : 'Drop a ZIP file here, or click to upload'
            }
            subtitle="Preview nested folders, search files, protect against unsafe paths & extract locally"
          />
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Left: File & Folder Browser */}
          <div className="space-y-4 lg:col-span-8">
            {/* Archive summary */}
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs">
              <div className="flex min-w-0 items-center gap-3">
                <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-orange-100 text-orange-700">
                  <FolderArchive className="h-5 w-5" />
                </div>
                <div className="min-w-0">
                  <p className="truncate text-sm font-bold text-slate-900">{archive.name}</p>
                  <p className="text-xs text-slate-500">
                    {archive.fileCount} {archive.fileCount === 1 ? 'file' : 'files'} &bull;{' '}
                    {archive.folderCount} {archive.folderCount === 1 ? 'folder' : 'folders'} &bull;{' '}
                    {formatBytes(archive.compressedSize)} compressed
                    {archive.totalUncompressedSize > 0 && (
                      <> &bull; {formatBytes(archive.totalUncompressedSize)} uncompressed</>
                    )}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2 text-xs">
                <button
                  type="button"
                  onClick={selectAll}
                  className="font-semibold text-indigo-600 hover:underline"
                >
                  Select All
                </button>
                <span className="text-slate-300">|</span>
                <button
                  type="button"
                  onClick={deselectAll}
                  className="font-semibold text-slate-600 hover:underline"
                >
                  Clear Selection
                </button>
              </div>
            </div>

            {/* Extraction progress */}
            {isExtracting && (
              <div className="rounded-xl border border-orange-200 bg-orange-50 p-4">
                <div className="flex justify-between text-xs font-semibold text-orange-900">
                  <span className="flex items-center gap-2 truncate">
                    <Loader2 className="h-4 w-4 shrink-0 animate-spin" />
                    Extracting ({progress.current}/{progress.total}): {progress.label}
                  </span>
                  <span>
                    {Math.round((progress.current / Math.max(1, progress.total)) * 100)}%
                  </span>
                </div>
                <div className="mt-2 h-2 overflow-hidden rounded-full bg-orange-100">
                  <div
                    className="h-full rounded-full bg-orange-600 transition-all"
                    style={{
                      width: `${Math.round((progress.current / Math.max(1, progress.total)) * 100)}%`,
                    }}
                  />
                </div>
              </div>
            )}

            {/* Extraction summary */}
            {summary && !isExtracting && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-emerald-200 bg-emerald-50 p-4 text-xs">
                <div className="flex items-center gap-2 font-semibold text-emerald-900">
                  <CheckCircle2 className="h-5 w-5 text-emerald-600" />
                  <span>
                    Extracted <strong>{summary.succeeded}</strong> file
                    {summary.succeeded !== 1 ? 's' : ''}
                    {summary.failed > 0 && (
                      <span className="ml-1 text-rose-700">({summary.failed} failed)</span>
                    )}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={handleReset}
                  className="rounded-lg border border-emerald-300 bg-white px-3 py-1 font-semibold text-emerald-800 hover:bg-emerald-100"
                >
                  Start New Extraction
                </button>
              </div>
            )}

            {/* Browser card */}
            <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
              {/* Breadcrumbs + Search */}
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 bg-slate-50 px-4 py-3">
                <div className="flex flex-wrap items-center gap-1 text-xs font-semibold text-slate-600">
                  <button
                    type="button"
                    onClick={() => {
                      setCurrentFolder('');
                      setSearchQuery('');
                    }}
                    className={`rounded px-1.5 py-0.5 hover:bg-slate-200 ${
                      !currentFolder && !searchQuery ? 'text-indigo-700' : ''
                    }`}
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

                <div className="relative w-full sm:w-56">
                  <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search files..."
                    className="w-full rounded-lg border border-slate-300 bg-white py-1.5 pr-3 pl-8 text-xs outline-none focus:border-orange-500"
                  />
                </div>
              </div>

              {/* Entries List */}
              <div className="max-h-[520px] divide-y divide-slate-100 overflow-y-auto">
                {/* Folders */}
                {childFolders.map((folderPath) => {
                  const name = folderPath.split('/').pop()!;
                  const prefix = `${folderPath}/`;
                  const folderEntries = archive.entries.filter(
                    (e) => e.folder === folderPath || e.folder.startsWith(prefix)
                  );
                  const allSel =
                    folderEntries.length > 0 &&
                    folderEntries.every((e) => selectedIds.has(e.id));

                  return (
                    <div
                      key={folderPath}
                      className="flex items-center justify-between gap-3 px-4 py-2.5 hover:bg-slate-50"
                    >
                      <div className="flex min-w-0 flex-1 items-center gap-3">
                        <button
                          type="button"
                          onClick={() => toggleFolderSelection(folderPath)}
                          className={`flex h-4.5 w-4.5 shrink-0 items-center justify-center rounded border ${
                            allSel
                              ? 'border-orange-600 bg-orange-600 text-white'
                              : 'border-slate-300 bg-white'
                          }`}
                          aria-label={`Select folder ${name}`}
                        >
                          {allSel && <Check className="h-3 w-3" />}
                        </button>
                        <button
                          type="button"
                          onClick={() => setCurrentFolder(folderPath)}
                          className="flex min-w-0 flex-1 items-center gap-2 text-left"
                        >
                          <Folder className="h-4.5 w-4.5 shrink-0 text-amber-500" />
                          <span className="truncate text-sm font-semibold text-slate-800">
                            {name}
                          </span>
                          <span className="text-[11px] text-slate-400">
                            ({folderEntries.length} files)
                          </span>
                        </button>
                      </div>
                      <button
                        type="button"
                        onClick={() => setCurrentFolder(folderPath)}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-[11px] font-semibold text-slate-600 hover:bg-slate-100"
                      >
                        <FolderOpen className="h-3.5 w-3.5" />
                        Open
                      </button>
                    </div>
                  );
                })}

                {/* Files */}
                {visibleFiles.map((entry) => {
                  const isSel = selectedIds.has(entry.id);
                  return (
                    <div
                      key={entry.id}
                      className="flex items-center justify-between gap-3 px-4 py-2.5 hover:bg-slate-50"
                    >
                      <div className="flex min-w-0 flex-1 items-center gap-3">
                        <button
                          type="button"
                          onClick={() => toggleFileSelection(entry.id)}
                          className={`flex h-4.5 w-4.5 shrink-0 items-center justify-center rounded border ${
                            isSel
                              ? 'border-orange-600 bg-orange-600 text-white'
                              : 'border-slate-300 bg-white'
                          }`}
                          aria-label={`Select ${entry.name}`}
                        >
                          {isSel && <Check className="h-3 w-3" />}
                        </button>
                        {getFileIcon(entry.extension)}
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-xs font-semibold text-slate-900" title={entry.fullPath}>
                            {searchQuery ? entry.fullPath : entry.name}
                          </p>
                          <p className="text-[10px] text-slate-500">
                            {entry.extension ? entry.extension.toUpperCase() : 'FILE'}
                            {entry.uncompressedSize > 0 && (
                              <> &bull; {formatBytes(entry.uncompressedSize)}</>
                            )}
                          </p>
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() => handleDownloadSingle(entry)}
                        className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:border-orange-300 hover:bg-orange-50 hover:text-orange-700"
                      >
                        <Download className="h-3 w-3" />
                        Save
                      </button>
                    </div>
                  );
                })}

                {childFolders.length === 0 && visibleFiles.length === 0 && (
                  <p className="py-10 text-center text-xs text-slate-400">
                    No files match your search in this folder.
                  </p>
                )}
              </div>
            </div>
          </div>

          {/* Right: Extraction Actions */}
          <aside className="lg:col-span-4">
            <div className="sticky top-20 space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
              <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                <span className="text-sm font-bold text-slate-900">Extraction Options</span>
                <span className="rounded-full bg-orange-50 px-2.5 py-0.5 text-[11px] font-bold text-orange-700">
                  {selectedIds.size} selected
                </span>
              </div>

              <button
                type="button"
                onClick={() => runExtraction('separate', false)}
                disabled={isExtracting}
                className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-orange-600 px-4 py-3 text-sm font-semibold text-white shadow-sm transition hover:bg-orange-700 disabled:opacity-60"
              >
                <Download className="h-4 w-4" />
                Extract All Files ({archive.fileCount})
              </button>

              <button
                type="button"
                onClick={() => runExtraction('separate', true)}
                disabled={isExtracting || selectedIds.size === 0}
                className="inline-flex w-full items-center justify-center gap-2 rounded-xl border border-orange-300 bg-orange-50 px-4 py-2.5 text-xs font-semibold text-orange-800 transition hover:bg-orange-100 disabled:opacity-50"
              >
                <Download className="h-3.5 w-3.5" />
                Extract Selected Separately ({selectedIds.size})
              </button>

              {canPickFolder && (
                <button
                  type="button"
                  onClick={() => runExtraction('folder', true)}
                  disabled={isExtracting || selectedIds.size === 0}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"
                >
                  <HardDriveDownload className="h-3.5 w-3.5 text-emerald-600" />
                  Extract to Folder (Keep Structure)
                </button>
              )}

              <button
                type="button"
                onClick={() => runExtraction('zip', true)}
                disabled={isExtracting || selectedIds.size === 0}
                className="inline-flex w-full items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"
              >
                <Archive className="h-3.5 w-3.5 text-indigo-600" />
                Download Selected as New ZIP
              </button>

              <p className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-[11px] leading-relaxed text-slate-600">
                All files are extracted locally in your browser. Path traversal and oversized
                archive entries are automatically blocked for safety.
              </p>
            </div>
          </aside>
        </div>
      )}
    </div>
  );
}
