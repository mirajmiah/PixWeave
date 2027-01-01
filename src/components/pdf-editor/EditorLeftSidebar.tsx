import { useState } from 'react';
import {
  MousePointer2,
  FilePenLine,
  Type,
  ImagePlus,
  Image as ImageIcon,
  Shapes,
  Square,
  Circle,
  Minus,
  MoveRight,
  Triangle,
  Diamond,
  Star,
  Table2,
  Highlighter,
  PenTool,
  Eraser,
  StickyNote,
  Stamp,
  PenLine,
  ScanText,
  Layers,
  FileStack,
  Wrench,
  Lock,
  Unlock,
  Eye,
  EyeOff,
  Trash2,
  RotateCw,
  RotateCcw,
  Copy,
  ArrowUp,
  ArrowDown,
  Plus,
  FilePlus2,
  FileOutput,
  RefreshCw,
} from 'lucide-react';
import { EditorElement, EditorPage, EditorTool } from '../../types/pdfEditor';
import { OCR_LANGUAGES } from '../../utils/ocrUtils';

export type LeftSidebarTab = 'tools' | 'layers' | 'pages';

interface EditorLeftSidebarProps {
  activeTab: LeftSidebarTab;
  onChangeTab: (tab: LeftSidebarTab) => void;
  tool: EditorTool;
  onSelectTool: (t: EditorTool) => void;
  onTriggerAddImage: () => void;
  onTriggerAddStamp: (label: string, color?: string) => void;
  onOpenSignature: () => void;
  onAddBlankPage: () => void;
  onTriggerMergePdf: () => void;
  onRunOcr: () => void;
  onClearOcr?: () => void;
  ocrLang: string;
  onChangeOcrLang: (lang: string) => void;
  isOcrRunning: boolean;
  ocrProgress: { pct: number; status: string } | null;
  activePage: EditorPage | null;
  pageElements: EditorElement[];
  selectedIds: string[];
  onSelectElement: (id: string) => void;
  onToggleLock: (id: string) => void;
  onToggleHide: (id: string) => void;
  onDeleteElement: (id: string) => void;
  pages: EditorPage[];
  activePageIdx: number;
  onSelectPage: (idx: number) => void;
  onRotatePage: (idx: number, delta: number) => void;
  onDuplicatePage: (idx: number) => void;
  onDeletePage: (idx: number) => void;
  onMovePage: (idx: number, dir: -1 | 1) => void;
  onFlipPageOrientation: (idx: number) => void;
  extractIndices: number[];
  onToggleExtractIndex: (idx: number) => void;
  onExtractSelected: () => void;
}

const SHAPE_TOOLS: { id: EditorTool; label: string; icon: typeof Square }[] = [
  { id: 'rect', label: 'Rectangle', icon: Square },
  { id: 'circle', label: 'Circle', icon: Circle },
  { id: 'line', label: 'Line', icon: Minus },
  { id: 'arrow', label: 'Arrow', icon: MoveRight },
  { id: 'triangle', label: 'Triangle', icon: Triangle },
  { id: 'diamond', label: 'Diamond', icon: Diamond },
  { id: 'star', label: 'Star', icon: Star },
];

const STAMPS = ['APPROVED', 'REJECTED', 'DRAFT', 'CONFIDENTIAL'];

