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
 * Modern framing-style crop overlay featuring a dark outer scrim,
 * crisp white L-shaped corner brackets, generous touch edge hit-targets,
 * and rule-of-thirds guide lines.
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
  const isDragging = activeHandle !== null;

  return (
    <div
      ref={containerRef}
      onPointerMove={handlePointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      className="pointer-events-auto absolute inset-0 select-none touch-none"
    >
      {/* Dimmed outer mask (4 dark bands outside the active crop frame) */}
      <div
        className="pointer-events-none absolute top-0 right-0 left-0 bg-black/65 transition-colors"
        style={{ height: `${boxTop}%` }}
      />
      <div
        className="pointer-events-none absolute right-0 bottom-0 left-0 bg-black/65 transition-colors"
        style={{ height: `${crop.bottom}%` }}
      />
      <div
        className="pointer-events-none absolute left-0 bg-black/65 transition-colors"
        style={{
          top: `${boxTop}%`,
          height: `${boxHeight}%`,
          width: `${boxLeft}%`,
        }}
      />
      <div
        className="pointer-events-none absolute right-0 bg-black/65 transition-colors"
        style={{
          top: `${boxTop}%`,
          height: `${boxHeight}%`,
          width: `${crop.right}%`,
        }}
      />

      {/* Active Framing Box */}
      <div
        onPointerDown={(e) => startDrag('move', e)}
        className="absolute z-10 cursor-move border border-white/85 shadow-[0_0_0_1px_rgba(0,0,0,0.35)]"
        style={{
          left: `${boxLeft}%`,
          top: `${boxTop}%`,
          width: `${boxWidth}%`,
          height: `${boxHeight}%`,
        }}
      >
        {/* Rule-of-thirds grid lines (subtle at rest, crisp while dragging) */}
        <div
          className={`pointer-events-none absolute inset-y-0 left-1/3 w-px transition-opacity ${
            isDragging ? 'bg-white/75' : 'bg-white/30'
          }`}
        />
        <div
          className={`pointer-events-none absolute inset-y-0 left-2/3 w-px transition-opacity ${
            isDragging ? 'bg-white/75' : 'bg-white/30'
          }`}
        />
        <div
          className={`pointer-events-none absolute inset-x-0 top-1/3 h-px transition-opacity ${
            isDragging ? 'bg-white/75' : 'bg-white/30'
          }`}
        />
        <div
          className={`pointer-events-none absolute inset-x-0 top-2/3 h-px transition-opacity ${
            isDragging ? 'bg-white/75' : 'bg-white/30'
          }`}
        />

        {/* 4 Thick White L-Shaped Corner Brackets (with generous touch hit area) */}
        <div
          onPointerDown={(e) => startDrag('nw', e)}
          className="absolute -top-[3px] -left-[3px] z-30 h-9 w-9 cursor-nwse-resize touch-none"
          title="Drag top-left corner"
        >
          <span className="pointer-events-none block h-5 w-5 rounded-tl-[2px] border-t-[3.5px] border-l-[3.5px] border-white drop-shadow-[0_1px_2px_rgba(0,0,0,0.65)]" />
        </div>
        <div
          onPointerDown={(e) => startDrag('ne', e)}
          className="absolute -top-[3px] -right-[3px] z-30 flex h-9 w-9 cursor-nesw-resize justify-end touch-none"
          title="Drag top-right corner"
        >
          <span className="pointer-events-none block h-5 w-5 rounded-tr-[2px] border-t-[3.5px] border-r-[3.5px] border-white drop-shadow-[0_1px_2px_rgba(0,0,0,0.65)]" />
        </div>
        <div
          onPointerDown={(e) => startDrag('sw', e)}
          className="absolute -bottom-[3px] -left-[3px] z-30 flex h-9 w-9 cursor-nesw-resize items-end touch-none"
          title="Drag bottom-left corner"
        >
          <span className="pointer-events-none block h-5 w-5 rounded-bl-[2px] border-b-[3.5px] border-l-[3.5px] border-white drop-shadow-[0_1px_2px_rgba(0,0,0,0.65)]" />
        </div>
        <div
          onPointerDown={(e) => startDrag('se', e)}
          className="absolute -right-[3px] -bottom-[3px] z-30 flex h-9 w-9 cursor-nwse-resize items-end justify-end touch-none"
          title="Drag bottom-right corner"
        >
          <span className="pointer-events-none block h-5 w-5 rounded-br-[2px] border-r-[3.5px] border-b-[3.5px] border-white drop-shadow-[0_1px_2px_rgba(0,0,0,0.65)]" />
        </div>

        {/* 4 Edge Drag Zones with slim white midpoint bars */}
        <div
          onPointerDown={(e) => startDrag('n', e)}
          className="absolute -top-2.5 right-9 left-9 z-20 flex h-5 cursor-ns-resize items-center justify-center touch-none"
          title="Drag top edge"
        >
          <span className="pointer-events-none h-[3px] w-7 rounded-full bg-white/95 drop-shadow-[0_1px_2px_rgba(0,0,0,0.6)]" />
        </div>
        <div
          onPointerDown={(e) => startDrag('s', e)}
          className="absolute right-9 -bottom-2.5 left-9 z-20 flex h-5 cursor-ns-resize items-center justify-center touch-none"
          title="Drag bottom edge"
        >
          <span className="pointer-events-none h-[3px] w-7 rounded-full bg-white/95 drop-shadow-[0_1px_2px_rgba(0,0,0,0.6)]" />
        </div>
        <div
          onPointerDown={(e) => startDrag('w', e)}
          className="absolute top-9 bottom-9 -left-2.5 z-20 flex w-5 cursor-ew-resize items-center justify-center touch-none"
          title="Drag left edge"
        >
          <span className="pointer-events-none h-7 w-[3px] rounded-full bg-white/95 drop-shadow-[0_1px_2px_rgba(0,0,0,0.6)]" />
        </div>
        <div
          onPointerDown={(e) => startDrag('e', e)}
          className="absolute top-9 -right-2.5 bottom-9 z-20 flex w-5 cursor-ew-resize items-center justify-center touch-none"
          title="Drag right edge"
        >
          <span className="pointer-events-none h-7 w-[3px] rounded-full bg-white/95 drop-shadow-[0_1px_2px_rgba(0,0,0,0.6)]" />
        </div>
      </div>
    </div>
  );
}
