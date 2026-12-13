// Surface Pen / touch / mouse routing for the Windows app (ported from NativeWrite's InputRouter).
//   pen tip            → the selected tool, with real pressure
//   pen eraser end     → rubs out, whatever tool is selected (no need to change tools)
//   pen barrel button  → configurable: rubber, lasso, or nothing
//   one finger         → scrolls the board (never draws, unless "Finger draws" is on)
//   two fingers        → pinch to zoom + scroll
//   palm               → ignored while the pen is writing, hovering, or just lifted, and for large contacts
//   mouse              → draws with the left button, middle button scrolls
// Chromium on Windows reads the pen through Windows Ink (WM_POINTER), so these come straight from the
// digitiser: pointerType "pen", pressure 0–1, eraser = button 5 / buttons bit 32, barrel = buttons bit 2.

export type Intent = "tool" | "eraser" | "lasso";
export type BarrelAction = "eraser" | "lasso" | "none";
export type PenPrefs = { barrel: BarrelAction; fingerDraws: boolean; lowLatency: boolean; palmRejection: boolean };

const PREFS_KEY = "wb-pen-prefs";
export const DEFAULT_PREFS: PenPrefs = { barrel: "eraser", fingerDraws: false, lowLatency: true, palmRejection: true };

let prefs: PenPrefs = (() => {
  try { return { ...DEFAULT_PREFS, ...JSON.parse(localStorage.getItem(PREFS_KEY) ?? "{}") }; } catch { return { ...DEFAULT_PREFS }; }
})();
const subs = new Set<(p: PenPrefs) => void>();
export const getPrefs = () => prefs;
export function setPrefs(next: Partial<PenPrefs>) {
  prefs = { ...prefs, ...next };
  try { localStorage.setItem(PREFS_KEY, JSON.stringify(prefs)); } catch { /* storage blocked */ }
  subs.forEach(f => f(prefs));
}
export function onPrefs(fn: (p: PenPrefs) => void) { subs.add(fn); return () => { subs.delete(fn); }; }

/** True when this pointer event comes from the eraser end of the pen (or the pen is inverted). */
export const isEraser = (e: PointerEvent) => e.pointerType === "pen" && ((e.buttons & 32) !== 0 || e.button === 5);
/** True when the pen's side (barrel) button is held. */
export const isBarrel = (e: PointerEvent) => e.pointerType === "pen" && (e.buttons & 2) !== 0 && !isEraser(e);

export function intentFor(e: PointerEvent): Intent {
  if (isEraser(e)) return "eraser";
  if (isBarrel(e)) return prefs.barrel === "eraser" ? "eraser" : prefs.barrel === "lasso" ? "lasso" : "tool";
  return "tool";
}

/* ---------------- pen presence (shared by every page) ---------------- */
const PEN_RANGE_MS = 1000;   // a hovering pen makes nearby touches palms for this long
const PEN_COOLDOWN_MS = 250; // touches right after the pen lifts are palms
const PALM_SIZE_PX = 50;     // contacts wider than ~13 mm are palms

export const pen = { inking: false, inRange: false, lastSeen: 0, lastUp: 0, erasing: false };
const penSubs = new Set<() => void>();
export const onPenState = (fn: () => void) => { penSubs.add(fn); return () => { penSubs.delete(fn); }; };
export const notifyPen = () => penSubs.forEach(f => f());

export function looksLikePalm(e: PointerEvent, now = performance.now()) {
  if (!prefs.palmRejection) return false;
  if (pen.inking) return true;
  if (pen.inRange && now - pen.lastSeen < PEN_RANGE_MS) return true;
  if (pen.lastUp && now - pen.lastUp < PEN_COOLDOWN_MS) return true;
  if (Math.max(e.width || 0, e.height || 0) > PALM_SIZE_PX) return true;
  return false;
}

/* ---------------- finger gestures (one tracker across all pages, in screen pixels) ---------------- */
export type GestureSink = { pan: (dx: number, dy: number) => void; pinch: (k: number, cx: number, cy: number) => void };
let sink: GestureSink | null = null;
export const setGestureSink = (s: GestureSink | null) => { sink = s; };

const SLOP = 8;
type Contact = { id: number; sx: number; sy: number; x: number; y: number; moved: boolean };
const contacts = new Map<number, Contact>();
let prevC: [number, number] | null = null;
let prevSpan = 0;

const centroid = (): [number, number] => {
  const cs = [...contacts.values()].slice(0, 2);
  return [cs.reduce((a, c) => a + c.x, 0) / cs.length, cs.reduce((a, c) => a + c.y, 0) / cs.length];
};
const span = () => { const [a, b] = [...contacts.values()]; return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0; };
const resetRef = () => { prevC = contacts.size ? centroid() : null; prevSpan = span(); };

export const gesture = {
  get active() { return contacts.size > 0; },
  has: (id: number) => contacts.has(id),
  begin(e: PointerEvent) {
    if (contacts.size >= 2) return false; // only two fingers drive the view
    contacts.set(e.pointerId, { id: e.pointerId, sx: e.clientX, sy: e.clientY, x: e.clientX, y: e.clientY, moved: contacts.size > 0 });
    resetRef();
    return true;
  },
  move(e: PointerEvent) {
    const c = contacts.get(e.pointerId); if (!c) return;
    c.x = e.clientX; c.y = e.clientY;
    if (!c.moved && Math.hypot(c.x - c.sx, c.y - c.sy) > SLOP) { c.moved = true; resetRef(); return; }
    if (!c.moved || !prevC) return;
    const cen = centroid();
    sink?.pan(cen[0] - prevC[0], cen[1] - prevC[1]);
    if (contacts.size >= 2) { const s = span(); if (prevSpan > 1 && s > 1) sink?.pinch(s / prevSpan, cen[0], cen[1]); prevSpan = s; }
    prevC = cen;
  },
  end(e: PointerEvent) { if (contacts.delete(e.pointerId)) resetRef(); },
  cancelAll() { contacts.clear(); prevC = null; prevSpan = 0; },
};

/* ---------------- low-latency ink (Windows delegated ink trail) ---------------- */
type InkPresenter = { updateInkTrailStartPoint: (e: PointerEvent, style: { color: string; diameter: number }) => void };
const presenters = new WeakMap<Element, Promise<InkPresenter | null>>();
/** Asks Windows to draw the newest bit of ink straight under the pen tip, ahead of the app's own frame. */
export function inkPresenter(el: Element): Promise<InkPresenter | null> {
  let p = presenters.get(el);
  if (!p) {
    const ink = (navigator as unknown as { ink?: { requestPresenter: (o: { presentationArea: Element }) => Promise<InkPresenter> } }).ink;
    p = ink ? ink.requestPresenter({ presentationArea: el }).catch(() => null) : Promise.resolve(null);
    presenters.set(el, p);
  }
  return p;
}
