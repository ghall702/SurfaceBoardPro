// Casio fx-85GT PLUS (original, 2011–2018) replica engine, built from the
// manufacturer's User's Guide (fx-83GT PLUS / fx-85GT PLUS). Pure and
// serialisable so the whole state can be broadcast and mirrored on another screen.

export type Who = "george" | "pupil";
export type KeyLog = { k: string; f?: string; by: Who };
export type Mode = "COMP" | "STAT" | "TABLE" | "VERIF";
export type Angle = "D" | "R" | "G";

/** A calculation result in one of the forms the real display can show. */
export type Out =
  | { t: "num"; m: string; e?: number }
  | { t: "frac"; neg: boolean; w: number; n: number; d: number; line: boolean }
  | { t: "nat"; neg: boolean; terms: { c: number; r: number }[]; d: number; pi: boolean }
  | { t: "rec"; neg: boolean; int: string; pre: string; per: string }
  | { t: "dms"; s: string }
  | { t: "fact"; f: [number, number][]; rest: number | null }
  | { t: "text"; s: string }
  | { t: "lines"; lines: string[] };

export type Setup = {
  input: "Math" | "Line"; output: "Math" | "Line";
  disp: "Norm" | "Fix" | "Sci"; digits: number;
  mixed: boolean; freq: boolean; rdec: boolean; comma: boolean; contrast: number;
};
export type Row = [number, number | null, number];
export type HistEntry = { tokens: string[]; outs: Out[]; value: number | null };

export type CalcState = {
  v: 2;
  mode: Mode; angle: Angle; setup: Setup;
  shift: boolean; alpha: boolean; sto: boolean; rcl: boolean; ins: boolean; overwrite: boolean; off: boolean;
  menu: string | null;
  tokens: string[]; cursor: number; tail: string | null;
  done: boolean; outs: Out[]; outIdx: number; alt: Out | null; eng: number | null;
  value: number | null; error: string | null;
  ans: number; vars: Record<string, number>;
  hist: HistEntry[]; histPos: number; stmt: number;
  stat: { type: number; rows: Row[]; r: number; c: number; view: "edit" | "calc" };
  table: { stage: "f" | "start" | "end" | "step" | "show"; f: string[]; start: number; end: number; step: number; r: number; c: number };
  keys: KeyLog[];
};

const defaultSetup = (): Setup => ({ input: "Math", output: "Math", disp: "Norm", digits: 1, mixed: false, freq: false, rdec: false, comma: false, contrast: 5 });
const emptyVars = () => ({ A: 0, B: 0, C: 0, D: 0, E: 0, F: 0, X: 0, Y: 0, M: 0 });
const freshInput = { tokens: [] as string[], cursor: 0, tail: null, done: false, outs: [] as Out[], outIdx: 0, alt: null, eng: null, value: null, error: null, stmt: -1, ins: false as boolean };

export const initialState = (): CalcState => ({
  v: 2, mode: "COMP", angle: "D", setup: defaultSetup(),
  shift: false, alpha: false, sto: false, rcl: false, overwrite: false, off: false, menu: null,
  ...freshInput,
  ans: 0, vars: emptyVars(), hist: [], histPos: -1,
  stat: { type: 1, rows: [], r: 0, c: 0, view: "edit" },
  table: { stage: "f", f: [], start: 1, end: 5, step: 1, r: 0, c: 0 },
  keys: [],
});

export function isCalcState(x: unknown): x is CalcState {
  const s = x as CalcState;
  return !!s && typeof s === "object" && s.v === 2 && Array.isArray(s.tokens) && Array.isArray(s.keys) && typeof s.mode === "string" && !!s.setup;
}

/* ---------------- Keys (exact physical layout) ---------------- */

type Act = string | null;
export type KeyDef = { id: string; label: string; shift?: string; alpha?: string; act: Act; shiftAct?: Act; alphaAct?: Act; tone: "mod" | "fn" | "num" | "del" };
const k = (id: string, label: string, act: Act, tone: KeyDef["tone"], shift?: [string, Act], alpha?: [string, Act]): KeyDef =>
  ({ id, label, act, tone, ...(shift ? { shift: shift[0], shiftAct: shift[1] } : {}), ...(alpha ? { alpha: alpha[0], alphaAct: alpha[1] } : {}) });

export const TOP_KEYS: KeyDef[] = [
  k("shift", "SHIFT", "@shift", "mod"),
  k("alpha", "ALPHA", "@alpha", "mod"),
  k("up", "▲", "@up", "mod"), k("down", "▼", "@down", "mod"), k("left", "◀", "@left", "mod"), k("right", "▶", "@right", "mod"),
  k("mode", "MODE", "@mode", "mod", ["SETUP", "@setup"]),
  k("on", "ON", "@on", "mod"),
];
/** Row 2 (beside REPLAY): Abs, x³ | x⁻¹, logₐb. Rows 3–5: six keys each. */
export const FN_KEYS: KeyDef[] = [
  k("abs", "Abs", "@abs", "fn"),
  k("cube", "x³", "³", "fn", undefined, [":", ":"]),
  k("inv", "x⁻¹", "⁻¹", "fn", ["x!", "!"]),
  k("loga", "log▫▫", "@loga", "fn"),
  k("frac", "▭/▭", "@frac", "fn", ["▭▭/▭", "@mixed"]),
  k("sqrt", "√▭", "@sqrt", "fn", ["∛▭", "@cbrt"]),
  k("sq", "x²", "²", "fn", ["▫̇", "@rec"]),
  k("pow", "x▫", "@pow", "fn", ["▫√▫", "@xroot"]),
  k("log", "log", "log(", "fn", ["10▫", "@ten"]),
  k("ln", "ln", "ln(", "fn", ["e▫", "@exp"]),
  k("neg", "(−)", "-", "fn", undefined, ["A", "@var:A"]),
  k("deg", "°'\"", "@dms", "fn", ["FACT", "@fact"], ["B", "@var:B"]),
  k("hyp", "hyp", "@hyp", "fn", undefined, ["C", "@var:C"]),
  k("sin", "sin", "sin(", "fn", ["sin⁻¹", "sin⁻¹("], ["D", "@var:D"]),
  k("cos", "cos", "cos(", "fn", ["cos⁻¹", "cos⁻¹("], ["E", "@var:E"]),
  k("tan", "tan", "tan(", "fn", ["tan⁻¹", "tan⁻¹("], ["F", "@var:F"]),
  k("rcl", "RCL", "@rcl", "fn", ["STO", "@sto"]),
  k("eng", "ENG", "@eng", "fn", ["←", "@engl"]),
  k("lp", "(", "(", "fn", ["%", "%"]),
  k("rp", ")", ")", "fn", [",", ","], ["X", "@var:X"]),
  k("sd", "S⇔D", "@sd", "fn", ["a b/c⇔d/c", "@mixtoggle"], ["Y", "@var:Y"]),
  k("mplus", "M+", "@m+", "fn", ["M−", "@m-"], ["M", "@var:M"]),
];
const n = (d: string, shift?: [string, Act]) => k("n" + d, d, d, "num", shift);
export const NUM_KEYS: KeyDef[] = [
  n("7"), n("8"), n("9", ["CLR", "@clr"]), k("del", "DEL", "@del", "del", ["INS", "@ins"]), k("ac", "AC", "@ac", "del", ["OFF", "@off"]),
  n("4"), n("5"), n("6"), k("mul", "×", "×", "num", ["nPr", "nPr"]), k("div", "÷", "÷", "num", ["nCr", "nCr"]),
  n("1", ["STAT", "@statmenu"]), n("2", ["VERIFY", "@verify"]), n("3"), k("add", "+", "+", "num", ["Pol", "Pol("]), k("sub", "−", "−", "num", ["Rec", "Rec("]),
  n("0", ["Rnd", "Rnd("]), k("dot", ".", ".", "num", ["Ran#", "Ran#"], ["RanInt", "RanInt#("]), k("exp", "×10ˣ", "×₁₀", "num", ["π", "π"], ["e", "e"]),
  k("ans", "Ans", "Ans", "num", ["DRG▶", "@drg"]), k("eq", "=", "@eq", "num"),
];
export const ALL_KEYS = [...TOP_KEYS, ...FN_KEYS, ...NUM_KEYS];
const KEY: Record<string, KeyDef> = Object.fromEntries(ALL_KEYS.map(x => [x.id, x]));
/** Keys that name a variable after STO/RCL (no ALPHA needed). */
const VAR_KEY: Record<string, string> = { neg: "A", deg: "B", hyp: "C", sin: "D", cos: "E", tan: "F", rp: "X", sd: "Y", mplus: "M" };

/* ---------------- Natural Display templates ---------------- */

export const ARITY: Record<string, number> = { "⟦": 2, "⟦m": 3, "⟦√": 1, "⟦∛": 1, "⟦ˣ√": 2, "⟦^": 1, "⟦10": 1, "⟦e": 1, "⟦log": 2, "⟦abs": 1, "⟦rec": 1 };
export type Bounds = { start: number; seps: number[]; end: number };

export function templateBounds(tokens: string[], start: number): Bounds | null {
  const open = tokens[start];
  if (!open || ARITY[open] === undefined) return null;
  let depth = 0; const seps: number[] = [];
  for (let i = start; i < tokens.length; i++) {
    const t = tokens[i]!;
    if (ARITY[t] !== undefined) depth++;
    else if (t === "¦" && depth === 1) seps.push(i);
    else if (t === "⟧" && --depth === 0) return seps.length === ARITY[open]! - 1 ? { start, seps, end: i } : null;
  }
  return null;
}
/** Kept for older callers: the numerator/denominator split of a fraction template. */
export function fractionBounds(tokens: string[], start: number): { start: number; separator: number; end: number } | null {
  const b = tokens[start] === "⟦" ? templateBounds(tokens, start) : null;
  return b ? { start, separator: b.seps[0]!, end: b.end } : null;
}
/** Field ranges [from, to) of a template. */
export function fieldsOf(b: Bounds): [number, number][] {
  const edges = [b.start, ...b.seps, b.end];
  return edges.slice(0, -1).map((e, i) => [e + 1, edges[i + 1]!]);
}
function enclosing(tokens: string[], cursor: number): Bounds[] {
  const out: Bounds[] = [];
  for (let i = 0; i < tokens.length; i++) { const b = templateBounds(tokens, i); if (b && cursor > b.start && cursor <= b.end) out.push(b); }
  return out;
}

