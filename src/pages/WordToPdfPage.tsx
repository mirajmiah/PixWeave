import { useCallback, useEffect, useRef, useState } from 'react';
import {
  FileText,
  Download,
  Trash2,
  Loader2,
  CheckCircle2,
  AlertCircle,
  Sliders,
  Sparkles,
  Eye,
  X,
} from 'lucide-react';
import {
  WordPdfPageSize,
  WordToPdfOptions,
  WordToPdfResult,
  convertWordHtmlToPdf,
  parseWordDocument,
} from '../utils/wordToPdfUtils';
import { formatBytes, triggerBlobDownload } from '../utils/format';
import { Dropzone } from '../components/Dropzone';

interface WordToPdfPageProps {
  onNotify: (type: 'success' | 'error' | 'info' | 'warning', title: string, description?: string) => void;
}

export function WordToPdfPage({ onNotify }: WordToPdfPageProps) {
  const [docInfo, setDocInfo] = useState<{
    name: string;
    size: number;
    html: string;
    warnings: string[];
  } | null>(null);
  const [result, setResult] = useState<WordToPdfResult | null>(null);
  const [showPreview, setShowPreview] = useState(false);

  const [options, setOptions] = useState<WordToPdfOptions>({
    pageSize: 'A4',
    orientation: 'portrait',
    marginMm: 16,
    includeHeaderFooter: true,
    includePageNumbers: true,
    includeBackground: false,
    backgroundColor: '#ffffff',
  });

  const [isLoading, setIsLoading] = useState(false);
  const [isConverting, setIsConverting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const resultUrlRef = useRef<string | null>(null);
  resultUrlRef.current = result?.url ?? null;

  useEffect(() => {
    return () => {
      if (resultUrlRef.current) URL.revokeObjectURL(resultUrlRef.current);
    };
  }, []);

  const handleFilesSelected = useCallback(
    async (files: File[]) => {
      const f = files[0];
      if (!f) return;
      setIsLoading(true);
      setError(null);
      setResult((prev) => {
        if (prev?.url) URL.revokeObjectURL(prev.url);
        return null;
      });
      try {
        const parsed = await parseWordDocument(f);
        setDocInfo(parsed);
        onNotify('success', 'Word document loaded', parsed.name);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unable to read Word file.';
        setError(msg);
        onNotify('error', 'Load failed', msg);
      } finally {
        setIsLoading(false);
      }
    },
    [onNotify]
  );

  const handleConvert = async () => {
    if (!docInfo) return;
    setIsConverting(true);
    setError(null);
    setResult((prev) => {
      if (prev?.url) URL.revokeObjectURL(prev.url);
      return null;
    });
    try {
      const res = await convertWordHtmlToPdf(docInfo.name, docInfo.html, options);
      setResult(res);
      onNotify(
        'success',
        `Converted to PDF (${res.pageCount} pages)`,
        `${res.filename} • ${formatBytes(res.size)}`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Conversion failed.';
      setError(msg);
      onNotify('error', 'Conversion failed', msg);
    } finally {
      setIsConverting(false);
    }
  };

  const handleClear = () => {
    if (result?.url) URL.revokeObjectURL(result.url);
    setDocInfo(null);
    setResult(null);
    setError(null);
    setShowPreview(false);
  };

  return (
    <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6 sm:py-10 lg:px-8">
      <div className="mb-8 flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl">
            Word to PDF
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Convert .DOC / .DOCX files into a genuine selectable-text PDF with tables, images &amp;
            page numbers.
          </p>
        </div>
        {docInfo && (
          <button
            type="button"
            onClick={handleClear}
            disabled={isConverting}
            className="inline-flex w-fit items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm font-semibold text-slate-700 hover:border-rose-300 hover:bg-rose-50 hover:text-rose-700 disabled:opacity-50"
          >
            <Trash2 className="h-4 w-4" />
            Remove Document
          </button>
        )}
      </div>

      {error && (
        <div className="mb-6 flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 p-4 text-xs text-rose-800">
          <AlertCircle className="mt-0.5 h-4.5 w-4.5 shrink-0 text-rose-600" />
          <p className="font-medium">{error}</p>
        </div>
      )}

      {showPreview && result && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/75 p-4"
          onClick={() => setShowPreview(false)}
        >
          <div
            className="flex h-[88vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
              <span className="text-sm font-bold text-slate-900">{result.filename}</span>
              <button
                type="button"
                onClick={() => setShowPreview(false)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <iframe src={result.url} title="PDF Preview" className="h-full w-full flex-1 bg-slate-100" />
          </div>
        </div>
      )}

      {!docInfo ? (
        <div className="mx-auto max-w-3xl">
          <Dropzone
            accept=".doc,.docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/msword"
            multiple={false}
            onFilesSelected={handleFilesSelected}
            disabled={isLoading}
            title={isLoading ? 'Reading Word document...' : 'Drop a .DOCX or .DOC file here'}
            subtitle="Preserves headings, tables, images, page sizes, headers/footers & page numbers"
          />
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <div className="space-y-4 lg:col-span-7">
            <div className="flex items-center gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs">
              <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-blue-100 text-blue-700">
                <FileText className="h-5 w-5" />
              </div>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-bold text-slate-900">{docInfo.name}</p>
                <p className="text-xs text-slate-500">{formatBytes(docInfo.size)}</p>
              </div>
            </div>

            {result && !isConverting && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-emerald-200 bg-emerald-50 p-4">
                <div className="flex items-start gap-3">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-600 text-white">
                    <CheckCircle2 className="h-5 w-5" />
                  </div>
                  <div>
                    <p className="text-sm font-bold text-emerald-900">{result.filename}</p>
                    <p className="text-xs text-emerald-700">
                      <strong>{result.pageCount} pages</strong> &bull; {formatBytes(result.size)}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setShowPreview(true)}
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

            {/* Rich Word Document Preview */}
            <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
              <div className="border-b border-slate-100 bg-slate-50 px-4 py-2.5 text-xs font-semibold text-slate-600">
                Document Content Preview
              </div>
              <div
                className="prose prose-sm max-h-[500px] max-w-none overflow-auto p-6 text-slate-800 [&_table]:w-full [&_table]:border-collapse [&_td]:border [&_td]:border-slate-300 [&_td]:p-2 [&_th]:border [&_th]:border-slate-300 [&_th]:bg-slate-100 [&_th]:p-2"
                dangerouslySetInnerHTML={{ __html: docInfo.html }}
              />
            </div>
          </div>

          <aside className="lg:col-span-5">
            <div className="sticky top-20 space-y-5 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
              <div className="flex items-center gap-2 border-b border-slate-100 pb-3 text-sm font-bold text-slate-900">
                <Sliders className="h-4 w-4 text-blue-600" />
                PDF Export Settings
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">
                    Page Size
                  </label>
                  <select
                    value={options.pageSize}
                    onChange={(e) =>
                      setOptions((p) => ({ ...p, pageSize: e.target.value as WordPdfPageSize }))
                    }
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs font-medium outline-none focus:border-blue-500"
                  >
                    <option value="A4">A4</option>
                    <option value="A3">A3</option>
                    <option value="A5">A5</option>
                    <option value="Letter">Letter</option>
                    <option value="Legal">Legal</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">
                    Orientation
                  </label>
                  <select
                    value={options.orientation}
                    onChange={(e) =>
                      setOptions((p) => ({
                        ...p,
                        orientation: e.target.value as 'portrait' | 'landscape',
                      }))
                    }
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs font-medium outline-none focus:border-blue-500"
                  >
                    <option value="portrait">Portrait</option>
                    <option value="landscape">Landscape</option>
                  </select>
                </div>
              </div>

              <div>
                <div className="mb-1 flex justify-between text-xs text-slate-700">
                  <span className="font-semibold">Margins</span>
                  <span className="font-bold text-blue-700">{options.marginMm} mm</span>
                </div>
                <input
                  type="range"
                  min={5}
                  max={35}
                  value={options.marginMm}
                  onChange={(e) => setOptions((p) => ({ ...p, marginMm: Number(e.target.value) }))}
                  className="w-full cursor-pointer"
                />
              </div>

              <div className="space-y-2.5 text-xs text-slate-700">
                <label className="flex cursor-pointer items-center gap-2.5">
                  <input
                    type="checkbox"
                    checked={options.includeHeaderFooter}
                    onChange={(e) =>
                      setOptions((p) => ({ ...p, includeHeaderFooter: e.target.checked }))
                    }
                    className="rounded border-slate-300 text-blue-600"
                  />
                  Include document header
                </label>
                <label className="flex cursor-pointer items-center gap-2.5">
                  <input
                    type="checkbox"
                    checked={options.includePageNumbers}
                    onChange={(e) =>
                      setOptions((p) => ({ ...p, includePageNumbers: e.target.checked }))
                    }
                    className="rounded border-slate-300 text-blue-600"
                  />
                  Include page numbers
                </label>
                <label className="flex cursor-pointer items-center gap-2.5">
                  <input
                    type="checkbox"
                    checked={options.includeBackground}
                    onChange={(e) =>
                      setOptions((p) => ({ ...p, includeBackground: e.target.checked }))
                    }
                    className="rounded border-slate-300 text-blue-600"
                  />
                  Include page background color
                </label>
                {options.includeBackground && (
                  <input
                    type="color"
                    value={options.backgroundColor}
                    onChange={(e) =>
                      setOptions((p) => ({ ...p, backgroundColor: e.target.value }))
                    }
                    className="h-8 w-full cursor-pointer rounded-lg border border-slate-300"
                  />
                )}
              </div>

              <button
                type="button"
                onClick={handleConvert}
                disabled={isConverting}
                className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-blue-600 px-5 py-3 text-sm font-semibold text-white shadow-md transition hover:bg-blue-700 disabled:opacity-60"
              >
                {isConverting ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Converting...
                  </>
                ) : (
                  <>
                    <Sparkles className="h-4 w-4" />
                    Convert to PDF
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
