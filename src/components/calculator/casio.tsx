import "./calculator.css";
import { useEffect, useRef, type ReactNode } from "react";
import {
  ARITY, FN_KEYS, NUM_KEYS, TOP_KEYS, cursorIndex, fieldsOf, menuView, statCols, tableRows, templateBounds, outText, numOut,
  type CalcState, type KeyDef, type KeyLog, type Out,
} from "@/lib/calculator/engine";

const KEYBOARD: Record<string, string> = {
  ArrowLeft: "left", ArrowRight: "right", ArrowUp: "up", ArrowDown: "down", Backspace: "del", Delete: "del", Escape: "ac", Enter: "eq", "=": "eq",
  "+": "add", "-": "sub", "*": "mul", "/": "div", ".": "dot", "(": "lp", ")": "rp", "^": "pow",
};

/** On-screen Casio fx-85GT PLUS, laid out key-for-key like the real one. Pure view: state in, key ids out. */
export function CasioCalc({ state, onPress, className = "" }: { state: CalcState; onPress: (id: string) => void; className?: string }) {
  const at = (id: string) => [...TOP_KEYS, ...FN_KEYS].find(k => k.id === id)!;
  // Mirror every press (ours or the other person's) as the real key dipping down and back up.
  const root = useRef<HTMLDivElement>(null);
  const seen = useRef(state.keys);
  useEffect(() => {
    const prev = seen.current, keys = state.keys; seen.current = keys;
    const n = keys.length, same = (a?: KeyLog, b?: KeyLog) => !!a && !!b && a.k === b.k && a.f === b.f && a.by === b.by;
    // a new press either grows the log or (once it's full) shifts it along by one
    const pressed = n > prev.length || (n > 1 && n === prev.length && keys !== prev && same(keys[n - 2], prev[n - 1]) && !same(keys[0], prev[0]));
    if (!pressed) return;
    const last = keys[n - 1];
    const btn = last && [...(root.current?.querySelectorAll<HTMLButtonElement>("button[aria-label]") ?? [])].find(b => b.getAttribute("aria-label") === last.k);
    if (!btn) return;
    btn.classList.remove("calc-pressed"); void btn.offsetWidth; btn.classList.add("calc-pressed");
    setTimeout(() => btn.classList.remove("calc-pressed"), 220);
  }, [state.keys]);
  return (
    <div ref={root} tabIndex={0} aria-label="Casio fx-85GT PLUS calculator" onKeyDown={e => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const id = /^[0-9]$/.test(e.key) ? `n${e.key}` : KEYBOARD[e.key];
      if (id) { e.preventDefault(); onPress(id); }
    }} className={"calc-body w-full max-w-[350px] select-none rounded-[28px] px-3.5 pb-5 pt-4 outline-none focus-visible:ring-2 focus-visible:ring-ring " + className}>
      <div className="flex items-start justify-between gap-3 px-1">
        <div className="pt-1">
          <p className="calc-logo text-[19px] font-black leading-none tracking-[0.06em]">CASIO</p>
          <p className="calc-model mt-1.5 font-serif text-[13px] italic leading-none">fx-85GT PLUS</p>
          <p className="calc-vpam mt-1 text-[8.5px] font-bold italic tracking-wide">NATURAL-V.P.A.M.</p>
        </div>
        <div className="text-right">
          <div aria-hidden="true" className="calc-solar grid h-7 w-[132px] grid-cols-4 overflow-hidden rounded-[3px]">{[0, 1, 2, 3].map(i => <span key={i} className="calc-solar-cell" />)}</div>
          <p className="calc-model mt-1 text-[7px] font-bold tracking-wide">TWO WAY POWER</p>
        </div>
      </div>
      <Screen s={state} onPress={onPress} />

      <div className="mt-3 grid grid-cols-6 gap-x-1.5 gap-y-1">
        <Cell k={at("shift")} s={state} onPress={onPress} className="col-start-1 row-start-1" />
        <Cell k={at("alpha")} s={state} onPress={onPress} className="col-start-2 row-start-1" />
        <Replay onPress={onPress} className="col-span-2 col-start-3 row-span-2 row-start-1" />
        <Cell k={at("mode")} s={state} onPress={onPress} className="col-start-5 row-start-1" />
        <Cell k={at("on")} s={state} onPress={onPress} className="col-start-6 row-start-1" />
        <Cell k={at("abs")} s={state} onPress={onPress} className="col-start-1 row-start-2" />
        <Cell k={at("cube")} s={state} onPress={onPress} className="col-start-2 row-start-2" />
        <Cell k={at("inv")} s={state} onPress={onPress} className="col-start-5 row-start-2" />
        <Cell k={at("loga")} s={state} onPress={onPress} className="col-start-6 row-start-2" />
      </div>
      <div className="mt-1 grid grid-cols-6 gap-x-1.5 gap-y-1">{FN_KEYS.slice(4).map(k => <Cell key={k.id} k={k} s={state} onPress={onPress} />)}</div>
      <div className="mt-2.5 grid grid-cols-5 gap-x-2 gap-y-1.5">{NUM_KEYS.map(k => <Cell key={k.id} k={k} s={state} onPress={onPress} big />)}</div>
    </div>
  );
}