/* ---------------- Evaluation ---------------- */

class SyntaxErr extends Error {}
class MathErr extends Error {}
type Fn = (X: number) => number;
export type StatCalc = { vals: Record<string, number>; est: (x: number) => number; inv: (y: number, which: 0 | 1 | 2) => number };
type Ctx = { angle: Angle; ans: number; vars: Record<string, number>; stat: StatCalc | null; setup: Setup; polar?: [number, number] | null };

const STAT_TOKENS = new Set(["n", "x̄", "σx", "sx", "ȳ", "σy", "sy", "Σx", "Σx²", "Σy", "Σy²", "Σxy", "Σx³", "Σx²y", "Σx⁴", "minX", "maxX", "minY", "maxY", "reg:A", "reg:B", "reg:C", "reg:r"]);
const EST_TOKENS = new Set(["x̂", "x̂₁", "x̂₂", "ŷ"]);
const POSTFIX = new Set(["²", "³", "⁻¹", "!", "%", "°", "ʳ", "ᵍ", "⟦^", ...EST_TOKENS]);
const BINARY = new Set(["+", "−", "×", "÷", "nPr", "nCr", "⌟", "^(", "ˣ√(", "×₁₀", ",", ":", "=", "≠", ">", "<", "≥", "≤"]);
const RELATIONS = new Set(["=", "≠", ">", "<", "≥", "≤"]);

function fact(x: number) { if (x < 0 || !Number.isInteger(x) || x > 69) throw new MathErr(); let r = 1; for (let i = 2; i <= x; i++) r *= i; return r; }
const snap = (v: number) => Math.abs(v) < 1e-14 ? 0 : Math.abs(v - Math.round(v)) < 1e-14 ? Math.round(v) : v;

type Lx = { k: "num"; v: string } | { k: "tok"; v: string } | { k: "tpl"; v: string; fields: string[][] };

function lexOf(toks: string[]): Lx[] {
  const lx: Lx[] = [];
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i]!;
    if (ARITY[t] !== undefined) {
      const b = templateBounds(toks, i); if (!b) throw new SyntaxErr();
      lx.push({ k: "tpl", v: t, fields: fieldsOf(b).map(([a, z]) => toks.slice(a, z)) });
      i = b.end; continue;
    }
    if (t === "¦" || t === "⟧") throw new SyntaxErr();
    const last = lx.at(-1);
    if (/^[0-9.]$/.test(t)) { if (last?.k === "num") last.v += t; else lx.push({ k: "num", v: t }); continue; }
    lx.push({ k: "tok", v: t });
  }
  return lx;
}

export function compile(toks: string[], c: Ctx): Fn {
  const lx = lexOf(toks);
  let i = 0;
  const isTok = (v: string, at = i) => { const l = lx[at]; return !!l && l.k !== "num" && l.v === v; };
  const peekV = () => { const l = lx[i]; return l ? (l.k === "num" ? "#" : l.v) : undefined; };
  const sub = (f: string[]) => { if (!f.length) throw new SyntaxErr(); return compile(f, c); };
  const toRad = (x: number) => c.angle === "D" ? x * Math.PI / 180 : c.angle === "G" ? x * Math.PI / 200 : x;
  const fromRad = (x: number) => c.angle === "D" ? x * 180 / Math.PI : c.angle === "G" ? x * 200 / Math.PI : x;
  const trigCheck = (x: number, odd: boolean) => {
    // tan at 90°, 270°… (and cos-style checks) is a Math ERROR on the real model.
    const q = c.angle === "D" ? 90 : c.angle === "G" ? 100 : Math.PI / 2;
    if (odd && c.angle !== "R" && Math.abs(Math.abs(x / q) % 2 - 1) < 1e-12) throw new MathErr();
    const lim = c.angle === "D" ? 9e9 : c.angle === "G" ? 1e10 : 157079632.7;
    if (Math.abs(x) >= lim) throw new MathErr();
  };
  const startsPrimary = (at = i) => {
    const l = lx[at]; if (!l) return false;
    if (l.k === "num") return true;
    if (l.k === "tpl") return l.v !== "⟦^" && l.v !== "⟦rec";
    return !BINARY.has(l.v) && !POSTFIX.has(l.v) && l.v !== ")" && l.v !== "-";
  };
  const args = (): Fn[] => { const out = [expr()]; while (isTok(",")) { i++; out.push(expr()); } if (isTok(")")) i++; return out; };
  const one = (f: (x: number) => number): Fn => { const a = args(); if (a.length !== 1) throw new SyntaxErr(); const g = a[0]!; return X => f(g(X)); };
  const two = (f: (x: number, y: number) => number): Fn => { const a = args(); if (a.length !== 2) throw new SyntaxErr(); const [g, h] = a as [Fn, Fn]; return X => f(g(X), h(X)); };

  function number(): Fn {
    const l = lx[i++] as { k: "num"; v: string };
    if ((l.v.match(/\./g) ?? []).length > 1 || l.v === ".") throw new SyntaxErr();
    const nx = lx[i];
    if (nx?.k === "tpl" && nx.v === "⟦rec") {
      i++;
      const per = (nx.fields[0] ?? []).join("");
      if (!/^[0-9]{1,14}$/.test(per)) throw new SyntaxErr();
      const dec = l.v.includes(".") ? l.v.length - l.v.indexOf(".") - 1 : 0;
      const v = Number(l.v) + Number(per) / (10 ** dec * (10 ** per.length - 1));
      return () => v;
    }
    const v = Number(l.v);
    // Sexagesimal input: 2°20°30°
    if (isTok("°")) {
      i++; let deg = v;
      if (lx[i]?.k === "num" && isTok("°", i + 1)) { deg += Number((lx[i] as { v: string }).v) / 60; i += 2;
        if (lx[i]?.k === "num" && isTok("°", i + 1)) { deg += Number((lx[i] as { v: string }).v) / 3600; i += 2; } }
      const r = c.angle === "D" ? deg : c.angle === "R" ? deg * Math.PI / 180 : deg * 400 / 360;
      return () => r;
    }
    return () => v;
  }

  function primary(): Fn {
    const l = lx[i];
    if (!l) throw new SyntaxErr();
    if (l.k === "num") return number();
    i++;
    if (l.k === "tpl") {
      const [f0, f1, f2] = l.fields;
      switch (l.v) {
        case "⟦": { const a = sub(f0!), b = sub(f1!); return X => { const d = b(X); if (d === 0) throw new MathErr(); return a(X) / d; }; }
        case "⟦m": { const w = sub(f0!), a = sub(f1!), b = sub(f2!); return X => { const d = b(X); if (d === 0) throw new MathErr(); const W = w(X); return W + Math.sign(W || 1) * a(X) / d; }; }
        case "⟦√": { const a = sub(f0!); return X => { const v = a(X); if (v < 0) throw new MathErr(); return Math.sqrt(v); }; }
        case "⟦∛": { const a = sub(f0!); return X => Math.cbrt(a(X)); }
        case "⟦ˣ√": { const r = sub(f0!), a = sub(f1!); return X => root(r(X), a(X)); }
        case "⟦10": { const a = sub(f0!); return X => 10 ** a(X); }
        case "⟦e": { const a = sub(f0!); return X => Math.exp(a(X)); }
        case "⟦log": { const b = sub(f0!), a = sub(f1!); return X => logb(b(X), a(X)); }
        case "⟦abs": { const a = sub(f0!); return X => Math.abs(a(X)); }
      }
      throw new SyntaxErr();
    }
    const t = l.v;
    if (t === "π") return () => Math.PI;
    if (t === "e") return () => Math.E;
    if (t === "Ans") { const v = c.ans; return () => v; }
    if (t === "X") { const v = c.vars["X"] ?? 0; return X => Number.isNaN(X) ? v : X; }
    if (/^[A-FYM]$/.test(t)) { const v = c.vars[t] ?? 0; return () => v; }
    if (t === "Ran#") return () => Math.floor(Math.random() * 1000) / 1000;
    if (STAT_TOKENS.has(t)) { if (!c.stat) throw new SyntaxErr(); const v = c.stat.vals[t]; return () => { if (v === undefined || !Number.isFinite(v)) throw new MathErr(); return v; }; }
    if (t === "(") { const a = expr(); if (isTok(")")) i++; return a; }
    switch (t) {
      case "sin(": return one(x => { trigCheck(x, false); return snap(Math.sin(toRad(x))); });
      case "cos(": return one(x => { trigCheck(x, false); return snap(Math.cos(toRad(x))); });
      case "tan(": return one(x => { trigCheck(x, true); return snap(Math.tan(toRad(x))); });
      case "sin⁻¹(": return one(x => { if (Math.abs(x) > 1) throw new MathErr(); return snap(fromRad(Math.asin(x))); });
      case "cos⁻¹(": return one(x => { if (Math.abs(x) > 1) throw new MathErr(); return snap(fromRad(Math.acos(x))); });
      case "tan⁻¹(": return one(x => snap(fromRad(Math.atan(x))));
      case "sinh(": return one(Math.sinh); case "cosh(": return one(Math.cosh); case "tanh(": return one(Math.tanh);
      case "sinh⁻¹(": return one(Math.asinh);
      case "cosh⁻¹(": return one(x => { if (x < 1) throw new MathErr(); return Math.acosh(x); });
      case "tanh⁻¹(": return one(x => { if (Math.abs(x) >= 1) throw new MathErr(); return Math.atanh(x); });
      case "log(": { const a = args(); if (a.length === 1) { const g = a[0]!; return X => logb(10, g(X)); } if (a.length === 2) { const [b, g] = a as [Fn, Fn]; return X => logb(b(X), g(X)); } throw new SyntaxErr(); }
      case "ln(": return one(x => { if (x <= 0) throw new MathErr(); return Math.log(x); });
      case "10^(": return one(x => 10 ** x);
      case "e^(": return one(Math.exp);
      case "√(": return one(x => { if (x < 0) throw new MathErr(); return Math.sqrt(x); });
      case "∛(": return one(Math.cbrt);
      case "Abs(": return one(Math.abs);
      case "Rnd(": return one(x => rnd(x, c.setup));
      case "RanInt#(": return two((a, b) => { if (!Number.isInteger(a) || !Number.isInteger(b) || a > b) throw new MathErr(); return a + Math.floor(Math.random() * (b - a + 1)); });
      case "Pol(": return two((x, y) => { if (x === 0 && y === 0) throw new MathErr(); const r = Math.hypot(x, y), th = snap(fromRad(Math.atan2(y, x))); c.polar = [r, th]; return r; });
      case "Rec(": return two((r, th) => { const x = snap(r * Math.cos(toRad(th))), y = snap(r * Math.sin(toRad(th))); c.polar = [x, y]; return x; });
    }
    throw new SyntaxErr();
  }
  function postfix(): Fn {
    let a = primary();
    for (;;) {
      const l = lx[i];
      if (!l || l.k === "num") return a;
      const t = l.v, p = a;
      if (t === "²") { i++; a = X => p(X) ** 2; }
      else if (t === "³") { i++; a = X => p(X) ** 3; }
      else if (t === "⁻¹") { i++; a = X => { const v = p(X); if (v === 0) throw new MathErr(); return 1 / v; }; }
      else if (t === "!") { i++; a = X => fact(p(X)); }
      else if (t === "%") { i++; a = X => p(X) / 100; }
      else if (t === "°") { i++; a = X => c.angle === "D" ? p(X) : c.angle === "R" ? p(X) * Math.PI / 180 : p(X) * 400 / 360; }
      else if (t === "ʳ") { i++; a = X => c.angle === "R" ? p(X) : c.angle === "D" ? p(X) * 180 / Math.PI : p(X) * 200 / Math.PI; }
      else if (t === "ᵍ") { i++; a = X => c.angle === "G" ? p(X) : c.angle === "D" ? p(X) * 0.9 : p(X) * Math.PI / 200; }
      else if (t === "^(") { i++; const b = expr(); if (isTok(")")) i++; a = X => pow(p(X), b(X)); }
      else if (l.k === "tpl" && t === "⟦^") { i++; const b = sub(l.fields[0]!); a = X => pow(p(X), b(X)); }
      else if (t === "ˣ√(") { i++; const b = expr(); if (isTok(")")) i++; a = X => root(p(X), b(X)); }
      else if (t === "×₁₀") {
        i++; let sign = 1; if (isTok("-")) { sign = -1; i++; }
        const e = lx[i]; if (e?.k !== "num" || e.v.includes(".")) throw new SyntaxErr(); i++;
        const ex = sign * Number(e.v); a = X => p(X) * 10 ** ex;
      }
      else return a;
    }
  }
  function frac(): Fn {
    const a = postfix();
    if (!isTok("⌟")) return a;
    i++; const b = postfix();
    if (!isTok("⌟")) return X => { const d = b(X); if (d === 0) throw new MathErr(); return a(X) / d; };
    i++; const d = postfix();
    return X => { const D = d(X); if (D === 0) throw new MathErr(); return a(X) + b(X) / D; };
  }
  function neg(): Fn { if (isTok("-") || isTok("−")) { i++; const a = neg(); return X => -a(X); } return frac(); }
  function est(): Fn {
    let a = neg();
    while (EST_TOKENS.has(peekV() ?? "")) {
      const t = lx[i++]!.v, p = a;
      if (!c.stat) throw new SyntaxErr();
      const st = c.stat;
      a = t === "ŷ" ? X => st.est(p(X)) : X => st.inv(p(X), t === "x̂₂" ? 2 : t === "x̂₁" ? 1 : 0);
    }
    return a;
  }
  function implicit(): Fn {
    let a = est();
    while (startsPrimary()) { const p = a, b = est(); a = X => p(X) * b(X); }
    return a;
  }
  function comb(): Fn {
    let a = implicit();
    while (isTok("nPr") || isTok("nCr")) {
      const op = lx[i++]!.v, p = a, b = implicit();
      a = X => {
        const N = p(X), R = b(X);
        if (!Number.isInteger(N) || !Number.isInteger(R) || R < 0 || N < R || N >= 1e10) throw new MathErr();
        let v = 1; for (let j = 0; j < R; j++) v = v * (N - j) / (op === "nCr" ? j + 1 : 1);
        return Math.round(v);
      };
    }
    return a;
  }
  function term(): Fn {
    let a = comb();
    while (isTok("×") || isTok("÷")) {
      const op = lx[i++]!.v, p = a, b = comb();
      a = op === "×" ? X => p(X) * b(X) : X => { const d = b(X); if (d === 0) throw new MathErr(); return p(X) / d; };
    }
    return a;
  }
  function expr(): Fn {
    if (isTok("+")) i++;
    let a = term();
    while (isTok("+") || isTok("−")) { const op = lx[i++]!.v, p = a, b = term(); a = op === "+" ? X => p(X) + b(X) : X => p(X) - b(X); }
    return a;
  }
  if (!lx.length) throw new SyntaxErr();
  const root0 = expr();
  while (isTok(")")) i++;
  if (i < lx.length) throw new SyntaxErr();
  return root0;
}
function pow(x: number, y: number) { const r = x ** y; if (Number.isNaN(r)) { if (x < 0 && Number.isInteger(1 / y) && Math.abs(1 / y) % 2 === 1) return -((-x) ** y); throw new MathErr(); } return r; }
function root(r: number, x: number) { if (r === 0) throw new MathErr(); if (x < 0 && Number.isInteger(r) && Math.abs(r) % 2 === 1) return -((-x) ** (1 / r)); if (x < 0) throw new MathErr(); return x ** (1 / r); }
function logb(b: number, x: number) { if (b <= 0 || b === 1 || x <= 0) throw new MathErr(); return b === 10 ? Math.log10(x) : Math.log(x) / Math.log(b); }
function rnd(x: number, st: Setup) {
  if (st.disp === "Fix") return Number(x.toFixed(st.digits));
  if (st.disp === "Sci") return Number(x.toPrecision(st.digits || 10));
  return Number(x.toPrecision(10));
}

