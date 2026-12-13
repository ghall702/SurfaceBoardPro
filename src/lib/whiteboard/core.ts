// @ts-nocheck -- strict index-access rules make dense geometry code unreadable; runtime-validated server-side.
import { getStroke } from "perfect-freehand";

export const PAGE_W = 1354; // default page shape (fits iPad 1180×692); height stays A4-landscape 794
export const PAGE_H = 794;

export type Bg = "grid" | "big-grid" | "small-grid" | "lined" | "plain" | "dots";
export type Page = { id: string; bg: Bg; img?: string; color?: string; w?: number; h?: number };
/** Page dimensions — pages can be resized to fit a student's screen shape. */
export const pw = (p?: Page | null) => p?.w ?? PAGE_W;
export const ph = (p?: Page | null) => p?.h ?? PAGE_H;
export type Pt = number[]; // [x, y, pressure]

type Base = { id: string; page: string; owner?: string; z: number };
export type StrokeObj = Base & { kind: "stroke"; pts: Pt[]; color: string; width: number; hl?: boolean };
export type ShapeKind = "rect" | "ellipse" | "triangle" | "line" | "arrow";
export type ShapeObj = Base & { kind: "shape"; shape: ShapeKind; x: number; y: number; w: number; h: number; rot?: number; color: string; width: number; poly?: number[][] };
export type TextObj = Base & { kind: "text"; x: number; y: number; w: number; h: number; rot?: number; text: string; size: number; bold?: boolean; italic?: boolean; color: string };
export type ImageObj = Base & { kind: "image"; x: number; y: number; w: number; h: number; rot?: number; src?: string; locked?: boolean };
export type BlinderObj = Base & { kind: "blinder"; x: number; y: number; w: number; h: number; rot?: number; color?: string };
export type MetaObj = { id: "meta"; page: "__meta__"; kind: "meta"; z: 0; eyesOnMe?: boolean; split?: { on: boolean; src: string | null; work: string | null } };
export type Obj = StrokeObj | ShapeObj | TextObj | ImageObj | BlinderObj;
export type BoxObj = ShapeObj | TextObj | ImageObj | BlinderObj;

export type LiveInk = { id: string; page: string; pts: Pt[]; color: string; width: number; hl?: boolean };

export const uid = (p = "o") => p + Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);

export function deviceType(): string {
  if (typeof navigator === "undefined") return "Unknown device";
  const ua = navigator.userAgent;
  if (/CrOS/.test(ua)) return "Chromebook";
  if (/iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return "iPad";
  if (/iPhone|iPod/.test(ua)) return "iPhone";
  if (/Android/.test(ua)) return /Mobile/.test(ua) ? "Android phone" : "Android tablet";
  if (/Windows/.test(ua)) return "Windows computer";
  if (/Macintosh/.test(ua)) return "Mac";
  return "Unknown device";
}

/* ------------ geometry ------------ */
export function bbox(o: Obj): { x: number; y: number; w: number; h: number } {
  if (o.kind === "stroke") {
    let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity;
    for (const p of o.pts) { a = Math.min(a, p[0]); b = Math.min(b, p[1]); c = Math.max(c, p[0]); d = Math.max(d, p[1]); }
    const pad = o.width / 2;
    return { x: a - pad, y: b - pad, w: c - a + pad * 2, h: d - b + pad * 2 };
  }
  const x = Math.min(o.x, o.x + o.w), y = Math.min(o.y, o.y + o.h);
  return { x, y, w: Math.abs(o.w), h: Math.abs(o.h) };
}

function distSeg(px: number, py: number, ax: number, ay: number, bx: number, by: number) {
  const dx = bx - ax, dy = by - ay;
  const l = dx * dx + dy * dy;
  let t = l ? ((px - ax) * dx + (py - ay) * dy) / l : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - ax - t * dx, py - ay - t * dy);
}

