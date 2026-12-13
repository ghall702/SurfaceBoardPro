import { useEffect, useState } from "react";
import { Download, X } from "lucide-react";
import { dismissOffer, installUpdate, onOffer } from "@/lib/updates";
import type { UpdateInfo } from "@/lib/bridge";

/** "Update available" card. In a lesson it says the board reopens afterwards; nothing installs without a click. */
export function UpdateBanner({ inLesson }: { inLesson: boolean }) {
  const [u, setU] = useState<UpdateInfo | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => onOffer(setU), []);
  if (!u) return null;
  return (
    <div role="status" className="fixed bottom-4 left-4 z-[90] w-80 rounded-2xl border bg-white p-4 text-sm shadow-xl" onPointerDown={e => e.stopPropagation()}>
      <div className="flex items-start gap-2">
        <Download className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
        <div className="min-w-0 flex-1">
          <p className="font-semibold">Whiteboard Pro {u.latest} is available</p>
          <p className="text-xs text-muted-foreground">You have {u.current}. {u.installable
            ? `Updating takes about a minute and the app restarts${inLesson ? " — your lesson stays open and reopens by itself" : ""}.`
            : "This copy can't update itself: the download page will open."}</p>
          {err && <p className="mt-1 text-xs text-red-600">{err}</p>}
          <div className="mt-3 flex gap-2">
            <button disabled={busy} onClick={async () => { setBusy(true); setErr(null); try { await installUpdate(u); if (!u.installable) dismissOffer(); } catch (e) { setErr(String(e)); } setBusy(false); }}
              className="rounded-full bg-primary px-3 py-1.5 text-xs font-semibold text-primary-foreground">{busy ? "Downloading…" : u.installable ? "Update now" : "Open download page"}</button>
            <button disabled={busy} onClick={() => dismissOffer(true)} className="rounded-full px-3 py-1.5 text-xs font-semibold text-muted-foreground hover:bg-muted">Skip this version</button>
          </div>
        </div>
        <button aria-label="Later" disabled={busy} onClick={() => dismissOffer()} className="grid h-7 w-7 place-items-center rounded-full hover:bg-muted"><X className="h-4 w-4" /></button>
      </div>
    </div>
  );
}