const ctxOf = (s: CalcState): Ctx => ({ angle: s.angle, ans: s.ans, vars: s.vars, setup: s.setup, stat: s.mode === "STAT" ? statCalc(s) : null, polar: null });
const finish = (v: number) => { if (!Number.isFinite(v) || Math.abs(v) >= 1e100) throw new MathErr(); const r = Number(v.toPrecision(15)); return Math.abs(r) < 1e-99 ? 0 : r; };

export function evaluate(tokens: string[], s: CalcState, X = Number.NaN): number {
  return finish(compile(tokens, ctxOf(s))(X));
}

/* ---------------- Number formatting ---------------- */

const digitsOf = (x: number) => String(Math.abs(Math.trunc(x))).length;
function trimZeros(m: string) { return m.includes(".") ? m.replace(/\.?0+$/, "") : m; }

export function numOut(x: number, st: Setup, eng: number | null = null): Out {
  const dot = (o: Out): Out => st.comma && o.t === "num" ? { ...o, m: o.m.replace(".", ",") } : o;
  if (eng !== null) return dot({ t: "num", m: trimZeros((x / 10 ** eng).toPrecision(10)), e: eng });
  const a = Math.abs(x);
  const sci = (sig: number, keep: boolean): Out => {
    if (x === 0) return { t: "num", m: keep ? (0).toFixed(sig - 1) : "0", e: 0 };
    const [m, e] = x.toExponential(sig - 1).split("e") as [string, string];
    return { t: "num", m: keep ? m : trimZeros(m), e: Number(e) };
  };
  if (st.disp === "Sci") return dot(sci(st.digits || 10, true));
  if (st.disp === "Fix") return dot(a >= 1e10 ? sci(10, false) : { t: "num", m: x.toFixed(st.digits) });
  if (x === 0) return { t: "num", m: "0" };
  const lim = st.digits === 2 ? 1e-9 : 1e-2;
  if (a >= 1e10 || a < lim) return dot(sci(10, false));
  const dec = Math.max(0, 9 - Math.floor(Math.log10(a)));
  return dot({ t: "num", m: trimZeros(x.toFixed(Math.min(dec, 20))) });
}
export function outText(o: Out): string {
  switch (o.t) {
    case "num": return o.e === undefined ? o.m : `${o.m}×10^${o.e}`;
    case "frac": return `${o.neg ? "-" : ""}${o.w ? `${o.w}⌟` : ""}${o.n}${o.line ? "⌟" : "⁄"}${o.d}`;
    case "nat": return `${o.neg ? "-" : ""}${o.terms.map((t, i) => `${i && t.c > 0 ? "+" : ""}${t.c}${t.r > 1 ? `√${t.r}` : ""}`).join("")}${o.pi ? "π" : ""}${o.d > 1 ? `/${o.d}` : ""}`;
    case "rec": return `${o.neg ? "-" : ""}${o.int}.${o.pre}(${o.per})`;
    case "dms": case "text": return o.s;
    case "fact": return o.f.map(([p, e]) => e > 1 ? `${p}^${e}` : String(p)).join("×") + (o.rest ? `×(${o.rest})` : "");
    case "lines": return o.lines.join(", ");
  }
}