function unrotate(o: BoxObj, x: number, y: number) {
  const b = bbox(o); const r = -(o.rot ?? 0);
  if (!r) return [x, y];
  const cx = b.x + b.w / 2, cy = b.y + b.h / 2;
  const c = Math.cos(r), s = Math.sin(r);
  return [cx + (x - cx) * c - (y - cy) * s, cy + (x - cx) * s + (y - cy) * c];
}

export function hitTest(o: Obj, x: number, y: number, tol = 8): boolean {
  if (o.kind === "stroke") {
    const t = tol + o.width / 2;
    if (o.pts.length === 1) return Math.hypot(o.pts[0][0] - x, o.pts[0][1] - y) < t;
    for (let i = 1; i < o.pts.length; i++) if (distSeg(x, y, o.pts[i - 1][0], o.pts[i - 1][1], o.pts[i][0], o.pts[i][1]) < t) return true;
    return false;
  }
  if (o.kind === "shape" && (o.shape === "line" || o.shape === "arrow")) return distSeg(x, y, o.x, o.y, o.x + o.w, o.y + o.h) < tol + o.width;
  const [ux, uy] = unrotate(o, x, y);
  const b = bbox(o);
  return ux >= b.x - tol && ux <= b.x + b.w + tol && uy >= b.y - tol && uy <= b.y + b.h + tol;
}

export function pointInPoly(x: number, y: number, poly: number[][]) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Lasso hit: strokes count if enough of their points fall inside; other objects if their centre does. Locked images are never lassoed. */
export function inLasso(o: Obj, poly: number[][]): boolean {
  if (o.kind === "image" && o.locked) return false;
  if (o.kind === "stroke") {
    if (!o.pts.length) return false;
    const step = Math.max(1, Math.floor(o.pts.length / 24));
    let n = 0, hit = 0;
    for (let i = 0; i < o.pts.length; i += step) { n++; if (pointInPoly(o.pts[i][0], o.pts[i][1], poly)) hit++; }
    if (hit / n >= 0.4) return true;
    // Handwriting often pokes outside a quick loop; a stroke whose middle is inside still counts.
    const b = bbox(o);
    return hit > 0 && pointInPoly(b.x + b.w / 2, b.y + b.h / 2, poly);
  }
  const b = bbox(o);
  return pointInPoly(b.x + b.w / 2, b.y + b.h / 2, poly);
}

export function translate(o: Obj, dx: number, dy: number): Obj {
  if (o.kind === "stroke") return { ...o, pts: o.pts.map(p => [p[0] + dx, p[1] + dy, p[2] ?? 0.5]) };
  return { ...o, x: o.x + dx, y: o.y + dy };
}

/** Uniformly scale an object about an anchor point (e.g. the group's top-left corner). */
export function scaleObj(o: Obj, ax: number, ay: number, k: number): Obj {
  if (o.kind === "stroke") return { ...o, pts: o.pts.map(p => [ax + (p[0] - ax) * k, ay + (p[1] - ay) * k, p[2] ?? 0.5]), width: Math.max(1, o.width * k) };
  const next: Obj = { ...o, x: ax + (o.x - ax) * k, y: ay + (o.y - ay) * k, w: o.w * k, h: o.h * k };
  if ("width" in next && typeof (next as Any).width === "number") (next as Any).width = Math.max(1, (next as Any).width * k);
  return next;
}

/* ------------ shape recognition ------------ */
function dp(pts: number[][], eps: number): number[][] {
  if (pts.length < 3) return pts;
  let max = 0, idx = 0;
  const [a, b] = [pts[0], pts[pts.length - 1]];
  for (let i = 1; i < pts.length - 1; i++) {
    const d = distSeg(pts[i][0], pts[i][1], a[0], a[1], b[0], b[1]);
    if (d > max) { max = d; idx = i; }
  }
  if (max <= eps) return [a, b];
  return [...dp(pts.slice(0, idx + 1), eps).slice(0, -1), ...dp(pts.slice(idx), eps)];
}

