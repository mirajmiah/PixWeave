import { useEffect, useRef, useState } from 'react';
import { X, Eraser, Check } from 'lucide-react';

interface SignatureModalProps {
  onClose: () => void;
  onInsert: (dataUrl: string) => void;
}

export function SignatureModal({ onClose, onInsert }: SignatureModalProps) {
  const [tab, setTab] = useState<'draw' | 'type'>('draw');
  const [typedText, setTypedText] = useState('');
  const [inkColor, setInkColor] = useState('#0f172a');
  const [hasStroke, setHasStroke] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const drawingRef = useRef(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const clearCanvas = () => {
    const c = canvasRef.current;
    if (!c) return;
    c.getContext('2d')?.clearRect(0, 0, c.width, c.height);
    setHasStroke(false);
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const c = canvasRef.current;
    if (!c) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drawingRef.current = true;
    setHasStroke(true);
    const ctx = c.getContext('2d')!;
    const r = c.getBoundingClientRect();
    const sx = c.width / r.width;
    const sy = c.height / r.height;
    ctx.beginPath();
    ctx.moveTo((e.clientX - r.left) * sx, (e.clientY - r.top) * sy);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawingRef.current || !canvasRef.current) return;
    const c = canvasRef.current;
    const ctx = c.getContext('2d')!;
    const r = c.getBoundingClientRect();
    const sx = c.width / r.width;
    const sy = c.height / r.height;
    ctx.lineWidth = 4;
    ctx.strokeStyle = inkColor;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.lineTo((e.clientX - r.left) * sx, (e.clientY - r.top) * sy);
    ctx.stroke();
  };

  const handleInsert = () => {
    if (tab === 'draw') {
      if (!canvasRef.current || !hasStroke) return;
      onInsert(canvasRef.current.toDataURL('image/png'));
      return;
    }
    const clean = typedText.trim();
    if (!clean) return;
    const c = document.createElement('canvas');
    c.width = 640;
    c.height = 180;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = inkColor;
    ctx.font = 'italic 72px Georgia, "Times New Roman", serif';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'center';
    ctx.fillText(clean, c.width / 2, c.height / 2);
    onInsert(c.toDataURL('image/png'));
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Add Signature"
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-4 backdrop-blur-xs"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl"
      >
        <div className="mb-3 flex items-center justify-between">
          <div>
            <h2 className="text-sm font-bold text-slate-900">Add Signature</h2>
            <p className="text-xs text-slate-500">Draw with finger/mouse or type your name.</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100"
            aria-label="Close"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mb-3 flex gap-1 rounded-xl bg-slate-100 p-1">
          <button
            type="button"
            onClick={() => setTab('draw')}
            className={`flex-1 rounded-lg py-1.5 text-xs font-semibold transition ${
              tab === 'draw' ? 'bg-white text-indigo-700 shadow-xs' : 'text-slate-600'
            }`}
          >
            Draw
          </button>
          <button
            type="button"
            onClick={() => setTab('type')}
            className={`flex-1 rounded-lg py-1.5 text-xs font-semibold transition ${
              tab === 'type' ? 'bg-white text-indigo-700 shadow-xs' : 'text-slate-600'
            }`}
          >
            Type Name
          </button>
        </div>

        <div className="mb-3 flex items-center gap-2">
          <span className="text-xs font-medium text-slate-600">Ink:</span>
          {['#0f172a', '#1d4ed8', '#0f766e', '#7c2d12'].map((col) => (
            <button
              key={col}
              type="button"
              onClick={() => setInkColor(col)}
              className={`h-6 w-6 rounded-full border-2 ${
                inkColor === col ? 'border-indigo-500 ring-2 ring-indigo-200' : 'border-slate-300'
              }`}
              style={{ backgroundColor: col }}
              aria-label={`Ink ${col}`}
            />
          ))}
        </div>

        {tab === 'draw' ? (
          <canvas
            ref={canvasRef}
            width={720}
            height={280}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={() => {
              drawingRef.current = false;
            }}
            onPointerCancel={() => {
              drawingRef.current = false;
            }}
            className="paper-white h-40 w-full cursor-crosshair touch-none rounded-xl border border-slate-300 bg-white"
          />
        ) : (
          <div className="space-y-2">
            <input
              type="text"
              value={typedText}
              onChange={(e) => setTypedText(e.target.value)}
              placeholder="Type your full name"
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm outline-none focus:border-indigo-500"
            />
            <div className="paper-white flex h-24 items-center justify-center rounded-xl border border-slate-200 px-4">
              <span
                className="truncate font-serif text-3xl italic"
                style={{ color: inkColor }}
              >
                {typedText || 'Your Signature'}
              </span>
            </div>
          </div>
        )}

        <div className="mt-4 flex items-center justify-between gap-2">
          {tab === 'draw' ? (
            <button
              type="button"
              onClick={clearCanvas}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100"
            >
              <Eraser className="h-3.5 w-3.5" />
              Clear
            </button>
          ) : (
            <span />
          )}
          <button
            type="button"
            onClick={handleInsert}
            disabled={tab === 'draw' ? !hasStroke : !typedText.trim()}
            className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
          >
            <Check className="h-3.5 w-3.5" />
            Insert Signature
          </button>
        </div>
      </div>
    </div>
  );
}