function Replay({ onPress, className }: { onPress: (id: string) => void; className: string }) {
  const arrow = (id: string, label: string, pos: string, glyph: string) => (
    <button type="button" aria-label={label} title={label} onClick={() => onPress(id)} className={`calc-replay-arrow absolute grid place-items-center text-[9px] ${pos}`}>{glyph}</button>
  );
  return (
    <div className={"relative flex items-center justify-center " + className}>
      <div className="calc-replay relative aspect-square h-[78px] rounded-full">
        <span aria-hidden="true" className="pointer-events-none absolute inset-0 grid place-items-center text-[8px] font-bold tracking-wide opacity-60">REPLAY</span>
        {arrow("up", "Up", "left-1/2 top-0 h-1/3 w-1/2 -translate-x-1/2", "▲")}
        {arrow("down", "Down", "bottom-0 left-1/2 h-1/3 w-1/2 -translate-x-1/2", "▼")}
        {arrow("left", "Left", "left-0 top-1/2 h-1/2 w-1/3 -translate-y-1/2", "◀")}
        {arrow("right", "Right", "right-0 top-1/2 h-1/2 w-1/3 -translate-y-1/2", "▶")}
      </div>
    </div>
  );
}

function face(k: KeyDef): ReactNode {
  switch (k.id) {
    case "frac": return <span className="calc-fraction text-[9px]"><span className="calc-numerator">▭</span><span className="calc-denominator">▭</span></span>;
    case "sqrt": return <span>√▭</span>;
    case "sq": return <span><i>x</i><sup>2</sup></span>;
    case "cube": return <span><i>x</i><sup>3</sup></span>;
    case "inv": return <span><i>x</i><sup>−1</sup></span>;
    case "pow": return <span><i>x</i><sup>▫</sup></span>;
    case "loga": return <span>log<sub>▫</sub>▫</span>;
    case "exp": return <span>×10<sup><i>x</i></sup></span>;
    default: return k.label;
  }
}

function Cell({ k, s, onPress, big, className = "" }: { k: KeyDef; s: CalcState; onPress: (id: string) => void; big?: boolean; className?: string }) {
  const lit = (k.id === "shift" && s.shift) || (k.id === "alpha" && s.alpha);
  return (
    <div className={"flex min-w-0 flex-col items-stretch " + className}>
      <span aria-hidden="true" className="flex h-3 items-end justify-between gap-0.5 px-0.5 text-[7.5px] font-semibold leading-none">
        <span className="calc-shift-label truncate">{k.shift ?? ""}</span><span className="calc-alpha-label truncate">{k.alpha ?? ""}</span>
      </span>
      <button type="button" aria-label={k.label} title={[k.label, k.shift && `SHIFT: ${k.shift}`, k.alpha && `ALPHA: ${k.alpha}`].filter(Boolean).join(" · ")}
        data-tone={k.tone} data-id={k.id} onClick={() => onPress(k.id)}
        className={`calc-key grid w-full place-items-center rounded-[9px] font-semibold transition active:translate-y-px ${lit ? "calc-lit" : ""} ${big ? "h-11 text-[17px]" : k.tone === "mod" ? "h-8 text-[9px]" : "h-8 text-[11px]"}`}>
        {face(k)}
      </button>
    </div>
  );
}

