import { useEffect, useState } from 'react';
import { X, Crop, RotateCcw } from 'lucide-react';

interface CropRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface ImageCropMiniModalProps {
  imageUrl: string;
  initialCrop?: CropRect;
  onClose: () => void;
  onApply: (crop: CropRect) => void;
}

export function ImageCropMiniModal({
  imageUrl,
  initialCrop,
  onClose,
  onApply,
}: ImageCropMiniModalProps) {
  const [left, setLeft] = useState(Math.round((initialCrop?.x ?? 0) * 100));
  const [top, setTop] = useState(Math.round((initialCrop?.y ?? 0) * 100));
  const [right, setRight] = useState(
    Math.round((1 - (initialCrop?.x ?? 0) - (initialCrop?.w ?? 1)) * 100)
  );
  const [bottom, setBottom] = useState(
    Math.round((1 - (initialCrop?.y ?? 0) - (initialCrop?.h ?? 1)) * 100)
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const safeW = Math.max(5, 100 - left - right);
  const safeH = Math.max(5, 100 - top - bottom);

  const handleApply = () => {
    onApply({
      x: left / 100,
      y: top / 100,
      w: safeW / 100,
      h: safeH / 100,
    });
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Crop Image"
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-4 backdrop-blur-xs"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl"
      >
        <div className="mb-3 flex items-center justify-between">
          <div>
            <h2 className="text-sm font-bold text-slate-900">Crop Image</h2>
            <p className="text-xs text-slate-500">Adjust edges to keep only the area you want.</p>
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

        <div className="bg-checkerboard relative mx-auto mb-4 flex max-h-64 items-center justify-center overflow-hidden rounded-xl border border-slate-200 p-2">
          <div className="relative inline-block max-h-56 overflow-hidden">
            <img src={imageUrl} alt="Crop preview" className="block max-h-56 w-auto select-none" />
            <div
              className="pointer-events-none absolute border-2 border-indigo-500 shadow-[0_0_0_9999px_rgba(15,23,42,0.52)]"
              style={{
                left: `${left}%`,
                top: `${top}%`,
                width: `${safeW}%`,
                height: `${safeH}%`,
              }}
            />
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3 text-xs">
          <label className="space-y-1">
            <span className="flex justify-between font-medium text-slate-600">
              <span>Top</span>
              <span>{top}%</span>
            </span>
            <input
              type="range"
              min={0}
              max={Math.max(0, 95 - bottom)}
              value={top}
              onChange={(e) => setTop(Number(e.target.value))}
              className="w-full"
            />
          </label>
          <label className="space-y-1">
            <span className="flex justify-between font-medium text-slate-600">
              <span>Bottom</span>
              <span>{bottom}%</span>
            </span>
            <input
              type="range"
              min={0}
              max={Math.max(0, 95 - top)}
              value={bottom}
              onChange={(e) => setBottom(Number(e.target.value))}
              className="w-full"
            />
          </label>
          <label className="space-y-1">
            <span className="flex justify-between font-medium text-slate-600">
              <span>Left</span>
              <span>{left}%</span>
            </span>
            <input
              type="range"
              min={0}
              max={Math.max(0, 95 - right)}
              value={left}
              onChange={(e) => setLeft(Number(e.target.value))}
              className="w-full"
            />
          </label>
          <label className="space-y-1">
            <span className="flex justify-between font-medium text-slate-600">
              <span>Right</span>
              <span>{right}%</span>
            </span>
            <input
              type="range"
              min={0}
              max={Math.max(0, 95 - left)}
              value={right}
              onChange={(e) => setRight(Number(e.target.value))}
              className="w-full"
            />
          </label>
        </div>

        <div className="mt-4 flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => {
              setLeft(0);
              setTop(0);
              setRight(0);
              setBottom(0);
            }}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Reset
          </button>
          <button
            type="button"
            onClick={handleApply}
            className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700"
          >
            <Crop className="h-3.5 w-3.5" />
            Apply Crop
          </button>
        </div>
      </div>
    </div>
  );
}
