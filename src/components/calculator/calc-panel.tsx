import { useEffect, useRef, useState } from "react";
import { Calculator, ChevronDown, Columns2, PanelsTopLeft, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { CasioCalc } from "./casio";
import type { CalcState } from "@/lib/calculator/engine";

export function CalcPanel({ state, onPress, onClear, onClose, title, docked = false, canMinimise = true, onToggleDock }: { state: CalcState; onPress: (id: string) => void; onClear?: () => void; onClose?: () => void; title: string; docked?: boolean; canMinimise?: boolean; onToggleDock?: () => void }) {
  const [min, setMin] = useState(false);
  const expanded = !canMinimise || !min;
  return (
    <section aria-label="Whiteboard calculator panel" className={`fixed z-40 flex min-h-0 flex-col overflow-hidden border border-border bg-card/95 p-2 shadow-2xl backdrop-blur ${docked ? "inset-y-0 right-0 w-1/4 border-y-0 border-r-0" : "bottom-4 left-4 w-[360px] max-w-[calc(100vw-2rem)] rounded-3xl"} ${!docked && expanded ? "h-[min(850px,calc(100dvh-2rem))]" : ""}`} onPointerDown={e => e.stopPropagation()} style={{ touchAction: "manipulation" }}>
      <div className="grid shrink-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-1 px-1 py-1">
        <div className="flex min-w-0 items-center gap-2"><Calculator className="h-4 w-4 shrink-0 text-primary" /><span className="truncate text-sm font-semibold" title={title}>{title}</span></div>
        <div className="flex shrink-0 items-center">
          {onToggleDock && <Button variant="ghost" size="icon" className="h-7 w-7" title={docked ? "Float calculator" : "Split calculator · 25%"} aria-label={docked ? "Float calculator" : "Split calculator · 25%"} onClick={() => { setMin(false); onToggleDock(); }}>{docked ? <PanelsTopLeft /> : <Columns2 />}</Button>}
          {canMinimise && !docked && <Button variant="ghost" size="icon" aria-label={min ? "Show calculator" : "Hide calculator"} onClick={() => setMin(m => !m)} className="h-7 w-7"><ChevronDown className={`transition ${min ? "rotate-180" : ""}`} /></Button>}
          {onClose && <Button variant="ghost" size="icon" aria-label="Close calculator" onClick={onClose} className="h-7 w-7"><X /></Button>}
        </div>
      </div>
      {expanded && <FittedCalculator state={state} onPress={onPress} />}
    </section>
  );
}

/** Scale the complete physical key layout; nothing scrolls or jumps. */
function FittedCalculator({ state, onPress }: { state: CalcState; onPress: (id: string) => void }) {
  const slot = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState({ scale: 1, width: 350, height: 660 });
  useEffect(() => {
    const host = slot.current, calc = body.current;
    if (!host || !calc) return;
    const measure = () => {
      const height = calc.offsetHeight;
      const scale = Math.max(0.01, Math.min(1, host.clientWidth / 350, host.clientHeight / height));
      setFit({ scale, width: 350 * scale, height: height * scale });
    };
    const observer = new ResizeObserver(measure);
    observer.observe(host); observer.observe(calc); measure();
    return () => observer.disconnect();
  }, []);
  return <div ref={slot} className="flex min-h-0 flex-1 items-center justify-center overflow-hidden">
    <div className="relative shrink-0" style={{ width: fit.width, height: fit.height }}>
      <div ref={body} className="absolute left-0 top-0 w-[350px] origin-top-left" style={{ transform: `scale(${fit.scale})` }}><CasioCalc state={state} onPress={onPress} /></div>
    </div>
  </div>;
}