/* ---------------- Screen ---------------- */

function Screen({ s, onPress }: { s: CalcState; onPress: (id: string) => void }) {
  const menu = menuView(s);
  const ind: [string, boolean][] = [
    ["S", s.shift], ["A", s.alpha], ["M", (s.vars["M"] ?? 0) !== 0], ["STO", s.sto], ["RCL", s.rcl], ["STAT", s.mode === "STAT"],
    [s.angle, true], ["FIX", s.setup.disp === "Fix"], ["SCI", s.setup.disp === "Sci"], ["Math", s.setup.input === "Math" && s.mode !== "STAT"],
    ["▲", s.done && s.histPos > 0], ["▼", s.done && s.histPos >= 0 && s.histPos < s.hist.length - 1], ["Disp", s.stmt >= 0],
  ];
  let body: ReactNode;
  if (s.off) body = null;
  else if (menu) body = <div className="text-[13px] leading-tight">
    {menu.title && <p>{menu.title}</p>}
    {s.menu === "cont" && <div className="my-1 flex h-2.5 gap-px">{Array.from({ length: 11 }, (_, i) => <span key={i} className={`flex-1 ${i <= s.setup.contrast ? "calc-ink-bg" : "border calc-ink-border"}`} />)}</div>}
    <div className="grid grid-cols-2 gap-x-2">{menu.items.map(i => <span key={i} className="truncate">{i}</span>)}</div>
    {menu.foot?.map(f => <p key={f} className={s.menu?.startsWith("msg:") ? "text-center" : ""}>{f}</p>)}
    {menu.more && <span className="absolute right-2 top-5 text-[10px]">{menu.more === "down" ? "▼" : "▲"}</span>}
  </div>;
  else if (s.error) body = <div className="pt-1 text-center text-[13px] leading-snug"><p className="text-[15px]">{s.error}</p><p>[AC] :Cancel</p><p>[◀][▶]:Goto</p></div>;
  else if (s.mode === "STAT" && s.stat.view === "edit") body = <StatEditor s={s} onPress={onPress} />;
  else if (s.mode === "TABLE" && s.table.stage === "show") body = <TableView s={s} />;
  else if (s.mode === "TABLE" && s.table.stage !== "f") {
    const t = s.table, field = t.stage as "start" | "end" | "step";
    body = <div className="text-[15px]"><p>{field === "start" ? "Start?" : field === "end" ? "End?" : "Step?"}</p>
      <div className="mt-1 text-right">{s.tokens.length ? <Expression s={s} onPress={onPress} /> : <span>{outText(numOut(t[field], s.setup))}</span>}</div></div>;
  } else body = <>
    <Expression s={s} onPress={onPress} prefix={s.mode === "TABLE" ? "f(X)=" : ""} />
    <div aria-label="Calculator result" className="mt-0.5 flex min-h-9 items-end justify-end overflow-hidden text-right text-[22px] leading-none tabular-nums">
      {s.done ? <Result o={s.alt ?? (s.eng !== null && s.value !== null ? numOut(s.value, s.setup, s.eng) : s.outs[s.outIdx] ?? { t: "text", s: "" })} line={s.mode === "STAT" || s.setup.output === "Line" || s.setup.input === "Line"} /> : null}
    </div>
  </>;
  return (
    <div className="calc-bezel mt-3 rounded-[14px] p-2">
      <div className="calc-screen relative h-[118px] overflow-hidden rounded-[4px] px-2 pb-1 pt-0.5 font-mono" style={{ ["--calc-ink-strength" as string]: `${45 + s.setup.contrast * 5.5}%` }}>
        <div aria-label="Status indicators" className="flex h-3.5 items-center gap-[5px] text-[8.5px] font-bold leading-none">
          {!s.off && ind.map(([label, on], idx) => <span key={idx} className={on ? "" : "opacity-0"}>{label}</span>)}
        </div>
        <div className="calc-lcd mt-0.5">{body}</div>
      </div>
    </div>
  );
}

