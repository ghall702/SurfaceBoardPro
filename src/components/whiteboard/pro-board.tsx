// @ts-nocheck -- strict index-access rules make dense geometry code unreadable; runtime-validated server-side.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { RealtimeChannel } from "@supabase/supabase-js";
import {
  ArrowRight, Ban, Bold, Columns2, Compass, Copy, Eraser, EyeOff, Eye, FilePlus2, FileText, Flashlight, Highlighter, ImagePlus, Italic, Lasso, Lock, MousePointer2, LockOpen, Minus, PenLine,
  Palette, Plus, ZoomIn, ZoomOut, Maximize2, Redo2, RotateCw, Ruler as RulerIcon, Shapes, Smartphone, Square, Circle, Triangle, Trash2, Type, Undo2, Users, WifiOff, X, Gamepad2, SlidersHorizontal,
} from "lucide-react";
import { BoardPage, type InputHandler } from "./board-page";
import { Calculator, ClipboardPaste, Settings as SettingsIcon, Slash, CloudUpload, HeartPulse } from "lucide-react";
import { CopilotLogo } from "@/components/copilot/copilot-logo";
import { CalcPanel } from "@/components/calculator/calc-panel";
import { initialState as calcInit, isCalcState, press as calcPress } from "@/lib/calculator/engine";
import { WorksheetPanel } from "./worksheet-panel";
import { SettingsDialog } from "./settings-dialog";
import { setGestureSink, onPenState, pen as penState } from "@/lib/whiteboard/pen";
import { api, bridge, toParticipant, type BoardState } from "@/lib/whiteboard/api";
import { newOverlay, Protractor, Ruler, type OverlayState } from "./measure-overlays";
import { HangmanView, guess as hmGuess, newGame as hmNew, mask as hmMask, type HmPublic } from "./hangman";
import {
  LaserStore, LiveStore, PAGE_H, PAGE_W, bbox, compressImage, pw, ph, hitTest, pointInPoly, recognizeShape, scaleObj, translate, uid,
  type Bg, type BlinderObj, type BoxObj, type Obj, type Page, type Pt, type ShapeKind, type TextObj,
  straightLine, HOLD_MS, HOLD_TOLERANCE, inLasso, PATTERN_PENS, patternStrokeColor, advancePattern, patternBase, parsePattern, patternColorAt,
} from "@/lib/whiteboard/core";
import { NetBar } from "./net-bar";
import { joinChannel, makeQueue, send, type Msg } from "@/lib/whiteboard/realtime";
import { exportPdf, pdfPageCount, pdfToImages } from "@/lib/whiteboard/export";
import type { Participant } from "@/lib/whiteboard/api";

/* The website's Pro server functions, served here by the device-key API (same arguments, same order). */
const saveObjs = ({ data }: { data: { objects: Obj[] } }) => api.upsert(data.objects);
const delObjs = ({ data }: { data: { ids: string[] } }) => api.remove(data.ids);
const savePages = ({ data }: { data: { pages: Page[]; currentPage?: string } }) => api.savePages(data.pages, data.currentPage);
const setPageFn = ({ data }: { data: { page: string } }) => api.setPage(data.page);
const listParts = () => api.participants();
const updatePart = ({ data }: { data: { id: string } & Record<string, unknown> }) => { const { id, ...patch } = data; return api.updateParticipant(id, patch); };
const setAll = ({ data }: { data: { canDraw: boolean } }) => api.setAllDrawing(data.canDraw);
const endFn = () => api.end();
const setEyesFn = ({ data }: { data: { on: boolean } }) => api.eyesOnMe(data.on);
let splitWarned = false;
const setSplitFn = async ({ data }: { data: never }) => {
  const r = await api.split(data);
  if (r.status === 404 && !splitWarned) { splitWarned = true; window.dispatchEvent(new CustomEvent("wb-split-unsupported")); }
};
const logScreen = async ({ data }: { data: { participantId: string; kind: "fit" | "unfit"; w: number; h: number } }) => api.screenEvent(data.kind, data.w, data.h);

/** Heartbeat: the app checks in with the website this often, and resyncs if it was away. */
export const HEARTBEAT_MS = 30_000;
type Tool = "pen" | "hl" | "eraser" | "line" | "shapes" | "text" | "select" | "laser" | "blinder";
type Change = [string, Obj | null];
export type ProInitial = { id: string; channelFor: string; pages: Page[]; currentPage: string | null; allLocked: boolean; objects: Obj[]; participants: Participant[]; eyesOnMe?: boolean; split?: { on: boolean; src: string | null; work: string | null; tools?: Partial<StudentTools>; hm?: HmPublic | null } | null };
type StudentTools = { lasso: boolean; protractor: boolean; ruler: boolean; hangmanTyping: boolean; zoom?: boolean };
type StudentToolState = { lasso?: boolean; protractor?: OverlayState; ruler?: OverlayState };

const COLORS: string[] = ["#111827", "#2563eb", "#dc2626", "#16a34a", "#9333ea", "#ea580c", "#0d9488", "#facc15"];
const HL_COLORS: string[] = ["#fde047", "#86efac", "#93c5fd", "#f9a8d4", "#fdba74"];
const PAGE_COLORS = ["#ffffff", "#fffdf5", "#f4fbf8", "#f5f8ff", "#fff7f2", "#f8f5ff"];

function stripForWire(o: Obj): Obj {
  if (o.kind === "image") { const { src: _s, ...rest } = o; return rest as Obj; }
  return o;
}

