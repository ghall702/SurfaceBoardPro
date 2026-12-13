import { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import { getPrefs, onPrefs, setPrefs, isBarrel, isEraser, type BarrelAction, type PenPrefs } from "@/lib/whiteboard/pen";
import { bridge } from "@/lib/whiteboard/api";
import type { KeyStatus } from "@/lib/bridge";
import { checkNow, getUpdatePrefs, setUpdatePrefs } from "@/lib/updates";

/** Pen & app settings, with a test pad that shows exactly what Windows reports for the pen, eraser and fingers. */
export function SettingsDialog({ onClose, onSignOut }: { onClose: () => void; onSignOut: () => void }) {
  const [prefs, set] = useState<PenPrefs>(getPrefs());
  const [key, setKey] = useState<KeyStatus | null>(null);
  useEffect(() => onPrefs(set), []);
  useEffect(() => { void bridge().key.status().then(setKey); }, []);
  const toggle = (k: "fingerDraws" | "lowLatency" | "palmRejection") => setPrefs({ [k]: !prefs[k] });

  return (
    <div className="fixed inset-0 z-[80] grid place-items-center bg-black/30 p-4" onPointerDown={e => { e.stopPropagation(); if (e.target === e.currentTarget) onClose(); }}>
      <div role="dialog" aria-modal="true" aria-labelledby="wb-settings-title" className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-3xl bg-white p-6 shadow-2xl">
        <div className="flex items-center justify-between">
          <h2 id="wb-settings-title" className="font-display text-xl font-semibold">Pen &amp; app settings</h2>
          <button aria-label="Close" onClick={onClose} className="grid h-9 w-9 place-items-center rounded-full hover:bg-muted"><X className="h-4 w-4" /></button>
        </div>

        <p className="mt-4 text-xs font-semibold uppercase text-muted-foreground">Surface Pen</p>
        <ul className="mt-2 space-y-1 text-sm text-foreground">
          <li>• Pen tip writes with the selected tool, with pressure.</li>
          <li>• The eraser end (the back of the pen) always rubs out.</li>
          <li>• One finger scrolls, two fingers pinch to zoom.</li>
        </ul>
        <label className="mt-3 flex items-center justify-between gap-3 rounded-xl border px-3 py-2 text-sm">
          Side (barrel) button
          <select value={prefs.barrel} onChange={e => setPrefs({ barrel: e.target.value as BarrelAction })} className="rounded-lg border px-2 py-1 text-sm">
            <option value="eraser">Rubber while held</option>
            <option value="lasso">Lasso select while held</option>
            <option value="none">Do nothing</option>
          </select>
        </label>
        <Toggle label="Finger draws (instead of scrolling)" on={prefs.fingerDraws} onClick={() => toggle("fingerDraws")} />
        <Toggle label="Ignore my palm while I write" on={prefs.palmRejection} onClick={() => toggle("palmRejection")} />
        <Toggle label="Low-latency ink (Windows draws ink straight under the pen tip)" on={prefs.lowLatency} onClick={() => toggle("lowLatency")} />

        <p className="mt-5 text-xs font-semibold uppercase text-muted-foreground">Test your pen</p>
        <TestPad />

        <p className="mt-5 text-xs font-semibold uppercase text-muted-foreground">Connection</p>
        <div className="mt-2 rounded-xl border px-3 py-2 text-sm">
          <p>This computer: <b>{key?.device || "—"}</b></p>
          <p className="truncate text-xs text-muted-foreground">{key?.baseUrl}</p>
          <p className="text-xs text-muted-foreground">Key stored in {key?.encrypted ? "Windows Credential Manager" : "the app's settings (development only)"}.</p>
        </div>
        <button onClick={async () => { if (!confirm("Remove the whiteboard key from this computer? You'll need to paste a key again.")) return; await bridge().key.clear(); onSignOut(); }}
          className="mt-3 w-full rounded-full border border-red-200 py-2 text-sm font-semibold text-red-600 hover:bg-red-50">Remove key from this computer</button>

        <Updates />
      </div>
    </div>
  );
}

function Toggle({ label, on, onClick }: { label: string; on: boolean; onClick: () => void }) {
  return (
    <label className="mt-2 flex cursor-pointer items-center justify-between gap-3 rounded-xl border px-3 py-2 text-sm">
      {label}
      <input type="checkbox" checked={on} onChange={onClick} className="h-4 w-4 accent-primary" />
    </label>
  );
}

function TestPad() {
  const ref = useRef<HTMLDivElement>(null);
  const [info, setInfo] = useState("Touch here with the pen tip, the eraser end, or a finger.");
  useEffect(() => {
    const el = ref.current; if (!el) return;
    const show = (e: PointerEvent) => {
      const what = e.pointerType === "pen"
        ? isEraser(e) ? "Eraser end — this will rub out" : isBarrel(e) ? "Pen with side button held" : `Pen tip — pressure ${(e.pressure || 0).toFixed(2)}`
        : e.pointerType === "touch" ? `Finger — this scrolls (contact ${Math.round(Math.max(e.width, e.height))} px)` : "Mouse";
      setInfo(what);
    };
    const down = (e: PointerEvent) => { e.preventDefault(); show(e); };
    const move = (e: PointerEvent) => { if (e.buttons || e.pointerType === "touch") show(e); };
    el.addEventListener("pointerdown", down); el.addEventListener("pointermove", move);
    return () => { el.removeEventListener("pointerdown", down); el.removeEventListener("pointermove", move); };
  }, []);
  return (
    <div ref={ref} className="mt-2 grid h-28 place-items-center rounded-xl border-2 border-dashed border-primary/40 bg-primary/5 px-4 text-center text-sm font-semibold text-primary" style={{ touchAction: "none" }}>
      {info}
    </div>
  );
}

function Updates() {
  const [auto, setAuto] = useState(getUpdatePrefs().auto);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <>
      <p className="mt-5 text-xs font-semibold uppercase text-muted-foreground">Updates</p>
      <Toggle label="Check for updates when the app opens" on={auto} onClick={() => { setUpdatePrefs({ auto: !auto }); setAuto(!auto); }} />
      <button disabled={busy} onClick={async () => {
        setBusy(true); setMsg(null);
        try { const u = await checkNow(); setMsg(u.available ? `Version ${u.latest} is available (you have ${u.current}). See the card in the corner.` : `You're up to date (version ${u.current}).`); }
        catch { setMsg("Couldn't reach GitHub. Check the internet connection and try again."); }
        setBusy(false);
      }} className="mt-2 w-full rounded-full border py-2 text-sm font-semibold hover:bg-muted">{busy ? "Checking…" : "Check for updates now"}</button>
      {msg && <p className="mt-2 text-xs text-muted-foreground">{msg}</p>}
      <p className="mt-2 text-xs text-muted-foreground">Updates come from Whiteboard Pro's GitHub releases. You're always asked first, drawings are saved before installing, and the download is checked against GitHub's published checksum.</p>
    </>
  );
}