export function toFraction(x: number): [number, number] | null {
  if (Number.isInteger(x)) return null;
  let h1 = 1, h0 = 0, k1 = 0, k0 = 1, b = x;
  for (let j = 0; j < 40; j++) {
    const a = Math.floor(b);
    [h1, h0] = [a * h1 + h0, h1];
    [k1, k0] = [a * k1 + k0, k1];
    if (k1 > 1e9) return null;
    if (Math.abs(x - h1 / k1) <= 1e-12 * Math.max(1, Math.abs(x))) return digitsOf(h1) + digitsOf(k1) <= 9 ? [h1, k1] : null;
    b = 1 / (b - a);
    if (!Number.isFinite(b)) break;
  }
  return null;
}
function fracOut(x: number, st: Setup, line: boolean, mixed = st.mixed): Out | null {
  const f = toFraction(x); if (!f) return null;
  const neg = f[0] < 0, N = Math.abs(f[0]), D = f[1];
  if (mixed && N > D) { const w = Math.floor(N / D); if (digitsOf(w) + digitsOf(N % D) + digitsOf(D) > 8) return null; return { t: "frac", neg, w, n: N % D, d: D, line }; }
  return { t: "frac", neg, w: 0, n: N, d: D, line };
}
export function recOut(x: number): Out | null {
  const f = toFraction(x); if (!f) return null;
  const neg = f[0] < 0; let N = Math.abs(f[0]); const D = f[1];
  const int = String(Math.floor(N / D)); N %= D;
  const seen = new Map<number, number>(); let digits = "";
  while (N && !seen.has(N) && digits.length < 30) { seen.set(N, digits.length); N *= 10; digits += String(Math.floor(N / D)); N %= D; }
  if (!N) return null; // terminates: not recurring
  const at = seen.get(N); if (at === undefined) return null;
  const per = digits.slice(at);
  if (per.length > 14 || int.length + digits.length > 15) return null;
  return { t: "rec", neg, int, pre: digits.slice(0, at), per };
}
function squareFree(m: number): [number, number] { let k = 1, r = m; for (let p = 2; p * p <= r; p++) while (r % (p * p) === 0) { r /= p * p; k *= p; } return [k, r]; }
const gcd = (a: number, b: number): number => b ? gcd(b, a % b) : Math.abs(a);
function natOut(x: number, withPi: boolean, withRoot: boolean): Out | null {
  const neg = x < 0, a = Math.abs(x);
  if (withPi) {
    const f = toFraction(a / Math.PI) ?? (Number.isInteger(Number((a / Math.PI).toPrecision(12))) ? [Math.round(a / Math.PI), 1] as [number, number] : null);
    if (f && f[0] > 0 && f[0] < 1000 && f[1] < 1000) return { t: "nat", neg, terms: [{ c: f[0], r: 1 }], d: f[1], pi: true };
  }
  if (!withRoot) return null;
  const sq = toFraction(a * a) ?? (Number.isInteger(Number((a * a).toPrecision(12))) ? [Math.round(a * a), 1] as [number, number] : null);
  if (sq) {
    const [P, Q] = sq; const [kk, m] = squareFree(P * Q);
    if (m > 1 && m < 1000) { const g = gcd(kk, Q), cc = kk / g, d = Q / g; if (cc < 100 && d < 1000 && Math.abs(cc * Math.sqrt(m) / d - a) < 1e-10 * Math.max(1, a)) return { t: "nat", neg, terms: [{ c: cc, r: m }], d, pi: false }; }
  }
  for (let m = 2; m < 100; m++) {
    if (squareFree(m)[0] !== 1) continue;
    const rm = Math.sqrt(m);
    for (let d = 1; d <= 60; d++) for (let b = -30; b <= 30; b++) {
      if (!b) continue;
      const A = d * x - b * rm, R = Math.round(A);
      if (R && Math.abs(R) < 1000 && Math.abs(A - R) < 1e-11 * Math.max(1, Math.abs(d * x)) && gcd(gcd(R, b), d) === 1) {
        const lead = R > 0 ? R : b > 0 ? b : R;
        const flip = lead < 0;
        const terms = R > 0 || b < 0 ? [{ c: R, r: 1 }, { c: b, r: m }] : [{ c: b, r: m }, { c: R, r: 1 }];
        return { t: "nat", neg: flip, terms: flip ? terms.map(t => ({ ...t, c: -t.c })) : terms, d, pi: false };
      }
    }
  }
  return null;
}

