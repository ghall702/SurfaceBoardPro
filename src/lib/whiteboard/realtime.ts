// Supabase Realtime broadcast channels, exactly as the website uses them. The project URL and public key
// come from GET /state (they are the same public values the website ships to every browser).
import { createClient, type RealtimeChannel, type SupabaseClient } from "@supabase/supabase-js";

let client: SupabaseClient | null = null;
let cfg: { url: string; anonKey: string } | null = null;
export function configureRealtime(url: string, anonKey: string) {
  if (cfg?.url === url && cfg.anonKey === anonKey) return;
  cfg = { url, anonKey }; client = null;
}
export function rt(): SupabaseClient {
  if (!cfg) throw new Error("Realtime not configured");
  if (!client) {
    client = createClient(cfg.url, cfg.anonKey, {
      auth: { persistSession: false, autoRefreshToken: false, storageKey: "wb-rt" },
      realtime: { params: { eventsPerSecond: 60 } },
    });
  }
  return client;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type A = any;
export type Msg = { t: string; id?: A; page?: A; pts?: A; end?: A; ts?: A; ids?: A; objs?: A; current?: A; color?: A; width?: A; hl?: A; owner?: A; discard?: A; reset?: A; portrait?: A; vw?: A; vh?: A; view?: A; on?: A; split?: A; docked?: A };

/**
 * Broadcast channel that rejoins by itself after errors or timeouts, so a dropped
 * connection never silently stops ink flowing. Returns a stable handle.
 */
export function joinChannel(name: string, onMsg: (m: Msg) => void, onStatus: (ok: boolean) => void): RealtimeChannel {
  let dead = false; let cur: RealtimeChannel | undefined; let timer: ReturnType<typeof setTimeout> | undefined; let tries = 0;
  const open = () => {
    const ch = rt().channel(name, { config: { broadcast: { self: false, ack: false } } });
    ch.on("broadcast", { event: "m" }, ({ payload }) => onMsg(payload as Msg));
    ch.subscribe(status => {
      if (ch !== cur || dead) return;
      const ok = status === "SUBSCRIBED";
      if (ok) tries = 0;
      onStatus(ok);
      if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") {
        clearTimeout(timer);
        timer = setTimeout(() => {
          if (dead) return;
          const old = cur; cur = undefined;
          if (old) void rt().removeChannel(old).finally(() => { if (!dead) open(); }); else open();
        }, Math.min(4000, 1000 * 2 ** tries++)); // retry 1 s, 2 s, then every 4 s
      }
    });
    cur = ch;
  };
  open();
  const onWake = () => { if (!dead && cur && cur.state !== "joined") { const old = cur; cur = undefined; void rt().removeChannel(old).finally(() => { if (!dead) open(); }); } };
  window.addEventListener("online", onWake);
  return {
    send: (m: A) => cur ? cur.send(m) : Promise.resolve("error"),
    unsubscribe: () => { dead = true; clearTimeout(timer); window.removeEventListener("online", onWake); const c = cur; cur = undefined; return c ? rt().removeChannel(c) : Promise.resolve("ok"); },
    get state() { return cur?.state; },
  } as unknown as RealtimeChannel;
}

export function send(ch: RealtimeChannel | undefined, m: Msg) {
  if (!ch) return;
  void ch.send({ type: "broadcast", event: "m", payload: m });
}

/** Sequential queue so board changes reach the server in the order they were made. */
export function makeQueue() {
  const q: Array<() => Promise<unknown>> = [];
  let running = false; let tries = 0;
  const subs = new Set<(n: number) => void>();
  const tell = () => subs.forEach(f => f(q.length));
  const run = async () => {
    if (running) return; running = true;
    while (q.length) {
      try { await q[0]!(); q.shift(); tries = 0; tell(); }
      catch { await new Promise(r => setTimeout(r, Math.min(8000, 1000 * 2 ** tries++))); }
    }
    running = false;
  };
  return { push(fn: () => Promise<unknown>) { q.push(fn); tell(); void run(); }, get size() { return q.length; }, sub(fn: (n: number) => void) { subs.add(fn); return () => { subs.delete(fn); }; } };
}
