import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowLeft, Check, Loader2, Pencil, Trash2, Upload, X } from "lucide-react";
import { api } from "@/lib/whiteboard/api";
import { cropQuestion, renderWorksheet } from "@/lib/whiteboard/worksheet";
import type { Piece, Question } from "@/lib/whiteboard/worksheet-split";

type Sheet = { id: string; title: string; method: string; pages: { w: number; h: number; url: string }[]; questions: Question[] };
type Row = { id: string; title: string; questions: number; pages: number; createdAt: string };

/** Copilot worksheet panel: upload a PDF, then insert single questions (all parts, stitched across halves/pages) onto the board. */
export function WorksheetPanel({ onInsert, onClose, initialFile }: { onInsert: (img: Blob) => Promise<void> | void; onClose: () => void; initialFile?: File | null }) {
  const list = useCallback(() => api.worksheets(), []);
  const get = ({ data }: { data: { id: string } }) => api.worksheet(data.id) as Promise<Sheet>;
  const create = ({ data }: { data: { title: string; pages: unknown[] } }) => api.createWorksheet(data.title, data.pages);
  const save = ({ data }: { data: { id: string; questions: unknown[] } }) => api.saveWorksheetQuestions(data.id, data.questions);
  const del = ({ data }: { data: { id: string } }) => api.deleteWorksheet(data.id);
  const [rows, setRows] = useState<Row[] | null>(null);
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [editing, setEditing] = useState<number | null>(null);

  const refresh = useCallback(async () => { const r = await list().catch(() => null); setRows(r?.worksheets ?? []); }, [list]);
  useEffect(() => { void refresh(); }, [refresh]);

  const open = async (id: string) => { setBusy("Opening…"); try { const w = await get({ data: { id } }); if (w) setSheet(w); } finally { setBusy(null); } };

  const upload = async (file: File) => {
    setMsg(null);
    try {
      setBusy("Reading the PDF…");
      const pages = await renderWorksheet(file, (n, t) => setBusy(`Reading page ${n} of ${t}…`));
      setBusy("Copilot is finding the questions…");
      const r = await create({ data: { title: file.name.replace(/\.pdf$/i, "").replace(/[-_]+/g, " ").slice(0, 160), pages } });
      if (r.note) setMsg(r.note);
      await refresh(); await open(r.id);
    } catch (e) { console.error(e); setMsg("Sorry, that worksheet couldn't be read."); }
    finally { setBusy(null); }
  };

  const insert = async (pieces: Piece[]) => {
    if (!sheet) return;
    setBusy("Adding to the board…");
    try { await onInsert(await cropQuestion(sheet.pages.map(p => p.url), pieces)); }
    catch (e) { console.error(e); setMsg("Couldn't cut that out — try reopening the worksheet."); }
    finally { setBusy(null); }
  };

  const fed = useRef<File | null>(null);
  useEffect(() => { if (initialFile && fed.current !== initialFile) { fed.current = initialFile; void upload(initialFile); } }); // eslint-disable-line react-hooks/exhaustive-deps

  const saveEdit = async (qs: Question[]) => { if (!sheet) return; setSheet({ ...sheet, questions: qs }); setEditing(null); await save({ data: { id: sheet.id, questions: qs } }); };

  return (
    <div className="fixed inset-y-0 right-0 z-[70] flex w-[min(30rem,100vw)] flex-col border-l bg-white shadow-2xl" onPointerDown={e => e.stopPropagation()}>
      <div className="flex items-center gap-2 border-b px-4 py-3" style={{ background: "linear-gradient(90deg,#e0f2fe,#ede9fe,#fce7f3)" }}>
        {sheet && <button aria-label="Back to worksheets" onClick={() => { setSheet(null); setEditing(null); }} className="grid h-9 w-9 place-items-center rounded-full hover:bg-white/70"><ArrowLeft className="h-4 w-4" /></button>}
        <h2 className="min-w-0 flex-1 truncate font-display text-base font-semibold">{sheet ? sheet.title : "Copilot worksheets"}</h2>
        <button aria-label="Close worksheets" onClick={onClose} className="grid h-9 w-9 place-items-center rounded-full hover:bg-white/70"><X className="h-4 w-4" /></button>
      </div>
      {busy && <div className="flex items-center gap-2 bg-sky-50 px-4 py-2 text-sm text-sky-900"><Loader2 className="h-4 w-4 animate-spin" />{busy}</div>}
      {msg && <p role="status" className="bg-amber-50 px-4 py-2 text-sm text-amber-900">{msg}</p>}
      <div className="min-h-0 flex-1 overflow-y-auto p-4">
        {!sheet ? (
          <>
            <label className="flex cursor-pointer items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-primary/40 px-4 py-6 text-sm font-semibold text-primary hover:bg-primary/5">
              <Upload className="h-5 w-5" /> Upload a PDF worksheet
              <input type="file" accept="application/pdf" className="hidden" onChange={e => { const f = e.target.files?.[0]; if (f) void upload(f); e.target.value = ""; }} />
            </label>
            <ul className="mt-4 space-y-2">
              {rows === null && <li className="text-sm text-muted-foreground">Loading…</li>}
              {rows?.length === 0 && <li className="text-sm text-muted-foreground">No worksheets yet.</li>}
              {rows?.map(r => (
                <li key={r.id} className="flex items-center gap-2 rounded-xl border px-3 py-2">
                  <button onClick={() => void open(r.id)} className="min-w-0 flex-1 text-left">
                    <span className="block truncate text-sm font-semibold">{r.title}</span>
                    <span className="text-xs text-muted-foreground">{r.questions} questions · {r.pages} pages · Uploaded {fmtWhen(r.createdAt)}</span>
                  </button>
                  <button aria-label={`Delete ${r.title}`} onClick={async () => { if (!confirm(`Delete "${r.title}"?`)) return; await del({ data: { id: r.id } }); void refresh(); }} className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-muted-foreground hover:bg-muted"><Trash2 className="h-4 w-4" /></button>
                </li>
              ))}
            </ul>
          </>
        ) : editing !== null ? (
          <PieceEditor sheet={sheet} q={sheet.questions[editing]!} onCancel={() => setEditing(null)} onSave={q => void saveEdit(sheet.questions.map((x, i) => i === editing ? q : x))} />
        ) : (
          <div className="space-y-3">
            {sheet.questions.map((q, i) => (
              <div key={i} className="rounded-2xl border p-3">
                <QuestionThumb sheet={sheet} pieces={q.pieces} />
                <div className="mt-2 flex items-center gap-2">
                  <button onClick={() => void insert(q.pieces)} className="flex-1 rounded-full px-4 py-2 text-sm font-semibold text-white shadow" style={{ background: "linear-gradient(90deg,#0ea5e9,#8b5cf6,#ec4899)" }}>
                    Insert question {q.number}{q.parts.length ? ` (${q.parts.join(", ")})` : ""}
                  </button>
                  <button aria-label={`Adjust question ${q.number}`} title="Adjust the box" onClick={() => setEditing(i)} className="grid h-9 w-9 place-items-center rounded-full border hover:bg-muted"><Pencil className="h-4 w-4" /></button>
                </div>
              </div>
            ))}
            <div className="flex flex-wrap gap-2 pt-2">
              {sheet.pages.map((_, pi) => (
                <button key={pi} onClick={() => void insert([{ page: pi, x: 0, y: 0, w: 1, h: 1 }])} className="rounded-full border px-3 py-1.5 text-xs font-semibold hover:bg-muted">Insert whole page {pi + 1}</button>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

const fmtWhen = (iso: string) => new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });

function QuestionThumb({ sheet, pieces }: { sheet: Sheet; pieces: Piece[] }) {
  return (
    <div className="space-y-1 overflow-hidden rounded-lg bg-white">
      {pieces.map((pc, i) => {
        const pg = sheet.pages[pc.page]!; const aspect = (pc.h * pg.h) / (pc.w * pg.w);
        // Box keeps the crop's true shape; the page image is scaled so exactly the cropped area fills it (same maths as cropQuestion).
        return (
          <div key={i} className="relative w-full overflow-hidden" style={{ aspectRatio: `1 / ${aspect}` }}>
            <img src={pg.url} alt="" crossOrigin="anonymous" draggable={false} className="absolute max-w-none" style={{ width: `${100 / pc.w}%`, height: `${100 / pc.h}%`, left: `${(-pc.x / pc.w) * 100}%`, top: `${(-pc.y / pc.h) * 100}%` }} />
          </div>
        );
      })}
    </div>
  );
}

/** Drag a piece's box to move it, or its corner handles to resize. */
function PieceEditor({ sheet, q, onSave, onCancel }: { sheet: Sheet; q: Question; onSave: (q: Question) => void; onCancel: () => void }) {
  const [pieces, setPieces] = useState<Piece[]>(q.pieces);
  const [idx, setIdx] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const pc = pieces[idx]!; const pg = sheet.pages[pc.page]!;
  const drag = (mode: "move" | "tl" | "br") => (e: React.PointerEvent) => {
    e.preventDefault(); e.stopPropagation();
    const r = box.current!.getBoundingClientRect(); const start = { x: e.clientX, y: e.clientY }; const orig = { ...pc };
    const mv = (ev: PointerEvent) => {
      const dx = (ev.clientX - start.x) / r.width, dy = (ev.clientY - start.y) / r.height;
      const c = (n: number) => Math.min(1, Math.max(0, n));
      let n: Piece;
      if (mode === "move") n = { ...orig, x: c(Math.min(orig.x + dx, 1 - orig.w)), y: c(Math.min(orig.y + dy, 1 - orig.h)) };
      else if (mode === "tl") { const x = c(Math.min(orig.x + dx, orig.x + orig.w - 0.02)), y = c(Math.min(orig.y + dy, orig.y + orig.h - 0.02)); n = { ...orig, x, y, w: orig.x + orig.w - x, h: orig.y + orig.h - y }; }
      else n = { ...orig, w: c(Math.max(0.02, Math.min(orig.w + dx, 1 - orig.x))), h: c(Math.max(0.02, Math.min(orig.h + dy, 1 - orig.y))) };
      setPieces(ps => ps.map((p, i) => i === idx ? n : p));
    };
    const up = () => { window.removeEventListener("pointermove", mv); window.removeEventListener("pointerup", up); };
    window.addEventListener("pointermove", mv); window.addEventListener("pointerup", up);
  };
  return (
    <div>
      <p className="text-sm font-semibold">Question {q.number}{pieces.length > 1 ? ` · piece ${idx + 1} of ${pieces.length}` : ""}</p>
      {pieces.length > 1 && <div className="mt-2 flex gap-1">{pieces.map((_, i) => <button key={i} onClick={() => setIdx(i)} className={`rounded-full px-3 py-1 text-xs font-semibold ${i === idx ? "bg-primary text-primary-foreground" : "border"}`}>Piece {i + 1}</button>)}</div>}
      <div ref={box} className="relative mt-3 w-full touch-none select-none overflow-hidden rounded-lg border" style={{ aspectRatio: `${pg.w} / ${pg.h}` }}>
        <img src={pg.url} alt={`Page ${pc.page + 1}`} crossOrigin="anonymous" className="absolute inset-0 h-full w-full" draggable={false} />
        <div onPointerDown={drag("move")} className="absolute cursor-move border-2 border-fuchsia-500 bg-fuchsia-500/10" style={{ left: `${pc.x * 100}%`, top: `${pc.y * 100}%`, width: `${pc.w * 100}%`, height: `${pc.h * 100}%` }}>
          <span onPointerDown={drag("tl")} aria-label="Resize from top left" className="absolute -left-2 -top-2 h-4 w-4 cursor-nwse-resize rounded-full border-2 border-white bg-fuchsia-500" />
          <span onPointerDown={drag("br")} aria-label="Resize from bottom right" className="absolute -bottom-2 -right-2 h-4 w-4 cursor-nwse-resize rounded-full border-2 border-white bg-fuchsia-500" />
        </div>
      </div>
      <div className="mt-4 flex justify-end gap-2">
        <button onClick={onCancel} className="rounded-full border px-4 py-2 text-sm font-semibold">Cancel</button>
        <button onClick={() => onSave({ ...q, pieces })} className="flex items-center gap-1 rounded-full bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground"><Check className="h-4 w-4" />Save box</button>
      </div>
    </div>
  );
}