const IRR = /^(sin|cos|tan|log|ln|π|e$|√|∛|10\^|e\^|ˣ√|\^\(|⟦√|⟦∛|⟦ˣ√|⟦\^|⟦10|⟦e|⟦log|Ran|reg|σ|s[xy]|x̂|ŷ|Pol|Rec)/;
/** All result forms S⇔D cycles through, the first being what = shows. */
export function forms(v: number, toks: string[], s: CalcState, forceDec = false): Out[] {
  const st = s.setup;
  const dec = numOut(v, st);
  if (Number.isInteger(v)) return [dec];
  if (forceDec) return [dec, ...[fracOut(v, st, lineOut(s)), st.rdec ? recOut(v) : null].filter((o): o is Out => !!o)];
  const line = lineOut(s);
  const fr = fracOut(v, st, line), rc = st.rdec ? recOut(v) : null;
  const hasDot = toks.includes(".") && !toks.includes("⟦rec");
  const irr = toks.some(t => IRR.test(t));
  if (line) {
    const fracFirst = toks.includes("⌟") && !hasDot;
    if (fr && fracFirst) return [fr, ...(rc ? [rc] : []), dec];
    return [dec, ...(fr ? [fr] : []), ...(rc ? [rc] : [])];
  }
  if (hasDot) return [dec, ...(fr ? [fr] : []), ...(rc ? [rc] : [])];
  if (fr && (!irr || !toks.some(t => /log|ln|Ran/.test(t)))) return [fr, ...(rc ? [rc] : []), dec];
  const withPi = toks.includes("π") || (s.angle === "R" && toks.some(t => /⁻¹\($/.test(t)));
  const withRoot = toks.some(t => /√|sin|cos|tan/.test(t)) && !toks.some(t => /log|ln|Ran|ˣ√|∛/.test(t));
  const nat = natOut(v, withPi, withRoot);
  return nat ? [nat, dec] : [dec];
}
const lineOut = (s: CalcState) => s.mode === "STAT" || s.setup.input === "Line" || s.setup.output === "Line";
export const lineIn = (s: CalcState) => s.mode === "STAT" || s.setup.input === "Line";

function dmsOut(x: number): Out {
  const neg = x < 0; let t = Math.round(Math.abs(x) * 3600 * 100) / 100;
  const d = Math.floor(t / 3600); t -= d * 3600; const m = Math.floor(t / 60); const sec = Number((t - m * 60).toFixed(2));
  return { t: "dms", s: `${neg ? "-" : ""}${d}°${m}'${sec}"` };
}
function factOut(x: number): Out | null {
  if (!Number.isInteger(x) || x < 1 || x > 9999999999) return null;
  let r = x; const f: [number, number][] = [];
  for (let p = 2; p < 1000 && r > 1; p++) { let e = 0; while (r % p === 0) { r /= p; e++; } if (e) f.push([p, e]); }
  if (x === 1) f.push([1, 1]);
  return { t: "fact", f, rest: r > 1 ? r : null };
}

/* ---------------- Statistics ---------------- */

export const STAT_TYPES = ["1-VAR", "A+BX", "_+CX²", "ln X", "e^X", "A•B^X", "A•X^B", "1/X"];
export const statCols = (s: CalcState): ("x" | "y" | "f")[] => [...(["x"] as const), ...(s.stat.type > 1 ? ["y" as const] : []), ...(s.setup.freq ? ["f" as const] : [])];
const statMaxRows = (s: CalcState) => s.stat.type > 1 ? (s.setup.freq ? 26 : 40) : (s.setup.freq ? 40 : 80);

export function statCalc(s: CalcState): StatCalc {
  const rows = s.stat.rows.map(r => [r[0], r[1] ?? 0, s.setup.freq ? r[2] : 1] as [number, number, number]);
  const type = s.stat.type;
  let n = 0, sx = 0, sx2 = 0, sy = 0, sy2 = 0, sxy = 0, sx3 = 0, sx2y = 0, sx4 = 0;
  for (const [x, y, f] of rows) { if (f < 0) throw new MathErr(); n += f; sx += f * x; sx2 += f * x * x; sy += f * y; sy2 += f * y * y; sxy += f * x * y; sx3 += f * x ** 3; sx2y += f * x * x * y; sx4 += f * x ** 4; }
  const used = rows.filter(r => r[2] > 0);
  const mx = sx / n, my = sy / n;
  const pop = (s2: number, m: number) => Math.sqrt(Math.max(0, s2 / n - m * m));
  const smp = (s2: number, m: number) => n > 1 ? Math.sqrt(Math.max(0, (s2 - n * m * m) / (n - 1))) : NaN;
  const out: Record<string, number> = {
    n, "x̄": mx, "σx": pop(sx2, mx), "sx": smp(sx2, mx), "Σx": sx, "Σx²": sx2,
    minX: Math.min(...used.map(r => r[0])), maxX: Math.max(...used.map(r => r[0])),
  };
  if (!n) for (const key of ["x̄", "σx", "sx", "minX", "maxX"]) out[key] = NaN;
  let est = (_x: number): number => { throw new MathErr(); };
  let inv = (_y: number, _w: 0 | 1 | 2): number => { throw new MathErr(); };
  if (type > 1) {
    Object.assign(out, { "ȳ": my, "σy": pop(sy2, my), "sy": smp(sy2, my), "Σy": sy, "Σy²": sy2, "Σxy": sxy, "Σx³": sx3, "Σx²y": sx2y, "Σx⁴": sx4,
      minY: n ? Math.min(...used.map(r => r[1])) : NaN, maxY: n ? Math.max(...used.map(r => r[1])) : NaN });
    if (type === 3) {
      const Sxx = sx2 - sx * sx / n, Sxy = sxy - sx * sy / n, Sxx2 = sx3 - sx * sx2 / n, Sx2x2 = sx4 - sx2 * sx2 / n, Sx2y = sx2y - sx2 * sy / n;
      const den = Sxx * Sx2x2 - Sxx2 * Sxx2;
      const B = (Sxy * Sx2x2 - Sx2y * Sxx2) / den, C = (Sx2y * Sxx - Sxy * Sxx2) / den, A = my - B * mx - C * sx2 / n;
      Object.assign(out, { "reg:A": A, "reg:B": B, "reg:C": C });
      est = x => A + B * x + C * x * x;
      inv = (y, w) => { const D = B * B - 4 * C * (A - y); if (D < 0 || !C) throw new MathErr(); return (-B + (w === 2 ? -1 : 1) * Math.sqrt(D)) / (2 * C); };
    } else {
      const tx = (x: number) => type === 4 || type === 7 ? Math.log(x) : type === 8 ? 1 / x : x;
      const ty = (y: number) => type === 5 || type === 6 || type === 7 ? Math.log(y) : y;
      let N = 0, X = 0, Y = 0, XX = 0, YY = 0, XY = 0;
      for (const [x, y, f] of rows) { if (!f) continue; const a = tx(x), b = ty(y); if (!Number.isFinite(a) || !Number.isFinite(b)) { N = NaN; break; } N += f; X += f * a; Y += f * b; XX += f * a * a; YY += f * b * b; XY += f * a * b; }
      const Sxx = XX - X * X / N, Syy = YY - Y * Y / N, Sxy = XY - X * Y / N;
      const b = Sxy / Sxx, a = (Y - b * X) / N, r = Sxy / Math.sqrt(Sxx * Syy);
      const A = type === 5 || type === 6 || type === 7 ? Math.exp(a) : a, B = type === 6 ? Math.exp(b) : b;
      Object.assign(out, { "reg:A": A, "reg:B": B, "reg:r": r });
      est = x => type === 2 ? A + B * x : type === 4 ? A + B * Math.log(x) : type === 5 ? A * Math.exp(B * x) : type === 6 ? A * B ** x : type === 7 ? A * x ** B : A + B / x;
      inv = y => type === 2 ? (y - A) / B : type === 4 ? Math.exp((y - A) / B) : type === 5 ? Math.log(y / A) / B : type === 6 ? Math.log(y / A) / Math.log(B) : type === 7 ? (y / A) ** (1 / B) : B / (y - A);
    }
  }
  const guard = (f: (v: number, w: 0 | 1 | 2) => number) => (v: number, w: 0 | 1 | 2 = 0) => { const r = f(v, w); if (!Number.isFinite(r)) throw new MathErr(); return r; };
  return { vals: out, est: guard(x => est(x)), inv: guard(inv) };
}

/** Kept for older views: a summary list of the main statistics. */
export function statResults(s: CalcState): [string, string][] {
  try { const c = statCalc(s).vals; return ["n", "x̄", "σx", "sx"].map(k2 => [k2, Number.isFinite(c[k2] ?? NaN) ? outText(numOut(c[k2]!, s.setup)) : "–"] as [string, string]); } catch { return []; }
}

/* ---------------- TABLE ---------------- */

export function tableRows(s: CalcState): [string, string][] {
  const { start, end, step, f } = s.table;
  const out: [string, string][] = [];
  if (step <= 0 || end < start) return out;
  const ctx = ctxOf(s); let fn: Fn | null = null;
  try { fn = compile(f, ctx); } catch { fn = null; }
  const ls = { ...s.setup };
  for (let x = start, j = 0; x <= end + 1e-9 && j < 30; x = start + ++j * step) {
    const X = Number(x.toPrecision(12));
    let y = "ERROR"; if (fn) { try { y = outText(numOut(finish(fn(X)), ls)); } catch { y = "ERROR"; } }
    out.push([outText(numOut(X, ls)), y]);
  }
  return out;
}
const tableCount = (t: CalcState["table"]) => Math.floor((t.end - t.start) / t.step + 1e-9) + 1;

/* ---------------- Menus ---------------- */

export type MenuView = { title?: string; items: string[]; foot?: string[]; more?: "down" | "up" };
export function menuView(s: CalcState): MenuView | null {
  const m = s.menu; if (!m) return null;
  const paired = s.stat.type > 1, edit = s.stat.view === "edit";
  switch (m) {
    case "mode": return { items: ["1:COMP", "2:STAT", "3:TABLE", "4:VERIF"] };
    case "stattype": return { items: STAT_TYPES.map((t, i) => `${i + 1}:${t}`) };
    case "setup1": return { items: ["1:MthIO", "2:LineIO", "3:Deg", "4:Rad", "5:Gra", "6:Fix", "7:Sci", "8:Norm"], more: "down" };
    case "setup2": return { items: ["1:ab/c", "2:d/c", "3:STAT", "4:Rdec", "5:Disp", "6:◀CONT▶"], more: "up" };
    case "mthio": return { items: ["1:MathO", "2:LineO"] };
    case "fix": return { title: "Fix 0~9?", items: [] };
    case "sci": return { title: "Sci 0~9?", items: [] };
    case "norm": return { title: "Norm 1~2?", items: [] };
    case "freq": return { title: "Frequency?", items: ["1:ON", "2:OFF"] };
    case "rdec": return { title: "Recurring Dec?", items: ["1:ON", "2:OFF"] };
    case "disp": return { title: "Decimal Point?", items: ["1:Dot", "2:Comma"] };
    case "cont": return { title: "CONTRAST", items: [], foot: ["LIGHT        DARK", "[◀]        [▶]"] };
    case "clr": return { title: "Clear?", items: ["1:Setup", "2:Memory", "3:All"] };
    case "clr-setup": return { title: "Reset Setup?", items: [], foot: ["[=] :Yes", "[AC] :Cancel"] };
    case "clr-mem": return { title: "Clear Memory?", items: [], foot: ["[=] :Yes", "[AC] :Cancel"] };
    case "clr-all": return { title: "Reset All?", items: [], foot: ["[=] :Yes", "[AC] :Cancel"] };
    case "hyp": return { items: ["1:sinh", "2:cosh", "3:tanh", "4:sinh⁻¹", "5:cosh⁻¹", "6:tanh⁻¹"] };
    case "drg": return { items: ["1:°", "2:ʳ", "3:ᵍ"] };
    case "verify": return { items: ["1:=", "2:≠", "3:>", "4:<", "5:≥", "6:≤"] };
    case "statmenu": return { items: statMenu(paired, edit).map((t, i) => `${i + 1}:${t}`) };
    case "statedit": return { items: ["1:Ins", "2:Del-A"] };
    case "statsum": return { items: SUMS(paired).map((t, i) => `${i + 1}:${t}`) };
    case "statvar": return { items: VARS(paired).map((t, i) => `${i + 1}:${t}`) };
    case "statminmax": return { items: MINMAX(paired).map((t, i) => `${i + 1}:${t}`) };
    case "statreg": return { items: REG(s.stat.type).map((t, i) => `${i + 1}:${t.replace("reg:", "")}`) };
  }
  if (m.startsWith("msg:")) return { items: [], foot: m.slice(4).split("|") };
  return null;
}
const statMenu = (paired: boolean, edit: boolean) => ["Type", "Data", ...(edit ? ["Edit"] : []), "Sum", "Var", ...(paired ? ["Reg"] : []), "MinMax"];
const SUMS = (p: boolean) => p ? ["Σx²", "Σx", "Σy²", "Σy", "Σxy", "Σx³", "Σx²y", "Σx⁴"] : ["Σx²", "Σx"];
const VARS = (p: boolean) => p ? ["n", "x̄", "σx", "sx", "ȳ", "σy", "sy"] : ["n", "x̄", "σx", "sx"];
const MINMAX = (p: boolean) => p ? ["minX", "maxX", "minY", "maxY"] : ["minX", "maxX"];
const REG = (type: number) => type === 3 ? ["reg:A", "reg:B", "reg:C", "x̂₁", "x̂₂", "ŷ"] : ["reg:A", "reg:B", "reg:r", "x̂", "ŷ"];

function setMode(s: CalcState, mode: Mode, statType = 1): CalcState {
  return {
    ...s, ...freshInput, menu: null, mode, hist: [], histPos: -1, overwrite: false,
    stat: { type: statType, rows: [], r: 0, c: 0, view: "edit" },
    table: { ...s.table, stage: "f", f: [], r: 0, c: 0 },
  };
}
const withSetup = (s: CalcState, p: Partial<Setup>, clear = false): CalcState => {
  const next = { ...s, menu: null, setup: { ...s.setup, ...p } };
  if (!clear) return s.done && s.value !== null ? { ...next, outs: forms(s.value, s.tokens, next), outIdx: 0, alt: null, eng: null } : next;
  return { ...next, ...freshInput, hist: [], histPos: -1, table: { ...s.table, stage: "f", f: [] } };
};

function menuPress(s: CalcState, id: string, act: Act): CalcState {
  const m = s.menu!;
  const d = /^n(\d)$/.exec(id)?.[1]; const n = d === undefined ? -1 : Number(d);
  if (act === "@ac") return { ...s, menu: null };
  const paired = s.stat.type > 1;
  const insertTok = (t: string) => {
    const base = s.mode === "STAT" && s.stat.view === "edit" ? { ...s, ...freshInput, stat: { ...s.stat, view: "calc" as const } } : s;
    return insert({ ...base, menu: null }, t);
  };
  switch (m) {
    case "mode":
      if (n === 1) return setMode(s, "COMP");
      if (n === 2) return { ...s, menu: "stattype" };
      if (n === 3) return setMode(s, "TABLE");
      if (n === 4) return setMode(s, "VERIF");
      return s;
    case "stattype":
      if (n >= 1 && n <= 8) {
        if (s.mode === "STAT" && (n > 1) === (s.stat.type > 1)) return { ...s, menu: null, ...freshInput, stat: { ...s.stat, type: n, view: "edit" } };
        return setMode(s, "STAT", n);
      }
      return s;
    case "setup1":
      if (id === "down" || id === "up") return { ...s, menu: "setup2" };
      if (n === 1) return { ...s, menu: "mthio" };
      if (n === 2) return withSetup(s, { input: "Line", output: "Line" }, s.setup.input !== "Line");
      if (n === 3 || n === 4 || n === 5) return { ...s, menu: null, angle: n === 3 ? "D" : n === 4 ? "R" : "G", alt: s.alt?.t === "fact" ? null : s.alt };
      if (n === 6) return { ...s, menu: "fix" };
      if (n === 7) return { ...s, menu: "sci" };
      if (n === 8) return { ...s, menu: "norm" };
      return s;
    case "setup2":
      if (id === "down" || id === "up") return { ...s, menu: "setup1" };
      if (n === 1 || n === 2) return withSetup(s, { mixed: n === 1 });
      if (n === 3) return { ...s, menu: "freq" };
      if (n === 4) return { ...s, menu: "rdec" };
      if (n === 5) return { ...s, menu: "disp" };
      if (n === 6) return { ...s, menu: "cont" };
      return s;
    case "mthio": if (n === 1 || n === 2) return withSetup(s, { input: "Math", output: n === 1 ? "Math" : "Line" }, s.setup.input !== "Math" || s.setup.output !== (n === 1 ? "Math" : "Line")); return s;
    case "fix": return n >= 0 ? withSetup(s, { disp: "Fix", digits: n }) : s;
    case "sci": return n >= 0 ? withSetup(s, { disp: "Sci", digits: n }) : s;
    case "norm": return n === 1 || n === 2 ? withSetup(s, { disp: "Norm", digits: n }) : s;
    case "freq": if (n === 1 || n === 2) { const next = withSetup(s, { freq: n === 1 }); return next.setup.freq === s.setup.freq ? next : { ...next, stat: { ...next.stat, rows: [], r: 0, c: 0 } }; } return s;
    case "rdec": return n === 1 || n === 2 ? withSetup(s, { rdec: n === 1 }) : s;
    case "disp": return n === 1 || n === 2 ? withSetup(s, { comma: n === 2 }) : s;
    case "cont":
      if (id === "left" || id === "right") return { ...s, setup: { ...s.setup, contrast: Math.max(0, Math.min(10, s.setup.contrast + (id === "left" ? -1 : 1))) } };
      if (act === "@eq") return { ...s, menu: null };
      return s;
    case "clr":
      if (n === 1) return { ...s, menu: "clr-setup" };
      if (n === 2) return { ...s, menu: "clr-mem" };
      if (n === 3) return { ...s, menu: "clr-all" };
      return s;
    case "clr-setup": return act === "@eq" ? { ...setMode({ ...s, setup: defaultSetup(), angle: "D" }, "COMP"), menu: "msg:Reset Setup|Done!|Press [AC] Key" } : s;
    case "clr-mem": return act === "@eq" ? { ...s, ans: 0, vars: emptyVars(), menu: "msg:Clear Memory|Done!|Press [AC] Key" } : s;
    case "clr-all": return act === "@eq" ? { ...initialState(), keys: s.keys, menu: "msg:Reset All|Done!|Press [AC] Key" } : s;
    case "hyp": { const f = ["sinh(", "cosh(", "tanh(", "sinh⁻¹(", "cosh⁻¹(", "tanh⁻¹("][n - 1]; return f ? insert({ ...s, menu: null }, f) : s; }
    case "drg": { const f = ["°", "ʳ", "ᵍ"][n - 1]; return f ? insert({ ...s, menu: null }, f) : s; }
    case "verify": { const f = ["=", "≠", ">", "<", "≥", "≤"][n - 1]; return f ? insert({ ...s, menu: null }, f) : s; }
    case "statmenu": {
      const item = statMenu(paired, s.stat.view === "edit")[n - 1];
      if (item === "Type") return { ...s, menu: "stattype" };
      if (item === "Data") return { ...s, ...freshInput, menu: null, stat: { ...s.stat, view: "edit" } };
      if (item === "Edit") return { ...s, menu: "statedit" };
      if (item === "Sum") return { ...s, menu: "statsum" };
      if (item === "Var") return { ...s, menu: "statvar" };
      if (item === "Reg") return { ...s, menu: "statreg" };
      if (item === "MinMax") return { ...s, menu: "statminmax" };
      return s;
    }
    case "statedit":
      if (n === 1) { if (s.stat.rows.length >= statMaxRows(s)) return { ...s, menu: null }; const rows = [...s.stat.rows]; rows.splice(Math.min(s.stat.r, rows.length), 0, [0, s.stat.type > 1 ? 0 : null, 1]); return { ...s, menu: null, stat: { ...s.stat, rows } }; }
      if (n === 2) return { ...s, menu: null, ...freshInput, stat: { ...s.stat, rows: [], r: 0, c: 0 } };
      return s;
    case "statsum": { const t = SUMS(paired)[n - 1]; return t ? insertTok(t) : s; }
    case "statvar": { const t = VARS(paired)[n - 1]; return t ? insertTok(t) : s; }
    case "statminmax": { const t = MINMAX(paired)[n - 1]; return t ? insertTok(t) : s; }
    case "statreg": { const t = REG(s.stat.type)[n - 1]; return t ? insertTok(t) : s; }
  }
  return s;
}

/* ---------------- Editing ---------------- */

const LOG_MAX = 120;
const OPERATOR_START = (t: string) => (BINARY.has(t) && t !== "," && t !== ":" && !RELATIONS.has(t) && t !== "⌟") || POSTFIX.has(t) || t === "⟦^";

/** Older open tabs may broadcast states without a cursor. */
export function cursorIndex(s: CalcState): number {
  return Number.isInteger(s.cursor) ? Math.max(0, Math.min(s.tokens.length, s.cursor)) : s.tokens.length;
}
/** Start of the operand just before `cursor` (used by ▭/▭ and ▫√▫ to pull it in). */
function operandStart(tokens: string[], cursor: number): number {
  let start = cursor;
  const last = tokens[cursor - 1];
  if (!last) return start;
  if (/^[0-9.]$/.test(last)) { while (start > 0 && /^[0-9.]$/.test(tokens[start - 1] ?? "")) start--; return start; }
  if (last === "⟧") { for (let i = cursor - 2; i >= 0; i--) { const b = templateBounds(tokens, i); if (b && b.end === cursor - 1) { start = i; break; } } if (tokens[start] === "⟦rec" || tokens[start] === "⟦^") return operandStart(tokens, start); return start; }
  if (last === ")") { let depth = 1; start--; while (start > 0 && depth) { start--; const t = tokens[start] ?? ""; if (t === ")") depth++; else if (t.endsWith("(")) depth--; } return start; }
  if (/^(Ans|[A-FXYM]|π|e|²|³|⁻¹|!|%)$/.test(last)) return /^(²|³|⁻¹|!|%)$/.test(last) ? operandStart(tokens, cursor - 1) : cursor - 1;
  return start;
}
/** End of the item just after `cursor` (used by INS to wrap it). */
function operandEnd(tokens: string[], cursor: number): number {
  const t = tokens[cursor]; if (!t) return cursor;
  if (ARITY[t] !== undefined) { const b = templateBounds(tokens, cursor); return b ? b.end + 1 : cursor; }
  if (/^[0-9.]$/.test(t)) { let e = cursor; while (/^[0-9.]$/.test(tokens[e] ?? "")) e++; return e; }
  if (t.endsWith("(")) { let depth = 1, e = cursor + 1; while (e < tokens.length && depth) { const x = tokens[e]!; if (x.endsWith("(")) depth++; else if (x === ")") depth--; e++; } return e; }
  return cursor + 1;
}

function startEdit(s: CalcState): CalcState {
  // Pressing a value key while a result is showing starts a new calculation.
  return { ...s, done: false, outs: [], outIdx: 0, alt: null, eng: null, tail: null, stmt: -1, histPos: -1, error: null };
}
function insertAt(s: CalcState, items: string[], caret: number): CalcState {
  if (s.tokens.length + items.length > 99) return s;
  const c = cursorIndex(s);
  if (s.overwrite && lineIn(s) && items.length === 1 && c < s.tokens.length) {
    const tokens = [...s.tokens]; tokens[c] = items[0]!; return { ...s, tokens, cursor: c + 1 };
  }
  return { ...s, tokens: [...s.tokens.slice(0, c), ...items, ...s.tokens.slice(c)], cursor: c + caret };
}
export function insert(s0: CalcState, t: string): CalcState {
  let s = s0;
  if (s.done) { s = startEdit(s); s = OPERATOR_START(t) ? { ...s, tokens: ["Ans"], cursor: 1 } : { ...s, tokens: [], cursor: 0 }; }
  const prev = s.tokens[cursorIndex(s) - 1];
  if ((t === "²" || t === "³" || t === "⁻¹") && (prev === "²" || prev === "³" || prev === "⁻¹")) return s;
  return insertAt(s, [t], 1);
}
function template(s0: CalcState, open: string, pull: boolean): CalcState {
  let s = s0;
  if (s.done) { s = startEdit(s); s = { ...s, tokens: open === "⟦^" || pull ? ["Ans"] : [], cursor: open === "⟦^" || pull ? 1 : 0 }; }
  const c = cursorIndex(s);
  const empty = Array.from({ length: ARITY[open]! - 1 }, () => "¦");
  if (s.ins && open !== "⟦^") {
    // INS: the item to the right of the cursor becomes the argument (last field).
    const end = operandEnd(s.tokens, c), arg = s.tokens.slice(c, end);
    if (open === "⟦") return { ...s, ins: false, tokens: [...s.tokens.slice(0, c), open, ...arg, "¦", "⟧", ...s.tokens.slice(end)], cursor: c + arg.length + 2 };
    const tokens = [...s.tokens.slice(0, c), open, ...empty, ...arg, "⟧", ...s.tokens.slice(end)];
    return { ...s, ins: false, tokens, cursor: empty.length ? c + 1 : c + 1 + arg.length };
  }
  if (pull) {
    const start = operandStart(s.tokens, c), num = s.tokens.slice(start, c);
    const tokens = [...s.tokens.slice(0, start), open, ...num, ...empty, "⟧", ...s.tokens.slice(c)];
    if (tokens.length > 99) return s;
    return { ...s, tokens, cursor: start + 1 + num.length + (num.length ? 1 : 0) };
  }
  return insertAt(s, [open, ...empty, "⟧"], 1);
}

const LINE_FORM: Record<string, string | null> = { "@frac": "⌟", "@mixed": "⌟", "@sqrt": "√(", "@cbrt": "∛(", "@xroot": "ˣ√(", "@pow": "^(", "@ten": "10^(", "@exp": "e^(", "@abs": "Abs(", "@loga": null, "@rec": null };
const MATH_FORM: Record<string, [string, boolean]> = { "@frac": ["⟦", true], "@mixed": ["⟦m", false], "@sqrt": ["⟦√", false], "@cbrt": ["⟦∛", false], "@xroot": ["⟦ˣ√", true], "@pow": ["⟦^", false], "@ten": ["⟦10", false], "@exp": ["⟦e", false], "@abs": ["⟦abs", false], "@loga": ["⟦log", false], "@rec": ["⟦rec", false] };

function del(s: CalcState): CalcState {
  if (s.done) return { ...startEdit(s), cursor: s.tokens.length };
  const c = cursorIndex(s); if (!c && !(s.overwrite && lineIn(s))) return s;
  if (s.overwrite && lineIn(s)) { if (c >= s.tokens.length) return { ...s, tokens: s.tokens.slice(0, -1), cursor: Math.max(0, c - 1) }; return { ...s, tokens: s.tokens.filter((_, i) => i !== c) }; }
  const prev = s.tokens[c - 1]!;
  if (prev === "¦") return { ...s, cursor: c - 1 };
  if (prev === "⟧") {
    const b = enclosing(s.tokens, c - 1).find(x => x.end === c - 1);
    if (b && fieldsOf(b).every(([a, z]) => a === z)) return { ...s, tokens: [...s.tokens.slice(0, b.start), ...s.tokens.slice(b.end + 1)], cursor: b.start };
    return { ...s, cursor: c - 1 };
  }
  if (ARITY[prev] !== undefined) {
    const b = templateBounds(s.tokens, c - 1);
    if (b) { const drop = new Set([b.start, ...b.seps, b.end]); return { ...s, tokens: s.tokens.filter((_, i) => !drop.has(i)), cursor: c - 1 }; }
  }
  return { ...s, tokens: [...s.tokens.slice(0, c - 1), ...s.tokens.slice(c)], cursor: c - 1 };
}

function move(s: CalcState, dir: "left" | "right"): CalcState {
  if (s.done) { const base = { ...startEdit(s), tokens: s.tokens }; return { ...base, cursor: dir === "left" ? s.tokens.length : 0 }; }
  const c = cursorIndex(s), L = s.tokens.length;
  return { ...s, cursor: dir === "left" ? (c === 0 ? L : c - 1) : (c === L ? 0 : c + 1) };
}
function vertical(s: CalcState, dir: "up" | "down"): CalcState | null {
  const c = cursorIndex(s);
  const b = enclosing(s.tokens, c).filter(x => s.tokens[x.start] === "⟦" || s.tokens[x.start] === "⟦m").at(-1);
  if (!b || s.done) return null;
  const f = fieldsOf(b); const which = s.tokens[b.start] === "⟦m" ? (dir === "up" ? 1 : 2) : (dir === "up" ? 0 : 1);
  return { ...s, cursor: f[which]![1] };
}

/* ---------------- Calculation ---------------- */

function splitTop(toks: string[], seps: Set<string>): { parts: string[][]; ops: string[] } {
  const parts: string[][] = [[]], ops: string[] = []; let depth = 0;
  for (const t of toks) {
    if (ARITY[t] !== undefined || t.endsWith("(")) depth++;
    else if (t === "⟧" || t === ")") depth = Math.max(0, depth - 1);
    if (depth === 0 && seps.has(t)) { ops.push(t); parts.push([]); continue; }
    parts.at(-1)!.push(t);
  }
  return { parts, ops };
}
function errorOf(e: unknown) { return e instanceof MathErr ? "Math ERROR" : e instanceof SyntaxErr ? "Syntax ERROR" : "Math ERROR"; }

function calculate(s: CalcState, toks: string[], record: boolean): CalcState {
  try {
    if (s.mode === "VERIF") {
      const { parts, ops } = splitTop(toks, RELATIONS);
      if (!ops.length || parts.some(p => !p.length)) throw new SyntaxErr();
      const vals = parts.map(p => evaluate(p, s));
      const eq = (a: number, b: number) => Math.abs(a - b) <= 1e-10 * Math.max(1, Math.abs(a), Math.abs(b));
      const ok = ops.every((op, j) => { const a = vals[j]!, b = vals[j + 1]!; return op === "=" ? eq(a, b) : op === "≠" ? !eq(a, b) : op === ">" ? a > b && !eq(a, b) : op === "<" ? a < b && !eq(a, b) : op === "≥" ? a > b || eq(a, b) : b > a || eq(a, b); });
      return { ...s, done: true, error: null, value: ok ? 1 : 0, ans: ok ? 1 : 0, outs: [{ t: "text", s: ok ? "TRUE" : "FALSE" }], outIdx: 0, alt: null, eng: null };
    }
    if (toks[0] === "Pol(" || toks[0] === "Rec(") {
      const ctx = ctxOf(s); const v = finish(compile(toks, ctx)(Number.NaN));
      if (!ctx.polar) throw new SyntaxErr();
      const [a, b] = ctx.polar.map(finish) as [number, number];
      const f = (x: number) => outText(numOut(x, s.setup));
      const lines = toks[0] === "Pol(" ? [`r=${f(a)}`, `θ=${f(b)}`] : [`X=${f(a)}`, `Y=${f(b)}`];
      return { ...s, done: true, error: null, value: v, ans: v, vars: { ...s.vars, X: a, Y: b }, outs: [{ t: "lines", lines }], outIdx: 0, alt: null, eng: null };
    }
    const v = evaluate(toks, s);
    const outs = toks.includes("°") && !toks.some(t => t.endsWith("(")) ? [dmsOut(v), ...forms(v, toks, s)] : forms(v, toks, s);
    const next: CalcState = { ...s, done: true, error: null, value: v, ans: v, outs, outIdx: 0, alt: null, eng: null };
    if (!record || s.mode !== "COMP") return next;
    const hist = [...s.hist, { tokens: s.tokens, outs, value: v }].slice(-30);
    return { ...next, hist, histPos: hist.length - 1 };
  } catch (e) {
    return { ...s, error: errorOf(e), done: false };
  }
}
function equals(s: CalcState): CalcState {
  if (!s.tokens.length) return s;
  const { parts } = s.mode === "COMP" ? splitTop(s.tokens, new Set([":"])) : { parts: [s.tokens] };
  if (parts.length > 1) {
    const at = s.done && s.stmt >= 0 ? s.stmt + 1 : 0;
    if (at >= parts.length) return equals({ ...s, done: false, stmt: -1 });
    const part = parts[at]!; if (!part.length) return { ...s, error: "Syntax ERROR" };
    const r = calculate(s, part, at === parts.length - 1);
    return r.error ? r : { ...r, stmt: at === parts.length - 1 ? -1 : at };
  }
  return calculate({ ...s, stmt: -1 }, s.tokens, true);
}
function currentValue(s: CalcState): number { return s.done && s.value !== null ? s.value : evaluate(s.tokens, s); }

/* ---------------- Key presses ---------------- */

export function press(prev: CalcState, keyId: string, by: Who): CalcState {
  if (!isCalcState(prev)) prev = initialState();
  if (keyId.startsWith("@cursor:")) {
    const cursor = Number(keyId.slice(8));
    if (!Number.isInteger(cursor) || cursor < 0 || cursor > prev.tokens.length || prev.menu || prev.error || prev.off) return prev;
    return { ...prev, ...(prev.done ? startEdit(prev) : {}), tokens: prev.tokens, cursor };
  }
  const key = KEY[keyId];
  if (!key) return prev;
  const usingShift = prev.shift && key.shiftAct !== undefined && key.id !== "shift";
  const usingAlpha = prev.alpha && key.alphaAct !== undefined && key.id !== "alpha";
  const act = usingShift ? key.shiftAct ?? null : usingAlpha ? key.alphaAct ?? null : key.act;
  const fnLabel = usingShift ? key.shift : usingAlpha ? key.alpha : undefined;
  const keys = [...prev.keys, { k: key.label, ...(fnLabel ? { f: fnLabel } : {}), by }].slice(-LOG_MAX);
  let s: CalcState = { ...prev, keys };
  if (s.off) return key.id === "on" ? { ...s, off: false, menu: null, ...freshInput } : prev;
  if (act === "@shift") return { ...s, shift: !s.shift, alpha: false };
  if (act === "@alpha") return { ...s, alpha: !s.alpha, shift: false };
  s = { ...s, shift: false, alpha: false };
  const next = pressKey(s, key.id, act);
  return { ...next, cursor: cursorIndex(next) };
}

function pressKey(s: CalcState, id: string, act: Act): CalcState {
  if (act === "@on") return { ...s, menu: null, sto: false, rcl: false, ...freshInput, stat: { ...s.stat, view: s.mode === "STAT" ? s.stat.view : "edit" }, table: { ...s.table, stage: s.table.stage === "show" ? "f" : s.table.stage } };
  if (act === "@off") return { ...s, off: true, menu: null, sto: false, rcl: false };
  if (s.menu) { const r = menuPress(s, id, act); return s.menu.startsWith("msg:") && r.menu === null ? { ...r, ...freshInput } : r; }
  if (s.error) {
    if (act === "@ac") return { ...s, ...freshInput };
    if (id === "left" || id === "right") return { ...s, error: null, done: false, cursor: s.tokens.length };
    return s;
  }
  if (act === "@mode") return { ...s, menu: "mode", sto: false, rcl: false };
  if (act === "@setup") return { ...s, menu: "setup1", sto: false, rcl: false };
  if (act === "@clr") return { ...s, menu: "clr" };

  // STO / RCL waiting for a variable key
  if (s.sto || s.rcl) {
    const v = VAR_KEY[id];
    const was = s.sto ? "sto" : "rcl";
    s = { ...s, sto: false, rcl: false };
    if (!v) return s;
    if (was === "sto") {
      try {
        const val = currentValue(s);
        const shown = s.done ? s : calculate(s, s.tokens, true);
        return { ...shown, vars: { ...s.vars, [v]: val }, value: val, ans: val, done: true, outs: forms(val, s.tokens, s), outIdx: 0, tail: `→${v}` };
      } catch (e) { return { ...s, error: errorOf(e) }; }
    }
    const val = s.vars[v] ?? 0;
    return { ...s, ...freshInput, tokens: [v], cursor: 1, done: true, value: val, ans: val, outs: forms(val, [v], s), outIdx: 0 };
  }
  if (act === "@sto") return s.mode === "STAT" && s.stat.view === "edit" ? s : { ...s, sto: true };
  if (act === "@rcl") return { ...s, rcl: true };
  if (act === "@hyp") return { ...s, menu: "hyp" };
  if (act === "@drg") return { ...s, menu: "drg" };
  if (act === "@verify") return s.mode === "VERIF" ? { ...s, menu: "verify" } : s;
  if (act === "@statmenu") return s.mode === "STAT" ? { ...s, menu: "statmenu" } : s;

  if (s.mode === "STAT" && s.stat.view === "edit") return statEdit(s, id, act);
  if (s.mode === "TABLE") return tablePress(s, id, act);
  return calcPress(s, id, act);
}

/** Pressing ) while the cursor is inside a template (fraction, root, power…) steps out of the template first, like the real FX-85GT — unless an open bracket inside the template takes the ). */
function closeParen(s: CalcState): CalcState {
  if (s.done) return insert(s, ")");
  let c = cursorIndex(s);
  for (;;) {
    const enc = enclosing(s.tokens, c);
    const inner = enc.length ? enc.reduce((a, b) => (b.start > a.start ? b : a)) : null;
    if (!inner) break;
    let depth = 0;
    for (let i = inner.start + 1; i < c; i++) {
      const t = s.tokens[i]!;
      if (t.endsWith("(")) depth++;
      else if (t === ")" && depth > 0) depth--;
    }
    if (depth > 0) break;
    c = inner.end + 1;
  }
  return insert(c === cursorIndex(s) ? s : { ...s, cursor: c }, ")");
}

/** Editing keys shared by every input line. Returns null for keys it doesn't handle. */
function edit(s: CalcState, id: string, act: Act): CalcState | null {
  if (act === null) return s;
  if (act === ")") return closeParen(s);
  if (act === "@left" || act === "@right") return move(s, act === "@left" ? "left" : "right");
  if (act === "@del") return del(s);
  if (act === "@ins") return lineIn(s) ? { ...s, overwrite: !s.overwrite } : { ...s, ins: !s.ins };
  if (act === "@up" || act === "@down") return vertical(s, act === "@up" ? "up" : "down");
  if (act === "@dms") return insert(s, "°");
  if (act.startsWith("@var:")) return insert(s, act.slice(5));
  if (LINE_FORM[act] !== undefined) {
    if (lineIn(s)) { const t = LINE_FORM[act]; return t ? insert(s, t) : s; }
    const [open, pull] = MATH_FORM[act]!;
    if (open === "⟦rec" && !/^[0-9.]$/.test(s.tokens[cursorIndex(s) - 1] ?? "")) return s;
    return template(s, open, pull);
  }
  if (act === ":" && s.mode !== "COMP") return s;
  if (!act.startsWith("@")) {
    if (s.mode !== "STAT" && (STAT_TOKENS.has(act) || EST_TOKENS.has(act))) return s;
    return { ...insert(s, act), ins: false };
  }
  void id;
  return null;
}

function calcPress(s: CalcState, id: string, act: Act): CalcState {
  if (act === "@up" || act === "@down") {
    const v = vertical(s, act === "@up" ? "up" : "down"); if (v) return v;
    if (s.mode !== "COMP" || !s.hist.length) return s;
    if (!s.done && s.tokens.length) return s;
    const cur = s.histPos < 0 ? s.hist.length : s.histPos;
    const pos = !s.done ? s.hist.length - 1 : Math.max(0, Math.min(s.hist.length - 1, cur + (act === "@up" ? -1 : 1)));
    const h = s.hist[pos]!;
    return { ...s, ...freshInput, tokens: h.tokens, cursor: h.tokens.length, done: true, outs: h.outs, value: h.value, histPos: pos };
  }
  if (act === "@dms" && s.done && s.value !== null) return s.alt?.t === "dms" ? { ...s, alt: null } : { ...s, alt: dmsOut(s.value), eng: null };
  const c = edit(s, id, act); if (c) return c;
  if (act === "@ac") return { ...s, ...freshInput, histPos: -1 };
  if (act === "@eq") return equals(s);
  if (act === "@sd") {
    if (!s.done || s.value === null) return s;
    if (s.alt || s.eng !== null) return { ...s, alt: null, eng: null };
    return s.outs.length > 1 ? { ...s, outIdx: (s.outIdx + 1) % s.outs.length } : s;
  }
  if (act === "@mixtoggle") {
    if (!s.done || s.value === null) return s;
    const cur = s.outs[s.outIdx];
    const flip = cur?.t === "frac" ? fracOut(s.value, s.setup, cur.line, cur.w === 0) : fracOut(s.value, s.setup, lineOut(s));
    if (!flip) return s;
    const outs = [...s.outs]; if (cur?.t === "frac") outs[s.outIdx] = flip; else { outs.unshift(flip); }
    return { ...s, outs, outIdx: cur?.t === "frac" ? s.outIdx : 0, alt: null, eng: null };
  }
  if (act === "@fact") {
    if (!s.done || s.value === null || s.mode !== "COMP") return s;
    if (s.alt?.t === "fact") return { ...s, alt: null };
    const f = factOut(s.value); return f ? { ...s, alt: f, eng: null } : { ...s, error: "Math ERROR" };
  }
  if (act === "@eng" || act === "@engl") {
    if (!s.done || s.value === null || !s.value) return s;
    const base = s.eng ?? Math.floor(Math.log10(Math.abs(s.value)) / 3) * 3 + (act === "@engl" ? 3 : 0);
    const e = s.eng === null ? base : s.eng + (act === "@eng" ? -3 : 3);
    if (Math.abs(e) > 99) return s;
    return { ...s, eng: e, alt: null };
  }
  if (act === "@m+" || act === "@m-") {
    if (s.mode === "STAT") return s;
    try {
      const v = currentValue(s);
      const shown = s.done ? s : calculate(s, s.tokens, true);
      if (shown.error) return shown;
      const M = finish((s.vars["M"] ?? 0) + (act === "@m+" ? v : -v));
      return { ...shown, vars: { ...s.vars, M }, ans: v, value: v, done: true, tail: act === "@m+" ? "M+" : "M−" };
    } catch (e) { return { ...s, error: errorOf(e) }; }
  }
  return s;
}

function statEdit(s: CalcState, id: string, act: Act): CalcState {
  const st = s.stat, cols = statCols(s);
  const rowCount = st.rows.length;
  const clampR = (r: number, count = rowCount) => Math.max(0, Math.min(Math.min(count, statMaxRows(s) - 1), r));
  if (act === "@ac") return s.tokens.length ? { ...s, ...freshInput } : { ...s, ...freshInput, stat: { ...st, view: "calc" } };
  if (act === "@up" || act === "@down") return { ...s, ...freshInput, stat: { ...st, r: clampR(st.r + (act === "@up" ? -1 : 1)) } };
  if ((act === "@left" || act === "@right") && !s.tokens.length) return { ...s, stat: { ...st, c: Math.max(0, Math.min(cols.length - 1, st.c + (act === "@left" ? -1 : 1))) } };
  if (act === "@del" && !s.tokens.length) {
    if (st.r >= rowCount) return s;
    const rows = st.rows.filter((_, i) => i !== st.r);
    return { ...s, stat: { ...st, rows, r: Math.min(st.r, rows.length) } };
  }
  if (act === "@eq") {
    if (!s.tokens.length) return { ...s, stat: { ...st, r: clampR(st.r + 1) } };
    let v: number; try { v = evaluate(s.tokens, { ...s, mode: "COMP" }); } catch (e) { return { ...s, error: errorOf(e) }; }
    const col = cols[st.c] ?? "x";
    const rows = st.rows.map(r => [...r] as Row);
    if (st.r >= rows.length) { if (rows.length >= statMaxRows(s)) return s; rows.push([0, st.type > 1 ? 0 : null, 1]); }
    const row = rows[st.r]!;
    if (col === "x") row[0] = v; else if (col === "y") row[1] = v; else row[2] = v;
    return { ...s, ...freshInput, stat: { ...st, rows, r: clampR(st.r + 1, rows.length) } };
  }
  if (act === ":" || act === "@m+" || act === "@m-" || act === "Pol(" || act === "Rec(") return s;
  if (act && (STAT_TOKENS.has(act) || EST_TOKENS.has(act))) return s;
  return edit({ ...s, done: false }, id, act) ?? s;
}

function tablePress(s: CalcState, id: string, act: Act): CalcState {
  const t = s.table;
  if (t.stage === "show") {
    const count = Math.min(30, tableCount(t));
    if (act === "@ac") return { ...s, ...freshInput, tokens: [...t.f], cursor: t.f.length, table: { ...t, stage: "f" } };
    if (act === "@up" || act === "@down") return { ...s, table: { ...t, r: Math.max(0, Math.min(count - 1, t.r + (act === "@up" ? -1 : 1))) } };
    if (act === "@left" || act === "@right") return { ...s, table: { ...t, c: act === "@left" ? 0 : 1 } };
    return s;
  }
  if (act === "@ac") return { ...s, ...freshInput };
  if (act === "@eq") {
    if (t.stage === "f") { if (!s.tokens.length) return s; return { ...s, ...freshInput, table: { ...t, f: s.tokens, stage: "start" } }; }
    let v: number | null = null;
    if (s.tokens.length) { try { v = evaluate(s.tokens, { ...s, mode: "COMP" }); } catch (e) { return { ...s, error: errorOf(e) }; } }
    const field = t.stage;
    const next = { ...t, [field]: v ?? t[field] } as CalcState["table"];
    if (field !== "step") return { ...s, ...freshInput, table: { ...next, stage: field === "start" ? "end" : "step" } };
    if (next.step <= 0 || next.end < next.start) return { ...s, ...freshInput, error: "Math ERROR", table: { ...next, stage: "start" } };
    if (tableCount(next) > 30) return { ...s, ...freshInput, error: "Insufficient MEM", table: { ...next, stage: "start" } };
    return { ...s, ...freshInput, table: { ...next, stage: "show", r: 0, c: 0 } };
  }
  if (act === "@up" || act === "@down") return vertical(s, act === "@up" ? "up" : "down") ?? s;
  if (act === "Pol(" || act === "Rec(" || act === ":" || act === "@m+" || act === "@m-") return s;
  return edit({ ...s, done: false }, id, act) ?? s;
}
