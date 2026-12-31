import { useRef, useState } from 'react';

interface StraightenRulerProps {
  angle: number; // -45..45 degrees
  onChange: (nextAngle: number) => void;
  min?: number;
  max?: number;
}

/**
 * Tactile horizontal straighten/tilt ruler dial inspired by mobile framing editors.
 * Drag left or right to smoothly rotate between -45° and +45°; click the degree readout to reset to 0°.
 */
export function StraightenRuler({
  angle,
  onChange,
  min = -45,
  max = 45,
}: StraightenRulerProps) {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const [dragging, setDragging] = useState(false);
  const startRef = useRef<{ x: number; angle: number } | null>(null);

  const clamp = (v: number) => Math.max(min, Math.min(max, v));

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    setDragging(true);
    startRef.current = { x: e.clientX, angle };
  };

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragging || !startRef.current) return;
    // 4px horizontal drag = 1 degree tilt (natural, smooth precision)
    const deltaDeg = (startRef.current.x - e.clientX) / 4;
    const next = Math.round(clamp(startRef.current.angle + deltaDeg));
    if (next !== angle) onChange(next);
  };

  const onPointerUp = () => {
    setDragging(false);
    startRef.current = null;
  };

  // Show even-spaced ticks including exact 0° and ±10° major marks centered on the needle
  const ticks: number[] = [];
  const start = Math.ceil(min / 2) * 2;
  for (let t = start; t <= max; t += 2) {
    ticks.push(t);
  }

  return (
    <div className="flex w-full max-w-md items-center gap-3 rounded-full bg-slate-900/95 px-4 py-2.5 text-white shadow-lg ring-1 ring-white/10 select-none">
      <button
        type="button"
        onClick={() => onChange(0)}
        title="Click to reset angle to 0°"
        className={`w-10 shrink-0 rounded-md py-0.5 text-center font-mono text-sm font-bold transition ${
          angle === 0 ? 'text-slate-300' : 'text-rose-200 hover:bg-white/10'
        }`}
      >
        {angle}°
      </button>

      <div
        ref={trackRef}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        className="relative flex h-8 flex-1 cursor-ew-resize items-center justify-center overflow-hidden touch-none"
        role="slider"
        aria-label="Straighten angle"
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuenow={angle}
      >
        {/* Sliding tick marks */}
        <div
          className="relative flex h-full items-center transition-transform duration-75 ease-out"
          style={{
            transform: `translateX(${-angle * 4.5}px)`,
          }}
        >
          {ticks.map((tick) => {
            const isZero = tick === 0;
            const isMajor = tick % 10 === 0;
            const betweenZeroAndAngle =
              angle !== 0 &&
              ((angle > 0 && tick >= 0 && tick <= angle) ||
                (angle < 0 && tick <= 0 && tick >= angle));
            const distFromCur = Math.abs(tick - angle);
            const opacity = Math.max(0.18, 1 - distFromCur / 34);

            return (
              <span
                key={tick}
                className="flex w-[9px] shrink-0 items-center justify-center"
                style={{ opacity }}
              >
                <span
                  className={`block rounded-full transition-colors ${
                    betweenZeroAndAngle || (isZero && angle !== 0)
                      ? isMajor
                        ? 'h-5 w-[2px] bg-rose-200'
                        : 'h-3.5 w-[2px] bg-rose-200/90'
                      : isMajor
                      ? 'h-5 w-[1.5px] bg-white/85'
                      : 'h-2.5 w-px bg-white/50'
                  }`}
                />
              </span>
            );
          })}
        </div>

        {/* Fixed center indicator needle */}
        <span className="pointer-events-none absolute inset-y-0 left-1/2 w-[2px] -translate-x-1/2 rounded-full bg-rose-300 shadow-[0_0_6px_rgba(253,164,175,0.65)]" />
      </div>
    </div>
  );
}
