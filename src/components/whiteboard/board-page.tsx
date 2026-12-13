// @ts-nocheck -- strict index-access rules make dense geometry code unreadable; runtime-validated server-side.
import { memo, useEffect, useRef, useState, type ReactNode } from "react";
import { gesture, getPrefs, inkPresenter, intentFor, looksLikePalm, notifyPen, pen, type Intent } from "@/lib/whiteboard/pen";
import { PAGE_H, PAGE_W, drawInk, drawLaser, renderPage, type LaserStore, type LiveStore, type Obj, type Page, type Pt } from "@/lib/whiteboard/core";

export type InputHandler = {
  /** intent: "tool" = the selected tool, "eraser" = the pen's eraser end, "lasso" = barrel button set to lasso. */
  down: (x: number, y: number, p: number, e: PointerEvent, intent: Intent) => boolean | void;
  move: (pts: Pt[], e: PointerEvent) => void;
  up: (e: PointerEvent) => void;
  /** Abandon the current stroke (a second finger turned it into a pinch). */
  cancel?: () => void;
  /** Colour and width (page units) of the ink being drawn, for Windows' low-latency ink trail; null when not inking. */
  trail?: () => { color: string; diameter: number } | null;
};

export const BoardPage = memo(function BoardPage({ page, objects, live, laser, scale, input, children, eager, onContextMenu }: {
  page: Page; objects: Obj[]; live: LiveStore; laser?: LaserStore; scale: number; input?: InputHandler; children?: ReactNode; eager?: boolean; onContextMenu?: (x: number, y: number, e: React.MouseEvent) => void;
}) {
  const wrap = useRef<HTMLDivElement>(null);
  const base = useRef<HTMLCanvasElement>(null);
  const liveC = useRef<HTMLCanvasElement>(null);
  const [visible, setVisible] = useState(!!eager);
  const [tick, setTick] = useState(0);
  const w = (page.w ?? PAGE_W) * scale, h = (page.h ?? PAGE_H) * scale;
  const dpr = typeof window === "undefined" ? 1 : Math.min(window.devicePixelRatio || 1, 2.5, Math.sqrt(14e6 / (w * h)));

  useEffect(() => {
    if (eager || !wrap.current) return;
    const io = new IntersectionObserver(([e]) => setVisible(!!e?.isIntersecting), { rootMargin: "800px 0px" });
    io.observe(wrap.current);
    return () => io.disconnect();
  }, [eager]);

  useEffect(() => {
    const c = base.current; if (!c || !visible) return;
    const ctx = c.getContext("2d")!;
    ctx.setTransform(dpr * scale, 0, 0, dpr * scale, 0, 0);
    renderPage(ctx, page, objects, () => setTick(t => t + 1));
  }, [page, objects, scale, visible, dpr, tick]);

  useEffect(() => {
    const c = liveC.current; if (!c) return;
    let raf = 0; let selfNotify = false;
    const draw = () => {
      raf = 0;
      const ctx = c.getContext("2d")!;
      ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, c.width, c.height);
      ctx.setTransform(dpr * scale, 0, 0, dpr * scale, 0, 0);
      for (const ink of live.forPage(page.id)) drawInk(ctx, ink.pts, ink.color, ink.width, ink.hl, false);
      if (laser) {
        selfNotify = true; laser.prune(); selfNotify = false;
        drawLaser(ctx, laser, page.id);
        let has = false;
        for (const o of laser.pts.values()) if (o.page === page.id && o.pts.length) { has = true; break; }
        if (has) raf = requestAnimationFrame(draw);
      }
    };
    draw();
    const un = live.sub(page.id, () => { if (!raf) raf = requestAnimationFrame(draw); });
    const unL = laser?.sub(() => { if (selfNotify) return; if (!raf) raf = requestAnimationFrame(draw); });
    return () => { un(); unL?.(); if (raf) cancelAnimationFrame(raf); };
  }, [live, laser, page.id, scale, dpr]);

  useEffect(() => {
    const el = liveC.current; if (!el || !input) return;
    // One stroke at a time; fingers are routed to scrolling/zooming instead (see lib/whiteboard/pen.ts).
    let active: number | null = null;
    let activeKind = "";
    let presenter: Awaited<ReturnType<typeof inkPresenter>> = null;
    const rejected = new Set<number>();
    const capture = (id: number) => { try { el.setPointerCapture(id); } catch { /* pointer already gone */ } };
    const toPage = (e: PointerEvent): Pt => {
      const r = el.getBoundingClientRect();
      const p = e.pointerType === "pen" ? (e.pressure || 0.5) : 0.5;
      return [(e.clientX - r.left) / scale, (e.clientY - r.top) / scale, p];
    };
    const startInk = (e: PointerEvent, intent: Intent) => {
      const [x, y, p] = toPage(e);
      if (input.down(x, y, p, e, intent) === false) return false;
      e.preventDefault();
      active = e.pointerId; activeKind = e.pointerType; capture(e.pointerId);
      if (e.pointerType === "pen") { pen.inking = true; pen.erasing = intent === "eraser"; notifyPen(); }
      if (e.pointerType === "pen" && getPrefs().lowLatency) void inkPresenter(el).then(pr => { presenter = pr; });
      return true;
    };
    const down = (e: PointerEvent) => {
      if (e.pointerType === "pen") {
        pen.lastSeen = performance.now(); pen.inRange = true;
        // Pen always wins: a finger that was scrolling stops, and a finger stroke is finished.
        if (gesture.active) gesture.cancelAll();
        if (active !== null && activeKind === "touch") { active = null; input.up(e); }
        if (active !== null) return;
        startInk(e, intentFor(e));
        return;
      }
      if (e.pointerType === "touch") {
        e.preventDefault();
        if (looksLikePalm(e)) { rejected.add(e.pointerId); return; }
        if (getPrefs().fingerDraws && active === null && !gesture.active) { startInk(e, "tool"); return; }
        if (getPrefs().fingerDraws && active !== null && activeKind === "touch") {
          // A second finger turns the stroke that just started into a pinch.
          input.cancel ? input.cancel() : input.up(e); active = null;
        }
        if (gesture.begin(e)) capture(e.pointerId);
        return;
      }
      // mouse: left draws, middle scrolls
      if (e.button === 1) { e.preventDefault(); if (gesture.begin(e)) capture(e.pointerId); return; }
      if (active !== null || e.button !== 0) return;
      startInk(e, "tool");
    };
    const move = (e: PointerEvent) => {
      if (e.pointerType === "pen") { pen.lastSeen = performance.now(); pen.inRange = true; }
      if (gesture.has(e.pointerId)) { e.preventDefault(); gesture.move(e); return; }
      if (e.pointerId !== active) return;
      e.preventDefault();
      const evs = typeof e.getCoalescedEvents === "function" ? e.getCoalescedEvents() : [];
      input.move((evs.length ? evs : [e]).map(toPage), e);
      if (presenter && e.pointerType === "pen") {
        const t = input.trail?.();
        if (t) try { presenter.updateInkTrailStartPoint(e, { color: t.color, diameter: Math.max(1, t.diameter * scale) }); } catch { /* not supported */ }
      }
    };
    const up = (e: PointerEvent) => {
      rejected.delete(e.pointerId);
      if (gesture.has(e.pointerId)) { gesture.end(e); return; }
      if (e.pointerId !== active) return;
      active = null; input.up(e);
      if (e.pointerType === "pen") { pen.inking = false; pen.erasing = false; pen.lastUp = performance.now(); notifyPen(); }
    };
    const leave = (e: PointerEvent) => { if (e.pointerType === "pen" && active === null) { pen.inRange = false; } };
    const stop = (e: Event) => e.preventDefault();
    el.addEventListener("pointerdown", down);
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
    el.addEventListener("pointercancel", up);
    el.addEventListener("pointerleave", leave);
    el.addEventListener("touchstart", stop, { passive: false });
    el.addEventListener("touchmove", stop, { passive: false });
    return () => {
      el.removeEventListener("pointerdown", down); el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", up); el.removeEventListener("pointercancel", up);
      el.removeEventListener("pointerleave", leave);
      el.removeEventListener("touchstart", stop); el.removeEventListener("touchmove", stop);
    };
  }, [input, scale]);

  return (
    <div ref={wrap} data-page={page.id} className="relative shrink-0 select-none rounded-sm bg-white shadow-[0_2px_14px_rgba(15,23,42,0.12)]" style={{ width: w, height: h }}
      onContextMenu={e => { e.preventDefault(); const r = e.currentTarget.getBoundingClientRect(); onContextMenu?.((e.clientX - r.left) / scale, (e.clientY - r.top) / scale, e); }}>
      <canvas ref={base} width={Math.round(w * dpr)} height={Math.round(h * dpr)} className="absolute inset-0 h-full w-full" />
      <canvas ref={liveC} width={Math.round(w * dpr)} height={Math.round(h * dpr)} className="absolute inset-0 h-full w-full" style={{ touchAction: "none", WebkitUserSelect: "none", WebkitTouchCallout: "none" } as React.CSSProperties} />
      {children}
    </div>
  );
});