const LABEL: Record<string, string> = { "×₁₀": "×10", "reg:A": "A", "reg:B": "B", "reg:C": "C", "reg:r": "r", ":": ":", ",": "," };
const isDigit = (t: string | undefined) => !!t && /^[0-9.]$/.test(t);

function Expression({ s, onPress, prefix = "" }: { s: CalcState; onPress: (id: string) => void; prefix?: string }) {
  const cursor = cursorIndex(s);
  const caret = useRef<HTMLSpanElement>(null);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const node = caret.current, el = box.current;
    if (!node || !el) { if (el) el.scrollLeft = 0; return; }
    const x = node.getBoundingClientRect().left - el.getBoundingClientRect().left + el.scrollLeft;
    if (x < el.scrollLeft + 8) el.scrollLeft = Math.max(0, x - 8);
    else if (x > el.scrollLeft + el.clientWidth - 12) el.scrollLeft = x - el.clientWidth + 12;
  }, [cursor, s.tokens, s.done]);
  const tokens = s.tokens;
  const showCaret = !s.done && !s.off;
  const caretAt = (i: number) => showCaret && cursor === i
    ? <span key={`c${i}`} ref={caret} aria-hidden="true" className={s.overwrite ? "calc-caret-over" : "calc-caret"} />
    : null;
  const inExp = (i: number) => { if (!isDigit(tokens[i]) && tokens[i] !== "-") return false; let j = i - 1; while (j >= 0 && (isDigit(tokens[j]) || tokens[j] === "-")) j--; return tokens[j] === "×₁₀"; };
  const go = (i: number) => (e: React.MouseEvent) => { e.stopPropagation(); onPress(`@cursor:${i}`); };

  const range = (start: number, end: number, rec = false): ReactNode[] => {
    const nodes: ReactNode[] = [];
    for (let i = start; i < end; i++) {
      nodes.push(caretAt(i));
      const t = tokens[i]!;
      const b = ARITY[t] !== undefined ? templateBounds(tokens, i) : null;
      if (b && b.end < end) {
        const f = fieldsOf(b);
        const field = (n: number, cls = "") => <span className={cls} onClick={go(f[n]![1])}>{range(f[n]![0], f[n]![1], t === "⟦rec")}</span>;
        const frac = (a: number, z: number) => <span className="calc-fraction"><span className="calc-numerator" onClick={go(f[a]![1])}>{range(f[a]![0], f[a]![1])}</span><span className="calc-denominator" onClick={go(f[z]![1])}>{range(f[z]![0], f[z]![1])}</span></span>;
        const rootOf = (n: number, index?: ReactNode) => <span className="calc-root">{index}<span className="calc-radical">√</span>{field(n, "calc-radicand")}</span>;
        let node: ReactNode;
        switch (t) {
          case "⟦": node = frac(0, 1); break;
          case "⟦m": node = <span className="inline-flex items-center">{field(0)}{frac(1, 2)}</span>; break;
          case "⟦√": node = rootOf(0); break;
          case "⟦∛": node = rootOf(0, <sup className="calc-index">3</sup>); break;
          case "⟦ˣ√": node = rootOf(1, <sup className="calc-index">{field(0)}</sup>); break;
          case "⟦^": node = <sup className="calc-sup">{field(0)}</sup>; break;
          case "⟦10": node = <span>10<sup className="calc-sup">{field(0)}</sup></span>; break;
          case "⟦e": node = <span>e<sup className="calc-sup">{field(0)}</sup></span>; break;
          case "⟦log": node = <span>log<sub className="calc-sub">{field(0)}</sub>({field(1)})</span>; break;
          case "⟦abs": node = <span className="calc-abs">{field(0)}</span>; break;
          case "⟦rec": node = field(0); break;
        }
        nodes.push(<span key={i} className="inline-flex items-center align-middle">{node}</span>);
        i = b.end;
      } else {
        const label = LABEL[t] ?? t;
        const dot = rec && (i === start || i === end - 1);
        const el = <span key={i} onClick={go(i + 1)} className={dot ? "calc-recdot" : ""}>{label}</span>;
        nodes.push(inExp(i) ? <sup key={i} className="calc-sup" onClick={go(i + 1)}>{label}</sup> : el);
      }
    }
    nodes.push(caretAt(end));
    if (start === end) nodes.push(<span key={`p${start}`} className="calc-placeholder" />);
    return nodes;
  };
  return <div ref={box} aria-label="Calculator expression" data-cursor={cursor} className="relative min-h-[34px] overflow-x-auto overflow-y-hidden whitespace-nowrap py-0.5 text-left text-[17px] leading-tight [scrollbar-width:none]">
    {prefix && <span>{prefix}</span>}{range(0, tokens.length)}{s.tail && <span>{s.tail}</span>}
  </div>;
}

