// In-memory stand-in for the website's whiteboard API, used only when the board runs in a plain browser
// (npm run dev, automated tests). Follows docs/WHITEBOARD-API.md closely enough to exercise the board.
import type { Bridge, Result } from "./bridge";

type Any = Record<string, unknown>;
export function mockBridge(): Bridge {
  let key: string | null = "ghwb_mock_key_for_development_only";
  let session: { id: string; pages: Any[]; currentPage: string; allLocked: boolean; eyesOnMe: boolean; split: unknown } | null = null;
  const objects = new Map<string, Any>();
  const size = new Set<(n: number) => void>();
  let pendingWrites = 0;
  const log: { method: string; path: string; body: unknown }[] = [];
  (window as unknown as { __mockLog: typeof log; __mockObjects: typeof objects }).__mockLog = log;
  (window as unknown as { __mockObjects: typeof objects }).__mockObjects = objects;

  const ok = (body: unknown, status = 200): Result => ({ status, body });
  const fail = (status: number, code: string): Result => ({ status, body: { error: code, code } });
  // Test controls: __mockParts (pupils), __mockOffline (no internet), localStorage "wb-mock-rt" (realtime server).
  const w = window as unknown as { __mockParts?: Any[]; __mockOffline?: boolean };
  const parts = () => w.__mockParts ?? [];
  const rtUrl = () => localStorage.getItem("wb-mock-rt") ?? "http://127.0.0.1:9";
  function handle(method: string, path: string, body: Any = {}): Result {
    if (w.__mockOffline) return { status: 0, body: { error: "offline", code: "offline" } };
    log.push({ method, path, body });
    if (!key) return fail(401, "unauthorized");
    const route = `${method} ${path.replace(/^\/participants\/[^/]+/, "/participants/:id")}`;
    if (route === "GET /whoami") return ok({ device: "Development browser", access: "whiteboard-pro" });
    if (route === "GET /status") return ok({ active: Boolean(session), sessionId: session?.id ?? null });
    if (route === "POST /session") {
      if (session) return ok({ sessionId: session.id, created: false });
      objects.clear();
      session = { id: "s-mock", pages: [{ id: "p1", bg: "grid" }], currentPage: "p1", allLocked: false, eyesOnMe: false, split: null };
      return ok({ sessionId: session.id, created: true }, 201);
    }
    if (route === "DELETE /session") { session = null; objects.clear(); return ok({ ok: true }); }
    if (!session) return fail(409, "no_session");
    switch (route) {
      case "GET /state": return ok({ sessionId: session.id, pages: session.pages, currentPage: session.currentPage, allLocked: session.allLocked, eyesOnMe: session.eyesOnMe, split: session.split, objects: [...objects.values()], participants: parts(), realtime: { url: rtUrl(), anonKey: "mock", event: "m", channelFor: "wb-mock-{participantId}" } });
      case "GET /participants": return ok({ participants: parts() });
      case "POST /objects": for (const o of body.objects as Any[]) objects.set(o.id as string, o); return ok({ ok: true });
      case "POST /objects/delete": for (const id of body.ids as string[]) objects.delete(id); return ok({ ok: true });
      case "PUT /pages": session.pages = body.pages as Any[]; return ok({ ok: true });
      case "POST /current-page": session.currentPage = body.page as string; return ok({ ok: true });
      case "POST /eyes-on-me": session.eyesOnMe = Boolean(body.on); return ok({ ok: true });
      case "POST /drawing": session.allLocked = !body.canDraw; return ok({ ok: true });
      case "GET /worksheets": return ok({ worksheets: [] });
      case "POST /split": session.split = body; return ok({ ok: true });
      case "POST /screen-events": return ok({ ok: true });
    }
    return fail(404, "not_found");
  }
  const later = <T,>(v: T) => new Promise<T>(r => setTimeout(() => r(v), 5));
  return {
    key: {
      status: () => later({ hasKey: Boolean(key), baseUrl: "mock://", device: "Development browser", encrypted: false }),
      set: async k => { key = k; return { ok: true, device: "Development browser" }; },
      clear: async () => { key = null; return { ok: true }; },
    },
    read: path => later(handle("GET", path)),
    now: (m, p, b) => later(handle(m, p, b as Any)),
    write: async (m, p, b) => { pendingWrites++; size.forEach(f => f(pendingWrites)); const r = await later(handle(m, p, b as Any)); pendingWrites--; size.forEach(f => f(pendingWrites)); return r; },
    outbox: { pending: async () => [], size: async () => pendingWrites, clear: async () => 0, kick: async () => true, onSize: fn => { size.add(fn); return () => size.delete(fn); }, onRetrying: () => () => {} },
    ping: async () => 42,
    boardActive: async () => true,
    saveFile: async () => true,
    onAuthInvalid: () => () => {},
    onSessionGone: () => () => {},
    onCloseRequested: () => () => {},
    quit: async () => true,
    update: { check: async () => (window as unknown as { __mockUpdate?: never }).__mockUpdate ?? ({ current: "1.0.0", latest: "1.0.0", available: false, installable: false, page: "", notes: "" }), install: async () => true, openPage: async () => true },
  };
}