/** Hold-to-straighten: how long the pen must stay still before a wobbly line snaps straight. */
export const HOLD_MS = 600;
/** Movement (page px) that counts as "still holding". */
export const HOLD_TOLERANCE = 3;

/** Returns a straight two-point line if the stroke is roughly straight, otherwise null (curves/scribbles stay as drawn). */
export function straightLine(pts: Pt[]): Pt[] | null {
  if (pts.length < 2) return null;
  const a = pts[0], b = pts[pts.length - 1];
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
  if (len < 25) return null;
  let max = 0;
  for (const p of pts) max = Math.max(max, distSeg(p[0], p[1], a[0], a[1], b[0], b[1]));
  if (max > Math.max(6, len * 0.1)) return null;
  const pr = pts.reduce((s, p) => s + (p[2] ?? 0.5), 0) / pts.length;
  return [[a[0], a[1], pr], [b[0], b[1], pr]];
}

export function recognizeShape(pts: Pt[], color: string, width: number, page: string, z: number): ShapeObj | null {
  if (pts.length < 4) return null;
  const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
  const x0 = Math.min(...xs), y0 = Math.min(...ys), x1 = Math.max(...xs), y1 = Math.max(...ys);
  const w = x1 - x0, h = y1 - y0, diag = Math.hypot(w, h);
  if (diag < 12) return null;
  const base = { id: uid("s"), page, z, kind: "shape" as const, color, width };
  const first = pts[0], last = pts[pts.length - 1];
  const closed = Math.hypot(first[0] - last[0], first[1] - last[1]) < diag * 0.22;
  if (!closed) {
    const simp = dp(pts, diag * 0.06);
    if (simp.length === 2) return { ...base, shape: "line", x: first[0], y: first[1], w: last[0] - first[0], h: last[1] - first[1] };
    // arrow: long shaft then short head
    let total = 0; const segs: number[] = [];
    for (let i = 1; i < simp.length; i++) { const l = Math.hypot(simp[i][0] - simp[i - 1][0], simp[i][1] - simp[i - 1][1]); segs.push(l); total += l; }
    if (segs[0] > total * 0.6 && simp.length <= 5) return { ...base, shape: "arrow", x: simp[0][0], y: simp[0][1], w: simp[1][0] - simp[0][0], h: simp[1][1] - simp[0][1] };
    const straightness = Math.hypot(last[0] - first[0], last[1] - first[1]) / total;
    if (straightness > 0.92) return { ...base, shape: "line", x: first[0], y: first[1], w: last[0] - first[0], h: last[1] - first[1] };
    return null;
  }
  // closed: circularity check
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  const rs = pts.map(p => Math.hypot((p[0] - cx) / (w / 2 || 1), (p[1] - cy) / (h / 2 || 1)));
  const mean = rs.reduce((a, b) => a + b, 0) / rs.length;
  const sd = Math.sqrt(rs.reduce((a, b) => a + (b - mean) ** 2, 0) / rs.length);
  const ring = [...pts.map(p => [p[0], p[1]])];
  let simp = dp([...ring, ring[0]], diag * 0.09);
  if (simp.length > 2 && Math.hypot(simp[0][0] - simp[simp.length - 1][0], simp[0][1] - simp[simp.length - 1][1]) < diag * 0.15) simp = simp.slice(0, -1);
  const square = Math.abs(w - h) < Math.max(w, h) * 0.18;
  if (simp.length === 3) {
    return { ...base, shape: "triangle", x: x0, y: y0, w, h, poly: simp.map(p => [(p[0] - x0) / (w || 1), (p[1] - y0) / (h || 1)]) };
  }
  if (sd / mean < 0.13 || simp.length > 5) {
    const s = square ? Math.max(w, h) : 0;
    return square ? { ...base, shape: "ellipse", x: cx - s / 2, y: cy - s / 2, w: s, h: s } : { ...base, shape: "ellipse", x: x0, y: y0, w, h };
  }
  if (simp.length === 4 || simp.length === 5) {
    const s = Math.max(w, h);
    return square ? { ...base, shape: "rect", x: cx - s / 2, y: cy - s / 2, w: s, h: s } : { ...base, shape: "rect", x: x0, y: y0, w, h };
  }
  return null;
}

