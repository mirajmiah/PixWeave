import { useCallback, useRef, useState } from 'react';
import { UploadCloud, ImagePlus, FileText, FolderArchive, FileUp } from 'lucide-react';

interface DropzoneProps {
  onFilesSelected: (files: File[]) => void;
  accept?: string;
  multiple?: boolean;
  compact?: boolean;
  title?: string;
  subtitle?: string;
  buttonLabel?: string;
  formats?: string[];
  disabled?: boolean;
}

type FileKind = 'image' | 'pdf' | 'word' | 'zip' | 'generic';

function deriveDropzoneMeta(
  accept: string,
  multiple: boolean,
  customLabel?: string,
  customFormats?: string[]
): { kind: FileKind; buttonText: string; formatBadges: string[] } {
  const lower = accept.toLowerCase();

  let kind: FileKind = 'generic';
  if (lower.includes('.zip') || lower.includes('application/zip')) {
    kind = 'zip';
  } else if (lower.includes('.doc') || lower.includes('wordprocessingml') || lower.includes('msword')) {
    kind = 'word';
  } else if (lower.includes('.pdf') || lower.includes('application/pdf')) {
    kind = 'pdf';
  } else if (
    lower.includes('image/') ||
    /\.(jpg|jpeg|png|webp|bmp|gif|svg)\b/.test(lower)
  ) {
    kind = 'image';
  }

  let buttonText = customLabel;
  if (!buttonText) {
    if (kind === 'zip') buttonText = multiple ? 'Select ZIP Files' : 'Select ZIP File';
    else if (kind === 'word') buttonText = multiple ? 'Select Word Files' : 'Select Word File';
    else if (kind === 'pdf') buttonText = multiple ? 'Select PDF Files' : 'Select PDF File';
    else if (kind === 'image') buttonText = multiple ? 'Select Images' : 'Select Image';
    else buttonText = multiple ? 'Select Files' : 'Select File';
  }

  let formatBadges = customFormats;
  if (!formatBadges) {
    if (kind === 'zip') {
      formatBadges = ['ZIP'];
    } else if (kind === 'word') {
      formatBadges = ['DOC', 'DOCX'];
    } else if (kind === 'pdf') {
      formatBadges = ['PDF'];
    } else if (kind === 'image') {
      const explicitExts = Array.from(
        new Set(
          (lower.match(/\.(jpg|jpeg|png|webp|gif|bmp|svg)\b/g) || []).map((e) =>
            e.slice(1).toUpperCase()
          )
        )
      );
      formatBadges =
        explicitExts.length > 0 ? explicitExts : ['JPG', 'JPEG', 'PNG', 'WEBP', 'BMP'];
    } else {
      const parsed = Array.from(
        new Set(
          (lower.match(/\.[a-z0-9]{2,6}\b/g) || []).map((e) => e.slice(1).toUpperCase())
        )
      );
      formatBadges = parsed;
    }
  }

  return { kind, buttonText, formatBadges };
}

export function Dropzone({
  onFilesSelected,
  accept = '.jpg,.jpeg,.png,.webp,.bmp,image/jpeg,image/png,image/webp,image/bmp',
  multiple = true,
  compact = false,
  title = 'Drop your files here, or click to browse',
  subtitle = 'Processed privately in your browser — nothing is uploaded',
  buttonLabel,
  formats,
  disabled = false,
}: DropzoneProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  const { kind, buttonText, formatBadges } = deriveDropzoneMeta(
    accept,
    multiple,
    buttonLabel,
    formats
  );

  const Icon =
    kind === 'zip'
      ? FolderArchive
      : kind === 'pdf' || kind === 'word'
      ? FileText
      : kind === 'image'
      ? ImagePlus
      : FileUp;

  const handleDragOver = useCallback(
    (e: React.DragEvent<HTMLDivElement>) => {
      e.preventDefault();
      e.stopPropagation();
      if (!disabled) setIsDragging(true);
    },
    [disabled]
  );

  const handleDragLeave = useCallback((e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
  }, []);

  const handleDrop = useCallback(
    (e: React.DragEvent<HTMLDivElement>) => {
      e.preventDefault();
      e.stopPropagation();
      setIsDragging(false);
      if (disabled) return;
      const files = Array.from(e.dataTransfer.files || []);
      if (files.length > 0) {
        onFilesSelected(files);
      }
    },
    [disabled, onFilesSelected]
  );

  const handleInputChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const files = Array.from(e.target.files || []);
      if (files.length > 0) {
        onFilesSelected(files);
      }
      // Reset so re-selecting the same file triggers onChange
      e.target.value = '';
    },
    [onFilesSelected]
  );

  return (
    <div
      role="button"
      tabIndex={disabled ? -1 : 0}
      onClick={() => !disabled && inputRef.current?.click()}
      onKeyDown={(e) => {
        if (!disabled && (e.key === 'Enter' || e.key === ' ')) {
          e.preventDefault();
          inputRef.current?.click();
        }
      }}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      className={`group relative cursor-pointer rounded-2xl border-2 border-dashed transition-all outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 focus-visible:ring-offset-2 ${
        compact ? 'px-5 py-4' : 'px-6 py-12 sm:py-16'
      } ${
        isDragging
          ? 'scale-[1.01] border-indigo-500 bg-indigo-50/70'
          : 'border-slate-300 bg-white hover:border-indigo-400 hover:bg-slate-50/70'
      } ${disabled ? 'pointer-events-none opacity-60' : ''}`}
    >
      <input
        ref={inputRef}
        type="file"
        accept={accept}
        multiple={multiple}
        onChange={handleInputChange}
        className="sr-only"
        disabled={disabled}
      />

      {compact ? (
        <div className="flex flex-col items-center justify-center gap-2 text-center sm:flex-row sm:gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600 transition group-hover:bg-indigo-100">
            <Icon className="h-4.5 w-4.5" />
          </div>
          <div className="text-left">
            <p className="text-sm font-semibold text-slate-800">{title}</p>
            <p className="text-xs text-slate-500">{subtitle}</p>
          </div>
        </div>
      ) : (
        <div className="flex flex-col items-center text-center">
          <div
            className={`mb-4 flex h-16 w-16 items-center justify-center rounded-2xl transition-colors ${
              isDragging
                ? 'bg-indigo-600 text-white'
                : 'bg-indigo-50 text-indigo-600 group-hover:bg-indigo-100'
            }`}
          >
            <UploadCloud className="h-8 w-8" />
          </div>
          <p className="text-base font-semibold text-slate-900 sm:text-lg">{title}</p>
          <p className="mt-1.5 max-w-md text-sm text-slate-500">{subtitle}</p>
          <div className="mt-5 inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white shadow-sm shadow-indigo-600/20 transition group-hover:bg-indigo-700">
            <Icon className="h-4 w-4" />
            {buttonText}
          </div>
          {formatBadges.length > 0 && (
            <div className="mt-4 flex flex-wrap items-center justify-center gap-1.5">
              {formatBadges.map((ext) => (
                <span
                  key={ext}
                  className="rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] font-semibold text-slate-500"
                >
                  {ext}
                </span>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
