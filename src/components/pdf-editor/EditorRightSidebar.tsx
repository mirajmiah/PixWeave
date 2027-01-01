import { useState } from 'react';
import {
  AlignLeft,
  AlignCenter,
  AlignRight,
  Bold,
  Italic,
  Underline,
  Trash2,
  Copy,
  Lock,
  Unlock,
  ArrowUp,
  ArrowDown,
  Crop,
  FlipHorizontal2,
  FlipVertical2,
  ImagePlus,
  Plus,
  Minus,
  ChevronDown,
  AlertTriangle,
  Info,
} from 'lucide-react';
import {
  EditorElement,
  EditorFontFamily,
  EditorPage,
  TableData,
  TextAlign,
} from '../../types/pdfEditor';
import { parseClipboardHtmlToRichParagraphs } from '../../utils/richTextPaste';

interface EditorRightSidebarProps {
  page: EditorPage | null;
  selectedElements: EditorElement[];
  defaultFontSize: number;
  defaultFontFamily: EditorFontFamily;
  defaultColor: string;
  defaultStrokeWidth: number;
  defaultOpacity: number;
  onChangeDefaults: (patch: {
    fontSize?: number;
    fontFamily?: EditorFontFamily;
    color?: string;
    strokeWidth?: number;
    opacity?: number;
  }) => void;
  onUpdateElement: (id: string, patch: Partial<EditorElement>, recordHistory?: boolean) => void;
  onDuplicateSelected: () => void;
  onDeleteSelected: () => void;
  onToggleLockSelected: () => void;
  onReorderSelected: (dir: 'front' | 'back') => void;
  onOpenCropImage: (id: string) => void;
  onTriggerReplaceImage: (id: string) => void;
}