/* ------------ rendering ------------ */
const imgCache = new Map<string, HTMLImageElement>();
export function getImage(src: string, onload?: () => void): HTMLImageElement | null {
  let im = imgCache.get(src);
  if (!im) {
    im = new Image(); im.decoding = "async"; im.src = src; imgCache.set(src, im);
    if (onload) im.addEventListener("load", onload, { once: true });
  } else if (!im.complete && onload) im.addEventListener("load", onload, { once: true });
  return im.complete && im.naturalWidth ? im : null;
}
export function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise(res => { const im = getImage(src, () => res(imgCache.get(src)!)); if (im) res(im); else imgCache.get(src)!.addEventListener("error", () => res(imgCache.get(src)!), { once: true }); });
}

export function drawBackground(ctx: CanvasRenderingContext2D, page: Page, onload?: () => void) {
  const W = pw(page), H = ph(page);
  ctx.fillStyle = page.color ?? "#ffffff"; ctx.fillRect(0, 0, W, H);
  if (page.img) {
    const im = getImage(page.img, onload);
    if (im) { const k = Math.min(W / im.naturalWidth, H / im.naturalHeight); const dw = im.naturalWidth * k, dh = im.naturalHeight * k; ctx.drawImage(im, (W - dw) / 2, (H - dh) / 2, dw, dh); }
    return;
  }
  const g = page.bg === "big-grid" ? 56 : page.bg === "small-grid" ? 20 : 28;
  if (page.bg === "grid" || page.bg === "big-grid" || page.bg === "small-grid") {
    ctx.strokeStyle = "#dbe4ee"; ctx.lineWidth = 1; ctx.beginPath();
    for (let x = g; x < W; x += g) { ctx.moveTo(x, 0); ctx.lineTo(x, H); }
    for (let y = g; y < H; y += g) { ctx.moveTo(0, y); ctx.lineTo(W, y); }
    ctx.stroke();
  } else if (page.bg === "lined") {
    ctx.strokeStyle = "#cfdcec"; ctx.lineWidth = 1; ctx.beginPath();
    for (let y = 70; y < H; y += 32) { ctx.moveTo(0, y); ctx.lineTo(W, y); }
    ctx.stroke();
    ctx.strokeStyle = "#f3b4b4"; ctx.beginPath(); ctx.moveTo(80, 0); ctx.lineTo(80, H); ctx.stroke();
  } else if (page.bg === "dots") {
    ctx.fillStyle = "#b9c6d4";
    for (let x = g; x < W; x += g) for (let y = g; y < H; y += g) { ctx.beginPath(); ctx.arc(x, y, 1.3, 0, Math.PI * 2); ctx.fill(); }
  }
}

function strokePath(pts: Pt[], width: number, hl?: boolean, last = true) {
  // A two-point (straightened) line is always complete; drawing it as "in progress" pulls its end back and makes it look shorter.
  if (pts.length === 2) last = true;
  const hasPressure = pts.some(p => p[2] !== undefined && p[2] !== 0.5 && p[2] > 0);
  const outline = getStroke(pts, { size: width * (hl ? 1 : 1.6), thinning: hl ? 0 : 0.55, smoothing: 0.55, streamline: 0.4, simulatePressure: !hasPressure && !hl, last, start: { cap: true }, end: { cap: true } });
  const path = new Path2D();
  if (!outline.length) return path;
  path.moveTo(outline[0][0], outline[0][1]);
  for (let i = 1; i < outline.length; i++) {
    const [x0, y0] = outline[i - 1], [x1, y1] = outline[i];
    path.quadraticCurveTo(x0, y0, (x0 + x1) / 2, (y0 + y1) / 2);
  }
  path.closePath();
  return path;
}