export function EditorLeftSidebar({
  activeTab,
  onChangeTab,
  tool,
  onSelectTool,
  onTriggerAddImage,
  onTriggerAddStamp,
  onOpenSignature,
  onAddBlankPage,
  onTriggerMergePdf,
  onRunOcr,
  onClearOcr,
  ocrLang,
  onChangeOcrLang,
  isOcrRunning,
  ocrProgress,
  activePage,
  pageElements,
  selectedIds,
  onSelectElement,
  onToggleLock,
  onToggleHide,
  onDeleteElement,
  pages,
  activePageIdx,
  onSelectPage,
  onRotatePage,
  onDuplicatePage,
  onDeletePage,
  onMovePage,
  onFlipPageOrientation,
  extractIndices,
  onToggleExtractIndex,
  onExtractSelected,
}: EditorLeftSidebarProps) {
  const [showShapes, setShowShapes] = useState(false);
  const [showStamps, setShowStamps] = useState(false);
  const [stampColor, setStampColor] = useState<string>('#000000');

  const visibleLayers = [...pageElements].filter((e) => !e.deleted).reverse();

  const renderToolBtn = (
    id: EditorTool | 'add-image' | 'signature',
    label: string,
    desc: string,
    Icon: typeof MousePointer2,
    onClick: () => void,
    active = false
  ) => (
    <button
      key={id}
      type="button"
      onClick={onClick}
      title={`${label}: ${desc}`}
      className={`flex w-full items-start gap-2.5 rounded-xl border px-2.5 py-2 text-left transition ${
        active
          ? 'border-indigo-500 bg-indigo-50 text-indigo-800'
          : 'border-transparent text-slate-700 hover:border-slate-200 hover:bg-slate-50'
      }`}
    >
      <div
        className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ${
          active ? 'bg-indigo-600 text-white' : 'bg-slate-100 text-slate-600'
        }`}
      >
        <Icon className="h-3.5 w-3.5" />
      </div>
      <div className="min-w-0">
        <p className="truncate text-xs font-semibold">{label}</p>
        <p className="text-[10px] leading-snug text-slate-500">{desc}</p>
      </div>
    </button>
  );

  return (
    <div className="flex h-full flex-col">
      {/* Tabs */}
      <div className="mb-3 grid grid-cols-3 gap-1 rounded-xl bg-slate-100 p-1">
        {(
          [
            { id: 'tools', label: 'Tools', icon: Wrench },
            { id: 'layers', label: `Layers`, icon: Layers },
            { id: 'pages', label: `Pages`, icon: FileStack },
          ] as { id: LeftSidebarTab; label: string; icon: typeof Wrench }[]
        ).map((tab) => {
          const Icon = tab.icon;
          const isAct = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => onChangeTab(tab.id)}
              className={`inline-flex items-center justify-center gap-1 rounded-lg py-1.5 text-[11px] font-semibold transition ${
                isAct
                  ? 'bg-white text-indigo-700 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* Scrollable panel body */}
      <div className="flex-1 space-y-3 overflow-y-auto pr-0.5">
        {activeTab === 'tools' && (
          <>
            <div className="space-y-1">
              <p className="px-1 text-[10px] font-bold tracking-wider text-slate-400 uppercase">
                Basic &amp; Content
              </p>
              {renderToolBtn('select', 'Select', 'Pick, move & resize items', MousePointer2, () => onSelectTool('select'), tool === 'select')}
              {renderToolBtn('edit-text', 'Edit Text', 'Change existing text in your PDF', FilePenLine, () => onSelectTool('edit-text'), tool === 'edit-text')}
              {renderToolBtn('text', 'Add Text', 'Place a new text box anywhere', Type, () => onSelectTool('text'), tool === 'text')}
              {renderToolBtn('edit-image', 'Edit Images', 'Move, crop or replace images', ImageIcon, () => onSelectTool('edit-image'), tool === 'edit-image')}
              {renderToolBtn('add-image', 'Add Image', 'Upload a photo or logo', ImagePlus, onTriggerAddImage, false)}
            </div>

            <div className="space-y-1 border-t border-slate-100 pt-2">
              <p className="px-1 text-[10px] font-bold tracking-wider text-slate-400 uppercase">
                Shapes &amp; Tables
              </p>
              <button
                type="button"
                onClick={() => setShowShapes((s) => !s)}
                className={`flex w-full items-start gap-2.5 rounded-xl border px-2.5 py-2 text-left transition ${
                  SHAPE_TOOLS.some((s) => s.id === tool)
                    ? 'border-indigo-500 bg-indigo-50 text-indigo-800'
                    : 'border-transparent text-slate-700 hover:border-slate-200 hover:bg-slate-50'
                }`}
              >
                <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-600">
                  <Shapes className="h-3.5 w-3.5" />
                </div>
                <div className="min-w-0">
                  <p className="text-xs font-semibold">Shapes</p>
                  <p className="text-[10px] text-slate-500">Rectangles, circles, lines &amp; arrows</p>
                </div>
              </button>
              {showShapes && (
                <div className="grid grid-cols-2 gap-1 rounded-xl border border-slate-200 bg-slate-50 p-1.5">
                  {SHAPE_TOOLS.map((st) => {
                    const Icon = st.icon;
                    return (
                      <button
                        key={st.id}
                        type="button"
                        onClick={() => onSelectTool(st.id)}
                        className={`inline-flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-[11px] font-medium transition ${
                          tool === st.id
                            ? 'bg-indigo-600 text-white'
                            : 'bg-white text-slate-700 hover:bg-slate-100'
                        }`}
                      >
                        <Icon className="h-3.5 w-3.5" />
                        {st.label}
                      </button>
                    );
                  })}
                </div>
              )}

              {renderToolBtn('table', 'Tables', 'Insert or edit grid tables', Table2, () => onSelectTool('table'), tool === 'table')}
            </div>

            <div className="space-y-1 border-t border-slate-100 pt-2">
              <p className="px-1 text-[10px] font-bold tracking-wider text-slate-400 uppercase">
                Markup &amp; Sign
              </p>
              {renderToolBtn('highlight', 'Highlight', 'Mark key text & sections', Highlighter, () => onSelectTool('highlight'), tool === 'highlight')}
              {renderToolBtn('draw', 'Draw', 'Freehand pen on the page', PenTool, () => onSelectTool('draw'), tool === 'draw')}
              {renderToolBtn('eraser', 'Eraser', 'Remove any clicked item', Eraser, () => onSelectTool('eraser'), tool === 'eraser')}
              {renderToolBtn('note', 'Comments', 'Add sticky note remarks', StickyNote, () => onSelectTool('note'), tool === 'note')}
              <button
                type="button"
                onClick={() => setShowStamps((s) => !s)}
                className="flex w-full items-start gap-2.5 rounded-xl border border-transparent px-2.5 py-2 text-left text-slate-700 transition hover:border-slate-200 hover:bg-slate-50"
              >
                <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-600">
                  <Stamp className="h-3.5 w-3.5" />
                </div>
                <div className="min-w-0">
                  <p className="text-xs font-semibold">Stamps</p>
                  <p className="text-[10px] text-slate-500">Approved, Draft, Confidential…</p>
                </div>
              </button>
              {showStamps && (
                <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-2">
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-[10px] font-semibold text-slate-600">Stamp Color</span>
                    <div className="flex items-center gap-1">
                      {[
                        { hex: '#000000', name: 'Black' },
                        { hex: '#ffffff', name: 'White' },
                        { hex: '#16a34a', name: 'Green' },
                        { hex: '#dc2626', name: 'Red' },
                        { hex: '#1d4ed8', name: 'Blue' },
                        { hex: '#4f46e5', name: 'Indigo' },
                      ].map((sw) => (
                        <button
                          key={sw.hex}
                          type="button"
                          onClick={() => setStampColor(sw.hex)}
                          title={sw.name}
                          aria-label={`Stamp color ${sw.name}`}
                          className={`h-4.5 w-4.5 rounded-full border transition ${
                            stampColor === sw.hex
                              ? 'scale-110 border-indigo-500 ring-2 ring-indigo-300'
                              : 'border-slate-400'
                          }`}
                          style={{ backgroundColor: sw.hex }}
                        />
                      ))}
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-1">
                    {STAMPS.map((s) => (
                      <button
                        key={s}
                        type="button"
                        onClick={() => {
                          onTriggerAddStamp(s, stampColor);
                          setShowStamps(false);
                        }}
                        className={`rounded-lg border px-2 py-1.5 text-[10px] font-bold transition ${
                          stampColor === '#ffffff'
                            ? 'border-slate-700 bg-slate-800 text-white hover:bg-slate-700'
                            : 'paper-white border-slate-200 bg-white hover:bg-indigo-50'
                        }`}
                        style={{ color: stampColor }}
                      >
                        {s}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              {renderToolBtn('signature', 'Signature', 'Draw or type your signature', PenLine, onOpenSignature, false)}
            </div>

            {/* Scanned OCR Card (prominent only for scanned pages; quiet + Clear option for native PDFs) */}
            <div
              className={`space-y-2 rounded-xl border p-2.5 ${
                activePage?.isScanned
                  ? 'border-amber-200 bg-amber-50'
                  : 'border-slate-200 bg-slate-50'
              }`}
            >
              <div
                className={`flex items-center gap-1.5 text-xs font-bold ${
                  activePage?.isScanned ? 'text-amber-900' : 'text-slate-700'
                }`}
              >
                <ScanText
                  className={`h-4 w-4 ${activePage?.isScanned ? 'text-amber-700' : 'text-slate-500'}`}
                />
                Scanned PDF (OCR)
              </div>
              <p className={`text-[10px] ${activePage?.isScanned ? 'text-amber-800' : 'text-slate-500'}`}>
                {activePage?.isScanned
                  ? 'Scanned page detected — recognize text so you can edit it.'
                  : 'This page already has editable PDF text. Only use OCR for scanned images.'}
              </p>
              <select
                value={ocrLang}
                onChange={(e) => onChangeOcrLang(e.target.value)}
                className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-[11px] outline-none"
              >
                {OCR_LANGUAGES.map((l) => (
                  <option key={l.code} value={l.code}>
                    {l.label}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={onRunOcr}
                disabled={isOcrRunning || !activePage}
                className={`w-full rounded-lg py-1.5 text-xs font-semibold text-white disabled:opacity-60 ${
                  activePage?.isScanned
                    ? 'bg-amber-600 hover:bg-amber-700'
                    : 'bg-slate-700 hover:bg-slate-800'
                }`}
              >
                {isOcrRunning
                  ? `${ocrProgress?.pct ?? 0}% ${ocrProgress?.status ?? 'Working…'}`
                  : activePage?.ocrDone
                    ? 'Re-run OCR on Page'
                    : 'Run OCR on This Page'}
              </button>
              {activePage?.ocrDone && onClearOcr && (
                <button
                  type="button"
                  onClick={onClearOcr}
                  className="w-full rounded-lg border border-rose-200 bg-rose-50 py-1 text-[11px] font-semibold text-rose-700 hover:bg-rose-100"
                >
                  Clear OCR Overlay
                </button>
              )}
            </div>

            {/* Page Tools Quick Actions */}
            <div className="space-y-1.5 border-t border-slate-100 pt-2">
              <p className="px-1 text-[10px] font-bold tracking-wider text-slate-400 uppercase">
                Page Tools
              </p>
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={onAddBlankPage}
                  className="inline-flex items-center justify-center gap-1 rounded-xl border border-slate-200 bg-slate-50 px-2 py-2 text-[11px] font-semibold text-slate-700 hover:bg-slate-100"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Blank Page
                </button>
                <button
                  type="button"
                  onClick={onTriggerMergePdf}
                  className="inline-flex items-center justify-center gap-1 rounded-xl border border-slate-200 bg-slate-50 px-2 py-2 text-[11px] font-semibold text-slate-700 hover:bg-slate-100"
                >
                  <FilePlus2 className="h-3.5 w-3.5" />
                  Merge PDF
                </button>
              </div>
            </div>
          </>
        )}

        {activeTab === 'layers' && (
          <div className="space-y-1.5">
            <div className="flex items-center justify-between px-1">
              <span className="text-[11px] font-bold text-slate-700">
                Page {activePageIdx + 1} Layers ({visibleLayers.length})
              </span>
            </div>
            {visibleLayers.length === 0 ? (
              <p className="rounded-xl border border-dashed border-slate-200 p-4 text-center text-xs text-slate-500">
                No elements detected on this page yet.
              </p>
            ) : (
              visibleLayers.map((el) => {
                const isSel = selectedIds.includes(el.id);
                return (
                  <div
                    key={el.id}
                    onClick={() => onSelectElement(el.id)}
                    className={`flex cursor-pointer items-center justify-between gap-1.5 rounded-xl border px-2 py-1.5 transition ${
                      isSel
                        ? 'border-indigo-500 bg-indigo-50'
                        : 'border-slate-200 bg-white hover:bg-slate-50'
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[11px] font-semibold text-slate-800">
                        {el.label}
                      </p>
                      <div className="flex items-center gap-1">
                        <span
                          className={`rounded px-1 py-0.2 text-[9px] font-bold uppercase ${
                            el.source === 'ocr'
                              ? 'bg-amber-100 text-amber-800'
                              : el.source === 'native'
                                ? 'bg-slate-100 text-slate-600'
                                : 'bg-indigo-100 text-indigo-700'
                          }`}
                        >
                          {el.source === 'ocr' ? `OCR ${el.ocrConfidence ?? 0}%` : el.source === 'native' ? 'PDF' : 'New'}
                        </span>
                        {el.modified && (
                          <span className="text-[9px] font-semibold text-emerald-700">Edited</span>
                        )}
                      </div>
                    </div>
                    <div className="flex items-center gap-0.5" onClick={(e) => e.stopPropagation()}>
                      <button
                        type="button"
                        onClick={() => onToggleHide(el.id)}
                        className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                        title={el.hidden ? 'Show' : 'Hide'}
                      >
                        {el.hidden ? <EyeOff className="h-3 w-3" /> : <Eye className="h-3 w-3" />}
                      </button>
                      <button
                        type="button"
                        onClick={() => onToggleLock(el.id)}
                        className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                        title={el.locked ? 'Unlock' : 'Lock'}
                      >
                        {el.locked ? <Lock className="h-3 w-3 text-indigo-600" /> : <Unlock className="h-3 w-3" />}
                      </button>
                      <button
                        type="button"
                        onClick={() => onDeleteElement(el.id)}
                        className="rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                        title="Delete"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        )}

        {activeTab === 'pages' && (
          <div className="space-y-2">
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={onAddBlankPage}
                className="inline-flex items-center justify-center gap-1 rounded-xl border border-slate-200 bg-slate-50 px-2 py-1.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-100"
              >
                <Plus className="h-3.5 w-3.5" />
                Add Page
              </button>
              <button
                type="button"
                onClick={onTriggerMergePdf}
                className="inline-flex items-center justify-center gap-1 rounded-xl border border-slate-200 bg-slate-50 px-2 py-1.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-100"
              >
                <FilePlus2 className="h-3.5 w-3.5" />
                Merge PDF
              </button>
            </div>

            {extractIndices.length > 0 && (
              <button
                type="button"
                onClick={onExtractSelected}
                className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-emerald-600 py-1.5 text-[11px] font-semibold text-white hover:bg-emerald-700"
              >
                <FileOutput className="h-3.5 w-3.5" />
                Extract {extractIndices.length} Selected Page{extractIndices.length > 1 ? 's' : ''}
              </button>
            )}

            <div className="space-y-2">
              {pages.map((p, idx) => (
                <div
                  key={p.id}
                  onClick={() => onSelectPage(idx)}
                  className={`cursor-pointer rounded-xl border p-2 transition ${
                    idx === activePageIdx
                      ? 'border-indigo-500 bg-indigo-50 ring-1 ring-indigo-500'
                      : 'border-slate-200 bg-white hover:border-slate-300'
                  }`}
                >
                  <div className="flex items-start gap-2">
                    <input
                      type="checkbox"
                      checked={extractIndices.includes(idx)}
                      onClick={(e) => e.stopPropagation()}
                      onChange={() => onToggleExtractIndex(idx)}
                      title="Select for extraction"
                      className="mt-1 h-3.5 w-3.5 rounded accent-emerald-600"
                    />
                    <div className="paper-white flex h-20 flex-1 items-center justify-center overflow-hidden rounded border border-slate-200">
                      {p.thumbUrl ? (
                        <img
                          src={p.thumbUrl}
                          alt={`Page ${idx + 1}`}
                          className="max-h-20 w-auto object-contain"
                          style={{ transform: `rotate(${p.rotation}deg)` }}
                        />
                      ) : (
                        <span className="text-[10px] font-medium text-slate-400">Blank Page</span>
                      )}
                    </div>
                  </div>
                  <div className="mt-1.5 flex items-center justify-between text-[10px]">
                    <span className="font-bold text-slate-700">
                      P{idx + 1}
                      {p.isScanned && !p.ocrDone && (
                        <span className="ml-1 rounded bg-amber-100 px-1 text-[9px] text-amber-800">
                          Scan
                        </span>
                      )}
                    </span>
                    <div className="flex items-center gap-0.5" onClick={(e) => e.stopPropagation()}>
                      <button type="button" onClick={() => onMovePage(idx, -1)} className="rounded p-0.5 text-slate-500 hover:bg-slate-100 hover:text-indigo-600" title="Move Up"><ArrowUp className="h-3 w-3" /></button>
                      <button type="button" onClick={() => onMovePage(idx, 1)} className="rounded p-0.5 text-slate-500 hover:bg-slate-100 hover:text-indigo-600" title="Move Down"><ArrowDown className="h-3 w-3" /></button>
                      <button type="button" onClick={() => onRotatePage(idx, -90)} className="rounded p-0.5 text-slate-500 hover:bg-slate-100 hover:text-indigo-600" title="Rotate Left"><RotateCcw className="h-3 w-3" /></button>
                      <button type="button" onClick={() => onRotatePage(idx, 90)} className="rounded p-0.5 text-slate-500 hover:bg-slate-100 hover:text-indigo-600" title="Rotate Right"><RotateCw className="h-3 w-3" /></button>
                      <button type="button" onClick={() => onFlipPageOrientation(idx)} className="rounded p-0.5 text-slate-500 hover:bg-slate-100 hover:text-indigo-600" title="Flip Orientation"><RefreshCw className="h-3 w-3" /></button>
                      <button type="button" onClick={() => onDuplicatePage(idx)} className="rounded p-0.5 text-slate-500 hover:bg-slate-100 hover:text-indigo-600" title="Duplicate"><Copy className="h-3 w-3" /></button>
                      <button type="button" onClick={() => onDeletePage(idx)} className="rounded p-0.5 text-slate-500 hover:bg-rose-50 hover:text-rose-600" title="Delete"><Trash2 className="h-3 w-3" /></button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
