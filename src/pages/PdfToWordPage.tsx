import { useCallback, useEffect, useRef, useState } from 'react';
import {
  FileType2,
  Download,
  Trash2,
  Loader2,
  CheckCircle2,
  AlertCircle,
  Sliders,
  Sparkles,
} from 'lucide-react';
import {
  PdfToWordInspection,
  PdfToWordOptions,
  PdfToWordResult,
  convertPdfToWord,
  inspectPdfForWord,
} from '../utils/pdfToWordUtils';
import { formatBytes, triggerBlobDownload } from '../utils/format';
import { Dropzone } from '../components/Dropzone';

interface PdfToWordPageProps {
  onNotify: (type: 'success' | 'error' | 'info' | 'warning', title: string, description?: string) => void;
}

export function PdfToWordPage({ onNotify }: PdfToWordPageProps) {
  const [pdfInfo, setPdfInfo] = useState<PdfToWordInspection | null>(null);
  const [result, setResult] = useState<PdfToWordResult | null>(null);
  const [options, setOptions] = useState<PdfToWordOptions>({
    mode: 'layout',
    preservePageSize: true,
    preserveOrientation: true,
    preserveImages: true,
    preserveTables: true,
    preserveColumns: true,
    preserveFontsAndAlignment: true,
  });

  const [isLoading, setIsLoading] = useState(false);
  const [isConverting, setIsConverting] = useState(false);
  const [progress, setProgress] = useState({ current: 0, total: 0, label: '' });
  const [error, setError] = useState<string | null>(null);
  const thumbRef = useRef<string | null>(null);
  thumbRef.current = pdfInfo?.thumbnailUrl ?? null;

  useEffect(() => {
    return () => {
      if (thumbRef.current) URL.revokeObjectURL(thumbRef.current);
    };
  }, []);

  const handleFilesSelected = useCallback(
    async (files: File[]) => {
      const f = files[0];
      if (!f) return;
      setIsLoading(true);
      setError(null);
      setResult(null);
      try {
        if (pdfInfo?.thumbnailUrl) URL.revokeObjectURL(pdfInfo.thumbnailUrl);
        const info = await inspectPdfForWord(f);
        setPdfInfo(info);
        onNotify('success', 'PDF loaded', `${info.name} (${info.pageCount} pages)`);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unable to read PDF.';
        setError(msg);
        onNotify('error', 'Load failed', msg);
      } finally {
        setIsLoading(false);
      }
    },
    [onNotify, pdfInfo]
  );

  const handleConvert = async () => {
    if (!pdfInfo) return;
    setIsConverting(true);
    setError(null);
    setResult(null);
    setProgress({ current: 0, total: pdfInfo.pageCount, label: 'Analyzing PDF layout...' });
    try {
      const res = await convertPdfToWord(pdfInfo, options, (cur, tot, label) => {
        setProgress({ current: cur, total: tot, label });
      });
      setResult(res);
      onNotify('success', 'Converted to Word (.DOCX)', `${res.filename} • ${formatBytes(res.size)}`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Conversion failed.';
      setError(msg);
      onNotify('error', 'Conversion failed', msg);
    } finally {
      setIsConverting(false);
    }
  };

  const handleClear = () => {
    if (pdfInfo?.thumbnailUrl) URL.revokeObjectURL(pdfInfo.thumbnailUrl);
    setPdfInfo(null);
    setResult(null);
    setError(null);
  };

  return (
    <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6 sm:py-10 lg:px-8">
      <div className="mb-8 flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl">
            PDF to Word (.DOCX)
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Convert PDFs into genuinely editable Word documents with layout, columns, tables &amp;
            formatting preserved.
          </p>
        </div>
        {pdfInfo && (
          <button
            type="button"
            onClick={handleClear}
            disabled={isConverting}
            className="inline-flex w-fit items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm font-semibold text-slate-700 hover:border-rose-300 hover:bg-rose-50 hover:text-rose-700 disabled:opacity-50"
          >
            <Trash2 className="h-4 w-4" />
            Remove PDF
          </button>
        )}
      </div>

      {error && (
        <div className="mb-6 flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 p-4 text-xs text-rose-800">
          <AlertCircle className="mt-0.5 h-4.5 w-4.5 shrink-0 text-rose-600" />
          <p className="font-medium">{error}</p>
        </div>
      )}

      {!pdfInfo ? (
        <div className="mx-auto max-w-3xl">
          <Dropzone
            accept=".pdf,application/pdf"
            multiple={false}
            onFilesSelected={handleFilesSelected}
            disabled={isLoading}
            title={isLoading ? 'Reading PDF...' : 'Drop a PDF file here, or click to upload'}
            subtitle="Produces real editable .DOCX text, columns, tables & page sizes — processed locally"
          />
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <div className="space-y-4 lg:col-span-7">
            <div className="flex flex-col gap-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs sm:flex-row sm:items-center">
              <div className="flex h-36 w-28 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-slate-200 bg-slate-100">
                {pdfInfo.thumbnailUrl ? (
                  <img
                    src={pdfInfo.thumbnailUrl}
                    alt={pdfInfo.name}
                    className="h-full w-full object-contain"
                  />
                ) : (
                  <FileType2 className="h-10 w-10 text-slate-400" />
                )}
              </div>
              <div className="min-w-0 flex-1 space-y-2">
                <p className="truncate text-base font-bold text-slate-900">{pdfInfo.name}</p>
                <div className="flex flex-wrap gap-2 text-xs">
                  <span className="rounded-lg bg-slate-100 px-2.5 py-1 font-semibold text-slate-800">
                    {pdfInfo.pageCount} {pdfInfo.pageCount === 1 ? 'Page' : 'Pages'}
                  </span>
                  <span className="rounded-lg bg-slate-100 px-2.5 py-1 font-semibold text-slate-800">
                    {formatBytes(pdfInfo.size)}
                  </span>
                  <span className="rounded-lg bg-slate-100 px-2.5 py-1 font-medium text-slate-700">
                    {Math.round((pdfInfo.widthPt / 72) * 25.4)} ×{' '}
                    {Math.round((pdfInfo.heightPt / 72) * 25.4)} mm
                  </span>
                </div>
              </div>
            </div>

            {isConverting && (
              <div className="rounded-xl border border-blue-200 bg-blue-50 p-4">
                <div className="flex justify-between text-xs font-semibold text-blue-800">
                  <span className="flex items-center gap-2">
                    <Loader2 className="h-4 w-4 animate-spin" />
                    {progress.label}
                  </span>
                  <span>
                    {Math.round((progress.current / Math.max(1, progress.total)) * 100)}%
                  </span>
                </div>
                <div className="mt-2 h-2 overflow-hidden rounded-full bg-blue-100">
                  <div
                    className="h-full rounded-full bg-blue-600 transition-all"
                    style={{
                      width: `${Math.round((progress.current / Math.max(1, progress.total)) * 100)}%`,
                    }}
                  />
                </div>
              </div>
            )}

            {result && !isConverting && (
              <div className="space-y-4 rounded-2xl border border-emerald-200 bg-emerald-50 p-5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-start gap-3">
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-600 text-white">
                      <CheckCircle2 className="h-5 w-5" />
                    </div>
                    <div>
                      <p className="text-sm font-bold text-emerald-900">{result.filename}</p>
                      <p className="text-xs text-emerald-700">
                        {formatBytes(result.size)} &bull; {result.pageCount} pages &bull;{' '}
                        {result.detectedColumns}-column layout &bull; {result.detectedTables} tables
                        &bull; {result.detectedImages} images
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => triggerBlobDownload(result.blob, result.filename)}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-700"
                  >
                    <Download className="h-4 w-4" />
                    Download DOCX
                  </button>
                </div>

                {result.previewText && (
                  <div className="rounded-xl border border-emerald-200 bg-white p-4">
                    <p className="mb-1.5 text-[11px] font-bold text-slate-500 uppercase">
                      Editable Text Preview
                    </p>
                    <pre className="max-h-56 overflow-auto whitespace-pre-wrap font-sans text-xs leading-relaxed text-slate-700">
                      {result.previewText}
                    </pre>
                  </div>
                )}
              </div>
            )}
          </div>

          <aside className="lg:col-span-5">
            <div className="sticky top-20 space-y-5 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
              <div className="flex items-center gap-2 border-b border-slate-100 pb-3 text-sm font-bold text-slate-900">
                <Sliders className="h-4 w-4 text-blue-600" />
                Conversion Settings
              </div>

              <div className="grid grid-cols-2 gap-1.5 rounded-xl bg-slate-100 p-1">
                <button
                  type="button"
                  onClick={() => setOptions((p) => ({ ...p, mode: 'layout' }))}
                  className={`rounded-lg py-1.5 text-xs font-semibold transition ${
                    options.mode === 'layout' ? 'bg-white text-blue-700 shadow-2xs' : 'text-slate-600'
                  }`}
                >
                  Preserve Layout
                </button>
                <button
                  type="button"
                  onClick={() => setOptions((p) => ({ ...p, mode: 'editable' }))}
                  className={`rounded-lg py-1.5 text-xs font-semibold transition ${
                    options.mode === 'editable' ? 'bg-white text-blue-700 shadow-2xs' : 'text-slate-600'
                  }`}
                >
                  Editable Text
                </button>
              </div>

              <div className="space-y-2.5 text-xs text-slate-700">
                {[
                  { key: 'preservePageSize', label: 'Preserve original page size (A4, Letter, etc.)' },
                  { key: 'preserveOrientation', label: 'Preserve page orientation' },
                  { key: 'preserveImages', label: 'Extract & preserve images and diagrams' },
                  { key: 'preserveColumns', label: 'Detect & keep multi-column layouts (2–3 cols)' },
                  { key: 'preserveTables', label: 'Convert aligned rows into Word tables' },
                  { key: 'preserveFontsAndAlignment', label: 'Preserve bold, italic, sizes & alignment' },
                ].map((opt) => (
                  <label key={opt.key} className="flex cursor-pointer items-center gap-2.5">
                    <input
                      type="checkbox"
                      checked={options[opt.key as keyof PdfToWordOptions] as boolean}
                      onChange={(e) =>
                        setOptions((p) => ({ ...p, [opt.key]: e.target.checked }))
                      }
                      className="rounded border-slate-300 text-blue-600"
                    />
                    {opt.label}
                  </label>
                ))}
              </div>

              <p className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-[11px] leading-relaxed text-slate-600">
                Generates a genuine editable Microsoft Word <strong>.DOCX</strong> file directly in
                your browser (not page screenshots). Complex floating graphics may need minor tweaks
                in Word.
              </p>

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
                    Convert to Word (.DOCX)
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