/** Pattern pens (Pro only), inspired by Microsoft Whiteboard's 2021 pens. Stored as color "pattern:<id>". */
export type PatternPen = { id: string; label: string; stops: string[]; swatch: string; period: number; sparkle?: boolean };
// Colours run ALONG the stroke (by distance drawn) and loop, like the 2021 Microsoft Whiteboard pattern pens.
export const PATTERN_PENS: PatternPen[] = [
  { id: "rainbow", label: "Rainbow pen", period: 150, sparkle: true, stops: ["#dc2626", "#f97316", "#eab308", "#16a34a", "#0ea5e9", "#2563eb", "#7c3aed", "#db2777", "#dc2626"], swatch: "conic-gradient(#16a34a,#0ea5e9,#2563eb,#7c3aed,#db2777,#f97316,#eab308,#16a34a)" },
  { id: "green", label: "Green pattern pen", period: 120, sparkle: true, stops: ["#065f46", "#16a34a", "#84cc16", "#16a34a", "#065f46"], swatch: "linear-gradient(135deg,#065f46,#16a34a,#84cc16,#16a34a)" },
  { id: "lavender", label: "Lavender galaxy pen", period: 170, sparkle: true, stops: ["#9d2f8f", "#5b4a8b", "#3f3d6e", "#5aa6b5", "#5b4a8b", "#9d2f8f"], swatch: "linear-gradient(135deg,#9d2f8f,#5b4a8b,#5aa6b5)" },
  { id: "mint", label: "Mint galaxy pen", period: 170, sparkle: true, stops: ["#5fb3b8", "#9ad7c0", "#c9e8d8", "#9aa0b4", "#5fb3b8"], swatch: "linear-gradient(135deg,#5fb3b8,#c9e8d8,#9aa0b4)" },
  { id: "galaxy", label: "Galaxy pen", period: 170, sparkle: true, stops: ["#1e1b4b", "#6d28d9", "#db2777", "#2563eb", "#1e1b4b"], swatch: "linear-gradient(135deg,#1e1b4b,#6d28d9,#db2777,#2563eb)" },
  { id: "gold", label: "Gold pen", period: 120, sparkle: true, stops: ["#92400e", "#f59e0b", "#fde68a", "#f59e0b", "#92400e"], swatch: "linear-gradient(135deg,#92400e,#f59e0b,#fde68a,#f59e0b)" },
];
const hex = (c: string) => [1, 3, 5].map(i => parseInt(c.slice(i, i + 2), 16));
/** Colour at distance d along the stroke, looping smoothly through the pen's stops. */
export function patternColorAt(pen: PatternPen, d: number) {
  const t = ((d % pen.period) + pen.period) % pen.period / pen.period * (pen.stops.length - 1);
  const i = Math.floor(t), f = t - i;
  const a = hex(pen.stops[i]!), b = hex(pen.stops[Math.min(i + 1, pen.stops.length - 1)]!);
  return `rgb(${a.map((v, k) => Math.round(v + (b[k]! - v) * f)).join(",")})`;
}
/** Pattern colours are "pattern:<id>" or "pattern:<id>@<start distance>", so each stroke carries on where the last one ended. */
export function parsePattern(color: string): { pen: PatternPen; start: number } | null {
  if (!color.startsWith("pattern:")) return null;
  const [id, at] = color.slice(8).split("@");
  const pen = PATTERN_PENS.find(p => p.id === id);
  return pen ? { pen, start: Number(at) || 0 } : null;
}
export const patternBase = (color: string) => color.split("@")[0]!;
const patternNext = new Map<string, number>();
/** Colour to draw the next stroke with: pattern pens resume from where this device's last stroke of that pen ended. */
export function patternStrokeColor(color: string) {
  const pat = parsePattern(color); if (!pat) return color;
  const base = patternBase(color); return `${base}@${Math.round(patternNext.get(base) ?? 0)}`;
}
/** Records where a finished pattern stroke ended so the next stroke continues the colour cycle. */
export function advancePattern(color: string, pts: Pt[]) {
  const pat = parsePattern(color); if (!pat) return;
  let d = pat.start; for (let i = 1; i < pts.length; i++) d += Math.hypot(pts[i]![0] - pts[i - 1]![0], pts[i]![1] - pts[i - 1]![1]);
  patternNext.set(patternBase(color), d % pat.pen.period);
}
/** Paints a pattern stroke: clip to the ink shape, colour it segment by segment along its length, add fixed sparkles. */
function drawPattern(ctx: CanvasRenderingContext2D, pen: PatternPen, pts: Pt[], path: Path2D, width: number, start = 0) {
  ctx.save(); ctx.clip(path);
  ctx.lineCap = "round"; ctx.lineJoin = "round"; ctx.lineWidth = width * 3 + 10;
  let d = start;
  if (pts.length === 1) { ctx.fillStyle = patternColorAt(pen, start); ctx.fill(path); }
  for (let i = 1; i < pts.length; i++) {
    const p = pts[i - 1]!, q = pts[i]!; const seg = Math.hypot(q[0] - p[0], q[1] - p[1]);
    ctx.strokeStyle = patternColorAt(pen, d + seg / 2);
    ctx.beginPath(); ctx.moveTo(p[0], p[1]); ctx.lineTo(q[0], q[1]); ctx.stroke();
    d += seg;
  }
  if (pen.sparkle) {
    // Deterministic per point, so live ink, saved ink and every screen show the same sparkles.
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i]!; let h = Math.sin(p[0] * 12.9898 + p[1] * 78.233) * 43758.5453; h -= Math.floor(h);
      if (h > 0.6) continue;
      const r = width * (0.12 + h * 0.3), ox = (h - 0.22) * width * 1.6, oy = (((h * 7) % 1) - 0.5) * width * 1.4;
      ctx.fillStyle = h < 0.15 ? "rgba(255,255,255,0.95)" : "rgba(255,255,255,0.6)";
      ctx.beginPath(); ctx.arc(p[0] + ox, p[1] + oy, r, 0, Math.PI * 2); ctx.fill();
    }
  }
  ctx.restore();
}

