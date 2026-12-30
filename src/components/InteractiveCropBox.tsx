import { useRef, useState } from 'react';

export interface CropInsets {
  top: number; // 0..100 %
  right: number; // 0..100 %
  bottom: number; // 0..100 %
  left: number; // 0..100 %
}

type HandleKind = 'n' | 's' | 'e' | 'w' | 'nw' | 'ne' | 'sw' | 'se' | 'move';

interface InteractiveCropBoxProps {
  crop: CropInsets;
  onChange: (next: CropInsets) => void;
  minSizePct?: number;
}

/**
 * Interactive visual crop overlay with dimmed outer mask, dashed border,
 * rule-of-thirds grid lines, center crosshair, and 8 draggable white circular handles.
 * Coordinates are percentages (top, right, bottom, left insets 0..100).
 */
export function InteractiveCropBox({
  crop,
  onChange,
  minSizePct = 10,
}: InteractiveCropBoxProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [activeHandle, setActiveHandle] = useState<HandleKind | null>(null);
  const dragStartRef = useRef<{
    x: number;
    y: number;
    crop: CropInsets;
  } | null>(null);

  const clamp = (val: number, min: number, max: number) => Math.min(max, Math.max(min, val));

  const startDrag = (handle: HandleKind, e: React.PointerEvent) => {
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    setActiveHandle(handle);
    dragStartRef.current = { x: e.clientX, y: e.clientY, crop: { ...crop } };
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    if (!activeHandle || !dragStartRef.current || !containerRef.current) return;
    const rect = containerRef.current.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    const dxPct = ((e.clientX - dragStartRef.current.x) / rect.width) * 100;
    const dyPct = ((e.clientY - dragStartRef.current.y) / rect.height) * 100;
    const orig = dragStartRef.current.crop;

    let { top, right, bottom, left } = orig;

    if (activeHandle === 'move') {
      const boxW = 100 - orig.left - orig.right;
      const boxH = 100 - orig.top - orig.bottom;
      left = clamp(orig.left + dxPct, 0, 100 - boxW);
      right = 100 - boxW - left;
      top = clamp(orig.top + dyPct, 0, 100 - boxH);
      bottom = 100 - boxH - top;
    } else {
      if (activeHandle.includes('n')) {
        top = clamp(orig.top + dyPct, 0, 100 - orig.bottom - minSizePct);
      }
      if (activeHandle.includes('s')) {
        bottom = clamp(orig.bottom - dyPct, 0, 100 - orig.top - minSizePct);
      }
      if (activeHandle.includes('w')) {
        left = clamp(orig.left + dxPct, 0, 100 - orig.right - minSizePct);
      }
      if (activeHandle.includes('e')) {
        right = clamp(orig.right - dxPct, 0, 100 - orig.left - minSizePct);
      }
    }

    onChange({
      top: Math.round(top * 10) / 10,
      right: Math.round(right * 10) / 10,
      bottom: Math.round(bottom * 10) / 10,
      left: Math.round(left * 10) / 10,
    });
  };

  const endDrag = () => {
    setActiveHandle(null);
    dragStartRef.current = null;
  };

  const boxLeft = crop.left;
  const boxTop = crop.top;
  const boxWidth = Math.max(minSizePct, 100 - crop.left - crop.right);
  const boxHeight = Math.max(minSizePct, 100 - crop.top - crop.bottom);

  const handleClass =
    'absolute z-20 h-4 w-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-slate-400/70 bg-white shadow-md transition-transform hover:scale-115 active:scale-110 touch-none';

  return (
    <div
      ref={containerRef}
      onPointerMove={handlePointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      className="pointer-events-auto absolute inset-0 select-none touch-none"
    >
      {/* Dimmed outer mask (4 dark bands around the crop rectangle) */}
      <div
        className="pointer-events-none absolute top-0 left-0 right-0 bg-slate-950/55"
        style={{ height: `${boxTop}%` }}
      />
      <div
        className="pointer-events-none absolute bottom-0 left-0 right-0 bg-slate-950/55"
        style={{ height: `${crop.bottom}%` }}
      />
      <div
        className="pointer-events-none absolute left-0 bg-slate-950/55"
        style={{
          top: `${boxTop}%`,
          height: `${boxHeight}%`,
          width: `${boxLeft}%`,
        }}
      />
      <div
        className="pointer-events-none absolute right-0 bg-slate-950/55"
        style={{
          top: `${boxTop}%`,
          height: `${boxHeight}%`,
          width: `${crop.right}%`,
        }}
      />

      {/* Active Crop Frame */}
      <div
        onPointerDown={(e) => startDrag('move', e)}
        className="absolute z-10 cursor-move border border-dashed border-white shadow-[0_0_0_1px_rgba(0,0,0,0.25)]"
        style={{
          left: `${boxLeft}%`,
          top: `${boxTop}%`,
          width: `${boxWidth}%`,
          height: `${boxHeight}%`,
        }}
      >
        {/* Rule-of-thirds grid lines */}
        <div className="pointer-events-none absolute inset-y-0 left-1/3 w-px bg-white/75" />
        <div className="pointer-events-none absolute inset-y-0 left-2/3 w-px bg-white/75" />
        <div className="pointer-events-none absolute inset-x-0 top-1/3 h-px bg-white/75" />
        <div className="pointer-events-none absolute inset-x-0 top-2/3 h-px bg-white/75" />

        {/* Subtle center crosshair */}
        <div className="pointer-events-none absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2">
          <div className="h-3 w-px bg-white/90" />
          <div className="absolute top-1/2 left-1/2 h-px w-3 -translate-x-1/2 -translate-y-1/2 bg-white/90" />
        </div>
      </div>

      {/* 4 Corner Handles */}
      <div
        onPointerDown={(e) => startDrag('nw', e)}
        className={`${handleClass} cursor-nwse-resize`}
        style={{ left: `${boxLeft}%`, top: `${boxTop}%` }}
        title="Drag top-left corner"
      />
      <div
        onPointerDown={(e) => startDrag('ne', e)}
        className={`${handleClass} cursor-nesw-resize`}
        style={{ left: `${boxLeft + boxWidth}%`, top: `${boxTop}%` }}
        title="Drag top-right corner"
      />
      <div
        onPointerDown={(e) => startDrag('sw', e)}
        className={`${handleClass} cursor-nesw-resize`}
        style={{ left: `${boxLeft}%`, top: `${boxTop + boxHeight}%` }}
        title="Drag bottom-left corner"
      />
      <div
        onPointerDown={(e) => startDrag('se', e)}
        className={`${handleClass} cursor-nwse-resize`}
        style={{ left: `${boxLeft + boxWidth}%`, top: `${boxTop + boxHeight}%` }}
        title="Drag bottom-right corner"
      />

      {/* 4 Edge Midpoint Handles */}
      <div
        onPointerDown={(e) => startDrag('n', e)}
        className={`${handleClass} cursor-ns-resize`}
        style={{ left: `${boxLeft + boxWidth / 2}%`, top: `${boxTop}%` }}
        title="Drag top edge"
      />
      <div
        onPointerDown={(e) => startDrag('s', e)}
        className={`${handleClass} cursor-ns-resize`}
        style={{ left: `${boxLeft + boxWidth / 2}%`, top: `${boxTop + boxHeight}%` }}
        title="Drag bottom edge"
      />
      <div
        onPointerDown={(e) => startDrag('w', e)}
        className={`${handleClass} cursor-ew-resize`}
        style={{ left: `${boxLeft}%`, top: `${boxTop + boxHeight / 2}%` }}
        title="Drag left edge"
      />
      <div
        onPointerDown={(e) => startDrag('e', e)}
        className={`${handleClass} cursor-ew-resize`}
        style={{ left: `${boxLeft + boxWidth}%`, top: `${boxTop + boxHeight / 2}%` }}
        title="Drag right edge"
      />
    </div>
  );
}