/* ---------------- Results ---------------- */

function Stack({ top, bottom }: { top: ReactNode; bottom: ReactNode }) {
  return <span className="calc-fraction"><span className="calc-numerator">{top}</span><span className="calc-denominator">{bottom}</span></span>;
}
function Result({ o, line }: { o: Out; line: boolean }) {
  switch (o.t) {
    case "num": return <span>{o.m}{o.e !== undefined && <>×10<sup className="text-[13px]">{o.e}</sup></>}</span>;
    case "frac":
      if (o.line || line) return <span>{outText({ ...o, line: true })}</span>;
      return <span className="inline-flex items-center gap-0.5">{o.neg && "−"}{o.w ? <span>{o.w}</span> : null}<Stack top={o.n} bottom={o.d} /></span>;
    case "nat": {
      const top = <span className="inline-flex items-center">{o.terms.map((t, i) => {
        const sign = t.c < 0 ? "−" : i ? "+" : "";
        const c = Math.abs(t.c);
        return <span key={i} className="inline-flex items-center">{sign}{c !== 1 || (t.r === 1 && !o.pi) ? c : ""}{t.r > 1 && <span className="calc-root"><span className="calc-radical">√</span><span className="calc-radicand">{t.r}</span></span>}{o.pi && "π"}</span>;
      })}</span>;
      return <span className="inline-flex items-center">{o.neg && "−"}{o.d > 1 ? <Stack top={top} bottom={o.d} /> : top}</span>;
    }
    case "rec": return <span>{o.neg && "−"}{o.int}.{o.pre}{[...o.per].map((d, i, a) => <span key={i} className={i === 0 || i === a.length - 1 ? "calc-recdot" : ""}>{d}</span>)}</span>;
    case "fact": return <span className="text-[18px]">{o.f.map(([p, e], i) => <span key={i}>{i ? "×" : ""}{p}{e > 1 && <sup className="text-[11px]">{e}</sup>}</span>)}{o.rest && <span>×({o.rest})</span>}</span>;
    case "lines": return <span className="flex flex-col items-end text-[15px] leading-tight">{o.lines.map(l => <span key={l}>{l}</span>)}</span>;
    case "dms": case "text": return <span>{o.s}</span>;
  }
}

/* ---------------- STAT editor and TABLE ---------------- */