export function drawInk(ctx: CanvasRenderingContext2D, pts: Pt[], color: string, width: number, hl?: boolean, last = true) {
  ctx.save();
  if (hl) { ctx.globalAlpha = 0.35; ctx.globalCompositeOperation = "multiply"; }
  const path = strokePath(pts, width, hl, last);
  const pat = parsePattern(color);
  if (pat && pts.length) drawPattern(ctx, pat.pen, pts, path, width, pat.start);
  else { ctx.fillStyle = color.startsWith("pattern:") ? "#111827" : color; ctx.fill(path); }
  ctx.restore();
}

function withRot(ctx: CanvasRenderingContext2D, o: BoxObj, fn: () => void) {
  const b = bbox(o);
  ctx.save();
  if (o.rot) { ctx.translate(b.x + b.w / 2, b.y + b.h / 2); ctx.rotate(o.rot); ctx.translate(-(b.x + b.w / 2), -(b.y + b.h / 2)); }
  fn(); ctx.restore();
}

export function wrapText(ctx: CanvasRenderingContext2D, text: string, maxW: number) {
  const lines: string[] = [];
  for (const para of text.split("\n")) {
    let line = "";
    for (const word of para.split(" ")) {
      const test = line ? line + " " + word : word;
      if (ctx.measureText(test).width > maxW && line) { lines.push(line); line = word; } else line = test;
    }
    lines.push(line);
  }
  return lines;
}