export function EditorRightSidebar({
  page,
  selectedElements,
  defaultFontSize,
  defaultFontFamily,
  defaultColor,
  defaultStrokeWidth,
  defaultOpacity,
  onChangeDefaults,
  onUpdateElement,
  onDuplicateSelected,
  onDeleteSelected,
  onToggleLockSelected,
  onReorderSelected,
  onOpenCropImage,
  onTriggerReplaceImage,
}: EditorRightSidebarProps) {
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [activeCell, setActiveCell] = useState<{ r: number; c: number }>({ r: 0, c: 0 });

  const single = selectedElements.length === 1 ? selectedElements[0] : null;
  const multi = selectedElements.length > 1;

  const updateTable = (el: EditorElement, nextTable: TableData) => {
    onUpdateElement(el.id, { table: nextTable, modified: true }, true);
  };

  if (multi) {
    return (
      <div className="space-y-4 text-xs">
        <div className="rounded-xl border border-indigo-200 bg-indigo-50 p-3 text-indigo-800">
          <p className="font-bold">{selectedElements.length} items selected</p>
          <p className="mt-0.5 text-[11px]">Drag them together or apply bulk actions below.</p>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={onDuplicateSelected}
            className="inline-flex items-center justify-center gap-1 rounded-xl border border-slate-200 bg-slate-50 py-2 font-semibold text-slate-700 hover:bg-slate-100"
          >
            <Copy className="h-3.5 w-3.5" />
            Duplicate
          </button>
          <button
            type="button"
            onClick={onToggleLockSelected}
            className="inline-flex items-center justify-center gap-1 rounded-xl border border-slate-200 bg-slate-50 py-2 font-semibold text-slate-700 hover:bg-slate-100"
          >
            <Lock className="h-3.5 w-3.5" />
            Lock / Unlock
          </button>
          <button
            type="button"
            onClick={() => onReorderSelected('front')}
            className="inline-flex items-center justify-center gap-1 rounded-xl border border-slate-200 bg-slate-50 py-2 font-semibold text-slate-700 hover:bg-slate-100"
          >
            <ArrowUp className="h-3.5 w-3.5" />
            Bring Front
          </button>
          <button
            type="button"
            onClick={() => onReorderSelected('back')}
            className="inline-flex items-center justify-center gap-1 rounded-xl border border-slate-200 bg-slate-50 py-2 font-semibold text-slate-700 hover:bg-slate-100"
          >
            <ArrowDown className="h-3.5 w-3.5" />
            Send Back
          </button>
        </div>

        <button
          type="button"
          onClick={onDeleteSelected}
          className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 py-2 font-semibold text-rose-700 hover:bg-rose-100"
        >
          <Trash2 className="h-3.5 w-3.5" />
          Delete Selected ({selectedElements.length})
        </button>
      </div>
    );
  }

  if (!single) {
    return (
      <div className="space-y-4 text-xs">
        <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-slate-600">
          <p className="flex items-center gap-1.5 font-bold text-slate-800">
            <Info className="h-3.5 w-3.5 text-indigo-600" />
            Quick Guide
          </p>
          <ul className="mt-2 space-y-1 text-[11px] leading-relaxed">
            <li>• <strong>Edit Text:</strong> Double-click any text on the page.</li>
            <li>• <strong>Replace Image:</strong> Tap an image, then choose Replace.</li>
            <li>• <strong>Move Element:</strong> Drag items anywhere; hold Shift to multi-select.</li>
            <li>• <strong>Undo / Redo:</strong> Use toolbar buttons or Ctrl+Z / Ctrl+Y.</li>
          </ul>
        </div>

        {page?.detectedSummary && (
          <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3">
            <p className="text-[11px] font-bold text-emerald-900">
              Detected on Page
            </p>
            <div className="mt-2 grid grid-cols-2 gap-1.5 text-[11px] text-emerald-800">
              <span>Text blocks: <strong>{page.detectedSummary.texts}</strong></span>
              <span>Images: <strong>{page.detectedSummary.images}</strong></span>
              <span>Tables: <strong>{page.detectedSummary.tables}</strong></span>
              <span>Shapes: <strong>{page.detectedSummary.shapes}</strong></span>
            </div>
            {page.isScanned && (
              <p className="mt-2 rounded-lg bg-amber-100 px-2 py-1 text-[10px] font-semibold text-amber-900">
                {page.ocrDone
                  ? `OCR complete • Avg confidence ${page.ocrConfidence ?? 0}%`
                  : 'Scanned page — run OCR from Tools to edit text.'}
              </p>
            )}
          </div>
        )}

        <div className="space-y-3 border-t border-slate-100 pt-3">
          <p className="text-[10px] font-bold tracking-wider text-slate-400 uppercase">
            Defaults for New Items
          </p>
          <div className="space-y-1.5">
            <span className="block font-semibold text-slate-600">Color</span>
            <div className="flex items-center gap-1.5">
              {['#000000', '#ffffff', '#334155', '#dc2626', '#16a34a', '#1d4ed8', '#4f46e5', '#d97706'].map((sw) => (
                <button
                  key={sw}
                  type="button"
                  onClick={() => onChangeDefaults({ color: sw })}
                  title={sw === '#000000' ? 'Black' : sw === '#ffffff' ? 'White' : sw}
                  className={`h-5 w-5 rounded-full border transition ${
                    defaultColor.toLowerCase() === sw
                      ? 'scale-110 border-indigo-500 ring-2 ring-indigo-300'
                      : 'border-slate-400'
                  }`}
                  style={{ backgroundColor: sw }}
                />
              ))}
            </div>
            <input
              type="color"
              value={defaultColor}
              onChange={(e) => onChangeDefaults({ color: e.target.value })}
              className="h-8 w-full cursor-pointer rounded-lg border border-slate-300"
            />
          </div>
          <label className="block space-y-1">
            <span className="font-semibold text-slate-600">Font Family</span>
            <select
              value={defaultFontFamily}
              onChange={(e) => onChangeDefaults({ fontFamily: e.target.value as EditorFontFamily })}
              className="w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs outline-none"
            >
              <option value="Helvetica">Helvetica (Sans)</option>
              <option value="TimesRoman">Times Roman (Serif)</option>
              <option value="Courier">Courier (Mono)</option>
            </select>
          </label>
          <label className="block space-y-1">
            <span className="flex justify-between font-semibold text-slate-600">
              <span>Font Size</span>
              <span>{defaultFontSize} pt</span>
            </span>
            <input
              type="range"
              min={8}
              max={64}
              value={defaultFontSize}
              onChange={(e) => onChangeDefaults({ fontSize: Number(e.target.value) })}
              className="w-full"
            />
          </label>
          <label className="block space-y-1">
            <span className="flex justify-between font-semibold text-slate-600">
              <span>Stroke Width</span>
              <span>{defaultStrokeWidth} pt</span>
            </span>
            <input
              type="range"
              min={1}
              max={12}
              value={defaultStrokeWidth}
              onChange={(e) => onChangeDefaults({ strokeWidth: Number(e.target.value) })}
              className="w-full"
            />
          </label>
          <label className="block space-y-1">
            <span className="flex justify-between font-semibold text-slate-600">
              <span>Opacity</span>
              <span>{Math.round(defaultOpacity * 100)}%</span>
            </span>
            <input
              type="range"
              min={10}
              max={100}
              value={Math.round(defaultOpacity * 100)}
              onChange={(e) => onChangeDefaults({ opacity: Number(e.target.value) / 100 })}
              className="w-full"
            />
          </label>
        </div>
      </div>
    );
  }

  const patchEl = (patch: Partial<EditorElement>, recordHistory = true) =>
    onUpdateElement(single.id, { ...patch, modified: true }, recordHistory);

  return (
    <div className="space-y-3 text-xs">
      {/* Header badge */}
      <div className="flex items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-2">
        <div className="min-w-0">
          <p className="truncate font-bold text-slate-900">{single.label}</p>
          <p className="text-[10px] text-slate-500">
            {single.source === 'ocr'
              ? `OCR Text • ${single.ocrConfidence ?? 0}% confidence`
              : single.source === 'native'
                ? single.kind === 'text' && single.original?.fontName
                  ? `Detected: ${single.original.fontName} • ${single.fontSize ?? 12}pt`
                  : 'Detected from PDF'
                : 'Added item'}
          </p>
        </div>
        {single.locked && <Lock className="h-3.5 w-3.5 shrink-0 text-indigo-600" />}
      </div>

      {/* TEXT PROPERTIES */}
      {(single.kind === 'text' || single.kind === 'stamp' || single.kind === 'note') && (
        <div className="space-y-2.5">
          {single.original?.fontSubstituted && single.kind === 'text' && (
            <div className="flex items-start gap-1.5 rounded-lg border border-amber-200 bg-amber-50 p-2 text-[10px] text-amber-900">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-700" />
              <span>
                Original font ({single.original.fontName || 'custom'}) isn&apos;t built in — mapped
                to <strong>{single.fontFamily ?? 'Helvetica'}</strong> on edit.
              </span>
            </div>
          )}

          <label className="block space-y-1">
            <span className="font-semibold text-slate-600">Text</span>
            <textarea
              rows={4}
              placeholder="Type or paste formatted text…"
              value={single.text || ''}
              onPaste={(e) => {
                if (single.kind !== 'text') return;
                const html = e.clipboardData.getData('text/html');
                if (!html) return;
                const parsed = parseClipboardHtmlToRichParagraphs(html, {
                  color: single.color || '#000000',
                  fontSize: single.fontSize ?? 12,
                  fontFamily: single.fontFamily ?? 'Helvetica',
                });
                if (parsed) {
                  e.preventDefault();
                  const estLines = parsed.paragraphs.reduce(
                    (sum, p) => sum + Math.max(1, Math.ceil((p.spans.map((s) => s.text).join('').length || 1) / 55)),
                    0
                  );
                  const neededH = Math.min(
                    0.92 - single.y,
                    Math.max(single.h, (estLines * ((single.fontSize ?? 12) * 1.45)) / Math.max(1, page?.heightPt ?? 792))
                  );
                  patchEl({ text: parsed.plainText, richParagraphs: parsed.paragraphs, h: neededH });
                }
              }}
              onChange={(e) => patchEl({ text: e.target.value, richParagraphs: undefined }, false)}
              className="w-full rounded-lg border border-slate-300 p-2 text-xs outline-none focus:border-indigo-500"
            />
          </label>

          {single.richParagraphs && single.richParagraphs.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-2 py-1.5 text-[10px] text-emerald-900">
              <span className="font-semibold">Copied formatting kept</span>
              <div className="flex gap-1">
                <button
                  type="button"
                  onClick={() =>
                    patchEl({
                      richParagraphs: single.richParagraphs!.map((p) => ({
                        ...p,
                        align: single.align ?? p.align,
                        spans: p.spans.map((s) => ({
                          ...s,
                          fontFamily: single.fontFamily,
                          fontSize: single.fontSize,
                          color: single.color,
                          bold: single.bold,
                          italic: single.italic,
                          underline: single.underline,
                        })),
                      })),
                    })
                  }
                  className="rounded bg-white px-1.5 py-0.5 font-semibold text-emerald-800 hover:bg-emerald-100"
                >
                  Apply My Style
                </button>
                <button
                  type="button"
                  onClick={() => patchEl({ richParagraphs: undefined })}
                  className="rounded bg-white px-1.5 py-0.5 font-semibold text-slate-600 hover:bg-slate-100"
                >
                  Plain
                </button>
              </div>
            </div>
          )}

          {single.kind === 'text' && (
            <>
              <div className="grid grid-cols-2 gap-2">
                <label className="space-y-1">
                  <span className="font-semibold text-slate-600">Font</span>
                  <select
                    value={single.fontFamily ?? 'Helvetica'}
                    onChange={(e) => patchEl({ fontFamily: e.target.value as EditorFontFamily })}
                    className="w-full rounded-lg border border-slate-300 px-1.5 py-1.5 text-[11px] outline-none"
                  >
                    <option value="Helvetica">Helvetica</option>
                    <option value="TimesRoman">Times Roman</option>
                    <option value="Courier">Courier</option>
                  </select>
                </label>
                <label className="space-y-1">
                  <span className="font-semibold text-slate-600">Size (pt)</span>
                  <input
                    type="number"
                    min={6}
                    max={96}
                    step={0.5}
                    value={single.fontSize ?? 14}
                    onChange={(e) => patchEl({ fontSize: Math.max(6, Math.min(96, Number(e.target.value) || 12)) })}
                    className="w-full rounded-lg border border-slate-300 px-2 py-1.5 text-[11px] outline-none"
                  />
                </label>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div className="flex gap-1">
                  <button
                    type="button"
                    onClick={() => patchEl({ bold: !single.bold })}
                    title="Bold"
                    className={`flex flex-1 items-center justify-center rounded-lg border py-1.5 ${
                      single.bold ? 'border-indigo-500 bg-indigo-50 text-indigo-700' : 'border-slate-300'
                    }`}
                  >
                    <Bold className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => patchEl({ italic: !single.italic })}
                    title="Italic"
                    className={`flex flex-1 items-center justify-center rounded-lg border py-1.5 ${
                      single.italic ? 'border-indigo-500 bg-indigo-50 text-indigo-700' : 'border-slate-300'
                    }`}
                  >
                    <Italic className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => patchEl({ underline: !single.underline })}
                    title="Underline"
                    className={`flex flex-1 items-center justify-center rounded-lg border py-1.5 ${
                      single.underline ? 'border-indigo-500 bg-indigo-50 text-indigo-700' : 'border-slate-300'
                    }`}
                  >
                    <Underline className="h-3.5 w-3.5" />
                  </button>
                </div>

                <div className="flex gap-1">
                  {(
                    [
                      { id: 'left', icon: AlignLeft },
                      { id: 'center', icon: AlignCenter },
                      { id: 'right', icon: AlignRight },
                    ] as { id: TextAlign; icon: typeof AlignLeft }[]
                  ).map((al) => {
                    const Icon = al.icon;
                    return (
                      <button
                        key={al.id}
                        type="button"
                        onClick={() => patchEl({ align: al.id })}
                        title={`Align ${al.id}`}
                        className={`flex flex-1 items-center justify-center rounded-lg border py-1.5 ${
                          (single.align ?? 'left') === al.id
                            ? 'border-indigo-500 bg-indigo-50 text-indigo-700'
                            : 'border-slate-300'
                        }`}
                      >
                        <Icon className="h-3.5 w-3.5" />
                      </button>
                    );
                  })}
                </div>
              </div>
            </>
          )}

          <div className="space-y-1.5">
            <span className="block font-semibold text-slate-600">Color</span>
            <div className="flex flex-wrap items-center gap-1.5">
              {[
                { hex: '#000000', label: 'Black' },
                { hex: '#ffffff', label: 'White' },
                { hex: '#334155', label: 'Slate' },
                { hex: '#dc2626', label: 'Red' },
                { hex: '#16a34a', label: 'Green' },
                { hex: '#1d4ed8', label: 'Blue' },
                { hex: '#4f46e5', label: 'Indigo' },
                { hex: '#d97706', label: 'Amber' },
              ].map((sw) => (
                <button
                  key={sw.hex}
                  type="button"
                  onClick={() => patchEl({ color: sw.hex })}
                  title={sw.label}
                  aria-label={`Color ${sw.label}`}
                  className={`h-5 w-5 rounded-full border transition ${
                    single.color.toLowerCase() === sw.hex
                      ? 'scale-110 border-indigo-500 ring-2 ring-indigo-300'
                      : 'border-slate-400'
                  }`}
                  style={{ backgroundColor: sw.hex }}
                />
              ))}
            </div>
            <input
              type="color"
              value={single.color}
              onChange={(e) => patchEl({ color: e.target.value }, false)}
              className="h-8 w-full cursor-pointer rounded-lg border border-slate-300"
            />
          </div>
        </div>
      )}

      {/* IMAGE PROPERTIES */}
      {single.kind === 'image' && (
        <div className="space-y-2.5">
          <div className="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              onClick={() => onTriggerReplaceImage(single.id)}
              className="inline-flex items-center justify-center gap-1 rounded-xl border border-indigo-200 bg-indigo-50 py-2 font-semibold text-indigo-700 hover:bg-indigo-100"
            >
              <ImagePlus className="h-3.5 w-3.5" />
              Replace
            </button>
            <button
              type="button"
              onClick={() => onOpenCropImage(single.id)}
              className="inline-flex items-center justify-center gap-1 rounded-xl border border-slate-200 bg-slate-50 py-2 font-semibold text-slate-700 hover:bg-slate-100"
            >
              <Crop className="h-3.5 w-3.5" />
              Crop
            </button>
            <button
              type="button"
              onClick={() => patchEl({ flipX: !single.flipX })}
              className={`inline-flex items-center justify-center gap-1 rounded-xl border py-1.5 font-semibold ${
                single.flipX
                  ? 'border-indigo-500 bg-indigo-50 text-indigo-700'
                  : 'border-slate-200 bg-slate-50 text-slate-700'
              }`}
            >
              <FlipHorizontal2 className="h-3.5 w-3.5" />
              Flip H
            </button>
            <button
              type="button"
              onClick={() => patchEl({ flipY: !single.flipY })}
              className={`inline-flex items-center justify-center gap-1 rounded-xl border py-1.5 font-semibold ${
                single.flipY
                  ? 'border-indigo-500 bg-indigo-50 text-indigo-700'
                  : 'border-slate-200 bg-slate-50 text-slate-700'
              }`}
            >
              <FlipVertical2 className="h-3.5 w-3.5" />
              Flip V
            </button>
          </div>
          <label className="flex items-center gap-2 text-[11px] font-medium text-slate-700">
            <input
              type="checkbox"
              checked={single.aspectLocked ?? true}
              onChange={(e) => onUpdateElement(single.id, { aspectLocked: e.target.checked }, false)}
              className="h-3.5 w-3.5 rounded accent-indigo-600"
            />
            Lock aspect ratio while resizing
          </label>
        </div>
      )}

      {/* SHAPE / HIGHLIGHT / LINE PROPERTIES */}
      {(single.kind === 'rect' ||
        single.kind === 'circle' ||
        single.kind === 'line' ||
        single.kind === 'arrow' ||
        single.kind === 'triangle' ||
        single.kind === 'diamond' ||
        single.kind === 'star' ||
        single.kind === 'highlight') && (
        <div className="space-y-2.5">
          {single.kind !== 'line' && single.kind !== 'arrow' && (
            <div className="space-y-1">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-slate-600">Fill Color</span>
                {single.kind !== 'highlight' && (
                  <label className="flex items-center gap-1 text-[10px] text-slate-500">
                    <input
                      type="checkbox"
                      checked={!single.fillColor || single.fillColor === 'transparent'}
                      onChange={(e) =>
                        patchEl({ fillColor: e.target.checked ? '' : single.color || '#6366f1' })
                      }
                    />
                    None
                  </label>
                )}
              </div>
              <input
                type="color"
                value={single.fillColor && single.fillColor !== 'transparent' ? single.fillColor : single.color || '#facc15'}
                onChange={(e) => patchEl({ fillColor: e.target.value, color: single.kind === 'highlight' ? e.target.value : single.color }, false)}
                className="h-8 w-full cursor-pointer rounded-lg border border-slate-300"
              />
            </div>
          )}

          {single.kind !== 'highlight' && (
            <>
              <label className="block space-y-1">
                <span className="font-semibold text-slate-600">Border / Stroke Color</span>
                <input
                  type="color"
                  value={single.strokeColor && single.strokeColor !== 'transparent' ? single.strokeColor : single.color || '#1d4ed8'}
                  onChange={(e) => patchEl({ strokeColor: e.target.value, color: e.target.value }, false)}
                  className="h-8 w-full cursor-pointer rounded-lg border border-slate-300"
                />
              </label>
              <label className="block space-y-1">
                <span className="flex justify-between font-semibold text-slate-600">
                  <span>Thickness</span>
                  <span>{single.strokeWidth ?? 2} pt</span>
                </span>
                <input
                  type="range"
                  min={1}
                  max={14}
                  value={single.strokeWidth ?? 2}
                  onChange={(e) => patchEl({ strokeWidth: Number(e.target.value) }, false)}
                  className="w-full"
                />
              </label>
            </>
          )}
        </div>
      )}

      {/* TABLE PROPERTIES */}
      {single.kind === 'table' && single.table && (() => {
        const tbl = single.table;
        const safeR = Math.min(activeCell.r, tbl.rows - 1);
        const safeC = Math.min(activeCell.c, tbl.cols - 1);
        const cell = tbl.cells[safeR]?.[safeC];

        const addRow = () => {
          const newRow = Array.from({ length: tbl.cols }, () => ({
            text: '',
            color: '#0f172a',
            bgColor: 'transparent',
            fontSize: 9.5,
          }));
          const rows = tbl.rows + 1;
          const rowHeights = Array.from({ length: rows }, () => 1 / rows);
          updateTable(single, { ...tbl, rows, cells: [...tbl.cells, newRow], rowHeights });
        };

        const removeRow = () => {
          if (tbl.rows <= 1) return;
          const cells = tbl.cells.filter((_, idx) => idx !== safeR);
          const rows = tbl.rows - 1;
          const rowHeights = Array.from({ length: rows }, () => 1 / rows);
          setActiveCell({ r: Math.max(0, safeR - 1), c: safeC });
          updateTable(single, { ...tbl, rows, cells, rowHeights });
        };

        const addCol = () => {
          const cells = tbl.cells.map((row) => [
            ...row,
            { text: '', color: '#0f172a', bgColor: 'transparent', fontSize: 9.5 },
          ]);
          const cols = tbl.cols + 1;
          const colWidths = Array.from({ length: cols }, () => 1 / cols);
          updateTable(single, { ...tbl, cols, cells, colWidths });
        };

        const removeCol = () => {
          if (tbl.cols <= 1) return;
          const cells = tbl.cells.map((row) => row.filter((_, idx) => idx !== safeC));
          const cols = tbl.cols - 1;
          const colWidths = Array.from({ length: cols }, () => 1 / cols);
          setActiveCell({ r: safeR, c: Math.max(0, safeC - 1) });
          updateTable(single, { ...tbl, cols, cells, colWidths });
        };

        const updateCell = (patch: Partial<NonNullable<typeof cell>>) => {
          const cells = tbl.cells.map((row, r) =>
            row.map((c, ci) => (r === safeR && ci === safeC ? { ...c, ...patch } : c))
          );
          updateTable(single, { ...tbl, cells });
        };

        return (
          <div className="space-y-2.5">
            <div className="grid grid-cols-2 gap-1.5">
              <button type="button" onClick={addRow} className="inline-flex items-center justify-center gap-1 rounded-lg border border-slate-200 bg-slate-50 py-1.5 text-[11px] font-semibold hover:bg-slate-100"><Plus className="h-3 w-3" />Row</button>
              <button type="button" onClick={removeRow} className="inline-flex items-center justify-center gap-1 rounded-lg border border-slate-200 bg-slate-50 py-1.5 text-[11px] font-semibold hover:bg-rose-50 hover:text-rose-600"><Minus className="h-3 w-3" />Row</button>
              <button type="button" onClick={addCol} className="inline-flex items-center justify-center gap-1 rounded-lg border border-slate-200 bg-slate-50 py-1.5 text-[11px] font-semibold hover:bg-slate-100"><Plus className="h-3 w-3" />Col</button>
              <button type="button" onClick={removeCol} className="inline-flex items-center justify-center gap-1 rounded-lg border border-slate-200 bg-slate-50 py-1.5 text-[11px] font-semibold hover:bg-rose-50 hover:text-rose-600"><Minus className="h-3 w-3" />Col</button>
            </div>

            <div className="max-h-36 overflow-auto rounded-lg border border-slate-200 p-1">
              <div
                className="grid gap-1"
                style={{ gridTemplateColumns: `repeat(${tbl.cols}, minmax(40px, 1fr))` }}
              >
                {tbl.cells.map((row, r) =>
                  row.map((c, ci) => (
                    <button
                      key={`${r}-${ci}`}
                      type="button"
                      onClick={() => setActiveCell({ r, c: ci })}
                      className={`truncate rounded border px-1 py-1 text-[10px] ${
                        r === safeR && ci === safeC
                          ? 'border-indigo-500 bg-indigo-50 font-bold text-indigo-800'
                          : 'border-slate-200 bg-white text-slate-600'
                      }`}
                    >
                      {c.text || `R${r + 1}C${ci + 1}`}
                    </button>
                  ))
                )}
              </div>
            </div>

            {cell && (
              <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-2">
                <p className="text-[10px] font-bold text-slate-600">
                  Cell R{safeR + 1}, C{safeC + 1}
                </p>
                <input
                  type="text"
                  value={cell.text}
                  onChange={(e) => updateCell({ text: e.target.value })}
                  className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1 text-[11px] outline-none"
                />
                <div className="grid grid-cols-2 gap-2">
                  <label className="text-[10px] font-medium text-slate-600">
                    Text Color
                    <input
                      type="color"
                      value={cell.color || '#0f172a'}
                      onChange={(e) => updateCell({ color: e.target.value })}
                      className="mt-0.5 h-7 w-full rounded border border-slate-300"
                    />
                  </label>
                  <label className="text-[10px] font-medium text-slate-600">
                    Cell BG
                    <input
                      type="color"
                      value={cell.bgColor && cell.bgColor !== 'transparent' ? cell.bgColor : '#ffffff'}
                      onChange={(e) => updateCell({ bgColor: e.target.value })}
                      className="mt-0.5 h-7 w-full rounded border border-slate-300"
                    />
                  </label>
                </div>
              </div>
            )}

            <div className="grid grid-cols-2 gap-2">
              <label className="text-[10px] font-medium text-slate-600">
                Border Color
                <input
                  type="color"
                  value={tbl.borderColor || '#94a3b8'}
                  onChange={(e) => updateTable(single, { ...tbl, borderColor: e.target.value })}
                  className="mt-0.5 h-7 w-full rounded border border-slate-300"
                />
              </label>
              <label className="text-[10px] font-medium text-slate-600">
                Border Width ({tbl.borderWidth}pt)
                <input
                  type="range"
                  min={0.5}
                  max={4}
                  step={0.5}
                  value={tbl.borderWidth}
                  onChange={(e) => updateTable(single, { ...tbl, borderWidth: Number(e.target.value) })}
                  className="mt-1.5 w-full"
                />
              </label>
            </div>
          </div>
        );
      })()}

      {/* Common Opacity & Rotation */}
      <div className="space-y-2 border-t border-slate-100 pt-2.5">
        <label className="block space-y-1">
          <span className="flex justify-between font-semibold text-slate-600">
            <span>Opacity</span>
            <span>{Math.round((single.opacity ?? 1) * 100)}%</span>
          </span>
          <input
            type="range"
            min={10}
            max={100}
            value={Math.round((single.opacity ?? 1) * 100)}
            onChange={(e) => patchEl({ opacity: Number(e.target.value) / 100 }, false)}
            className="w-full"
          />
        </label>

        {single.kind !== 'table' && (
          <label className="block space-y-1">
            <span className="flex justify-between font-semibold text-slate-600">
              <span>Rotation</span>
              <span>{Math.round(single.rotation ?? 0)}°</span>
            </span>
            <input
              type="range"
              min={0}
              max={360}
              value={Math.round(((single.rotation ?? 0) % 360 + 360) % 360)}
              onChange={(e) => patchEl({ rotation: Number(e.target.value) }, false)}
              className="w-full"
            />
          </label>
        )}
      </div>

      {/* Collapsible Advanced Position & Spacing */}
      <button
        type="button"
        onClick={() => setShowAdvanced((s) => !s)}
        className="flex w-full items-center justify-between rounded-lg border border-slate-200 px-2.5 py-1.5 text-[11px] font-semibold text-slate-600 hover:bg-slate-50"
      >
        Advanced Size &amp; Spacing
        <ChevronDown className={`h-3.5 w-3.5 transition-transform ${showAdvanced ? 'rotate-180' : ''}`} />
      </button>

      {showAdvanced && (
        <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-2.5">
          <div className="grid grid-cols-2 gap-2">
            <label className="text-[10px] font-medium text-slate-600">
              Width (%)
              <input
                type="number"
                min={2}
                max={100}
                value={Math.round(single.w * 100)}
                onChange={(e) => patchEl({ w: Math.min(1, Math.max(0.02, Number(e.target.value) / 100)) })}
                className="mt-0.5 w-full rounded border border-slate-300 bg-white px-2 py-1 text-[11px]"
              />
            </label>
            <label className="text-[10px] font-medium text-slate-600">
              Height (%)
              <input
                type="number"
                min={1}
                max={100}
                value={Math.round(single.h * 100)}
                onChange={(e) => patchEl({ h: Math.min(1, Math.max(0.015, Number(e.target.value) / 100)) })}
                className="mt-0.5 w-full rounded border border-slate-300 bg-white px-2 py-1 text-[11px]"
              />
            </label>
            <label className="text-[10px] font-medium text-slate-600">
              Left (%)
              <input
                type="number"
                min={0}
                max={98}
                value={Math.round(single.x * 100)}
                onChange={(e) => patchEl({ x: Math.min(0.98, Math.max(0, Number(e.target.value) / 100)) })}
                className="mt-0.5 w-full rounded border border-slate-300 bg-white px-2 py-1 text-[11px]"
              />
            </label>
            <label className="text-[10px] font-medium text-slate-600">
              Top (%)
              <input
                type="number"
                min={0}
                max={98}
                value={Math.round(single.y * 100)}
                onChange={(e) => patchEl({ y: Math.min(0.98, Math.max(0, Number(e.target.value) / 100)) })}
                className="mt-0.5 w-full rounded border border-slate-300 bg-white px-2 py-1 text-[11px]"
              />
            </label>
          </div>
          {single.kind === 'text' && (
            <div className="grid grid-cols-2 gap-2">
              <label className="text-[10px] font-medium text-slate-600">
                Line Spacing ({(single.lineHeight ?? 1.2).toFixed(2)})
                <input
                  type="range"
                  min={0.9}
                  max={2.4}
                  step={0.05}
                  value={single.lineHeight ?? 1.2}
                  onChange={(e) => patchEl({ lineHeight: Number(e.target.value) }, false)}
                  className="mt-1 w-full"
                />
              </label>
              <label className="text-[10px] font-medium text-slate-600">
                Letter Spacing ({single.letterSpacing ?? 0}pt)
                <input
                  type="range"
                  min={-1}
                  max={8}
                  step={0.25}
                  value={single.letterSpacing ?? 0}
                  onChange={(e) => patchEl({ letterSpacing: Number(e.target.value) }, false)}
                  className="mt-1 w-full"
                />
              </label>
            </div>
          )}
        </div>
      )}

      {/* Element Action Bar */}
      <div className="grid grid-cols-2 gap-1.5 border-t border-slate-100 pt-2.5">
        <button
          type="button"
          onClick={onDuplicateSelected}
          className="inline-flex items-center justify-center gap-1 rounded-xl border border-slate-200 bg-slate-50 py-1.5 font-semibold text-slate-700 hover:bg-slate-100"
        >
          <Copy className="h-3.5 w-3.5" />
          Duplicate
        </button>
        <button
          type="button"
          onClick={onToggleLockSelected}
          className="inline-flex items-center justify-center gap-1 rounded-xl border border-slate-200 bg-slate-50 py-1.5 font-semibold text-slate-700 hover:bg-slate-100"
        >
          {single.locked ? <Unlock className="h-3.5 w-3.5" /> : <Lock className="h-3.5 w-3.5" />}
          {single.locked ? 'Unlock' : 'Lock'}
        </button>
        <button
          type="button"
          onClick={() => onReorderSelected('front')}
          className="inline-flex items-center justify-center gap-1 rounded-xl border border-slate-200 bg-slate-50 py-1.5 font-semibold text-slate-700 hover:bg-slate-100"
        >
          <ArrowUp className="h-3.5 w-3.5" />
          Forward
        </button>
        <button
          type="button"
          onClick={() => onReorderSelected('back')}
          className="inline-flex items-center justify-center gap-1 rounded-xl border border-slate-200 bg-slate-50 py-1.5 font-semibold text-slate-700 hover:bg-slate-100"
        >
          <ArrowDown className="h-3.5 w-3.5" />
          Backward
        </button>
      </div>

      <button
        type="button"
        onClick={onDeleteSelected}
        className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 py-2 font-semibold text-rose-700 hover:bg-rose-100"
      >
        <Trash2 className="h-3.5 w-3.5" />
        Delete Element
      </button>
    </div>
  );
}
