import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { AudioSample, SliceMarker } from '../engine/chop/types';
import { computePeaks } from '../engine/chop/chopPlayer';
import {
  findSliceAt,
  insertMarkerAt,
  moveBoundary,
  removeBoundary,
  snapToZeroCrossing,
} from '../engine/chop/markers';

export interface ChopWaveformProps {
  sample: AudioSample;
  slices: SliceMarker[];
  mode: 'trim' | 'chop';
  viewStart: number;
  viewEnd: number;
  playheadFrame: number | null;
  selectedSlice: number;
  snap: boolean;
  onTrimChange: (start: number, end: number) => void;
  onSlicesChange: (slices: SliceMarker[]) => void;
  onSelectSlice: (i: number) => void;
  onAuditionSlice: (i: number) => void;
  onViewChange: (start: number, end: number) => void;
}

const HEIGHT = 190;
const MIN_WINDOW = 256;
const SLICE_BG = ['rgba(56,189,248,0.07)', 'rgba(251,191,36,0.07)'];

type Drag =
  | { kind: 'trimStart' }
  | { kind: 'trimEnd' }
  | { kind: 'boundary'; index: number; moved: boolean }
  | { kind: 'click'; x: number; moved: boolean };

export const ChopWaveform: React.FC<ChopWaveformProps> = (props) => {
  const {
    sample,
    slices,
    mode,
    viewStart,
    viewEnd,
    playheadFrame,
    selectedSlice,
    snap,
    onTrimChange,
    onSlicesChange,
    onSelectSlice,
    onAuditionSlice,
    onViewChange,
  } = props;

  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [width, setWidth] = useState(600);
  const dragRef = useRef<Drag | null>(null);
  const propsRef = useRef(props);
  propsRef.current = props;

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    setWidth(Math.max(50, Math.floor(el.clientWidth)));
    const ro = new ResizeObserver(() => setWidth(Math.max(50, Math.floor(el.clientWidth))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const span = Math.max(1, viewEnd - viewStart);
  const frameToX = (f: number) => ((f - viewStart) / span) * width;
  const xToFrame = (x: number) => viewStart + (x / width) * span;

  const peaks = useMemo(() => {
    try {
      return computePeaks(sample, Math.floor(viewStart), Math.ceil(viewEnd), width);
    } catch {
      return null;
    }
  }, [sample, viewStart, viewEnd, width]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.floor(width * dpr);
    canvas.height = Math.floor(HEIGHT * dpr);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#0d1018';
    ctx.fillRect(0, 0, width, HEIGHT);

    const f2x = (f: number) => ((f - viewStart) / span) * width;
    const tsx = f2x(sample.trimStartFrame);
    const tex = f2x(sample.trimEndFrame);

    if (mode === 'chop') {
      slices.forEach((s, i) => {
        const x0 = f2x(s.startFrame);
        const x1 = f2x(s.endFrame);
        if (x1 < 0 || x0 > width) return;
        ctx.fillStyle = i === selectedSlice ? 'rgba(52,211,153,0.2)' : SLICE_BG[i % 2];
        ctx.fillRect(x0, 0, x1 - x0, HEIGHT);
      });
    }

    // center line
    ctx.strokeStyle = '#202636';
    ctx.beginPath();
    ctx.moveTo(0, HEIGHT / 2);
    ctx.lineTo(width, HEIGHT / 2);
    ctx.stroke();

    if (peaks) {
      ctx.fillStyle = '#9aa5ba';
      const mid = HEIGHT / 2;
      const n = Math.min(peaks.min.length, width);
      for (let x = 0; x < n; x++) {
        const y0 = mid - Math.max(-1, Math.min(1, peaks.max[x])) * (mid - 4);
        const y1 = mid - Math.max(-1, Math.min(1, peaks.min[x])) * (mid - 4);
        ctx.fillRect(x, y0, 1, Math.max(1, y1 - y0));
      }
    }

    // outside trim shading
    ctx.fillStyle = 'rgba(0,0,0,0.55)';
    if (tsx > 0) ctx.fillRect(0, 0, Math.min(width, tsx), HEIGHT);
    if (tex < width) ctx.fillRect(Math.max(0, tex), 0, width - Math.max(0, tex), HEIGHT);

    if (mode === 'chop') {
      ctx.font = '10px ui-sans-serif, system-ui, sans-serif';
      slices.forEach((s, i) => {
        const x0 = f2x(s.startFrame);
        if (x0 >= -20 && x0 <= width) {
          ctx.fillStyle = '#38bdf8';
          ctx.fillRect(Math.round(x0), 0, 1, HEIGHT);
          if (i > 0) {
            ctx.fillRect(Math.round(x0) - 4, 0, 9, 10);
          }
          ctx.fillStyle = i === selectedSlice ? '#6ee7b7' : '#cbd5e1';
          ctx.fillText(String(i + 1), Math.max(2, x0 + 4), 22);
        }
      });
    } else {
      ctx.fillStyle = '#f59e0b';
      for (const x of [tsx, tex]) {
        if (x >= -6 && x <= width + 6) {
          ctx.fillRect(Math.round(x) - 1, 0, 2, HEIGHT);
          ctx.fillRect(Math.round(x) - 5, 0, 10, 14);
        }
      }
    }

    if (playheadFrame !== null) {
      const px = f2x(playheadFrame);
      if (px >= 0 && px <= width) {
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(Math.round(px), 0, 1.5, HEIGHT);
      }
    }
  }, [peaks, width, viewStart, span, sample.trimStartFrame, sample.trimEndFrame, slices, mode, selectedSlice, playheadFrame]);

  // wheel zoom / pan (non-passive)
  useEffect(() => {
    const el = canvasRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const p = propsRef.current;
      const total = p.sample.totalFrames;
      const rect = el.getBoundingClientRect();
      const w = Math.max(1, rect.width);
      const cur = Math.max(1, p.viewEnd - p.viewStart);
      const delta = e.deltaY !== 0 ? e.deltaY : e.deltaX;
      if (e.shiftKey) {
        const shift = (delta / w) * cur;
        let s = p.viewStart + shift;
        s = Math.max(0, Math.min(total - cur, s));
        p.onViewChange(Math.round(s), Math.round(s + cur));
        return;
      }
      const px = Math.max(0, Math.min(w, e.clientX - rect.left));
      const anchor = p.viewStart + (px / w) * cur;
      const factor = Math.exp(delta * 0.0025);
      const nw = Math.max(Math.min(MIN_WINDOW, total), Math.min(total, cur * factor));
      let s = anchor - (px / w) * nw;
      s = Math.max(0, Math.min(total - nw, s));
      p.onViewChange(Math.round(s), Math.round(s + nw));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  const localX = (e: React.PointerEvent | React.MouseEvent) => {
    const rect = canvasRef.current!.getBoundingClientRect();
    return Math.max(0, Math.min(rect.width, e.clientX - rect.left));
  };

  const nearestBoundary = (x: number, tol: number): number => {
    let best = -1;
    let bestD = tol + 1;
    for (let i = 1; i < slices.length; i++) {
      const d = Math.abs(frameToX(slices[i].startFrame) - x);
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    }
    return best;
  };

  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const x = localX(e);
    canvasRef.current?.setPointerCapture(e.pointerId);
    if (mode === 'trim') {
      const ds = Math.abs(frameToX(sample.trimStartFrame) - x);
      const de = Math.abs(frameToX(sample.trimEndFrame) - x);
      if (Math.min(ds, de) <= 10) {
        dragRef.current = { kind: ds <= de ? 'trimStart' : 'trimEnd' };
      } else {
        dragRef.current = null;
      }
      return;
    }
    if (e.altKey) {
      let idx = nearestBoundary(x, 8);
      if (idx < 0) idx = findSliceAt(slices, xToFrame(x));
      if (idx >= 1) onSlicesChange(removeBoundary(slices, idx));
      dragRef.current = null;
      return;
    }
    const b = nearestBoundary(x, 8);
    if (b >= 1) dragRef.current = { kind: 'boundary', index: b, moved: false };
    else dragRef.current = { kind: 'click', x, moved: false };
  };

  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const d = dragRef.current;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const x = localX(e);
    if (!d) {
      if (mode === 'trim') {
        const near = Math.min(
          Math.abs(frameToX(sample.trimStartFrame) - x),
          Math.abs(frameToX(sample.trimEndFrame) - x),
        );
        canvas.style.cursor = near <= 10 ? 'ew-resize' : 'default';
      } else {
        canvas.style.cursor = nearestBoundary(x, 8) >= 1 ? 'ew-resize' : 'pointer';
      }
      return;
    }
    const frame = Math.round(xToFrame(x));
    if (d.kind === 'trimStart') {
      onTrimChange(Math.min(frame, sample.trimEndFrame - 1), sample.trimEndFrame);
    } else if (d.kind === 'trimEnd') {
      onTrimChange(sample.trimStartFrame, Math.max(frame, sample.trimStartFrame + 1));
    } else if (d.kind === 'boundary') {
      d.moved = true;
      onSlicesChange(moveBoundary(slices, d.index, frame));
    } else if (Math.abs(x - d.x) > 3) {
      d.moved = true;
    }
  };

  const onPointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const d = dragRef.current;
    dragRef.current = null;
    try {
      canvasRef.current?.releasePointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
    if (!d) return;
    const x = localX(e);
    if (d.kind === 'boundary') {
      if (d.moved && snap) {
        const cur = slices[d.index];
        if (cur) {
          const f = snapToZeroCrossing(sample.channels, cur.startFrame);
          onSlicesChange(moveBoundary(slices, d.index, f));
        }
      }
    } else if (d.kind === 'click' && !d.moved) {
      const i = findSliceAt(slices, xToFrame(x));
      if (i >= 0) {
        onSelectSlice(i);
        onAuditionSlice(i);
      }
    }
  };

  const onDoubleClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (mode !== 'chop') return;
    const x = localX(e);
    const b = nearestBoundary(x, 8);
    if (b >= 1) {
      onSlicesChange(removeBoundary(slices, b));
      return;
    }
    let f = Math.round(xToFrame(x));
    if (snap) f = snapToZeroCrossing(sample.channels, f);
    onSlicesChange(insertMarkerAt(slices, f, sample.trimStartFrame, sample.trimEndFrame));
  };

  return (
    <div className="flex flex-col gap-1">
      <div ref={wrapRef} className="w-full rounded border border-[#202636] overflow-hidden bg-[#0d1018]">
        <canvas
          ref={canvasRef}
          role="img"
          aria-label={`Waveform of ${sample.name}`}
          style={{ width: '100%', height: HEIGHT, display: 'block', touchAction: 'none' }}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          onDoubleClick={onDoubleClick}
        />
      </div>
      <p className="text-[11px] text-[#7d889e]">
        {mode === 'trim'
          ? 'Drag the amber handles to set the trim region. Wheel to zoom, Shift+wheel to pan.'
          : 'Click a slice to audition it. Double-click to add a marker. Drag a marker to move it. Double-click a marker or Alt+click to delete (merge). Wheel zooms, Shift+wheel pans.'}
      </p>
    </div>
  );
};
