import { netQuality, type NetQ } from "@/lib/docs/net";

const DOT: Record<NetQ, string> = { good: "bg-emerald-500", fair: "bg-amber-400", poor: "bg-red-500" };
export const NET_BAR_H = 22;

export type NetItem = { label: string; rtt: number | null; mbps: number | null };

/** Slim connection strip: speed and ping per device, coloured green / amber / red. */
export function NetBar({ items, className = "" }: { items: NetItem[]; className?: string }) {
  return (
    <div className={`flex items-center gap-3 overflow-x-auto whitespace-nowrap px-3 text-[11px] font-medium text-slate-700 ${className}`} style={{ height: NET_BAR_H }} aria-label="Connection status">
      {items.map((it, i) => {
        const q: NetQ | null = it.rtt == null ? null : netQuality(it.rtt, it.mbps);
        return (
          <span key={i} className="inline-flex items-center gap-1.5">
            <span className={`h-2 w-2 rounded-full ${q ? DOT[q] : "bg-slate-300"}`} />
            <span className="font-semibold">{it.label}</span>
            <span className="text-slate-500">{it.mbps != null ? `${it.mbps} Mbps` : "— Mbps"} · {it.rtt != null ? `${it.rtt} ms` : "— ms"}</span>
          </span>
        );
      })}
    </div>
  );
}