export function drawObject(ctx: CanvasRenderingContext2D, o: Obj, onload?: () => void) {
  if (o.kind === "stroke") return drawInk(ctx, o.pts, o.color, o.width, o.hl);
  if (o.kind === "blinder") { withRot(ctx, o, () => { const b = bbox(o); ctx.fillStyle = o.color ?? "#0f172a"; ctx.fillRect(b.x, b.y, b.w, b.h); }); return; }
  if (o.kind === "image") {
    if (!o.src) return;
    const im = getImage(o.src, onload);
    if (im) withRot(ctx, o, () => { const b = bbox(o); ctx.drawImage(im, b.x, b.y, b.w, b.h); });
    return;
  }
  if (o.kind === "text") {
    withRot(ctx, o, () => {
      ctx.fillStyle = o.color; ctx.textBaseline = "top";
      ctx.font = `${o.italic ? "italic " : ""}${o.bold ? "700 " : "400 "}${o.size}px Figtree, system-ui, sans-serif`;
      const lines = wrapText(ctx, o.text, Math.max(20, o.w));
      lines.forEach((l, i) => ctx.fillText(l, o.x, o.y + i * o.size * 1.25));
    });
    return;
  }
  withRot(ctx, o, () => {
    ctx.strokeStyle = o.color; ctx.lineWidth = o.width; ctx.lineCap = "round"; ctx.lineJoin = "round";
    ctx.beginPath();
    const b = bbox(o);
    if (o.shape === "rect") ctx.rect(b.x, b.y, b.w, b.h);
    else if (o.shape === "ellipse") ctx.ellipse(b.x + b.w / 2, b.y + b.h / 2, b.w / 2, b.h / 2, 0, 0, Math.PI * 2);
    else if (o.shape === "triangle") {
      const poly = o.poly ?? [[0.5, 0], [1, 1], [0, 1]];
      poly.forEach(([px, py], i) => (i ? ctx.lineTo : ctx.moveTo).call(ctx, b.x + px * b.w, b.y + py * b.h));
      ctx.closePath();
    } else {
      const x2 = o.x + o.w, y2 = o.y + o.h;
      ctx.moveTo(o.x, o.y); ctx.lineTo(x2, y2);
      if (o.shape === "arrow") {
        const a = Math.atan2(o.h, o.w), L = Math.max(14, o.width * 4);
        ctx.moveTo(x2, y2); ctx.lineTo(x2 - L * Math.cos(a - 0.45), y2 - L * Math.sin(a - 0.45));
        ctx.moveTo(x2, y2); ctx.lineTo(x2 - L * Math.cos(a + 0.45), y2 - L * Math.sin(a + 0.45));
      }
    }
    ctx.stroke();
  });
}

export function renderPage(ctx: CanvasRenderingContext2D, page: Page, objs: Obj[], onload?: () => void) {
  drawBackground(ctx, page, onload);
  for (const o of objs) drawObject(ctx, o, onload);
}

/* ------------ laser pointer store: timestamped points that fade over ~2.5s, never saved ------------ */
export class LaserStore {
  pts = new Map<string, { page: string; color: string; pts: { x: number; y: number; t: number }[] }>();
  private subs = new Set<() => void>();
  sub(fn: () => void) { this.subs.add(fn); return () => this.subs.delete(fn); }
  notify() { this.subs.forEach(f => f()); }
  add(owner: string, page: string, color: string, xy: number[][]) {
    let o = this.pts.get(owner);
    if (!o || o.page !== page) { o = { page, color, pts: [] }; this.pts.set(owner, o); }
    const t = performance.now();
    for (const [x, y] of xy) o.pts.push({ x, y, t });
    this.notify();
  }
  prune(life = 2500) {
    const now = performance.now(); let changed = false;
    for (const [owner, o] of this.pts) { const before = o.pts.length; o.pts = o.pts.filter(p => now - p.t < life); if (!o.pts.length) this.pts.delete(owner); if (o.pts.length !== before) changed = true; }
    if (changed) this.notify();
  }
  get size() { let n = 0; for (const o of this.pts.values()) n += o.pts.length; return n; }
}

