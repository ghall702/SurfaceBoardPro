// Typed client for the website's whiteboard API (docs/WHITEBOARD-API.md), mirroring the Pro server
// functions the web board uses. Reads go straight to the server; writes go through the native durable
// outbox, so they are saved in order and retried until the server accepts them.
import type { Bridge, Result } from "@/lib/bridge";
import type { Obj, Page } from "./core";

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string) { super(message); }
}
let b: Bridge;
export const setBridge = (x: Bridge) => { b = x; };
export const bridge = () => b;

function check<T>(r: Result): T {
  if (r.status >= 200 && r.status < 300) return r.body as T;
  const body = (r.body ?? {}) as { error?: string; code?: string };
  throw new ApiError(r.status, body.code ?? (r.status === 0 ? "offline" : "error"), body.error ?? `HTTP ${r.status}`);
}
const get = async <T>(path: string) => check<T>(await b.read(path));
const now = async <T>(method: string, path: string, body?: unknown) => check<T>(await b.now(method, path, body));
const write = (method: string, path: string, body?: unknown) => b.write(method, path, body);
const chunks = <T>(xs: T[], n: number) => Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => xs.slice(i * n, i * n + n));

export type ApiParticipant = { id: string; name: string | null; device: string; status: string; color: string; width: number; canDraw: boolean; canErase: boolean; rttMs: number | null; mbps: number | null; lastSeen: string };
export type Participant = { id: string; device: string; name?: string | null; status: string; color: string; width: number; canDraw: boolean; canErase: boolean; rtt: number | null; mbps: number | null };
export const toParticipant = (p: ApiParticipant): Participant => ({ id: p.id, device: p.device, name: p.name, status: p.status, color: p.color, width: p.width, canDraw: p.canDraw, canErase: p.canErase, rtt: p.rttMs, mbps: p.mbps });
export type Split = { on: boolean; src: string | null; work: string | null; tools?: Record<string, boolean>; hm?: unknown };
export type BoardState = {
  sessionId: string; pages: Page[]; currentPage: string | null; allLocked: boolean; eyesOnMe: boolean; split: Split | null;
  objects: Obj[]; participants: ApiParticipant[]; realtime: { url: string; anonKey: string; event: string; channelFor: string };
};

export const api = {
  whoami: () => get<{ device: string; access: string }>("/whoami"),
  status: () => get<{ active: boolean; sessionId: string | null }>("/status"),
  start: () => now<{ sessionId: string; created: boolean }>("POST", "/session"),
  end: () => now<{ ok: boolean }>("DELETE", "/session"),
  state: () => get<BoardState>("/state"),
  participants: async () => ({ participants: (await get<{ participants: ApiParticipant[] }>("/participants")).participants.map(toParticipant) }),
  updateParticipant: (id: string, patch: Record<string, unknown>) => write("PATCH", `/participants/${encodeURIComponent(id)}`, patch),
  setAllDrawing: (canDraw: boolean) => write("POST", "/drawing", { canDraw }),
  savePages: (pages: Page[], currentPage?: string) => write("PUT", "/pages", { pages, ...(currentPage ? { currentPage } : {}) }),
  setPage: (page: string) => write("POST", "/current-page", { page }),
  async upsert(objects: Obj[]) { for (const c of chunks(objects, 500)) await write("POST", "/objects", { objects: c }); },
  async remove(ids: string[]) { for (const c of chunks(ids, 1000)) await write("POST", "/objects/delete", { ids: c }); },
  clearPage: (page: string) => write("POST", "/pages/clear", { page }),
  eyesOnMe: (on: boolean) => write("POST", "/eyes-on-me", { on }),
  split: (data: Split) => write("POST", "/split", data),
  worksheets: () => get<{ worksheets: { id: string; title: string; questions: number; pages: number; createdAt: string }[] }>("/worksheets"),
  worksheet: (id: string) => get<{ id: string; title: string; method: string; pages: { w: number; h: number; url: string }[]; questions: never[] }>(`/worksheets/${encodeURIComponent(id)}`),
  saveWorksheetQuestions: (id: string, questions: unknown[]) => now("POST", `/worksheets/${encodeURIComponent(id)}/questions`, { questions }),
  deleteWorksheet: (id: string) => now("DELETE", `/worksheets/${encodeURIComponent(id)}`),
  screenEvent: (kind: "fit" | "unfit", w: number, h: number) => write("POST", "/screen-events", { kind, w, h }),
  createWorksheet: (title: string, pages: unknown[]) => now<{ id: string; count: number; method: string; note?: string }>("POST", "/worksheets", { title, pages }),
};
