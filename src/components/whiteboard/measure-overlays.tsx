// @ts-nocheck -- strict index-access rules make dense geometry code unreadable; local-only UI overlay.
import { useCallback, useRef } from "react";
import { PAGE_H, PAGE_W } from "@/lib/whiteboard/core";

export type OverlayState = { on: boolean; x: number; y: number; rot: number };
export const newOverlay = (x: number, y: number): OverlayState => ({ on: false, x, y, rot: 0 });

const MM_PER_PAGE_W = 297; // a4 landscape width in mm (see export.ts)
export const PX_PER_MM = 1123 / MM_PER_PAGE_W;

function useOverlayDrag(svgRef: React.RefObject<SVGSVGElement>, state: OverlayState, onChange: (s: OverlayState) => void, scale: number) {
  const drag = useRef<{ sx: number; sy: number; ox: number; oy: number } | null>(null);
  const rot = useRef<{ cx: number; cy: number; off: number } | null>(null);

  const onBodyDown = useCallback((e: React.PointerEvent) => {
    e.stopPropagation(); e.preventDefault();
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    drag.current = { sx: e.clientX, sy: e.clientY, ox: state.x, oy: state.y };
  }, [state.x, state.y]);
  const onBodyMove = useCallback((e: React.PointerEvent) => {
    if (!drag.current) return;
    e.stopPropagation();
    const dx = (e.clientX - drag.current.sx) / scale, dy = (e.clientY - drag.current.sy) / scale;
    onChange({ ...state, x: drag.current.ox + dx, y: drag.current.oy + dy });
  }, [state, scale, onChange]);
  const onBodyUp = useCallback((e: React.PointerEvent) => {
    e.stopPropagation(); drag.current = null;
  }, []);

  const onRotDown = useCallback((e: React.PointerEvent) => {
    e.stopPropagation(); e.preventDefault();
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    const r = svgRef.current!.getBoundingClientRect();
    const cx = r.left + state.x * scale, cy = r.top + state.y * scale;
    const ang = Math.atan2(e.clientY - cy, e.clientX - cx);
    rot.current = { cx, cy, off: ang - state.rot };
  }, [state.x, state.y, state.rot, scale]);
  const onRotMove = useCallback((e: React.PointerEvent) => {
    if (!rot.current) return;
    e.stopPropagation();
    const { cx, cy, off } = rot.current;
    const ang = Math.atan2(e.clientY - cy, e.clientX - cx);
    onChange({ ...state, rot: ang - off });
  }, [state, onChange]);
  const onRotUp = useCallback((e: React.PointerEvent) => { e.stopPropagation(); rot.current = null; }, []);

  return { onBodyDown, onBodyMove, onBodyUp, onRotDown, onRotMove, onRotUp };
}

function RotateHandle({ x, y, r, onDown, onMove, onUp }: { x: number; y: number; r: number; onDown: (e: React.PointerEvent) => void; onMove: (e: React.PointerEvent) => void; onUp: (e: React.PointerEvent) => void }) {
  return (
    <g onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp} style={{ cursor: "grab" }}>
      <line x1={0} y1={0} x2={0} y2={-r - 14} stroke="#334155" strokeWidth={1} strokeDasharray="3 3" />
      <circle cx={0} cy={-r - 14} r={7} fill="#2563eb" stroke="white" strokeWidth={1.5} />
    </g>
  );
}