export function ProBoard({ initial, onEnded, onSignOut }: { initial: ProInitial; onEnded: (why?: string) => void; onSignOut: () => void }) {

  const [pages, setPages] = useState<Page[]>(initial.pages);
  const [objects, setObjects] = useState<Obj[]>(initial.objects);
  const [current, setCurrent] = useState<string>(initial.currentPage ?? initial.pages[0]?.id ?? "");
  const [parts, setParts] = useState<Participant[]>(initial.participants);
  const [tool, setTool] = useState<Tool>("pen");
  const [color, setColor] = useState(COLORS[0]!);
  const [hlColor, setHlColor] = useState(HL_COLORS[0]!);
  const [width, setWidth] = useState(3);
  const [selected, setSelected] = useState<string[]>([]);
  const [editing, setEditing] = useState<string | null>(null);
  const [keepAspect, setKeepAspect] = useState(true);
  const [showParts, setShowParts] = useState(false);
  const [shapeMenu, setShapeMenu] = useState(false);
  const [pdfFile, setPdfFile] = useState<{ file: File; pages: number } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [ending, setEnding] = useState<0 | 1 | 2>(0);
  const [online, setOnline] = useState(true);
  const [rtts, setRtts] = useState<Record<string, { rtt: number; at: number }>>({});
  const [allLocked, setAllLocked] = useState(initial.allLocked);
  const [portraitStudents, setPortraitStudents] = useState<Record<string, boolean>>({});
  const [dismissedPortrait, setDismissedPortrait] = useState<string[]>([]);
  const [imageMenu, setImageMenu] = useState<{ id: string; x: number; y: number } | null>(null);
  const [showBackgrounds, setShowBackgrounds] = useState(false);
  const [cw, setCw] = useState(1200);
  const [sh, setSh] = useState(800);
  const [studentTools, setStudentTools] = useState<StudentTools>(() => {
    const saved = initial.split?.tools;
    // Older sessions pre-date explicit defaults, so reset their student extras safely off.
    if (saved?.hangmanTyping === undefined) return { lasso: false, protractor: false, ruler: false, hangmanTyping: false };
    return { lasso: Boolean(saved.lasso), protractor: Boolean(saved.protractor), ruler: Boolean(saved.ruler), hangmanTyping: Boolean(saved.hangmanTyping), zoom: Boolean(saved.zoom) };
  });
  const [studentToolStates, setStudentToolStates] = useState<Record<string, StudentToolState>>({});
  const [toolsMenu, setToolsMenu] = useState(false);
  const [hm, setHm] = useState<HmPublic | null>(initial.split?.hm ?? null);
  const [hmWord, setHmWord] = useState<string>(() => (typeof window === "undefined" ? "" : localStorage.getItem("wb-hm-word") ?? ""));
  const [hmInput, setHmInput] = useState("");
  const [myNet, setMyNet] = useState<{ rtt: number; at: number } | null>(null);
  const [zoom, setZoom] = useState(1);
  const [studentSizes, setStudentSizes] = useState<Record<string, { w: number; h: number }>>({});
  const [fit, setFit] = useState<{ pid: string; aspect: number; w: number; h: number } | null>(null);
  const [dismissedFit, setDismissedFit] = useState<string[]>([]);
  const [viewRect, setViewRect] = useState<{ page: string; rect: { x: number; y: number; w: number; h: number } | null } | null>(null);
  const [hist, setHist] = useState<{ undo: Change[][]; redo: Change[][] }>({ undo: [], redo: [] });
  const [eyesOnMe, setEyesOnMe] = useState(initial.eyesOnMe ?? false);
  const [splitView, setSplitView] = useState<{ on: boolean; src: string | null; work: string | null }>(initial.split ?? { on: false, src: null, work: null });
  const [splitPicker, setSplitPicker] = useState(false);
  const [protractor, setProtractor] = useState<OverlayState>(() => newOverlay(260, 180));
  const [ruler, setRuler] = useState<OverlayState>(() => newOverlay(140, 420));

  const live = useMemo(() => new LiveStore(), []);
  const laser = useMemo(() => new LaserStore(), []);
  const queue = useMemo(() => makeQueue(), []);
  const channels = useRef(new Map<string, RealtimeChannel>());
  const chOk = useRef(new Map<string, boolean>());
  const [calc, setCalc] = useState(calcInit);
  const calcRef = useRef(calc); calcRef.current = calc;
  const [calcOn, setCalcOn] = useState(false);
  const calcOnRef = useRef(calcOn); calcOnRef.current = calcOn;
  const [calcDocked, setCalcDocked] = useState(true);
  const calcDockedRef = useRef(calcDocked); calcDockedRef.current = calcDocked;
  const workspace = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const objRef = useRef(objects); objRef.current = objects;
  // Read-only view for the automated sync tests (browser test mode only; absent in the Windows app).
  useEffect(() => {
    if ("__TAURI_INTERNALS__" in window) return;
    (window as unknown as { __wbDebug: unknown }).__wbDebug = { objects: () => objRef.current, live: () => [...live.ink.keys()] };
  }, [live]);
  const partsRef = useRef(parts); partsRef.current = parts;
  const curRef = useRef(current); curRef.current = current;
  const pagesRef = useRef(pages); pagesRef.current = pages;
  const toolRef = useRef(tool); toolRef.current = tool;
  // Hold-to-straighten toggle: on by default, remembered on this device.
  const [straighten, setStraighten] = useState(true);
  const straightenRef = useRef(straighten); straightenRef.current = straighten;
  useEffect(() => { try { if (localStorage.getItem("wb-straighten") === "off") setStraighten(false); } catch { /* storage blocked */ } }, []);
  const toggleStraighten = () => setStraighten(v => { const n = !v; try { localStorage.setItem("wb-straighten", n ? "on" : "off"); } catch { /* storage blocked */ } return n; });
  const styleRef = useRef({ color, hlColor, width }); styleRef.current = { color, hlColor, width };
  const selRef = useRef(selected); selRef.current = selected;
  // Pupil strokes the Pro eraser rubbed out while they were still being drawn: kept out of the board, deleted server-side once they land.
  const erasedLiveRef = useRef(new Set<string>());

  const curPageForScale = pages.find(p => p.id === current) ?? pages[0];
  // Fit the complete page into the usable space between the floating controls.
  // Any remaining border is therefore only the page/screen aspect-ratio difference.
  const scale = Math.min((cw - 112) / pw(curPageForScale), (sh - 136) / ph(curPageForScale), 1.5) * zoom;
  const scaleRef = useRef(scale); scaleRef.current = scale;
  const zoomRef = useRef(zoom); zoomRef.current = zoom;
  const fitRef = useRef(fit); fitRef.current = fit;
  const lastView = useRef<{ page: string; rect: { x: number; y: number; w: number; h: number } | null } | null>(null);
  const anchor = useRef<{ id: string; ux: number; uy: number; cx: number; cy: number } | null>(null);

  /* ---------- broadcast ---------- */
  const toAll = useCallback((m: Msg, except?: string) => { for (const [pid, ch] of channels.current) if (pid !== except) send(ch, m); }, []);

  /* ---------- object changes (history + persistence + sync) ---------- */
  const applyLocal = useCallback((changes: Change[]) => {
    setObjects(prev => {
      const map = new Map(prev.map(o => [o.id, o]));
      for (const [id, o] of changes) { if (o) map.set(id, o); else map.delete(id); }
      return [...map.values()].sort((a, b) => a.z - b.z);
    });
  }, []);

  const persist = useCallback((changes: Change[]) => {
    const ups = changes.filter(c => c[1]).map(c => c[1]!) as Obj[];
    const dels = changes.filter(c => !c[1]).map(c => c[0]);
    if (ups.length) toAll({ t: "obj", objs: ups.map(stripForWire) });
    if (dels.length) toAll({ t: "del", ids: dels });
    const hasImage = ups.some(o => o.kind === "image" && o.src);
    queue.push(async () => {
      if (ups.length) await saveObjs({ data: { objects: ups as never } });
      if (dels.length) await delObjs({ data: { ids: dels } });
      if (hasImage) toAll({ t: "resync" });
    });
  }, [toAll, queue, saveObjs, delObjs]);

  const commit = useCallback((changes: Change[], record = true, prevOverride?: Change[]) => {
    if (!changes.length) return;
    const cur = new Map(objRef.current.map(o => [o.id, o]));
    const prev: Change[] = prevOverride ?? changes.map(([id]) => [id, cur.get(id) ?? null]);
    applyLocal(changes); persist(changes);
    if (record) setHist(h => ({ undo: [...h.undo.slice(-99), [...prev.map(p => ["__prev__" + p[0], p[1]] as Change), ...changes]], redo: [] }));
  }, [applyLocal, persist]);

  // History entries store both sides: entries prefixed "__prev__" are the "before" states.
  const splitEntry = (entry: Change[]) => ({
    before: entry.filter(c => c[0].startsWith("__prev__")).map(c => [c[0].slice(8), c[1]] as Change),
    after: entry.filter(c => !c[0].startsWith("__prev__")),
  });
  const undo = useCallback(() => setHist(h => {
    const e = h.undo[h.undo.length - 1]; if (!e) return h;
    const { before } = splitEntry(e); applyLocal(before); persist(before); setSelected([]);
    return { undo: h.undo.slice(0, -1), redo: [...h.redo, e] };
  }), [applyLocal, persist]);
  const redo = useCallback(() => setHist(h => {
    const e = h.redo[h.redo.length - 1]; if (!e) return h;
    const { after } = splitEntry(e); applyLocal(after); persist(after);
    return { redo: h.redo.slice(0, -1), undo: [...h.undo, e] };
  }), [applyLocal, persist]);

  /* ---------- pages ---------- */
  const pushPages = useCallback((next: Page[], cur?: string) => {
    setPages(next);
    queue.push(async () => { await savePages({ data: { pages: next, currentPage: cur ?? curRef.current } }); toAll({ t: "resync" }); });
  }, [queue, savePages, toAll]);

  const goTo = useCallback((id: string, scroll = false) => {
    if (scroll) scroller.current?.querySelector(`[data-page="${id}"]`)?.scrollIntoView({ behavior: "smooth", block: "center" });
    if (id === curRef.current) return;
    setCurrent(id); toAll({ t: "page", current: id });
    queue.push(() => setPageFn({ data: { page: id } }));
  }, [toAll, queue, setPageFn]);

  const addPage = (bg: Bg = "grid") => {
    const idx = pages.findIndex(p => p.id === current);
    const cp = pages[idx];
    const np: Page = { id: uid("p"), bg, ...(cp?.w ? { w: cp.w, h: cp.h } : {}) };
    const next = [...pages.slice(0, idx + 1), np, ...pages.slice(idx + 1)];
    pushPages(next, np.id); setTimeout(() => goTo(np.id, true), 60);
  };
  const duplicatePage = () => {
    const idx = pages.findIndex(p => p.id === current); const src = pages[idx]; if (!src) return;
    const np: Page = { ...src, id: uid("p") };
    pushPages([...pages.slice(0, idx + 1), np, ...pages.slice(idx + 1)], np.id);
    const copies = objects.filter(o => o.page === src.id).map(o => ({ ...o, id: uid(), page: np.id, owner: "pro" }) as Obj);
    queue.push(async () => { if (copies.length) { applyLocal(copies.map(c => [c.id, c])); await saveObjs({ data: { objects: copies as never } }); toAll({ t: "resync" }); } });
    setTimeout(() => goTo(np.id, true), 60);
  };
  const deletePage = () => {
    if (pages.length <= 1 || !confirm("Delete this page and everything on it?")) return;
    const idx = pages.findIndex(p => p.id === current);
    const next = pages.filter(p => p.id !== current);
    const target = next[Math.max(0, idx - 1)].id;
    setObjects(o => o.filter(x => x.page !== current));
    pushPages(next, target); goTo(target, true);
  };
  const setBg = (bg: Bg) => pushPages(pages.map(p => (p.id === current ? { ...p, bg } : p)));
  const setPageColor = (color: string) => pushPages(pages.map(p => (p.id === current ? { ...p, color } : p)));

  /* ---------- follow mode: track page in view ---------- */
  useEffect(() => {
    const el = scroller.current; if (!el) return;
    let t: ReturnType<typeof setTimeout>;
    const onScroll = () => {
      clearTimeout(t);
      t = setTimeout(() => {
        const mid = el.getBoundingClientRect().top + el.clientHeight / 2;
        for (const node of el.querySelectorAll<HTMLElement>("[data-page]")) {
          const r = node.getBoundingClientRect();
          if (r.top <= mid && r.bottom >= mid) { goTo(node.dataset.page!); break; }
        }
      }, 280);
    };
    el.addEventListener("scroll", onScroll, { passive: true });
    return () => { el.removeEventListener("scroll", onScroll); clearTimeout(t); };
  }, [goTo]);

  useEffect(() => {
    const el = workspace.current; if (!el) return;
    const ro = new ResizeObserver(() => { setCw(el.clientWidth); setSh(el.clientHeight || window.innerHeight); });
    ro.observe(el); setCw(el.clientWidth); setSh(el.clientHeight || window.innerHeight);
    setTimeout(() => scroller.current?.querySelector(`[data-page="${curRef.current}"]`)?.scrollIntoView({ block: "center" }), 50);
    return () => ro.disconnect();
  }, []);

  /* ---------- zoom ---------- */
  const zoomTo = useCallback((next: number, clientX?: number, clientY?: number) => {
    const el = scroller.current; if (!el) return;
    next = Math.min(4, Math.max(0.5, next));
    const er = el.getBoundingClientRect();
    const cx = clientX ?? er.left + el.clientWidth / 2, cy = clientY ?? er.top + el.clientHeight / 2;
    let node: HTMLElement | null = null;
    for (const n of el.querySelectorAll<HTMLElement>("[data-page]")) { const r = n.getBoundingClientRect(); if (cy >= r.top - 12 && cy <= r.bottom + 12) { node = n; break; } }
    node ??= el.querySelector<HTMLElement>(`[data-page="${curRef.current}"]`);
    if (node) { const r = node.getBoundingClientRect(); anchor.current = { id: node.dataset.page!, ux: (cx - r.left) / scaleRef.current, uy: (cy - r.top) / scaleRef.current, cx, cy }; }
    zoomRef.current = next; setZoom(next);
  }, []);
  useLayoutEffect(() => {
    const a = anchor.current, el = scroller.current; anchor.current = null;
    if (!a || !el) return;
    const node = el.querySelector<HTMLElement>(`[data-page="${a.id}"]`); if (!node) return;
    const r = node.getBoundingClientRect();
    el.scrollLeft += r.left + a.ux * scale - a.cx;
    el.scrollTop += r.top + a.uy * scale - a.cy;
  }, [scale]);
  useEffect(() => {
    const el = scroller.current; if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const dy = Math.max(-60, Math.min(60, e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 100 : 1)));
      zoomTo(zoomRef.current * Math.exp(-dy * 0.008), e.clientX, e.clientY);
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [zoomTo]);

  /* ---------- follow view: students see what Pro sees ---------- */
  const computeView = useCallback(() => {
    const el = scroller.current; const page = curRef.current;
    const node = el?.querySelector<HTMLElement>(`[data-page="${page}"]`);
    if (!el || !node) return { page, rect: null };
    const s = scaleRef.current, er = el.getBoundingClientRect(), r = node.getBoundingClientRect();
    const pg = pagesRef.current.find(p => p.id === page); const W = pw(pg), H = ph(pg);
    let rect = { x: 0, y: 0, w: W, h: H };
    if (zoomRef.current > 1.02) {
      const x0 = Math.max(0, (er.left - r.left) / s), y0 = Math.max(0, (er.top + 72 - r.top) / s);
      const x1 = Math.min(W, (er.right - r.left) / s), y1 = Math.min(H, (er.bottom - r.top) / s);
      if (x1 - x0 > 20 && y1 - y0 > 20) rect = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
    }
    if (rect.w >= W * 0.98 && rect.h >= H * 0.98) return { page, rect: null };
    return { page, rect: { x: Math.round(rect.x), y: Math.round(rect.y), w: Math.round(rect.w), h: Math.round(rect.h) } };
  }, []);
  const pushView = useCallback(() => {
    const v = computeView();
    if (JSON.stringify(v) === JSON.stringify(lastView.current)) return;
    lastView.current = v; setViewRect(v); toAll({ t: "view", view: v });
  }, [computeView, toAll]);
  useEffect(() => {
    const el = scroller.current; if (!el) return;
    let t: ReturnType<typeof setTimeout> | null = null;
    const on = () => { if (!t) t = setTimeout(() => { t = null; pushView(); }, 80); };
    el.addEventListener("scroll", on, { passive: true });
    return () => { el.removeEventListener("scroll", on); if (t) clearTimeout(t); };
  }, [pushView]);
  useEffect(() => { const t = setTimeout(pushView, 60); return () => clearTimeout(t); }, [pushView, scale, current, fit, cw]);

  /* ---------- participants ---------- */
  const hmApplyRef = useRef<(l: string) => void>(() => {});
  const onStudentMsg = useCallback((pid: string, m: Msg) => {
    const p = partsRef.current.find(x => x.id === pid);
    if (!p) return;
    if (m.t === "calc" && isCalcState(m.view)) { calcRef.current = m.view; setCalc(m.view); toAll({ t: "calc", view: m.view }, pid); return; }
    if (m.t === "ping") { send(channels.current.get(pid), { t: "pong", ts: m.ts }); return; }
    if (m.t === "pong") { setRtts(r => ({ ...r, [pid]: { rtt: Math.round(performance.now() - (m.ts as number)), at: Date.now() } })); return; }
    if (m.t === "orientation") {
      send(channels.current.get(pid), { t: "calcon", on: calcOnRef.current, docked: calcDockedRef.current });
      if (calcOnRef.current) send(channels.current.get(pid), { t: "calc", view: calcRef.current });
      if (m.vw && m.vh) setStudentSizes(s => ({ ...s, [pid]: { w: Number(m.vw), h: Number(m.vh) } }));
      if (lastView.current) send(channels.current.get(pid), { t: "view", view: lastView.current });
      setPortraitStudents(s => ({ ...s, [pid]: Boolean(m.portrait) })); if (!m.portrait) setDismissedPortrait(s => s.filter(id => id !== pid)); return; }
    if (m.t === "ink") {
      // Pro rubbed this stroke out mid-draw: keep it hidden, and delete it everywhere once it finishes.
      if (erasedLiveRef.current.has(m.id as string)) {
        if (m.end) { erasedLiveRef.current.delete(m.id as string); toAll({ t: "del", ids: [m.id as string] }); queue.push(() => delObjs({ data: { ids: [m.id as string] } })); }
        return;
      }
      // Always show George what the pupil is doing; only keep it when their pen is allowed (server re-checks the save).
      const mc = typeof m.color === "string" && patternBase(m.color) === p.color ? m.color : p.color;
      const style = { color: mc, width: p.width };
      if (m.reset) live.remove(m.id as string);
      live.add(m.id as string, m.page as string, m.pts as Pt[], style);
      if (p.canDraw) toAll({ ...m, ...style, owner: pid }, pid);
      if (m.end && !p.canDraw) { setTimeout(() => live.remove(m.id as string), 1500); return; }
      if (m.end) {
        const ink = live.ink.get(m.id as string);
        if (ink) setObjects(prev => prev.some(o => o.id === ink.id) ? prev : [...prev, { kind: "stroke", id: ink.id, page: ink.page, pts: ink.pts, color: mc, width: p.width, z: Date.now(), owner: pid }]);
        live.remove(m.id as string);
      }
    } else if (m.t === "erase") {
      if (!p.canErase) return;
      // Ink from this pupil's earlier joins (same name) counts as theirs too, matching the server's check.
      const name = p.name?.trim();
      const owners = new Set(name ? partsRef.current.filter(x => x.name?.trim() === name).map(x => x.id) : []); owners.add(pid);
      const ids = new Set((m.ids as string[]).filter(id => owners.has(objRef.current.find(o => o.id === id)?.owner as string)));
      setTimeout(() => toAll({ t: "resync" }), 1500);
      setObjects(prev => prev.filter(o => !ids.has(o.id)));
      toAll({ t: "del", ids: [...ids] }, pid);
    } else if (m.t === "hmguess") {
      if (toolsRef.current.hangmanTyping && splitRef.current.on && splitRef.current.src === "hangman") hmApplyRef.current(String(m.id ?? ""));
    } else if (m.t === "toolstate") {
      const kind = String(m.id ?? "");
      if (kind === "lasso") setStudentToolStates(s => ({ ...s, [pid]: { ...s[pid], lasso: Boolean(m.on) } }));
      if (kind === "protractor" || kind === "ruler") {
        const state = m.view as OverlayState | undefined;
        setStudentToolStates(s => ({ ...s, [pid]: { ...s[pid], [kind]: m.on && state ? state : undefined } }));
      }
    } else if (m.t === "obj") {
      // a student moved/scaled their own lasso-selected objects; reflect locally and relay to others
      const incoming = (m.objs as Obj[]).filter(o => objRef.current.find(x => x.id === o.id)?.owner === pid);
      if (!incoming.length) return;
      setObjects(prev => {
        const map = new Map(prev.map(o => [o.id, o]));
        for (const o of incoming) map.set(o.id, o);
        return [...map.values()].sort((a, b) => a.z - b.z);
      });
      toAll({ t: "obj", objs: incoming.map(stripForWire) }, pid);
    }
  }, [live, toAll, queue, delObjs]);

  useEffect(() => {
    const accepted = new Set(parts.filter(p => p.status === "accepted").map(p => p.id));
    for (const [pid, ch] of channels.current) if (!accepted.has(pid)) { ch.unsubscribe(); channels.current.delete(pid); chOk.current.delete(pid); }
    for (const pid of accepted) {
      if (channels.current.has(pid)) continue;
      let first = true;
      const ch = joinChannel(initial.channelFor.replace("{participantId}", pid), m => onStudentMsg(pid, m), ok => {
        chOk.current.set(pid, ok);
        setOnline([...chOk.current.values()].every(Boolean) && navigator.onLine);
        if (ok) { send(ch, { t: "calcon", on: calcOnRef.current, docked: calcDockedRef.current }); if (calcOnRef.current) send(ch, { t: "calc", view: calcRef.current }); }
        if (ok && !first) send(ch, { t: "resync" });
        first = false;
      });
      channels.current.set(pid, ch);
    }
  }, [parts, initial.channelFor, onStudentMsg]);

  useEffect(() => () => { for (const ch of channels.current.values()) ch.unsubscribe(); }, []);

  useEffect(() => {
    let stop = false;
    const tick = async () => {
      try { const r = await listParts(); if (!stop && queue.size === 0) setParts(r.participants); } catch { /* offline */ }
    };
    const i = setInterval(tick, 2000);
    const pi = setInterval(() => toAll({ t: "ping", ts: performance.now() }), 3000);
    const on = () => setOnline(true), off = () => setOnline(false);
    window.addEventListener("online", on); window.addEventListener("offline", off);
    return () => { stop = true; clearInterval(i); clearInterval(pi); window.removeEventListener("online", on); window.removeEventListener("offline", off); };
  }, [listParts, toAll, queue]);

  const patchPart = (id: string, patch: Partial<Participant> & { status?: "accepted" | "declined" | "removed" }) => {
    setParts(ps => ps.map(p => (p.id === id ? { ...p, ...patch } : p)).filter(p => p.status === "pending" || p.status === "accepted"));
    queue.push(async () => {
      await updatePart({ data: { id, ...patch } as never });
      const ch = channels.current.get(id); if (ch) send(ch, { t: "pen" });
    });
  };
  const lockAll = (lock: boolean) => {
    setAllLocked(lock);
    setParts(ps => ps.map(p => ({ ...p, canDraw: !lock })));
    queue.push(async () => { await setAll({ data: { canDraw: !lock } }); toAll({ t: "pen" }); });
  };

  const toggleEyesOnMe = () => {
    const next = !eyesOnMe;
    setEyesOnMe(next);
    toAll({ t: "eyes", on: next });
    queue.push(async () => { await setEyesFn({ data: { on: next } }); });
  };

  const toolsRef = useRef(studentTools); toolsRef.current = studentTools;
  const hmRef = useRef(hm); hmRef.current = hm;
  const hmWordRef = useRef(hmWord); hmWordRef.current = hmWord;
  const splitRef = useRef(splitView); splitRef.current = splitView;
  const pushSplit = (base: { on: boolean; src: string | null; work: string | null }, extra?: { tools?: StudentTools; hm?: HmPublic | null }) => {
    const next = { ...base, tools: extra?.tools ?? toolsRef.current, hm: extra && "hm" in extra ? extra.hm : hmRef.current };
    toAll({ t: "split", split: next });
    queue.push(async () => { await setSplitFn({ data: next }); });
  };
  const applySplit = (on: boolean, src: string | null) => {
    const next = { on, src, work: curRef.current };
    setSplitView(next); pushSplit(next);
    setSplitPicker(false);
  };
  const setTools = (t: StudentTools) => { setStudentTools(t); toolsRef.current = t; pushSplit(splitRef.current, { tools: t }); };
  useEffect(() => {
    if (initial.split?.tools?.hangmanTyping !== undefined) return;
    pushSplit(splitRef.current, { tools: toolsRef.current });
  // One-time migration of active boards from the old permissive defaults.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const startHangman = (raw: string) => {
    const word = raw.toUpperCase().replace(/[^A-Z' -]/g, "").replace(/\s+/g, " ").trim().slice(0, 40);
    if (!/[A-Z]/.test(word)) return;
    const pub = hmNew(word);
    setHmWord(word); hmWordRef.current = word; localStorage.setItem("wb-hm-word", word);
    setHm(pub); hmRef.current = pub; setHmInput("");
    pushSplit(splitRef.current, { hm: pub });
  };
  const hmApply = useCallback((letter: string) => {
    const cur = hmRef.current; const word = hmWordRef.current; if (!cur || !word) return;
    const next = hmGuess(word, cur, letter); if (next === cur) return;
    setHm(next); hmRef.current = next;
    // throttle-free: tiny payload
    const base = splitRef.current;
    toAll({ t: "split", split: { ...base, tools: toolsRef.current, hm: next } });
    queue.push(async () => { await setSplitFn({ data: { ...base, tools: toolsRef.current, hm: next } }); });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [toAll, queue]);
  hmApplyRef.current = hmApply;
  const hmReveal = () => { const cur = hmRef.current; if (!cur) return; const next = { ...cur, pattern: hmMask(hmWordRef.current, cur.guessed, true), done: true }; setHm(next); hmRef.current = next; pushSplit(splitRef.current, { hm: next }); };
  const resizePages = (aspect: number | null) => {
    const next = pagesRef.current.map(p => {
      if (aspect == null) { const { w: _w, h: _h, ...rest } = p; return rest as Page; }
      return aspect >= PAGE_W / PAGE_H ? { ...p, w: Math.round(PAGE_H * aspect), h: PAGE_H } : { ...p, w: PAGE_W, h: Math.round(PAGE_W / aspect) };
    });
    pushPages(next);
  };

  /* ---------- my own connection ---------- */
  useEffect(() => {
    let stop = false;
    const t = async () => {
      const a = performance.now();
      void a;
      const ms = await bridge().ping().catch(() => null);
      if (!stop) setMyNet({ rtt: ms ?? 9999, at: Date.now() });
    };
    void t(); const i = setInterval(t, 5000);
    return () => { stop = true; clearInterval(i); };
  }, []);

  /* ---------- Surface Pen: eraser-end feedback ---------- */
  const [penErasing, setPenErasing] = useState(false);
  useEffect(() => onPenState(() => setPenErasing(penState.erasing)), []);

  /* ---------- fingers: one scrolls, two pinch-zoom (applied once per frame) ---------- */
  useEffect(() => {
    let raf = 0; let dx = 0, dy = 0, k = 1, cx = 0, cy = 0;
    const flushG = () => {
      raf = 0;
      const el = scroller.current;
      if (el && (dx || dy)) el.scrollBy(-dx, -dy);
      if (Math.abs(k - 1) > 0.002) zoomTo(zoomRef.current * k, cx, cy);
      dx = dy = 0; k = 1;
    };
    const tick = () => { if (!raf) raf = requestAnimationFrame(flushG); };
    setGestureSink({ pan: (x, y) => { dx += x; dy += y; tick(); }, pinch: (f, x, y) => { k *= f; cx = x; cy = y; tick(); } });
    return () => { setGestureSink(null); if (raf) cancelAnimationFrame(raf); };
  }, [zoomTo]);

  /* ---------- reliability: heartbeat every 30 s, resync after any gap ---------- */
  const [outboxSize, setOutboxSize] = useState(0);
  const [lastCheckIn, setLastCheckIn] = useState<number>(Date.now());
  const [serverOk, setServerOk] = useState(true);
  const [splitUnsupported, setSplitUnsupported] = useState(false);
  useEffect(() => { const f = () => setSplitUnsupported(true); window.addEventListener("wb-split-unsupported", f); return () => window.removeEventListener("wb-split-unsupported", f); }, []);
  useEffect(() => { void bridge().outbox.size().then(setOutboxSize); return bridge().outbox.onSize(setOutboxSize); }, []);
  useEffect(() => { void bridge().boardActive(true); return () => { void bridge().boardActive(false); }; }, []);
  const resyncing = useRef(false);
  /** Reload the board from the server, then re-apply anything still waiting to be saved, and tell pupils to reload. */
  const resyncFromServer = useCallback(async () => {
    if (resyncing.current) return; resyncing.current = true;
    try {
      const st: BoardState = await api.state();
      const pending = await bridge().outbox.pending();
      const map = new Map((st.objects as Obj[]).map(o => [o.id, o]));
      let nextPages = st.pages;
      for (const op of pending) {
        const body = op.body as { objects?: Obj[]; ids?: string[]; pages?: Page[] };
        if (op.path === "/objects" && body.objects) for (const o of body.objects) map.set(o.id, { ...(map.get(o.id) ?? {}), ...o } as Obj);
        else if (op.path === "/objects/delete" && body.ids) for (const id of body.ids) map.delete(id);
        else if (op.path === "/pages" && body.pages) nextPages = body.pages;
      }
      // Keep pictures we already hold if the server copy is still arriving.
      for (const o of objRef.current) if (o.kind === "image" && !map.has(o.id) && pending.some(op => op.path === "/objects")) map.set(o.id, o);
      setPages(nextPages);
      if (!nextPages.some(p => p.id === curRef.current)) setCurrent(st.currentPage ?? nextPages[0]?.id ?? "");
      setObjects([...map.values()].sort((a, b) => a.z - b.z));
      if (queue.size === 0) setParts(st.participants.map(toParticipant));
      setAllLocked(st.allLocked); setEyesOnMe(Boolean(st.eyesOnMe));
      toAll({ t: "resync" });
    } catch { /* still offline: the heartbeat tries again */ }
    finally { resyncing.current = false; }
  }, [queue, toAll]);
  const checkIn = useCallback(async () => {
    try {
      const s = await api.status();
      setLastCheckIn(Date.now());
      if (!s.active || (s.sessionId && s.sessionId !== initial.id)) { onEnded("This board was closed — ended on the website, or left unused for 12 hours."); return; }
      setServerOk(ok => { if (!ok) void resyncFromServer(); return true; });
      void bridge().outbox.kick();
    } catch (e) {
      const status = (e as { status?: number }).status;
      if (status === 409) onEnded("This board was closed."); else setServerOk(false);
    }
  }, [initial.id, onEnded, resyncFromServer]);
  useEffect(() => {
    const i = setInterval(() => void checkIn(), HEARTBEAT_MS);
    let hiddenAt = 0;
    const onVis = () => { if (document.hidden) hiddenAt = Date.now(); else if (hiddenAt && Date.now() - hiddenAt > 20_000) { void checkIn(); void resyncFromServer(); } };
    const onOnline = () => { void checkIn(); void resyncFromServer(); };
    document.addEventListener("visibilitychange", onVis); window.addEventListener("online", onOnline);
    const offGone = bridge().onSessionGone(() => void checkIn());
    return () => { clearInterval(i); document.removeEventListener("visibilitychange", onVis); window.removeEventListener("online", onOnline); offGone(); };
  }, [checkIn, resyncFromServer]);

  /* ---------- drawing input ---------- */
  const [draft, setDraft] = useState<Obj | null>(null);
  const inputFor = useCallback((pageId: string): InputHandler => {
    let ink: { id: string; pts: Pt[]; buf: Pt[]; timer?: ReturnType<typeof setInterval>; hl: boolean; hold?: ReturnType<typeof setTimeout>; anchor?: Pt; straight?: boolean; reset?: boolean } | null = null;
    let erased: Obj[] | null = null;
    let lineStart: Pt | null = null;
    let blinderStart: Pt | null = null;
    let laserOn = false;
    let drag: { start: Pt; orig: Obj[]; last: Pt } | null = null;
    let lasso: Pt[] | null = null;
    let tapImage: Obj | null = null; // image under a lasso start: selected only if the lasso turns out to be a tap
    let lastSend = 0;
    const style = () => { const s = styleRef.current; const hl = toolRef.current === "hl"; return { color: hl ? s.hlColor : patternStrokeColor(s.color), width: hl ? s.width * 5 : s.width, hl }; };
    const flush = (end = false) => { if (!ink) return; if (ink.buf.length || end) toAll({ t: "ink", id: ink.id, page: pageId, pts: ink.buf, end, reset: ink.reset || undefined, owner: "pro", ...style() }); ink.buf = []; ink.reset = false; };
    // Hold-to-straighten (like Samsung Notes): keep the pen still for a moment and a roughly straight line snaps straight.
    const setInk = (pts: Pt[]) => { if (!ink) return; ink.pts = pts; ink.buf = [...pts]; ink.reset = true; live.remove(ink.id); live.add(ink.id, pageId, pts, style()); };
    const snap = () => { if (!ink || ink.straight || !straightenRef.current || toolRef.current === "shapes") return; const line = straightLine(ink.pts); if (!line) return; ink.straight = true; setInk(line); };
    const eraseAt = (x: number, y: number) => {
      const hits = objRef.current.filter(o => o.page === pageId && o.kind !== "image" && hitTest(o, x, y, 10) && !erased!.some(e => e.id === o.id));
      if (hits.length) { erased!.push(...hits); const ids = new Set(hits.map(h => h.id)); setObjects(p => p.filter(o => !ids.has(o.id))); }
      // Pupil strokes still being drawn are not in the object list yet — rub those out too.
      for (const li of live.forPage(pageId)) {
        if (erasedLiveRef.current.has(li.id)) continue;
        if (hitTest({ kind: "stroke", id: li.id, page: pageId, pts: li.pts, color: li.color, width: li.width, z: 0 } as Obj, x, y, 10)) {
          erasedLiveRef.current.add(li.id);
          live.remove(li.id);
          toAll({ t: "del", ids: [li.id] });
          queue.push(() => delObjs({ data: { ids: [li.id] } }));
        }
      }
    };
    return {
      down: (x, y, p, _e, intent) => {
        // The pen's eraser end rubs out (and the barrel button can lasso) without changing the selected tool.
        const t = intent === "eraser" ? "eraser" : intent === "lasso" ? "select" : toolRef.current;
        if (curRef.current !== pageId) goTo(pageId);
        setShapeMenu(false);
        if (t === "pen" || t === "hl" || t === "shapes") {
          ink = { id: uid("k"), pts: [[x, y, p]], buf: [[x, y, p]], hl: t === "hl", anchor: [x, y, p] };
          live.add(ink.id, pageId, [[x, y, p]], style());
          ink.timer = setInterval(() => flush(), 30);
        } else if (t === "eraser") { erased = []; eraseAt(x, y); }
        else if (t === "line") { lineStart = [x, y]; }
        else if (t === "blinder") { blinderStart = [x, y]; }
        else if (t === "laser") { laserOn = true; laser.add("pro", pageId, styleRef.current.color, [[x, y]]); toAll({ t: "laser", page: pageId, pts: [[x, y]], color: styleRef.current.color }); }
        else if (t === "text") {
          const o: TextObj = { kind: "text", id: uid("t"), page: pageId, z: Date.now(), x, y: y - 12, w: 320, h: 40, text: "", size: 24, color: styleRef.current.color };
          applyLocal([[o.id, o]]); setTool("select"); setSelected([o.id]); setEditing(o.id);
        } else if (t === "select") {
          const sel = selRef.current;
          const onSel = objRef.current.filter(o => sel.includes(o.id) && o.page === pageId).some(o => hitTest(o, x, y, 6));
          if (onSel) {
            const movable = objRef.current.filter(o => sel.includes(o.id) && !(o.kind === "image" && o.locked));
            if (movable.length) drag = { start: [x, y], last: [x, y], orig: movable };
            return;
          }
          const top = [...objRef.current].reverse().find(o => o.page === pageId && hitTest(o, x, y, 6));
          // Starting on a picture (e.g. a screenshot filling the page) draws a lasso; a plain tap still selects the picture.
          if (top && top.kind === "image") { tapImage = top; setSelected([]); setEditing(null); lasso = [[x, y]]; live.add("lasso", pageId, [[x, y, 0.5]], { color: "#64748b", width: 1.5 }); return; }
          if (top) {
            setSelected([top.id]); setKeepAspect(top.kind === "image");
            if (!(top.kind === "image" && top.locked)) drag = { start: [x, y], last: [x, y], orig: [top] };
          } else { setSelected([]); setEditing(null); lasso = [[x, y]]; live.add("lasso", pageId, [[x, y, 0.5]], { color: "#64748b", width: 1.5 }); }
        }
      },
      move: (pts) => {
        const last = pts[pts.length - 1];
        if (ink && ink.straight) setInk([ink.pts[0], [last[0], last[1], ink.pts[0][2]]]);
        else if (ink) {
          ink.pts.push(...pts); ink.buf.push(...pts); live.add(ink.id, pageId, pts, style());
          if (!ink.anchor || Math.hypot(last[0] - ink.anchor[0], last[1] - ink.anchor[1]) > HOLD_TOLERANCE) { ink.anchor = last; clearTimeout(ink.hold); ink.hold = setTimeout(snap, HOLD_MS); }
        }
        else if (erased) for (const q of pts) eraseAt(q[0], q[1]);
        else if (laserOn) { const xy = pts.map(q => [q[0], q[1]]); laser.add("pro", pageId, styleRef.current.color, xy); toAll({ t: "laser", page: pageId, pts: xy, color: styleRef.current.color }); }
        else if (blinderStart) {
          setDraft({ kind: "blinder", id: "draft", page: pageId, z: Date.now(), x: blinderStart[0], y: blinderStart[1], w: last[0] - blinderStart[0], h: last[1] - blinderStart[1], color: "#0f172a" });
        }
        else if (lineStart) {
          const s = styleRef.current;
          setDraft({ kind: "shape", shape: "line", id: "draft", page: pageId, z: Date.now(), x: lineStart[0], y: lineStart[1], w: last[0] - lineStart[0], h: last[1] - lineStart[1], color: s.color, width: s.width });
        } else if (drag) {
          const dx = last[0] - drag.start[0], dy = last[1] - drag.start[1];
          drag.last = last;
          const moved = drag.orig.map(o => translate(o, dx, dy));
          applyLocal(moved.map(o => [o.id, o]));
          if (performance.now() - lastSend > 50) { lastSend = performance.now(); toAll({ t: "obj", objs: moved.map(stripForWire) }); }
        } else if (lasso) { lasso.push(...pts); live.add("lasso", pageId, pts.map(q => [q[0], q[1], 0.5]), { color: "#64748b", width: 1.5 }); }
      },
      cancel: () => {
        if (!ink) return;
        clearInterval(ink.timer); clearTimeout(ink.hold);
        toAll({ t: "ink", id: ink.id, page: pageId, pts: [], end: true, discard: true, owner: "pro", ...style() });
        live.remove(ink.id); ink = null;
      },
      trail: () => {
        if (!ink || ink.hl || ink.straight) return null;
        const c = style().color;
        const pat = parsePattern(c);
        return { color: pat ? patternColorAt(pat.pen, pat.start) : c, diameter: style().width * 1.2 };
      },
      up: () => {
        if (ink) {
          clearInterval(ink.timer); clearTimeout(ink.hold);
          const s = style(); const k = ink;
          let obj: Obj = { kind: "stroke", id: k.id, page: pageId, pts: k.pts, color: s.color, width: s.width, hl: s.hl, z: Date.now(), owner: "pro" };
          const shape = toolRef.current === "shapes" ? recognizeShape(k.pts, styleRef.current.color, styleRef.current.width, pageId, Date.now()) : null;
          if (shape) obj = shape; else advancePattern(s.color, k.pts);
          toAll({ t: "ink", id: k.id, page: pageId, pts: k.straight ? k.pts : k.buf, end: true, reset: (k.straight || k.reset) || undefined, discard: !!shape, owner: "pro", ...s });
          ink = null;
          live.remove(k.id);
          commit([[obj.id, obj]]);
        } else if (erased) {
          const e = erased; erased = null;
          if (e.length) commit(e.map(o => [o.id, null] as Change), true, e.map(o => [o.id, o] as Change));
        } else if (laserOn) {
          laserOn = false;
        } else if (blinderStart) {
          blinderStart = null;
          setDraft(d => { if (d && Math.hypot((d as BoxObj).w, (d as BoxObj).h) > 10) commit([[uid("bl"), { ...d, id: uid("bl") } as Obj]]); return null; });
        } else if (lineStart) {
          setDraft(d => { if (d && Math.hypot((d as BoxObj).w, (d as BoxObj).h) > 4) commit([[uid("s"), { ...d, id: uid("s") } as Obj]]); return null; });
          lineStart = null;
        } else if (drag) {
          const dx = drag.last[0] - drag.start[0], dy = drag.last[1] - drag.start[1];
          if (dx || dy) commit(drag.orig.map(o => [o.id, translate(o, dx, dy)] as Change), true, drag.orig.map(o => [o.id, o] as Change));
          drag = null;
        } else if (lasso) {
          const poly = lasso; lasso = null; live.remove("lasso");
          const img = tapImage; tapImage = null;
          const xs = poly.map(q => q[0]), ys = poly.map(q => q[1]);
          const tiny = Math.max(...xs) - Math.min(...xs) < 8 && Math.max(...ys) - Math.min(...ys) < 8;
          if (tiny) { if (img) { setSelected([img.id]); setKeepAspect(true); } }
          else if (poly.length > 3) setSelected(objRef.current.filter(o => o.page === pageId && inLasso(o, poly)).map(o => o.id));
        }
      },
    };
  }, [live, laser, toAll, applyLocal, commit, goTo, queue, delObjs]);

  const inputs = useMemo(() => new Map<string, InputHandler>(), [inputFor]);
  const getInput = (id: string) => { let h = inputs.get(id); if (!h) { h = inputFor(id); inputs.set(id, h); } return h; };

  /* ---------- per-page object arrays (stable references) ---------- */
  const prevGroups = useRef(new Map<string, Obj[]>());
  const groups = useMemo(() => {
    const m = new Map<string, Obj[]>();
    for (const o of objects) { if (o.id === editing) continue; let a = m.get(o.page); if (!a) m.set(o.page, (a = [])); a.push(o); }
    if (draft) { const a = m.get(draft.page) ?? []; m.set(draft.page, [...a, draft]); }
    const out = new Map<string, Obj[]>();
    for (const p of pages) {
      const a = m.get(p.id) ?? [];
      const old = prevGroups.current.get(p.id);
      out.set(p.id, old && old.length === a.length && old.every((x, i) => x === a[i]) ? old : a);
    }
    prevGroups.current = out;
    return out;
  }, [objects, pages, draft, editing]);

  /* ---------- images / pdf ---------- */
  const insertImage = useCallback(async (file: Blob) => {
    let img: { src: string; w: number; h: number };
    try { img = await compressImage(file); } catch { alert("Sorry, that picture couldn't be read."); return; }
    const { src, w, h } = img;
    const pg = pagesRef.current.find(p => p.id === curRef.current); const W = pw(pg), H = ph(pg);
    // screenshots are usually retina (2x) — show at natural on-screen size, capped to 80% of the page
    const k = Math.min((W * 0.8) / w, (H * 0.8) / h, 1);
    const o: Obj = { kind: "image", id: uid("i"), page: curRef.current, z: Date.now(), x: (W - w * k) / 2, y: (H - h * k) / 2, w: w * k, h: h * k, src };
    commit([[o.id, o]]); setTool("select"); setSelected([o.id]); setKeepAspect(true);
    // send the (small) picture itself straight to students so it appears instantly, not after saving
    if (src.length < 200_000) toAll({ t: "obj", objs: [o] });
  }, [commit, toAll]);

  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      if ((e.target as HTMLElement)?.tagName === "TEXTAREA" || (e.target as HTMLElement)?.tagName === "INPUT") return;
      const fromFiles = [...(e.clipboardData?.files ?? [])].find(f => f.type.startsWith("image/"));
      const item = [...(e.clipboardData?.items ?? [])].find(i => i.kind === "file" && i.type.startsWith("image/"));
      const f = fromFiles ?? item?.getAsFile(); if (f) { e.preventDefault(); void insertImage(f); return; }
      if (pasteClip()) e.preventDefault();
    };
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.tagName === "TEXTAREA" || (e.target as HTMLElement)?.tagName === "INPUT") return;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z") { e.preventDefault(); if (e.shiftKey) redo(); else undo(); }
      else if ((e.metaKey || e.ctrlKey) && !e.shiftKey && e.key.toLowerCase() === "c") { if (copySelected()) e.preventDefault(); }
      else if (e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey && e.key.toLowerCase() === "c") { e.preventDefault(); setConfirmClear(true); }
      else if (e.key === "Escape" && confirmClear) setConfirmClear(false);
      else if ((e.key === "Delete" || e.key === "Backspace") && selRef.current.length) { e.preventDefault(); deleteSelected(); }
    };
    window.addEventListener("paste", onPaste); window.addEventListener("keydown", onKey);
    return () => { window.removeEventListener("paste", onPaste); window.removeEventListener("keydown", onKey); };
  });

  const onDrop = (e: React.DragEvent) => {
    e.preventDefault();
    const f = e.dataTransfer.files[0]; if (!f) return;
    if (f.type === "application/pdf") void openPdf(f);
    else if (f.type.startsWith("image/")) void insertImage(f);
  };
  const openPdf = async (file: File) => { setBusy("Reading PDF…"); try { setPdfFile({ file, pages: await pdfPageCount(file) }); } finally { setBusy(null); } };
  const importPdf = async (mode: "pages" | "one", pageNo = 1) => {
    if (!pdfFile) return; const f = pdfFile.file; setPdfFile(null);
    setBusy("Adding PDF…");
    try {
      if (mode === "pages") {
        const imgs = await pdfToImages(f, (n, t) => setBusy(`Adding PDF page ${n} of ${t}…`));
        const idx = pagesRef.current.findIndex(p => p.id === curRef.current);
        const news: Page[] = imgs.map(img => ({ id: uid("p"), bg: "plain", img }));
        const cur = pagesRef.current;
        const curPage = cur[idx];
        const blankCurrent = curPage && !curPage.img && !objRef.current.some(o => o.page === curPage.id);
        const next = blankCurrent ? [...cur.slice(0, idx), ...news, ...cur.slice(idx + 1)] : [...cur.slice(0, idx + 1), ...news, ...cur.slice(idx + 1)];
        pushPages(next, news[0].id);
        setTimeout(() => goTo(news[0].id, true), 120);
      } else {
        const [img] = await pdfToImages(f, undefined, pageNo);
        const o: Obj = { kind: "image", id: uid("i"), page: curRef.current, z: Date.now(), x: 0, y: 0, w: pw(pagesRef.current.find(p => p.id === curRef.current)), h: ph(pagesRef.current.find(p => p.id === curRef.current)), src: img };
        commit([[o.id, o]]);
      }
    } catch (e) { alert("Sorry, that PDF couldn't be read."); console.error(e); }
    finally { setBusy(null); }
  };

  /* ---------- selection ---------- */
  const selObjs = objects.filter(o => selected.includes(o.id));
  const single = selObjs.length === 1 ? selObjs[0] : null;
  // Board clipboard: copy a selection on one page and paste it onto another (pictures, ink, shapes, text).
  const clipRef = useRef<Obj[]>([]);
  const [hasClip, setHasClip] = useState(false);
  const copySelected = () => {
    const xs = objRef.current.filter(o => selRef.current.includes(o.id));
    if (!xs.length) return false;
    clipRef.current = xs.map(o => ({ ...o })); setHasClip(true); return true;
  };
  const pasteClip = () => {
    if (!clipRef.current.length) return false;
    const pg = curRef.current; const now = Date.now();
    const samePage = clipRef.current.every(o => o.page === pg);
    const copies = clipRef.current.map((o, i) => {
      const c = { ...o, id: uid(o.kind === "image" ? "i" : "k"), page: pg, z: now + i, owner: "pro" } as Obj;
      return samePage ? translate(c, 24, 24) : c;
    });
    commit(copies.map(c => [c.id, c] as Change)); setTool("select"); setSelected(copies.map(c => c.id));
    return true;
  };
  const [confirmClear, setConfirmClear] = useState(false);
  const [worksheets, setWorksheets] = useState(false);
  const [wsFile, setWsFile] = useState<File | null>(null);
  const [keysOpen, setKeysOpen] = useState(false);
  const clearPage = () => {
    const ds = objRef.current.filter(o => o.page === curRef.current);
    if (ds.length) commit(ds.map(o => [o.id, null] as Change), true, ds.map(o => [o.id, o] as Change));
    setSelected([]); setEditing(null); setConfirmClear(false);
  };
  const deleteSelected = () => {
    const ds = objRef.current.filter(o => selRef.current.includes(o.id) && !(o.kind === "image" && o.locked));
    if (ds.length) commit(ds.map(o => [o.id, null] as Change), true, ds.map(o => [o.id, o] as Change));
    setSelected([]); setEditing(null);
  };
  const updateSel = (fn: (o: Obj) => Obj) => { const ch = objRef.current.filter(o => selRef.current.includes(o.id)).map(o => [o.id, fn(o)] as Change); commit(ch); };
  const toggleImageLock = (id: string) => {
    const image = objRef.current.find(o => o.id === id && o.kind === "image");
    if (!image) return;
    commit([[image.id, { ...image, locked: !image.locked }]]);
    setSelected([image.id]); setTool("select"); setImageMenu(null);
  };
  const openImageMenu = (pageId: string, x: number, y: number, e: React.MouseEvent) => {
    const hitObj = [...objRef.current].reverse().find(o => o.page === pageId && (o.kind === "image" || o.kind === "blinder") && hitTest(o, x, y, 0));
    if (!hitObj) { setImageMenu(null); return; }
    setSelected([hitObj.id]); setTool("select");
    setImageMenu({ id: hitObj.id, x: Math.min(e.clientX, window.innerWidth - 190), y: Math.min(e.clientY, window.innerHeight - 64) });
  };
  const pickColor = (c: string) => {
    if (tool === "hl") setHlColor(c); else setColor(c);
    if (tool === "select" && selected.length) updateSel(o => ("color" in o ? { ...o, color: c } as Obj : o));
  };

  /* ---------- end session ---------- */
  const finish = async (save: boolean) => {
    if (save) {
      setBusy("Creating PDF…");
      try { if (!await exportPdf(pagesRef.current, objRef.current)) { setBusy(null); return; } }
      catch (e) { console.error(e); setBusy(null); alert("The PDF couldn't be created, so the session has not been ended."); return; }
    }
    setBusy("Ending session…");
    toAll({ t: "ended" });
    await endFn().catch(() => {});
    setBusy(null); onEnded();
  };

  const pending = parts.filter(p => p.status === "pending");
  const accepted = parts.filter(p => p.status === "accepted");
  const fitCandidate = fit ? null : accepted.find(p => {
    const z = studentSizes[p.id]; if (!z || z.h > z.w || dismissedFit.includes(p.id)) return false;
    const cp = pages.find(x => x.id === current);
    return Math.abs(Math.log((z.w / z.h) / (pw(cp) / ph(cp)))) > Math.log(1.2);
  });
  const quality = (pid: string) => {
    const r = rtts[pid];
    if (!r || Date.now() - r.at > 10000) return { label: "Poor", cls: "bg-red-500" };
    if (r.rtt < 150) return { label: "Good", cls: "bg-emerald-500" };
    if (r.rtt < 400) return { label: "Fair", cls: "bg-amber-500" };
    return { label: "Poor", cls: "bg-red-500" };
  };
  const curPage = pages.find(p => p.id === current);
  const activePortrait = accepted.filter(p => portraitStudents[p.id] && !dismissedPortrait.includes(p.id));
  const activeStudentTools = accepted.flatMap((p, i) => {
    const state = studentToolStates[p.id];
    return ([state?.lasso && "lasso", state?.protractor && "protractor", state?.ruler && "ruler"] as Array<string | false | undefined>)
      .filter(Boolean).map(name => `Student ${i + 1}: ${name}`);
  });
  const toolBtn = (t: Tool, Icon: typeof PenLine, label: string) => (
    <button key={t} title={label} aria-label={label} onClick={() => { setTool(t); setShapeMenu(t === "shapes" ? !shapeMenu : false); if (t !== "select") { setSelected([]); setEditing(null); } }}
      className={`grid h-10 w-10 place-items-center rounded-xl transition ${(penErasing ? t === "eraser" : tool === t) ? "bg-primary text-primary-foreground shadow" : "text-foreground hover:bg-muted"}`}>
      <Icon className="h-5 w-5" />
    </button>
  );

  return (
    <div ref={workspace} style={{ right: calcOn && calcDocked ? "25%" : 0 }} className="fixed inset-0 z-50 flex min-w-0 flex-col bg-background" onDragOver={e => e.preventDefault()} onDrop={onDrop} onPointerDown={() => { setImageMenu(null); setToolsMenu(false); }} onContextMenu={e => e.preventDefault()}>
      {worksheets && <WorksheetPanel initialFile={wsFile} onClose={() => { setWorksheets(false); setWsFile(null); }} onInsert={b => insertImage(b)} />}
      {keysOpen && <SettingsDialog onClose={() => setKeysOpen(false)} onSignOut={onSignOut} />}
      {confirmClear && (
        <div className="fixed inset-0 z-[80] grid place-items-center bg-black/30 px-6" onPointerDown={e => { e.stopPropagation(); if (e.target === e.currentTarget) setConfirmClear(false); }}>
          <div role="alertdialog" aria-modal="true" aria-labelledby="wb-clear-title" className="w-full max-w-sm rounded-3xl bg-white p-6 text-center shadow-2xl">
            <h2 id="wb-clear-title" className="font-display text-xl font-semibold text-foreground">Would you like to clear the whole page?</h2>
            <p className="mt-2 text-sm text-muted-foreground">Everything on this page will be removed for everyone. You can undo it.</p>
            <div className="mt-5 flex justify-center gap-3">
              <button autoFocus onClick={() => setConfirmClear(false)} className="rounded-full border border-border px-5 py-2.5 font-semibold">Cancel</button>
              <button onClick={clearPage} className="rounded-full bg-destructive px-5 py-2.5 font-semibold text-destructive-foreground">Clear page</button>
            </div>
          </div>
        </div>
      )}
      {/* Top bar */}
      <div className="pointer-events-none absolute inset-x-0 top-3 z-20 flex justify-center px-3">
        <div className="pointer-events-auto flex flex-wrap items-center gap-1 rounded-2xl border border-border bg-white/95 p-1.5 shadow-lg backdrop-blur">
          {toolBtn("pen", PenLine, "Pen")}
          {toolBtn("hl", Highlighter, "Highlighter")}
          {toolBtn("eraser", Eraser, "Eraser")}
          {toolBtn("line", Minus, "Straight line")}
          <div className="relative">
            {toolBtn("shapes", Shapes, "Shapes")}
            {shapeMenu && (
              <div className="absolute left-1/2 top-12 z-30 flex -translate-x-1/2 gap-1 rounded-xl border bg-white p-1.5 shadow-xl">
                <span className="self-center whitespace-nowrap px-2 text-xs text-muted-foreground">Draw roughly, or insert:</span>
                {([["rect", Square], ["ellipse", Circle], ["triangle", Triangle], ["line", Minus], ["arrow", ArrowRight]] as [ShapeKind, typeof Square][]).map(([k, I]) => (
                  <button key={k} aria-label={`Insert ${k}`} onClick={() => {
                    const o: Obj = k === "line" || k === "arrow"
                      ? { kind: "shape", shape: k, id: uid("s"), page: current, z: Date.now(), x: PAGE_W / 2 - 120, y: PAGE_H / 2, w: 240, h: 0, color, width: Math.max(2, width) }
                      : { kind: "shape", shape: k, id: uid("s"), page: current, z: Date.now(), x: PAGE_W / 2 - 100, y: PAGE_H / 2 - 80, w: 200, h: 160, color, width: Math.max(2, width) };
                    commit([[o.id, o]]); setShapeMenu(false); setTool("select"); setSelected([o.id]); setKeepAspect(false);
                  }} className="grid h-9 w-9 place-items-center rounded-lg hover:bg-muted"><I className="h-5 w-5" /></button>
                ))}
              </div>
            )}
          </div>
          {toolBtn("text", Type, "Text")}
          {toolBtn("blinder", Ban, "Blinder (cover part of the page)")}
          {toolBtn("laser", Flashlight, "Laser pointer")}
          {toolBtn("select", Lasso, "Select / lasso")}
          <span className="mx-1 h-7 w-px bg-border" />
          <button title="Protractor" aria-label="Toggle protractor" onClick={() => setProtractor(p => ({ ...p, on: !p.on }))} className={`grid h-10 w-10 place-items-center rounded-xl transition ${protractor.on ? "bg-primary text-primary-foreground shadow" : "text-foreground hover:bg-muted"}`}><Compass className="h-5 w-5" /></button>
          <button title={straighten ? "Hold to straighten: on" : "Hold to straighten: off"} aria-label="Hold to straighten" aria-pressed={straighten} onClick={toggleStraighten} className={`grid h-10 w-10 place-items-center rounded-xl transition ${straighten ? "bg-primary text-primary-foreground shadow" : "text-foreground hover:bg-muted"}`}><Slash className="h-5 w-5" /></button>
          <button title="Ruler" aria-label="Toggle ruler" onClick={() => setRuler(r => ({ ...r, on: !r.on }))} className={`grid h-10 w-10 place-items-center rounded-xl transition ${ruler.on ? "bg-primary text-primary-foreground shadow" : "text-foreground hover:bg-muted"}`}><RulerIcon className="h-5 w-5" /></button>
          <button title="Select everything on this page" aria-label="Select everything on this page" onClick={() => { setTool("select"); setShapeMenu(false); setEditing(null); setSelected(objRef.current.filter(o => o.page === curRef.current).map(o => o.id)); }} className="grid h-10 w-10 place-items-center rounded-xl hover:bg-muted"><MousePointer2 className="h-5 w-5" /></button>
          <label title="Image" className="grid h-10 w-10 cursor-pointer place-items-center rounded-xl hover:bg-muted"><ImagePlus className="h-5 w-5" />
            <input type="file" accept="image/png,image/jpeg,image/webp,image/gif" className="hidden" onChange={e => { const f = e.target.files?.[0]; if (f) void insertImage(f); e.target.value = ""; }} /></label>
          <label title="PDF" className="grid h-10 w-10 cursor-pointer place-items-center rounded-xl hover:bg-muted"><FileText className="h-5 w-5" />
            <input type="file" accept="application/pdf" className="hidden" onChange={e => { const f = e.target.files?.[0]; if (f) void openPdf(f); e.target.value = ""; }} /></label>
          <span className="mx-1 h-7 w-px bg-border" />
          <button title="Undo" aria-label="Undo" disabled={!hist.undo.length} onClick={undo} className="grid h-10 w-10 place-items-center rounded-xl hover:bg-muted disabled:opacity-30"><Undo2 className="h-5 w-5" /></button>
          <button title="Redo" aria-label="Redo" disabled={!hist.redo.length} onClick={redo} className="grid h-10 w-10 place-items-center rounded-xl hover:bg-muted disabled:opacity-30"><Redo2 className="h-5 w-5" /></button>
          <button title="Copy (Ctrl+C)" aria-label="Copy selection" disabled={!selected.length} onClick={copySelected} className="grid h-10 w-10 place-items-center rounded-xl hover:bg-muted disabled:opacity-30"><Copy className="h-5 w-5" /></button>
          <button title="Paste (Ctrl+V)" aria-label="Paste" disabled={!hasClip} onClick={pasteClip} className="grid h-10 w-10 place-items-center rounded-xl hover:bg-muted disabled:opacity-30"><ClipboardPaste className="h-5 w-5" /></button>
          <span className="mx-1 h-7 w-px bg-border" />
          {(tool === "hl" ? HL_COLORS : COLORS).map(c => (
            <button key={c} aria-label={`Colour ${c}`} onClick={() => pickColor(c)} className={`h-7 w-7 rounded-full border-2 ${(tool === "hl" ? hlColor : color) === c ? "border-foreground scale-110" : "border-white"} shadow-sm transition`} style={{ background: c }} />
          ))}
          {tool !== "hl" && PATTERN_PENS.map(pp => (
            <button key={pp.id} title={pp.label} aria-label={pp.label} onClick={() => pickColor(`pattern:${pp.id}`)} className={`h-7 w-7 rounded-full border-2 ${color === `pattern:${pp.id}` ? "border-foreground scale-110" : "border-white"} shadow-sm transition`} style={{ background: pp.swatch }} />
          ))}
          <input aria-label="Thickness" type="range" min={1} max={16} value={width} onChange={e => setWidth(+e.target.value)} className="ml-1 w-20 accent-primary" />
        </div>
      </div>

      {/* Left: page controls */}
      <div className="absolute bottom-4 left-4 z-20 flex flex-col gap-1 rounded-2xl border bg-white/95 p-1.5 shadow-lg">
        <span className="px-1 text-center text-xs font-medium text-muted-foreground">{pages.findIndex(p => p.id === current) + 1}/{pages.length}</span>
        <button title="Add page" aria-label="Add page" onClick={() => addPage()} className="grid h-10 w-10 place-items-center rounded-xl hover:bg-muted"><FilePlus2 className="h-5 w-5" /></button>
        <button title="Duplicate page" aria-label="Duplicate page" onClick={duplicatePage} className="grid h-10 w-10 place-items-center rounded-xl hover:bg-muted"><Copy className="h-5 w-5" /></button>
        <button title="Delete page" aria-label="Delete page" onClick={deletePage} disabled={pages.length <= 1} className="grid h-10 w-10 place-items-center rounded-xl hover:bg-muted disabled:opacity-30"><Trash2 className="h-5 w-5" /></button>
        {!curPage?.img && <button title="Page background" aria-label="Page background" onClick={e => { e.stopPropagation(); setShowBackgrounds(s => !s); }} className="grid h-10 w-10 place-items-center rounded-xl hover:bg-muted"><Palette className="h-5 w-5" /></button>}
      </div>

      {showBackgrounds && !curPage?.img && (
        <div className="absolute bottom-4 left-20 z-30 w-64 rounded-2xl border bg-white p-3 shadow-xl" onPointerDown={e => e.stopPropagation()}>
          <p className="text-xs font-semibold text-muted-foreground">Page background</p>
          <div className="mt-2 grid grid-cols-3 gap-1.5">
            {([['big-grid', 'Big squares'], ['small-grid', 'Little squares'], ['plain', 'Blank']] as [Bg, string][]).map(([value, label]) => (
              <button key={value} onClick={() => setBg(value)} className={`rounded-lg border px-2 py-2 text-xs font-medium ${curPage?.bg === value || (value === 'small-grid' && curPage?.bg === 'grid') ? 'border-primary bg-primary/10 text-primary' : 'hover:bg-muted'}`}>{label}</button>
            ))}
          </div>
          <p className="mt-3 text-xs font-semibold text-muted-foreground">Paper colour</p>
          <div className="mt-2 flex items-center gap-2">
            {PAGE_COLORS.map(c => <button key={c} aria-label={`Paper colour ${c}`} onClick={() => setPageColor(c)} className={`h-7 w-7 rounded-full border-2 shadow-sm ${(curPage?.color ?? '#ffffff') === c ? 'border-primary' : 'border-border'}`} style={{ backgroundColor: c }} />)}
            <input aria-label="Custom paper colour" title="Custom paper colour" type="color" value={curPage?.color ?? '#ffffff'} onChange={e => setPageColor(e.target.value)} className="h-8 w-8 cursor-pointer rounded border-0 bg-transparent p-0" />
          </div>
        </div>
      )}

      <NetBar className="pointer-events-none absolute bottom-2 left-1/2 z-30 max-w-[70vw] -translate-x-1/2 rounded-full bg-white/90 shadow" items={[
        { label: "You", rtt: online && myNet && myNet.rtt < 9999 ? myNet.rtt : null, mbps: null },
        ...accepted.map((p, i) => { const r = rtts[p.id]; return { label: `S${i + 1} ${p.device}`, rtt: r && Date.now() - r.at < 10000 ? r.rtt : null, mbps: p.mbps }; }),
      ]} />
      {/* Right: participants + end */}
      <div className="absolute right-4 top-[4.75rem] z-30 flex items-center gap-2">
        {!online && <span className="flex items-center gap-1.5 rounded-full bg-amber-100 px-3 py-1.5 text-xs font-medium text-amber-900"><WifiOff className="h-3.5 w-3.5" />Reconnecting…</span>}
        {(() => { const q = !online || !myNet || Date.now() - myNet.at > 15000 || myNet.rtt > 800 ? { c: "bg-red-500", l: "Poor" } : myNet.rtt > 300 ? { c: "bg-amber-500", l: "Fair" } : { c: "bg-emerald-500", l: "Good" };
          return <span title={`Your connection: ${q.l}${myNet && myNet.rtt < 9999 ? ` · ${myNet.rtt} ms` : ""}`} className="flex items-center gap-1.5 rounded-full border bg-white px-3 py-1.5 text-xs font-semibold text-foreground shadow-lg"><span className={`h-2.5 w-2.5 rounded-full ${q.c}`} />You</span>; })()}
        {(!serverOk || outboxSize > 0) && (
          <span title={serverOk ? "Changes are being saved to the website" : "Can't reach the website. Your work is kept on this computer and saves automatically when the connection is back."} className={`flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold shadow-lg ${serverOk ? "bg-sky-50 text-sky-900" : "bg-amber-100 text-amber-900"}`}>
            <CloudUpload className="h-3.5 w-3.5" />{serverOk ? `Saving ${outboxSize}…` : `Offline · ${outboxSize} waiting`}
          </span>
        )}
        <span title={`Checks in with the website every ${HEARTBEAT_MS / 1000} s · last check-in ${Math.max(0, Math.round((Date.now() - lastCheckIn) / 1000))} s ago`} className={`grid h-8 w-8 place-items-center rounded-full border bg-white shadow-lg ${serverOk ? "text-emerald-600" : "text-red-500"}`}><HeartPulse className="h-3.5 w-3.5" /></span>
        <button title="Copilot worksheets" aria-label="Copilot worksheets" onClick={e => { e.stopPropagation(); setWorksheets(w => !w); }} className="flex items-center gap-1.5 rounded-full border bg-white px-3 py-1.5 text-xs font-semibold text-foreground shadow-lg hover:bg-muted"><CopilotLogo className="size-4" />Worksheets</button>
        <button title="Pen &amp; app settings" aria-label="Pen and app settings" onClick={e => { e.stopPropagation(); setKeysOpen(true); }} className="grid h-8 w-8 place-items-center rounded-full border bg-white shadow-lg hover:bg-muted"><SettingsIcon className="h-3.5 w-3.5" /></button>
        <div className="relative">
          <button title="Student tools" aria-label="Student tools" onClick={e => { e.stopPropagation(); setToolsMenu(s => !s); }} className="flex items-center gap-1.5 rounded-full border bg-white px-3 py-1.5 text-xs font-semibold text-foreground shadow-lg hover:bg-muted"><SlidersHorizontal className="h-3.5 w-3.5" />Student tools</button>
          {toolsMenu && (
            <div onPointerDown={e => e.stopPropagation()} className="absolute right-0 top-10 z-40 w-56 rounded-xl border bg-white p-2 shadow-xl">
              {([["lasso", "Lasso select"], ["protractor", "Protractor"], ["ruler", "Ruler"], ["hangmanTyping", "Hangman typing"], ["zoom", "Pupils can zoom"]] as [keyof StudentTools, string][]).map(([k, label]) => (
                <label key={k} className="flex cursor-pointer items-center justify-between rounded-lg px-2 py-1.5 text-xs font-medium hover:bg-muted">
                  {label}
                  <input type="checkbox" className="h-4 w-4 accent-primary" checked={Boolean(studentTools[k])} onChange={e => setTools({ ...studentTools, [k]: e.target.checked })} />
                </label>
              ))}
            </div>
          )}
        </div>
        <button title="Calculator" aria-label="Calculator" onClick={() => { const on = !calcOn; setCalcOn(on); toAll({ t: "calcon", on, docked: calcDocked }); if (on) toAll({ t: "calc", view: calcRef.current }); }} className={`flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold shadow-lg ${calcOn ? "bg-primary text-primary-foreground" : "bg-white text-foreground hover:bg-muted"}`}><Calculator className="h-3.5 w-3.5" />Calculator</button>
        <button title="Eyes on me" aria-label="Eyes on me" onClick={toggleEyesOnMe} className={`flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold shadow-lg ${eyesOnMe ? "bg-primary text-primary-foreground" : "bg-white text-foreground hover:bg-muted"}`}>
          {eyesOnMe ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />} Eyes on me
        </button>
        <div className="relative">
          <button title="Split view" aria-label="Split view" onClick={e => { e.stopPropagation(); setSplitPicker(s => !s); }} className={`flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold shadow-lg ${splitView.on ? "bg-primary text-primary-foreground" : "bg-white text-foreground hover:bg-muted"}`}>
            <Columns2 className="h-3.5 w-3.5" /> Split
          </button>
          {splitPicker && (
            <div onPointerDown={e => e.stopPropagation()} className="absolute right-0 top-10 z-40 max-h-72 w-56 overflow-y-auto rounded-xl border bg-white p-2 shadow-xl">
              {splitView.on && <button onClick={() => applySplit(false, null)} className="mb-1 w-full rounded-lg px-2 py-1.5 text-left text-xs font-semibold text-red-600 hover:bg-red-50">Turn off split view</button>}
              <p className="px-2 pb-1 text-[10px] font-semibold uppercase text-muted-foreground">Show on left</p>
              <button onClick={() => applySplit(true, "hangman")} className={`mb-1 flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs font-semibold ${splitView.src === "hangman" ? "bg-primary/10 text-primary" : "hover:bg-muted"}`}><Gamepad2 className="h-3.5 w-3.5" />Hangman</button>
              {pages.map((p, i) => (
                <button key={p.id} onClick={() => applySplit(true, p.id)} className={`block w-full rounded-lg px-2 py-1.5 text-left text-xs ${splitView.src === p.id ? "bg-primary/10 text-primary" : "hover:bg-muted"}`}>Page {i + 1}</button>
              ))}
            </div>
          )}
        </div>
      </div>
      {activeStudentTools.length > 0 && (
        <div className="absolute right-4 top-28 z-20 flex max-w-sm flex-wrap justify-end gap-1.5">
          {activeStudentTools.map(label => <span key={label} className="rounded-full border border-primary/20 bg-white/95 px-3 py-1 text-xs font-semibold text-primary shadow">{label}</span>)}
        </div>
      )}
      {fitCandidate && activePortrait.length === 0 && (
        <div className="absolute right-4 top-32 z-30 w-72 rounded-2xl border border-primary/30 bg-white p-4 shadow-lg">
          <div className="flex gap-3"><Maximize2 className="mt-0.5 h-5 w-5 shrink-0 text-primary" /><div><p className="text-sm font-semibold text-foreground">Different screen shape</p><p className="mt-1 text-xs text-muted-foreground">Student {accepted.findIndex(a => a.id === fitCandidate.id) + 1}'s {fitCandidate.device} screen is a very different shape to the page, so they see empty space around it. Change the page size to match their screen?</p></div></div>
          <div className="mt-3 flex gap-2">
            <button onClick={() => { const z = studentSizes[fitCandidate.id]; resizePages(z.w / z.h); setFit({ pid: fitCandidate.id, aspect: z.w / z.h, w: z.w, h: z.h }); void logScreen({ data: { participantId: fitCandidate.id, kind: "fit", w: Math.round(z.w), h: Math.round(z.h) } }).catch(() => {}); }} className="flex-1 rounded-full bg-primary py-1.5 text-xs font-semibold text-primary-foreground">Resize pages to fit</button>
            <button onClick={() => setDismissedFit(s => [...s, fitCandidate.id])} className="flex-1 rounded-full border py-1.5 text-xs font-semibold">Keep whole page</button>
          </div>
        </div>
      )}
      {activePortrait.length > 0 && (
        <div className="absolute right-4 top-32 z-30 w-72 rounded-2xl border border-amber-200 bg-amber-50 p-4 shadow-lg">
          <div className="flex gap-3"><Smartphone className="mt-0.5 h-5 w-5 shrink-0 text-amber-700" /><div><p className="text-sm font-semibold text-amber-950">Device in portrait</p><p className="mt-1 text-xs text-amber-900">{activePortrait.map((p, i) => `Student ${accepted.findIndex(a => a.id === p.id) + 1}`).join(', ')} need{activePortrait.length === 1 ? 's' : ''} to turn their device sideways. You can still change pages.</p></div></div>
          <button onClick={() => setDismissedPortrait(s => [...new Set([...s, ...activePortrait.map(p => p.id)])])} className="mt-3 w-full rounded-full border border-amber-300 py-1.5 text-xs font-semibold text-amber-950">Dismiss and continue</button>
        </div>
      )}
      <div className="absolute bottom-4 left-4 z-30 flex items-center gap-1 rounded-full border bg-white p-1 shadow-lg">
        <button aria-label="Zoom out" onClick={() => zoomTo(zoom / 1.25)} className="grid h-9 w-9 place-items-center rounded-full hover:bg-muted"><ZoomOut className="h-4 w-4" /></button>
        <button aria-label="Reset zoom" onClick={() => zoomTo(1)} className="min-w-14 rounded-full px-2 text-xs font-semibold tabular-nums hover:bg-muted">{Math.round(zoom * 100)}%</button>
        <button aria-label="Zoom in" onClick={() => zoomTo(zoom * 1.25)} className="grid h-9 w-9 place-items-center rounded-full hover:bg-muted"><ZoomIn className="h-4 w-4" /></button>
        {fit && <button onClick={() => { void logScreen({ data: { participantId: fit.pid, kind: "unfit", w: Math.round(fit.w), h: Math.round(fit.h) } }).catch(() => {}); resizePages(null); setFit(null); }} className="ml-1 rounded-full bg-primary/10 px-3 py-1.5 text-xs font-semibold text-primary">Pages fitted to Student {Math.max(1, accepted.findIndex(a => a.id === fit.pid) + 1)} · Undo</button>}
      </div>
      <div className="absolute bottom-4 right-4 z-30 flex items-center gap-2">
        <button onClick={() => setShowParts(s => !s)} className="flex items-center gap-2 rounded-full border bg-white px-4 py-2.5 text-sm font-semibold shadow-lg"><Users className="h-4 w-4" />{accepted.length}</button>
        <button onClick={() => setEnding(1)} className="rounded-full border border-red-200 bg-white px-4 py-2.5 text-sm font-semibold text-red-600 shadow-lg hover:bg-red-50">End session</button>
      </div>

      {calcOn && <CalcPanel title="Calculator · pupils see this" docked={calcDocked} onToggleDock={() => { const docked = !calcDocked; setCalcDocked(docked); toAll({ t: "calcon", on: true, docked }); }} state={calc} onPress={id => { const n = calcPress(calcRef.current, id, "george"); calcRef.current = n; setCalc(n); toAll({ t: "calc", view: n }); }} onClear={() => { const n = { ...calcRef.current, keys: [] }; calcRef.current = n; setCalc(n); toAll({ t: "calc", view: n }); }} onClose={() => { setCalcOn(false); toAll({ t: "calcon", on: false }); }} />}
      {/* Workspace */}
      {splitView.on && (() => { const srcPage = pages.find(p => p.id === splitView.src); const halfScale = Math.min((cw / 2 - 48) / pw(curPage), (sh - 136) / ph(curPage), 1.3) * zoom; const isHm = splitView.src === "hangman"; return (
        <div className="flex flex-1 items-center justify-center gap-3 overflow-auto px-3 pb-14 pt-20">
          <div className="flex min-w-0 flex-1 flex-col items-center gap-2">
            <span className="text-xs font-semibold text-muted-foreground">{isHm ? "Hangman" : "Reference page (read-only)"}</span>
            {isHm ? (
              <div className="flex w-full flex-col items-center gap-3">
                <form onSubmit={e => { e.preventDefault(); startHangman(hmInput); }} className="flex w-full max-w-xl gap-2">
                  <input type="password" autoComplete="off" value={hmInput} onChange={e => setHmInput(e.target.value)} placeholder={hm ? "New word…" : "Type the word (hidden from students)"} className="flex-1 rounded-full border bg-white px-4 py-2 text-sm" />
                  <button className="rounded-full bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground">{hm ? "New game" : "Start"}</button>
                  {hm && !hm.done && <button type="button" onClick={hmReveal} className="rounded-full border bg-white px-3 py-2 text-xs font-semibold">Reveal</button>}
                </form>
                <HangmanView state={hm} canGuess onGuess={hmApply} answer={hmWord || undefined} />
              </div>
            ) : srcPage ? <BoardPage page={srcPage} objects={objects.filter(o => o.page === srcPage.id)} live={live} eager scale={halfScale} /> : <p className="text-sm text-muted-foreground">Pick a page above</p>}
          </div>
          <div className="w-px self-stretch bg-border" />
          <div className="flex min-w-0 flex-1 flex-col items-center gap-2">
            <span className="text-xs font-semibold text-muted-foreground">Current page</span>
            {curPage && (
              <BoardPage page={curPage} objects={groups.get(curPage.id) ?? []} live={live} laser={laser} eager scale={halfScale} input={getInput(curPage.id)} onContextMenu={(x, y, e) => openImageMenu(curPage.id, x, y, e)}>
                {single && single.page === curPage.id && (
                  <SelectionBox obj={single} scale={halfScale} keepAspect={keepAspect}
                    onLive={o => { applyLocal([[o.id, o]]); toAll({ t: "obj", objs: [stripForWire(o)] }); }}
                    onDone={(before, after) => commit([[after.id, after]], true, [[before.id, before]])}
                    onEdit={() => single.kind === "text" && setEditing(single.id)} />
                )}
                {selObjs.length > 1 && selObjs[0].page === curPage.id && (
                  <MultiBox objs={selObjs} scale={halfScale}
                    onLive={next => applyLocal(next.map(o => [o.id, o]))}
                    onDone={(before, after) => commit(after.map(o => [o.id, o] as Change), true, before.map(o => [o.id, o] as Change))} />
                )}
                <Protractor state={protractor} onChange={setProtractor} scale={halfScale} />
                <Ruler state={ruler} onChange={setRuler} scale={halfScale} />
                {accepted.map(p => studentToolStates[p.id]?.protractor && <Protractor key={`sp-${p.id}`} state={studentToolStates[p.id].protractor!} onChange={() => {}} scale={halfScale} readOnly />)}
                {accepted.map(p => studentToolStates[p.id]?.ruler && <Ruler key={`sr-${p.id}`} state={studentToolStates[p.id].ruler!} onChange={() => {}} scale={halfScale} readOnly />)}
                {editing && single?.id === editing && single.kind === "text" && single.page === curPage.id && (
                  <TextEditor obj={single} scale={halfScale} onChange={o => applyLocal([[o.id, o]])}
                    onDone={(o) => { setEditing(null); if (!o.text.trim()) { applyLocal([[o.id, null]]); setSelected([]); toAll({ t: "del", ids: [o.id] }); queue.push(() => delObjs({ data: { ids: [o.id] } })); } else commit([[o.id, o]]); }} />
                )}
              </BoardPage>
            )}
          </div>
        </div>
      ); })()}
      <div ref={scroller} className={splitView.on ? "hidden" : "flex-1 overflow-auto pb-[4.25rem] pt-[4.25rem]"}>
        <div className="mx-auto flex w-max min-w-full flex-col items-center gap-3 px-14">
          {pages.map(p => (
            <div key={p.id} className={`rounded-sm ring-offset-4 ring-offset-[#eef1f4] transition ${p.id === current ? "ring-2 ring-primary/40" : ""}`}>
              <BoardPage page={p} objects={groups.get(p.id) ?? []} live={live} laser={laser} scale={scale} input={getInput(p.id)} onContextMenu={(x, y, e) => openImageMenu(p.id, x, y, e)}>
                {single && single.page === p.id && (
                  <SelectionBox obj={single} scale={scale} keepAspect={keepAspect}
                    onLive={o => { applyLocal([[o.id, o]]); toAll({ t: "obj", objs: [stripForWire(o)] }); }}
                    onDone={(before, after) => commit([[after.id, after]], true, [[before.id, before]])}
                    onEdit={() => single.kind === "text" && setEditing(single.id)} />
                )}
                {selObjs.length > 1 && selObjs[0].page === p.id && (
                  <MultiBox objs={selObjs} scale={scale}
                    onLive={next => applyLocal(next.map(o => [o.id, o]))}
                    onDone={(before, after) => commit(after.map(o => [o.id, o] as Change), true, before.map(o => [o.id, o] as Change))} />
                )}
                {p.id === current && <Protractor state={protractor} onChange={setProtractor} scale={scale} />}
                {p.id === current && <Ruler state={ruler} onChange={setRuler} scale={scale} />}
                {p.id === current && accepted.map(student => studentToolStates[student.id]?.protractor && <Protractor key={`sp-${student.id}`} state={studentToolStates[student.id].protractor!} onChange={() => {}} scale={scale} readOnly />)}
                {p.id === current && accepted.map(student => studentToolStates[student.id]?.ruler && <Ruler key={`sr-${student.id}`} state={studentToolStates[student.id].ruler!} onChange={() => {}} scale={scale} readOnly />)}
                {editing && single?.id === editing && single.kind === "text" && single.page === p.id && (
                  <TextEditor obj={single} scale={scale} onChange={o => applyLocal([[o.id, o]])}
                    onDone={(o) => { setEditing(null); if (!o.text.trim()) { applyLocal([[o.id, null]]); setSelected([]); toAll({ t: "del", ids: [o.id] }); queue.push(() => delObjs({ data: { ids: [o.id] } })); } else commit([[o.id, o]]); }} />
                )}
              </BoardPage>
            </div>
          ))}
          <button onClick={() => { goTo(pages[pages.length - 1].id); addPage(); }} className="flex items-center gap-2 rounded-full border border-dashed border-slate-300 px-5 py-1.5 text-sm text-slate-500 hover:bg-white"><Plus className="h-4 w-4" />Add page</button>
        </div>
      </div>

      {/* Selection context bar */}
      {tool === "select" && selObjs.length > 0 && (
        <div className="absolute bottom-20 left-1/2 z-30 flex -translate-x-1/2 items-center gap-1 rounded-2xl border bg-white p-1.5 shadow-xl">
          {single && (single.kind === "image" || single.kind === "shape" || single.kind === "text") && (
            <button onClick={() => setKeepAspect(k => !k)} className={`rounded-xl px-3 py-2 text-sm font-medium ${keepAspect ? "bg-primary/10 text-primary" : "hover:bg-muted"}`}>{keepAspect ? "Keep ratio" : "Free stretch"}</button>
          )}
          {single?.kind === "text" && (
            <>
              <button aria-label="Smaller text" onClick={() => updateSel(o => ({ ...(o as TextObj), size: Math.max(10, (o as TextObj).size - 4) }))} className="rounded-xl px-3 py-2 text-sm hover:bg-muted">A−</button>
              <button aria-label="Larger text" onClick={() => updateSel(o => ({ ...(o as TextObj), size: Math.min(120, (o as TextObj).size + 4) }))} className="rounded-xl px-3 py-2 text-base hover:bg-muted">A+</button>
              <button aria-label="Bold" onClick={() => updateSel(o => ({ ...(o as TextObj), bold: !(o as TextObj).bold }))} className={`grid h-9 w-9 place-items-center rounded-xl ${single.bold ? "bg-primary/10 text-primary" : "hover:bg-muted"}`}><Bold className="h-4 w-4" /></button>
              <button aria-label="Italic" onClick={() => updateSel(o => ({ ...(o as TextObj), italic: !(o as TextObj).italic }))} className={`grid h-9 w-9 place-items-center rounded-xl ${single.italic ? "bg-primary/10 text-primary" : "hover:bg-muted"}`}><Italic className="h-4 w-4" /></button>
              <button onClick={() => setEditing(single.id)} className="rounded-xl px-3 py-2 text-sm hover:bg-muted">Edit</button>
            </>
          )}
          {single?.kind === "image" && (
            <button aria-label={single.locked ? "Unlock" : "Lock"} onClick={() => updateSel(o => ({ ...o, locked: !(o as { locked?: boolean }).locked }) as Obj)} className="grid h-9 w-9 place-items-center rounded-xl hover:bg-muted">{single.locked ? <Lock className="h-4 w-4" /> : <LockOpen className="h-4 w-4" />}</button>
          )}
          {single?.kind === "blinder" && (
            <button onClick={deleteSelected} className="flex items-center gap-1.5 rounded-xl px-3 py-2 text-sm font-medium hover:bg-muted"><Ban className="h-4 w-4" />Reveal</button>
          )}
          <button aria-label="Delete" onClick={deleteSelected} className="grid h-9 w-9 place-items-center rounded-xl text-red-600 hover:bg-red-50"><Trash2 className="h-4 w-4" /></button>
        </div>
      )}

      {imageMenu && (() => { const o = objects.find(x => x.id === imageMenu.id && (x.kind === 'image' || x.kind === 'blinder')); if (!o) return null;
        if (o.kind === 'blinder') return (
          <button style={{ left: imageMenu.x, top: imageMenu.y }} onPointerDown={e => e.stopPropagation()} onClick={() => { commit([[o.id, null]], true, [[o.id, o]]); setImageMenu(null); setSelected([]); }} className="fixed z-50 flex w-44 items-center gap-2 rounded-xl border bg-white px-3 py-2.5 text-left text-sm font-semibold shadow-2xl">
            <Ban className="h-4 w-4" />Reveal
          </button>
        );
        return (
        <button style={{ left: imageMenu.x, top: imageMenu.y }} onPointerDown={e => e.stopPropagation()} onClick={() => toggleImageLock(o.id)} className="fixed z-50 flex w-44 items-center gap-2 rounded-xl border bg-white px-3 py-2.5 text-left text-sm font-semibold shadow-2xl">
          {o.locked ? <LockOpen className="h-4 w-4" /> : <Lock className="h-4 w-4" />}{o.locked ? 'Unlock image' : 'Lock image'}
        </button>
      ); })()}

      {/* Join requests */}
      <div className="absolute bottom-20 right-4 z-40 flex w-80 flex-col gap-2">
        {pending.map(p => (
          <div key={p.id} className="animate-in slide-in-from-right rounded-2xl border bg-white p-4 shadow-xl">
            <p className="text-sm font-semibold text-foreground">{p.name ? `${p.name} is trying to join the whiteboard.` : "Someone is trying to join the whiteboard."}</p>
            <p className="mt-0.5 text-xs text-muted-foreground">{p.device}{p.mbps != null ? ` · ${p.mbps} Mbps` : ""}{p.rtt != null ? ` · ${p.rtt} ms` : ""}</p>
            <div className="mt-3 flex gap-2">
              <button onClick={() => patchPart(p.id, { status: "accepted", canDraw: !allLocked })} className="flex-1 rounded-full bg-primary py-2 text-sm font-semibold text-primary-foreground">Accept</button>
              <button onClick={() => patchPart(p.id, { status: "declined" })} className="flex-1 rounded-full border py-2 text-sm font-semibold">Decline</button>
            </div>
          </div>
        ))}
      </div>

      {/* Participants panel */}
      {showParts && (
        <div className="absolute bottom-20 right-4 z-40 max-h-[70vh] w-96 overflow-y-auto rounded-2xl border bg-white p-4 shadow-2xl">
          <div className="mb-3 flex items-center justify-between">
            <p className="font-display font-semibold">Participants ({accepted.length})</p>
            <button aria-label="Close" onClick={() => setShowParts(false)}><X className="h-4 w-4" /></button>
          </div>
          <div className="mb-3 flex gap-2">
            <button onClick={() => lockAll(true)} className={`flex-1 rounded-full border py-1.5 text-xs font-semibold ${allLocked ? "bg-red-50 text-red-700" : ""}`}>Lock all students</button>
            <button onClick={() => lockAll(false)} className="flex-1 rounded-full border py-1.5 text-xs font-semibold">Enable all students</button>
          </div>
          {accepted.length === 0 && <p className="text-sm text-muted-foreground">No students connected yet.</p>}
          {accepted.map((p, i) => { const q = quality(p.id); return (
            <div key={p.id} className="border-t py-3 first:border-0">
              <div className="flex items-center justify-between">
                <span className="text-sm font-semibold">{p.name ?? `Student ${i + 1}`} · {p.device}{portraitStudents[p.id] ? " · Portrait" : " · Landscape"}</span>
                <span className="flex items-center gap-1.5 text-xs"><span className={`h-2 w-2 rounded-full ${q.cls}`} />{q.label}</span>
              </div>
              <div className="mt-2 flex flex-wrap items-center gap-1">
                {COLORS.map(c => <button key={c} aria-label={`Student colour ${c}`} onClick={() => patchPart(p.id, { color: c })} className={`h-6 w-6 rounded-full border-2 ${p.color === c ? "border-foreground" : "border-white"}`} style={{ background: c }} />)}
                {PATTERN_PENS.map(pp => <button key={pp.id} title={`Student ${pp.label}`} aria-label={`Student ${pp.label}`} onClick={() => patchPart(p.id, { color: `pattern:${pp.id}` })} className={`h-6 w-6 rounded-full border-2 ${p.color === `pattern:${pp.id}` ? "border-foreground" : "border-white"}`} style={{ background: pp.swatch }} />)}
              </div>
              <div className="mt-2 flex items-center gap-2 text-xs">
                <span>Thickness</span>
                <input type="range" min={1} max={16} value={p.width} onChange={e => setParts(ps => ps.map(x => x.id === p.id ? { ...x, width: +e.target.value } : x))} onPointerUp={e => patchPart(p.id, { width: +(e.target as HTMLInputElement).value })} className="flex-1 accent-primary" />
                <span className="w-5 text-right">{p.width}</span>
              </div>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {studentToolStates[p.id]?.lasso && <span className="rounded-full bg-primary/10 px-3 py-1 text-xs font-semibold text-primary">Using lasso</span>}
                {studentToolStates[p.id]?.protractor && <span className="rounded-full bg-primary/10 px-3 py-1 text-xs font-semibold text-primary">Using protractor</span>}
                {studentToolStates[p.id]?.ruler && <span className="rounded-full bg-primary/10 px-3 py-1 text-xs font-semibold text-primary">Using ruler</span>}
                <button onClick={() => patchPart(p.id, { canDraw: !p.canDraw })} className={`rounded-full border px-3 py-1 text-xs font-medium ${p.canDraw ? "bg-emerald-50 text-emerald-700" : "bg-red-50 text-red-700"}`}>{p.canDraw ? "Drawing on" : "Drawing off"}</button>
                <button onClick={() => patchPart(p.id, { canErase: !p.canErase })} className={`rounded-full border px-3 py-1 text-xs font-medium ${p.canErase ? "bg-emerald-50 text-emerald-700" : "bg-muted"}`}>{p.canErase ? "Eraser allowed" : "Eraser off"}</button>
                <button onClick={() => { if (confirm("Remove this student?")) patchPart(p.id, { status: "removed" }); }} className="rounded-full border px-3 py-1 text-xs font-medium text-red-600">Remove</button>
              </div>
            </div>
          ); })}
        </div>
      )}

      {/* PDF dialog */}
      {pdfFile && <PdfDialog pages={pdfFile.pages} onCancel={() => setPdfFile(null)} onPick={importPdf} onCopilot={() => { setWsFile(pdfFile.file); setPdfFile(null); setWorksheets(true); }} />}

      {/* End dialog */}
      {ending > 0 && (
        <div className="absolute inset-0 z-50 grid place-items-center bg-slate-900/30 p-4">
          <div className="w-full max-w-md rounded-3xl bg-white p-6 shadow-2xl">
            {ending === 1 ? (
              <>
                <p className="font-display text-xl font-semibold">End whiteboard session?</p>
                <p className="mt-2 text-sm text-muted-foreground">The current whiteboard will be erased after the session ends unless you save a copy.</p>
                <div className="mt-5 flex flex-col gap-2">
                  <button onClick={() => { setEnding(0); void finish(true); }} className="rounded-full bg-primary py-2.5 font-semibold text-primary-foreground">Save as PDF &amp; End</button>
                  <button onClick={() => setEnding(2)} className="rounded-full border border-red-200 py-2.5 font-semibold text-red-600">End without saving</button>
                  <button onClick={() => setEnding(0)} className="rounded-full py-2.5 font-semibold">Cancel</button>
                </div>
              </>
            ) : (
              <>
                <p className="font-display text-xl font-semibold">Are you sure?</p>
                <p className="mt-2 text-sm text-muted-foreground">This permanently erases the whiteboard and disconnects every student.</p>
                <div className="mt-5 flex gap-2">
                  <button onClick={() => { setEnding(0); void finish(false); }} className="flex-1 rounded-full bg-red-600 py-2.5 font-semibold text-white">Erase &amp; end</button>
                  <button onClick={() => setEnding(0)} className="flex-1 rounded-full border py-2.5 font-semibold">Cancel</button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {splitUnsupported && (
        <div className="absolute bottom-20 left-1/2 z-40 flex max-w-xl -translate-x-1/2 items-center gap-3 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-2 text-xs text-amber-950 shadow-lg">
          <span>Split view, Hangman and Student tools show live, but the website can't save them yet, so pupils may flip back after a moment. Ask Lovable to add the <b>POST /split</b> endpoint (see <b>website-patch/</b>) to fix this.</span>
          <button onClick={() => setSplitUnsupported(false)} className="rounded-full border border-amber-300 px-2 py-0.5 font-semibold">OK</button>
        </div>
      )}
      {busy && <div className="absolute left-1/2 top-20 z-50 -translate-x-1/2 rounded-full bg-slate-900 px-4 py-2 text-sm text-white shadow-lg">{busy}</div>}
    </div>
  );
}

function PdfDialog({ pages, onCancel, onPick, onCopilot }: { pages: number; onCancel: () => void; onPick: (m: "pages" | "one", n?: number) => void; onCopilot: () => void }) {
  const [n, setN] = useState(1);
  return (
    <div className="absolute inset-0 z-50 grid place-items-center bg-slate-900/30 p-4">
      <div className="w-full max-w-md rounded-3xl bg-white p-6 shadow-2xl">
        <p className="font-display text-xl font-semibold">How would you like to add this PDF?</p>
        <p className="mt-1 text-sm text-muted-foreground">{pages} page{pages === 1 ? "" : "s"}</p>
        <div className="mt-5 flex flex-col gap-2">
          <button onClick={() => onPick("pages")} className="rounded-full bg-primary py-2.5 font-semibold text-primary-foreground">Add as new pages</button>
          <button onClick={onCopilot} className="copilot-glow flex items-center justify-center gap-2 rounded-full py-2.5 font-semibold"><span className="grid size-6 place-items-center rounded-full bg-white"><CopilotLogo className="size-4" /></span>Feed to Copilot</button>
          <div className="flex items-center gap-2 rounded-full border p-1 pl-4">
            <span className="text-sm">Page</span>
            <input type="number" min={1} max={pages} value={n} onChange={e => setN(Math.max(1, Math.min(pages, +e.target.value || 1)))} className="w-16 rounded-md border px-2 py-1 text-sm" />
            <button onClick={() => onPick("one", n)} className="ml-auto rounded-full bg-muted px-4 py-2 text-sm font-semibold">Add selected page to current page</button>
          </div>
          <button onClick={onCancel} className="rounded-full py-2.5 font-semibold">Cancel</button>
        </div>
      </div>
    </div>
  );
}

function MultiBox({ objs, scale, onLive, onDone }: { objs: Obj[]; scale: number; onLive: (objs: Obj[]) => void; onDone: (before: Obj[], after: Obj[]) => void }) {
  const bs = objs.map(bbox);
  const x = Math.min(...bs.map(b => b.x)), y = Math.min(...bs.map(b => b.y));
  const x2 = Math.max(...bs.map(b => b.x + b.w)), y2 = Math.max(...bs.map(b => b.y + b.h));
  const w = x2 - x, h = y2 - y;
  const startScale = (e: React.PointerEvent) => {
    e.stopPropagation(); e.preventDefault();
    const start = { x: e.clientX, y: e.clientY };
    const orig = objs;
    const d0 = Math.hypot(w, h) || 1;
    let last = orig;
    const move = (ev: PointerEvent) => {
      const dx = (ev.clientX - start.x) / scale, dy = (ev.clientY - start.y) / scale;
      const k = Math.max(0.1, Math.hypot(w + dx, h + dy) / d0);
      const next = orig.map(o => scaleObj(o, x, y, k));
      last = next; onLive(next);
    };
    const up = () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); if (last !== orig) onDone(orig, last); };
    window.addEventListener("pointermove", move); window.addEventListener("pointerup", up);
  };
  return (
    <div className="pointer-events-none absolute border-2 border-dashed border-primary/70" style={{ left: x * scale - 4, top: y * scale - 4, width: w * scale + 8, height: h * scale + 8 }}>
      <div onPointerDown={startScale} title="Resize group" className="pointer-events-auto absolute -bottom-2 -right-2 h-4 w-4 cursor-nwse-resize rounded-sm border-2 border-primary bg-white shadow" style={{ touchAction: "none" }} />
    </div>
  );
}

const HANDLES: [number, number][] = [[-1, -1], [0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0]];

function SelectionBox({ obj, scale, keepAspect, onLive, onDone, onEdit }: { obj: Obj; scale: number; keepAspect: boolean; onLive: (o: Obj) => void; onDone: (before: Obj, after: Obj) => void; onEdit: () => void }) {
  const b = bbox(obj);
  const locked = obj.kind === "image" && obj.locked;
  if (obj.kind === "stroke" || locked) {
    return <div className="pointer-events-none absolute border-2 border-dashed border-primary/70" style={{ left: b.x * scale - 4, top: b.y * scale - 4, width: b.w * scale + 8, height: b.h * scale + 8 }} />;
  }
  const o = obj as BoxObj;
  const isLine = o.kind === "shape" && (o.shape === "line" || o.shape === "arrow");

  const startDrag = (e: React.PointerEvent, kind: "resize" | "rotate" | "end", hx = 0, hy = 0) => {
    e.stopPropagation(); e.preventDefault();
    const start = { x: e.clientX, y: e.clientY }; const orig = { ...o }; const ob = bbox(orig);
    const cx = ob.x + ob.w / 2, cy = ob.y + ob.h / 2;
    const rect = (e.currentTarget.parentElement as HTMLElement).getBoundingClientRect();
    let last: Obj = orig;
    const move = (ev: PointerEvent) => {
      const dx = (ev.clientX - start.x) / scale, dy = (ev.clientY - start.y) / scale;
      let next: BoxObj = orig;
      if (kind === "rotate") {
        const px = (ev.clientX - rect.left) / scale, py = (ev.clientY - rect.top) / scale;
        let a = Math.atan2(py - cy, px - cx) + Math.PI / 2;
        const snap = Math.round(a / (Math.PI / 12)) * (Math.PI / 12); if (Math.abs(a - snap) < 0.05) a = snap;
        next = { ...orig, rot: a };
      } else if (kind === "end") {
        next = hx < 0 ? { ...orig, x: orig.x + dx, y: orig.y + dy, w: orig.w - dx, h: orig.h - dy } : { ...orig, w: orig.w + dx, h: orig.h + dy };
      } else {
        const r = orig.rot ?? 0, c = Math.cos(-r), s = Math.sin(-r);
        const lx = dx * c - dy * s, ly = dx * s + dy * c;
        let w = Math.max(10, ob.w + hx * lx), h = Math.max(10, ob.h + hy * ly);
        if (keepAspect && hx && hy) { const k = Math.max(w / ob.w, h / ob.h); w = ob.w * k; h = ob.h * k; }
        else if (keepAspect && hx && !hy) { h = ob.h * (w / ob.w); }
        else if (keepAspect && hy && !hx) { w = ob.w * (h / ob.h); }
        const sx = (hx * (w - ob.w)) / 2, sy = (hy * (h - ob.h)) / 2;
        const gx = sx * Math.cos(r) - sy * Math.sin(r), gy = sx * Math.sin(r) + sy * Math.cos(r);
        const ncx = cx + gx, ncy = cy + gy;
        next = { ...orig, x: ncx - w / 2, y: ncy - h / 2, w, h };
      }
      last = next; onLive(next);
    };
    const up = () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); if (last !== orig) onDone(orig, last); };
    window.addEventListener("pointermove", move); window.addEventListener("pointerup", up);
  };

  if (isLine) {
    const h = "absolute h-5 w-5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-primary bg-white shadow pointer-events-auto cursor-move";
    return (
      <>
        <div className={h} style={{ left: o.x * scale, top: o.y * scale, touchAction: "none" }} onPointerDown={e => startDrag(e, "end", -1)} />
        <div className={h} style={{ left: (o.x + o.w) * scale, top: (o.y + o.h) * scale, touchAction: "none" }} onPointerDown={e => startDrag(e, "end", 1)} />
      </>
    );
  }
  return (
    <div className="pointer-events-none absolute" style={{ left: b.x * scale, top: b.y * scale, width: b.w * scale, height: b.h * scale, transform: `rotate(${o.rot ?? 0}rad)` }} onDoubleClick={onEdit}>
      <div className="absolute inset-0 border-2 border-primary" />
      {HANDLES.map(([hx, hy]) => (
        <div key={`${hx}${hy}`} onPointerDown={e => startDrag(e, "resize", hx, hy)} className="pointer-events-auto absolute h-4 w-4 -translate-x-1/2 -translate-y-1/2 rounded-sm border-2 border-primary bg-white shadow"
          style={{ left: `${(hx + 1) * 50}%`, top: `${(hy + 1) * 50}%`, touchAction: "none", cursor: hx && hy ? (hx === hy ? "nwse-resize" : "nesw-resize") : hx ? "ew-resize" : "ns-resize" }} />
      ))}
      <div onPointerDown={e => startDrag(e, "rotate")} title="Rotate" className="pointer-events-auto absolute left-1/2 -top-10 grid h-7 w-7 -translate-x-1/2 cursor-grab place-items-center rounded-full border-2 border-primary bg-white shadow" style={{ touchAction: "none" }}>
        <RotateCw className="h-3.5 w-3.5 text-primary" />
      </div>
    </div>
  );
}

function TextEditor({ obj, scale, onChange, onDone }: { obj: TextObj; scale: number; onChange: (o: TextObj) => void; onDone: (o: TextObj) => void }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const latest = useRef(obj); latest.current = obj;
  useEffect(() => { ref.current?.focus(); }, []);
  return (
    <textarea ref={ref} value={obj.text} placeholder="Type…"
      onChange={e => { const lines = e.target.value.split("\n").length; onChange({ ...obj, text: e.target.value, h: Math.max(obj.h, lines * obj.size * 1.25 + 8) }); }}
      onBlur={() => onDone(latest.current)}
      onKeyDown={e => { if (e.key === "Escape") (e.target as HTMLTextAreaElement).blur(); }}
      className="absolute resize-none border-2 border-dashed border-primary bg-white/90 p-0 outline-none"
      style={{ left: obj.x * scale, top: obj.y * scale, width: obj.w * scale, height: obj.h * scale, fontSize: obj.size * scale, lineHeight: 1.25, fontWeight: obj.bold ? 700 : 400, fontStyle: obj.italic ? "italic" : "normal", color: obj.color, fontFamily: "Figtree, system-ui, sans-serif", transform: `rotate(${obj.rot ?? 0}rad)` }} />
  );
}