function StatEditor({ s, onPress }: { s: CalcState; onPress: (id: string) => void }) {
  const cols = statCols(s), st = s.stat;
  const first = Math.max(0, Math.min(st.r - 1, st.rows.length - 2));
  const shown = [first, first + 1, first + 2];
  const cell = (r: number, c: "x" | "y" | "f") => { const row = st.rows[r]; if (!row) return ""; const v = c === "x" ? row[0] : c === "y" ? row[1] : row[2]; return v === null ? "" : outText(numOut(v, s.setup)); };
  const current = cell(st.r, cols[st.c] ?? "x");
  return <div className="text-[12px] leading-tight">
    <table className="w-full table-fixed tabular-nums">
      <thead><tr><th className="w-4" />{cols.map(c => <th key={c} className="text-center font-normal">{c === "f" ? "FREQ" : c.toUpperCase()}</th>)}</tr></thead>
      <tbody>{shown.map(r => <tr key={r}><td className="text-[9px]">{r + 1}</td>{cols.map((c, ci) => <td key={c} className={`truncate px-0.5 text-right ${r === st.r && ci === st.c ? "calc-cell-on" : ""}`}>{cell(r, c) || "\u00a0"}</td>)}</tr>)}</tbody>
    </table>
    <div className="mt-0.5 text-right">{s.tokens.length ? <Expression s={s} onPress={onPress} /> : <span className="text-[15px]">{current || "\u00a0"}</span>}</div>
  </div>;
}
function TableView({ s }: { s: CalcState }) {
  const rows = tableRows(s), t = s.table;
  const first = Math.max(0, Math.min(t.r - 1, rows.length - 3));
  const cur = rows[t.r]?.[t.c] ?? "";
  return <div className="text-[12px] leading-tight">
    <table className="w-full table-fixed tabular-nums">
      <thead><tr><th className="w-4" /><th className="font-normal">X</th><th className="font-normal">F(X)</th></tr></thead>
      <tbody>{rows.slice(first, first + 3).map(([x, y], i) => { const r = first + i; return <tr key={r}><td className="text-[9px]">{r + 1}</td><td className={`truncate px-0.5 text-right ${r === t.r && t.c === 0 ? "calc-cell-on" : ""}`}>{x}</td><td className={`truncate px-0.5 text-right ${r === t.r && t.c === 1 ? "calc-cell-on" : ""}`}>{y}</td></tr>; })}</tbody>
    </table>
    <p className="mt-0.5 text-right text-[15px]">{cur}</p>
  </div>;
}

/** Keystroke guide: every physical key in order, with SHIFT/ALPHA functions named. */
export function KeyLogView({ keys, onClear, className = "" }: { keys: KeyLog[]; onClear?: (() => void) | undefined; className?: string }) {
  const log = useRef<HTMLDivElement>(null);
  useEffect(() => { const el = log.current; if (el) el.scrollTop = el.scrollHeight; }, [keys.length]);
  return (
    <div className={"rounded-xl border border-border bg-card p-3 " + className}>
      <div className="mb-2 flex items-center justify-between"><p className="text-xs font-bold uppercase tracking-wide text-muted-foreground">Keystrokes</p>{onClear && <button onClick={onClear} className="text-xs font-semibold text-primary">Clear</button>}</div>
      <div ref={log} className="flex max-h-40 flex-wrap gap-1 overflow-auto overscroll-contain">
        {keys.length === 0 && <p className="text-xs text-muted-foreground">Press a key to start.</p>}
        {keys.map((k, i) => (
          <span key={i} className={`rounded-md border px-1.5 py-0.5 font-mono text-xs ${k.by === "george" ? "border-primary/40 bg-primary/10 text-primary" : "border-amber-400 bg-amber-100 text-amber-950"} ${k.k === "SHIFT" ? "!bg-amber-200 !text-amber-950" : k.k === "ALPHA" ? "!bg-rose-200 !text-rose-950" : ""}`}>
            {k.k}{k.f ? <span className="opacity-70"> → {k.f}</span> : null}
          </span>
        ))}
      </div>
      <p className="mt-2 text-[10px] text-muted-foreground"><span className="text-primary">■</span> George · <span className="text-amber-500">■</span> Pupil</p>
    </div>
  );
}
