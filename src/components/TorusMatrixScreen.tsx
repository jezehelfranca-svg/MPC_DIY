import React, { useEffect, useRef, useState } from 'react';
import {
  mirrorNoteDAFlat,
  TORUS_CHROMATIC_ORDER,
  TORUS_DISPLAY_LABELS,
  TORUS_FIFTHS_ORDER,
  type MirrorMode,
} from '../engine/musicTheory';

interface TorusMatrixScreenProps {
  activeNotes: Set<string>;
  baseOctave: number;
  mirrorMode: MirrorMode;
  aumPhase: 'idle' | 'pulse' | 'drone';
  aumActiveRay: number;
  onCycleMirror: () => void;
  onToggleAum: () => void;
  onNoteOn: (noteName: string, velocity?: number) => void;
  onNoteOff: (noteName: string) => void;
}

interface HitCell {
  x: number;
  y: number;
  r: number;
  noteName: string;
}

function drawHexPath(ctx: CanvasRenderingContext2D, cx: number, cy: number, radius: number) {
  ctx.beginPath();
  for (let i = 0; i < 6; i++) {
    const angle = (Math.PI / 3) * i - Math.PI / 6;
    const px = cx + radius * Math.cos(angle);
    const py = cy + radius * Math.sin(angle);
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
}

export const TorusMatrixScreen: React.FC<TorusMatrixScreenProps> = ({
  activeNotes,
  baseOctave,
  mirrorMode,
  aumPhase,
  aumActiveRay,
  onCycleMirror,
  onToggleAum,
  onNoteOn,
  onNoteOff,
}) => {
  const [viewMode, setViewMode] = useState<'hex' | 'torus3d'>('hex');
  const [orderMode, setOrderMode] = useState<'fifths' | 'chromatic'>('fifths');
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const cellsRef = useRef<HitCell[]>([]);
  const rotRef = useRef({ x: 0.56, y: 0.45 });
  const dragRef = useRef<{ x: number; y: number } | null>(null);
  const pointerDownRef = useRef(false);
  const pointerNoteRef = useRef<string | null>(null);

  const stateRef = useRef({ activeNotes, baseOctave, mirrorMode, aumPhase, aumActiveRay, viewMode, orderMode });
  stateRef.current = { activeNotes, baseOctave, mirrorMode, aumPhase, aumActiveRay, viewMode, orderMode };

  useEffect(() => {
    let rafId = 0;

    const draw = (timeMs: number) => {
      const canvas = canvasRef.current;
      if (canvas) {
        const ctx = canvas.getContext('2d');
        const rect = canvas.getBoundingClientRect();
        if (ctx && rect.width > 10 && rect.height > 10) {
          const dpr = window.devicePixelRatio || 1;
          const w = Math.floor(rect.width);
          const h = Math.floor(rect.height);
          if (canvas.width !== w * dpr || canvas.height !== h * dpr) {
            canvas.width = w * dpr;
            canvas.height = h * dpr;
          }
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

          const st = stateRef.current;
          const order = st.orderMode === 'fifths' ? TORUS_FIFTHS_ORDER : TORUS_CHROMATIC_ORDER;
          const cx = w / 2;
          const cy = h / 2;
          const minDim = Math.min(w, h);
          const t = timeMs * 0.001;

          ctx.fillStyle = '#090c12';
          ctx.fillRect(0, 0, w, h);

          const activePitchClasses = new Set<string>();
          st.activeNotes.forEach((n) => {
            const m = /^([A-G][#b]?)/.exec(n);
            if (m) activePitchClasses.add(m[1]);
          });

          const nextCells: HitCell[] = [];

          if (st.viewMode === 'hex') {
            const maxR = minDim * 0.43;
            const ringRadii = [maxR * 0.42, maxR * 0.7, maxR * 0.97];
            const hexSizes = [minDim * 0.052, minDim * 0.056, minDim * 0.06];

            // Interlocking 6-pointed star
            const starR = maxR * 1.03;
            ctx.save();
            ctx.strokeStyle =
              st.aumPhase === 'drone'
                ? `rgba(245, 158, 11, ${0.3 + 0.14 * Math.sin(t * 2.2)})`
                : 'rgba(139, 92, 246, 0.25)';
            ctx.lineWidth = 1.4;
            for (let tri = 0; tri < 2; tri++) {
              ctx.beginPath();
              for (let i = 0; i < 3; i++) {
                const ang = -Math.PI / 2 + tri * (Math.PI / 3) + i * ((2 * Math.PI) / 3);
                const sx = cx + starR * Math.cos(ang);
                const sy = cy + starR * Math.sin(ang);
                if (i === 0) ctx.moveTo(sx, sy);
                else ctx.lineTo(sx, sy);
              }
              ctx.closePath();
              ctx.stroke();
            }
            ctx.restore();

            // 12 radial rays
            for (let i = 0; i < 12; i++) {
              const ang = -Math.PI / 2 + (i * Math.PI * 2) / 12;
              const isAxis = i === 0 || i === 6;
              const isFlashing =
                st.aumPhase !== 'idle' &&
                (st.aumPhase === 'drone' || i === st.aumActiveRay || i === (12 - st.aumActiveRay) % 12);

              ctx.beginPath();
              ctx.moveTo(cx, cy);
              ctx.lineTo(cx + maxR * 1.08 * Math.cos(ang), cy + maxR * 1.08 * Math.sin(ang));
              ctx.strokeStyle = isFlashing
                ? 'rgba(251, 191, 36, 0.6)'
                : isAxis
                  ? 'rgba(232, 121, 249, 0.45)'
                  : 'rgba(148, 163, 184, 0.12)';
              ctx.lineWidth = isFlashing ? 2.2 : isAxis ? 1.8 : 1;
              ctx.setLineDash(isAxis && !isFlashing ? [4, 4] : []);
              ctx.stroke();
            }
            ctx.setLineDash([]);

            const cellLookup = new Map<string, { x: number; y: number }>();

            for (let ring = 0; ring < 3; ring++) {
              const r = ringRadii[ring];
              const hexR = hexSizes[ring];
              const oct = Math.min(6, st.baseOctave + ring);

              for (let i = 0; i < 12; i++) {
                const ang = -Math.PI / 2 + (i * Math.PI * 2) / 12;
                const x = cx + r * Math.cos(ang);
                const y = cy + r * Math.sin(ang);
                const pc = order[i];
                const noteName = `${pc}${oct}`;
                const isExactActive = st.activeNotes.has(noteName);
                const isPcActive = activePitchClasses.has(pc);
                const isAxisNode = i === 0 || i === 6;

                nextCells.push({ x, y, r: hexR * 1.05, noteName });
                cellLookup.set(noteName, { x, y });

                drawHexPath(ctx, x, y, hexR);
                if (isExactActive) {
                  ctx.fillStyle = 'rgba(225, 29, 72, 0.9)';
                  ctx.strokeStyle = '#fbbf24';
                  ctx.lineWidth = 2.2;
                } else if (st.aumPhase === 'drone') {
                  const pulse = 0.22 + 0.14 * Math.sin(t * 3 + ring * 0.9 + i * 0.5);
                  ctx.fillStyle = `rgba(245, 158, 11, ${pulse})`;
                  ctx.strokeStyle = 'rgba(251, 191, 36, 0.75)';
                  ctx.lineWidth = 1.4;
                } else if (isPcActive) {
                  ctx.fillStyle = 'rgba(56, 189, 248, 0.25)';
                  ctx.strokeStyle = 'rgba(56, 189, 248, 0.7)';
                  ctx.lineWidth = 1.4;
                } else {
                  ctx.fillStyle = isAxisNode ? 'rgba(192, 38, 211, 0.18)' : 'rgba(18, 23, 35, 0.9)';
                  ctx.strokeStyle = isAxisNode ? 'rgba(232, 121, 249, 0.55)' : 'rgba(71, 85, 105, 0.55)';
                  ctx.lineWidth = 1.1;
                }
                ctx.fill();
                ctx.stroke();

                const labelText = TORUS_DISPLAY_LABELS[pc] || pc;
                ctx.fillStyle = isExactActive ? '#ffffff' : ring === 2 ? '#e2e8f0' : '#94a3b8';
                ctx.font = `${ring === 2 ? '600 11px' : '500 9px'} "Plus Jakarta Sans", sans-serif`;
                ctx.textAlign = 'center';
                ctx.textBaseline = 'middle';
                ctx.fillText(ring === 2 ? labelText : `${labelText}${oct}`, x, y);
              }
            }

            // Mirror beams across D–Ab axis
            st.activeNotes.forEach((n) => {
              const pos = cellLookup.get(n);
              const mirrorN = mirrorNoteDAFlat(n);
              const mPos = cellLookup.get(mirrorN);
              if (pos && mPos && n !== mirrorN) {
                ctx.beginPath();
                ctx.moveTo(pos.x, pos.y);
                ctx.quadraticCurveTo(cx, (pos.y + mPos.y) / 2 - 10, mPos.x, mPos.y);
                ctx.strokeStyle =
                  st.mirrorMode !== 'off' ? 'rgba(244, 114, 182, 0.85)' : 'rgba(232, 121, 249, 0.35)';
                ctx.lineWidth = st.mirrorMode !== 'off' ? 2.2 : 1.2;
                ctx.stroke();
              }
            });

            // Center core
            const coreR = minDim * (st.aumPhase === 'drone' ? 0.088 + 0.012 * Math.sin(t * 3.2) : 0.072);
            drawHexPath(ctx, cx, cy, coreR);
            ctx.fillStyle =
              st.aumPhase === 'drone'
                ? 'rgba(245, 158, 11, 0.34)'
                : st.aumPhase === 'pulse'
                  ? 'rgba(232, 121, 249, 0.26)'
                  : 'rgba(9, 12, 18, 0.95)';
            ctx.strokeStyle = st.aumPhase === 'drone' ? '#fbbf24' : 'rgba(232, 121, 249, 0.6)';
            ctx.lineWidth = st.aumPhase === 'drone' ? 2.4 : 1.4;
            ctx.fill();
            ctx.stroke();

            ctx.fillStyle = st.aumPhase === 'drone' ? '#fde68a' : '#e879f9';
            ctx.font = '700 11px "Outfit", sans-serif';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(st.aumPhase === 'drone' ? 'AUM' : '0', cx, cy);
          } else {
            // 3D Torus Projection
            if (!dragRef.current) {
              rotRef.current.y += st.aumPhase === 'drone' ? 0.018 : 0.006;
            }
            const R = minDim * 0.28;
            const rTube = minDim * 0.135;
            const cosY = Math.cos(rotRef.current.y);
            const sinY = Math.sin(rotRef.current.y);
            const cosX = Math.cos(rotRef.current.x);
            const sinX = Math.sin(rotRef.current.x);
            const fov = minDim * 1.65;

            const project = (x: number, y: number, z: number) => {
              const x1 = x * cosY - z * sinY;
              const z1 = x * sinY + z * cosY;
              const y2 = y * cosX - z1 * sinX;
              const z2 = y * sinX + z1 * cosX;
              const scale = fov / (fov + z2 + minDim * 0.6);
              return { sx: cx + x1 * scale, sy: cy + y2 * scale, depth: z2, scale };
            };

            ctx.strokeStyle =
              st.aumPhase === 'drone' ? 'rgba(251, 191, 36, 0.24)' : 'rgba(148, 163, 184, 0.18)';
            ctx.lineWidth = 1;
            for (let i = 0; i < 12; i++) {
              const theta = (i * Math.PI * 2) / 12;
              ctx.beginPath();
              for (let j = 0; j <= 18; j++) {
                const phi = (j * Math.PI * 2) / 18;
                const px = (R + rTube * Math.cos(phi)) * Math.cos(theta);
                const py = (R + rTube * Math.cos(phi)) * Math.sin(theta);
                const pz = rTube * Math.sin(phi);
                const pt = project(px, py, pz);
                if (j === 0) ctx.moveTo(pt.sx, pt.sy);
                else ctx.lineTo(pt.sx, pt.sy);
              }
              ctx.stroke();
            }

            const nodes: {
              sx: number;
              sy: number;
              depth: number;
              scale: number;
              noteName: string;
              pc: string;
              isAxis: boolean;
              isActive: boolean;
              isPcActive: boolean;
            }[] = [];

            for (let ring = 0; ring < 3; ring++) {
              const phi = (ring * Math.PI * 2) / 3 + t * (st.aumPhase === 'drone' ? 1.4 : 0.2);
              const oct = Math.min(6, st.baseOctave + ring);
              for (let i = 0; i < 12; i++) {
                const theta = -Math.PI / 2 + (i * Math.PI * 2) / 12;
                const pc = order[i];
                const noteName = `${pc}${oct}`;
                const px = (R + rTube * Math.cos(phi)) * Math.cos(theta);
                const py = (R + rTube * Math.cos(phi)) * Math.sin(theta);
                const pz = rTube * Math.sin(phi);
                const pt = project(px, py, pz);
                nodes.push({
                  ...pt,
                  noteName,
                  pc,
                  isAxis: i === 0 || i === 6,
                  isActive: st.activeNotes.has(noteName),
                  isPcActive: activePitchClasses.has(pc),
                });
              }
            }

            nodes.sort((a, b) => b.depth - a.depth);
            for (const n of nodes) {
              const radius = (n.isActive ? 13 : 9.5) * n.scale;
              nextCells.push({ x: n.sx, y: n.sy, r: Math.max(11, radius + 3), noteName: n.noteName });

              ctx.beginPath();
              ctx.arc(n.sx, n.sy, radius, 0, Math.PI * 2);
              if (n.isActive) {
                ctx.fillStyle = '#e11d48';
                ctx.strokeStyle = '#fbbf24';
                ctx.lineWidth = 2.2;
              } else if (st.aumPhase === 'drone') {
                ctx.fillStyle = 'rgba(245, 158, 11, 0.55)';
                ctx.strokeStyle = '#fde68a';
                ctx.lineWidth = 1.3;
              } else if (n.isPcActive) {
                ctx.fillStyle = 'rgba(56, 189, 248, 0.45)';
                ctx.strokeStyle = '#7dd3fc';
                ctx.lineWidth = 1.2;
              } else {
                ctx.fillStyle = n.isAxis ? 'rgba(217, 70, 239, 0.45)' : 'rgba(30, 41, 59, 0.85)';
                ctx.strokeStyle = n.isAxis ? '#e879f9' : 'rgba(100, 116, 139, 0.65)';
                ctx.lineWidth = 1;
              }
              ctx.fill();
              ctx.stroke();

              if (n.scale > 0.72) {
                ctx.fillStyle = '#f8fafc';
                ctx.font = `600 ${Math.round(9 * n.scale)}px "Plus Jakarta Sans", sans-serif`;
                ctx.textAlign = 'center';
                ctx.textBaseline = 'middle';
                ctx.fillText(TORUS_DISPLAY_LABELS[n.pc] || n.pc, n.sx, n.sy);
              }
            }
          }

          cellsRef.current = nextCells;
        }
      }
      rafId = requestAnimationFrame(draw);
    };

    rafId = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(rafId);
  }, []);

  const hitTest = (clientX: number, clientY: number): HitCell | null => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    const x = clientX - rect.left;
    const y = clientY - rect.top;
    let closest: HitCell | null = null;
    let bestDist = Infinity;
    for (const cell of cellsRef.current) {
      const d = Math.hypot(x - cell.x, y - cell.y);
      if (d <= cell.r && d < bestDist) {
        bestDist = d;
        closest = cell;
      }
    }
    return closest;
  };

  const releasePointer = () => {
    pointerDownRef.current = false;
    dragRef.current = null;
    if (pointerNoteRef.current) {
      onNoteOff(pointerNoteRef.current);
      pointerNoteRef.current = null;
    }
  };

  return (
    <div className="flex flex-col gap-3 h-full">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="font-display text-sm font-semibold text-[#f1f5f9]">
            Torus Geometry &amp; D–A♭ Mirror Matrix
          </h2>
          <p className="text-xs text-[#8894aa] mt-0.5">
            Tap any hex cell to trigger synth harmony. Vertical D–A♭ axis reflects major and minor twins.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setViewMode((v) => (v === 'hex' ? 'torus3d' : 'hex'))}
            className="px-2.5 py-1.5 rounded bg-[#1a202d] hover:bg-[#242c3e] border border-[#2a3245] text-xs font-medium text-[#d4dceb] whitespace-nowrap shrink-0 cursor-pointer"
          >
            View: {viewMode === 'hex' ? 'Hex Star' : '3D Torus'}
          </button>

          <button
            type="button"
            onClick={() => setOrderMode((o) => (o === 'fifths' ? 'chromatic' : 'fifths'))}
            className="px-2.5 py-1.5 rounded bg-[#1a202d] hover:bg-[#242c3e] border border-[#2a3245] text-xs font-medium text-sky-300 whitespace-nowrap shrink-0 cursor-pointer"
          >
            Order: {orderMode === 'fifths' ? 'Fifths' : 'Chromatic'}
          </button>

          <button
            type="button"
            onClick={onCycleMirror}
            aria-pressed={mirrorMode !== 'off'}
            className={`px-2.5 py-1.5 rounded text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer ${
              mirrorMode === 'off'
                ? 'bg-[#1a202d] text-[#c7d0e2] border border-[#2a3245]'
                : 'bg-fuchsia-600 text-white'
            }`}
          >
            Mirror: {mirrorMode === 'off' ? 'OFF' : mirrorMode === 'mirror' ? 'D–A♭' : 'Dual'}
          </button>

          <button
            type="button"
            onClick={onToggleAum}
            aria-pressed={aumPhase !== 'idle'}
            className={`px-3 py-1.5 rounded text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer ${
              aumPhase === 'drone'
                ? 'bg-amber-500 text-slate-950'
                : aumPhase === 'pulse'
                  ? 'bg-rose-600 text-white'
                  : 'bg-amber-500/15 hover:bg-amber-500/25 border border-amber-400/40 text-amber-200'
            }`}
          >
            {aumPhase === 'idle' ? 'AUM Pulse' : aumPhase === 'pulse' ? 'Accelerating...' : 'AUM: Resonating'}
          </button>
        </div>
      </div>

      <div className="relative flex-1 min-h-[270px] rounded-md border border-[#242b3c] bg-[#090c12] overflow-hidden">
        <canvas
          ref={canvasRef}
          data-testid="torus-matrix-canvas"
          onPointerDown={(e) => {
            e.preventDefault();
            pointerDownRef.current = true;
            const hit = hitTest(e.clientX, e.clientY);
            if (hit) {
              pointerNoteRef.current = hit.noteName;
              onNoteOn(hit.noteName, 0.82);
            } else if (viewMode === 'torus3d') {
              dragRef.current = { x: e.clientX, y: e.clientY };
            }
          }}
          onPointerMove={(e) => {
            if (!pointerDownRef.current) return;
            if (dragRef.current && viewMode === 'torus3d') {
              const dx = e.clientX - dragRef.current.x;
              const dy = e.clientY - dragRef.current.y;
              rotRef.current.y += dx * 0.012;
              rotRef.current.x = Math.max(-1.4, Math.min(1.4, rotRef.current.x + dy * 0.012));
              dragRef.current = { x: e.clientX, y: e.clientY };
              return;
            }
            const hit = hitTest(e.clientX, e.clientY);
            if (hit && hit.noteName !== pointerNoteRef.current) {
              if (pointerNoteRef.current) onNoteOff(pointerNoteRef.current);
              pointerNoteRef.current = hit.noteName;
              onNoteOn(hit.noteName, 0.78);
            }
          }}
          onPointerUp={releasePointer}
          onPointerLeave={releasePointer}
          onPointerCancel={releasePointer}
          className="block w-full h-full cursor-pointer touch-surface"
        />
        <span className="absolute top-2 left-2.5 font-mono text-[10px] text-fuchsia-300/80 pointer-events-none">
          D ↔ A♭ Axis
        </span>
        <span className="absolute bottom-2 right-2.5 font-mono text-[10px] text-[#6a768e] pointer-events-none">
          Tap cells · Drag in 3D Torus
        </span>
      </div>
    </div>
  );
};