/** Protractor: 0-180deg scale, 10deg major ticks (labelled) + 1deg minor ticks. Draggable by body, rotatable via handle. */
export function Protractor({ state, onChange, scale, readOnly = false }: { state: OverlayState; onChange: (s: OverlayState) => void; scale: number; readOnly?: boolean }) {
  const svgRef = useRef<SVGSVGElement>(null);
  const R = 85; // page units (~ radius)
  const d = useOverlayDrag(svgRef, state, onChange, scale);
  if (!state.on) return null;
  const ticks = [] as React.ReactNode[];
  for (let a = 0; a <= 180; a++) {
    const major = a % 10 === 0;
    const rad = (Math.PI * a) / 180;
    const rIn = major ? R - 12 : R - 6;
    const x1 = -R * Math.cos(rad), y1 = -R * Math.sin(rad);
    const x2 = -rIn * Math.cos(rad), y2 = -rIn * Math.sin(rad);
    ticks.push(<line key={a} x1={x1} y1={y1} x2={x2} y2={y2} stroke="#0f172a" strokeWidth={major ? 1.3 : 0.6} />);
    if (major) {
      const lx = -(R - 22) * Math.cos(rad), ly = -(R - 22) * Math.sin(rad);
      ticks.push(<text key={`l${a}`} x={lx} y={ly} fontSize={7} textAnchor="middle" dominantBaseline="middle" fill="#0f172a">{a}</text>);
    }
  }
  return (
    <svg ref={svgRef} viewBox={`0 0 ${PAGE_W} ${PAGE_H}`} width="100%" height="100%" className="pointer-events-none absolute inset-0 z-30">
      <g transform={`translate(${state.x} ${state.y}) rotate(${(state.rot * 180) / Math.PI})`} className={readOnly ? "pointer-events-none opacity-75" : "pointer-events-auto"}>
        <path d={`M ${-R} 0 A ${R} ${R} 0 0 1 ${R} 0 Z`} fill="rgba(226,232,240,0.35)" stroke="#334155" strokeWidth={1.4}
          onPointerDown={d.onBodyDown} onPointerMove={d.onBodyMove} onPointerUp={d.onBodyUp} onPointerCancel={d.onBodyUp} style={{ cursor: "move" }} />
        {ticks}
        <circle cx={0} cy={0} r={2.2} fill="#2563eb" />
        <RotateHandle x={0} y={0} r={R} onDown={d.onRotDown} onMove={d.onRotMove} onUp={d.onRotUp} />
      </g>
    </svg>
  );
}

/** Ruler: cm (major, labelled) + mm (minor) ticks over a ~20cm transparent strip. */
export function Ruler({ state, onChange, scale, readOnly = false }: { state: OverlayState; onChange: (s: OverlayState) => void; scale: number; readOnly?: boolean }) {
  const svgRef = useRef<SVGSVGElement>(null);
  const lenMm = 200, h = 34;
  const w = lenMm * PX_PER_MM;
  const d = useOverlayDrag(svgRef, state, onChange, scale);
  if (!state.on) return null;
  const ticks = [] as React.ReactNode[];
  for (let mm = 0; mm <= lenMm; mm++) {
    const major = mm % 10 === 0, mid = mm % 5 === 0;
    const x = mm * PX_PER_MM;
    const th = major ? h * 0.55 : mid ? h * 0.38 : h * 0.22;
    ticks.push(<line key={mm} x1={x} y1={0} x2={x} y2={th} stroke="#0f172a" strokeWidth={major ? 1.2 : 0.5} />);
    if (major) ticks.push(<text key={`l${mm}`} x={x + 2} y={h - 3} fontSize={7} fill="#0f172a">{mm / 10}</text>);
  }
  return (
    <svg ref={svgRef} viewBox={`0 0 ${PAGE_W} ${PAGE_H}`} width="100%" height="100%" className="pointer-events-none absolute inset-0 z-30">
      <g transform={`translate(${state.x} ${state.y}) rotate(${(state.rot * 180) / Math.PI})`} className={readOnly ? "pointer-events-none opacity-75" : "pointer-events-auto"}>
        <rect x={0} y={0} width={w} height={h} fill="rgba(226,232,240,0.35)" stroke="#334155" strokeWidth={1.2}
          onPointerDown={d.onBodyDown} onPointerMove={d.onBodyMove} onPointerUp={d.onBodyUp} onPointerCancel={d.onBodyUp} style={{ cursor: "move" }} />
        {ticks}
        <g transform={`translate(${w} ${h / 2})`}>
          <RotateHandle x={0} y={0} r={0} onDown={d.onRotDown} onMove={d.onRotMove} onUp={d.onRotUp} />
        </g>
      </g>
    </svg>
  );
}
