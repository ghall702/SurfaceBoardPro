// App flow, mirroring the website's /whiteboard-pro page: (key setup) → start board → board.
import { useCallback, useEffect, useState } from "react";
import { ProBoard, type ProInitial } from "@/components/whiteboard/pro-board";
import { api, ApiError, bridge, toParticipant } from "@/lib/whiteboard/api";
import { configureRealtime } from "@/lib/whiteboard/realtime";
import type { Obj } from "@/lib/whiteboard/core";
import { UpdateBanner } from "@/components/update-banner";
import { checkOnStartup } from "@/lib/updates";

type Phase = "loading" | "setup" | "offline" | "idle" | "board";

export function App() {
  const [phase, setPhase] = useState<Phase>("loading");
  const [initial, setInitial] = useState<ProInitial | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const k = await bridge().key.status();
    if (!k.hasKey) return setPhase("setup");
    try {
      const s = await api.status();
      if (!s.active) return setPhase("idle");
      const st = await api.state();
      configureRealtime(st.realtime.url, st.realtime.anonKey);
      setInitial({
        id: st.sessionId, channelFor: st.realtime.channelFor, pages: st.pages, currentPage: st.currentPage, allLocked: st.allLocked,
        objects: st.objects as Obj[], participants: st.participants.map(toParticipant), eyesOnMe: st.eyesOnMe, split: st.split as never,
      });
      setPhase("board");
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) { setNote("The website didn't accept this computer's key. Paste a new one."); return setPhase("setup"); }
      if (e instanceof ApiError && e.status === 409) return setPhase("idle");
      setPhase("offline");
    }
  }, []);
  useEffect(() => { void load(); checkOnStartup(); }, [load]);
  // Can't reach the website: keep trying by itself.
  useEffect(() => { if (phase !== "offline") return; const i = setInterval(() => void load(), 5000); return () => clearInterval(i); }, [phase, load]);
  useEffect(() => bridge().onAuthInvalid(() => { setNote("The website stopped accepting this computer's key (it may have been revoked). Paste a new one — nothing you drew is lost."); setPhase("setup"); }), []);
  useEffect(() => bridge().onCloseRequested(n => {
    if (confirm(`${n} change${n === 1 ? " is" : "s are"} still being saved to the website.\n\nClose anyway? They're kept on this computer and sent next time you open Whiteboard Pro.`)) void bridge().quit();
  }), []);

  if (phase === "board" && initial) return <><ProBoard initial={initial} onEnded={why => { setInitial(null); setNote(why ?? null); setPhase("idle"); }} onSignOut={() => { setInitial(null); setPhase("setup"); }} /><UpdateBanner inLesson /></>;
  return (
    <><UpdateBanner inLesson={false} /><div className="fixed inset-0 z-50 grid place-items-center bg-background px-4">
      <div className="w-full max-w-sm rounded-3xl bg-card p-8 text-center shadow-xl">
        <p className="font-display text-2xl font-semibold text-foreground">Whiteboard Pro</p>
        {note && phase !== "setup" && <p className="mt-3 rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-900">{note}</p>}
        {phase === "loading" && <p className="mt-4 text-sm text-muted-foreground">Loading…</p>}
        {phase === "offline" && <p className="mt-4 text-sm text-muted-foreground">Can't reach the website. Trying again every few seconds…</p>}
        {phase === "setup" && <KeySetup note={note} onDone={() => { setNote(null); setPhase("loading"); void load(); }} />}
        {phase === "idle" && (
          <button disabled={busy} onClick={async () => {
            setBusy(true); setNote(null);
            try { await api.start(); await load(); } catch { setNote("Couldn't start the board. Check the connection and try again."); }
            setBusy(false);
          }} className="mt-6 w-full rounded-full bg-primary py-3 font-semibold text-primary-foreground">
            {busy ? "Starting…" : "Start whiteboard"}
          </button>
        )}
      </div>
    </div>
  </>);
}

function KeySetup({ note, onDone }: { note: string | null; onDone: () => void }) {
  const [error, setError] = useState<string | null>(note);
  const [busy, setBusy] = useState(false);
  const [advanced, setAdvanced] = useState(false);
  return (
    <form className="mt-5 space-y-3 text-left" onSubmit={async e => {
      e.preventDefault(); setBusy(true); setError(null);
      const f = new FormData(e.currentTarget);
      const r = await bridge().key.set(String(f.get("key") ?? ""), String(f.get("base") ?? "") || undefined);
      setBusy(false);
      if (r.ok) onDone(); else setError(r.error ?? "That key didn't work.");
    }}>
      <p className="text-sm text-muted-foreground">On the website's Pro whiteboard, open <b>Windows devices</b> (the key button next to Worksheets), name this computer, click <b>Generate key</b>, and paste the key here. It's kept in Windows Credential Manager.</p>
      <input name="key" autoFocus autoComplete="off" spellCheck={false} placeholder="ghwb_…" className="w-full rounded-full border px-4 py-2.5 font-mono text-sm" />
      {advanced && <input name="base" defaultValue="https://georgehalltuition.com/api/public/whiteboard" className="w-full rounded-full border px-4 py-2 text-xs" aria-label="Server address" />}
      {error && <p className="text-sm text-red-600">{error}</p>}
      <button disabled={busy} className="w-full rounded-full bg-primary py-2.5 font-semibold text-primary-foreground">{busy ? "Checking…" : "Connect"}</button>
      {!advanced && <button type="button" onClick={() => setAdvanced(true)} className="w-full text-xs text-muted-foreground underline">Server address</button>}
    </form>
  );
}