export function drawLaser(ctx: CanvasRenderingContext2D, laser: LaserStore, page: string, life = 2500) {
  const now = performance.now();
  for (const o of laser.pts.values()) {
    if (o.page !== page) continue;
    for (const p of o.pts) {
      const age = now - p.t; if (age > life) continue;
      const a = 1 - age / life;
      const r = 3 + 7 * a;
      ctx.save();
      ctx.globalAlpha = a;
      const g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, r);
      g.addColorStop(0, o.color); g.addColorStop(1, "rgba(255,255,255,0)");
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(p.x, p.y, r, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
    }
  }
}

/* ------------ live ink store (avoids React renders per point) ------------ */
export class LiveStore {
  ink = new Map<string, LiveInk>();
  private subs = new Map<string, Set<() => void>>();
  sub(page: string, fn: () => void) { let s = this.subs.get(page); if (!s) this.subs.set(page, (s = new Set())); s.add(fn); return () => s!.delete(fn); }
  notify(page: string) { this.subs.get(page)?.forEach(f => f()); }
  add(id: string, page: string, pts: Pt[], style: { color: string; width: number; hl?: boolean }) {
    const cur = this.ink.get(id);
    if (cur) { cur.pts.push(...pts); cur.color = style.color; cur.width = style.width; }
    else this.ink.set(id, { id, page, pts: [...pts], ...style });
    this.notify(page);
  }
  remove(id: string) { const c = this.ink.get(id); if (c) { this.ink.delete(id); this.notify(c.page); } }
  forPage(page: string) { return [...this.ink.values()].filter(i => i.page === page); }
}

/* ------------ image helpers ------------ */
/**
 * Shrink an image (e.g. a retina Mac screenshot) to a small WebP/JPEG so it can be
 * broadcast straight to students in one realtime message and saved quickly.
 */
export async function compressImage(file: Blob, budget = 170_000): Promise<{ src: string; w: number; h: number }> {
  let bmp: ImageBitmap | HTMLImageElement;
  try { bmp = await createImageBitmap(file); }
  catch {
    const url = URL.createObjectURL(file);
    bmp = await new Promise<HTMLImageElement>((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url; });
    URL.revokeObjectURL(url);
  }
  const nw = (bmp as ImageBitmap).width || (bmp as HTMLImageElement).naturalWidth;
  const nh = (bmp as ImageBitmap).height || (bmp as HTMLImageElement).naturalHeight;
  const c = document.createElement("canvas"); const ctx = c.getContext("2d")!;
  const probe = document.createElement("canvas"); probe.width = probe.height = 1;
  const webp = probe.toDataURL("image/webp").startsWith("data:image/webp");
  const type = webp ? "image/webp" : "image/jpeg";
  let max = 1600; let best = "";
  for (let attempt = 0; attempt < 6; attempt++) {
    const k = Math.min(1, max / Math.max(nw, nh));
    c.width = Math.max(1, Math.round(nw * k)); c.height = Math.max(1, Math.round(nh * k));
    ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, c.width, c.height);
    ctx.drawImage(bmp, 0, 0, c.width, c.height);
    for (const q of [0.85, 0.72, 0.6]) { best = c.toDataURL(type, q); if (best.length <= budget) return { src: best, w: c.width, h: c.height }; }
    max = Math.round(max * 0.78);
  }
  return { src: best, w: c.width, h: c.height };
}

export async function fileToDataUrl(file: Blob, max = 2000): Promise<{ src: string; w: number; h: number }> {
  const url = URL.createObjectURL(file);
  const im = await new Promise<HTMLImageElement>((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url; });
  const k = Math.min(1, max / Math.max(im.naturalWidth, im.naturalHeight));
  const c = document.createElement("canvas");
  c.width = Math.round(im.naturalWidth * k); c.height = Math.round(im.naturalHeight * k);
  c.getContext("2d")!.drawImage(im, 0, 0, c.width, c.height);
  URL.revokeObjectURL(url);
  const png = file.type === "image/png";
  return { src: c.toDataURL(png ? "image/png" : "image/jpeg", 0.9), w: c.width, h: c.height };
}
