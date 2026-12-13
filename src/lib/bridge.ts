// Bridge from the board to the native (Rust) side of the app. The device key never reaches the page:
// every API call is made natively, which also stamps the app's own User-Agent and X-GHT-Client header.
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

export type Result = { status: number; body: unknown };
export type KeyStatus = { hasKey: boolean; baseUrl: string; device: string | null; encrypted: boolean };
type Off = () => void;

export type UpdateInfo = { current: string; latest: string | null; available: boolean; installable: boolean; page: string; notes: string };

export type Bridge = {
  key: { status(): Promise<KeyStatus>; set(key: string, baseUrl?: string): Promise<{ ok: boolean; error?: string; device?: string }>; clear(): Promise<unknown> };
  read(path: string): Promise<Result>;
  now(method: string, path: string, body?: unknown): Promise<Result>;
  write(method: string, path: string, body?: unknown): Promise<Result>;
  outbox: { pending(): Promise<{ method: string; path: string; body: unknown }[]>; size(): Promise<number>; clear(): Promise<number>; kick(): Promise<unknown>; onSize(fn: (n: number) => void): Off; onRetrying(fn: (r: { tries: number; status: number }) => void): Off };
  ping(): Promise<number | null>;
  boardActive(on: boolean): Promise<unknown>;
  saveFile(name: string, bytes: Uint8Array): Promise<boolean>;
  onAuthInvalid(fn: () => void): Off;
  onSessionGone(fn: () => void): Off;
  onCloseRequested(fn: (pending: number) => void): Off;
  quit(): Promise<unknown>;
  update: { check(): Promise<UpdateInfo>; install(): Promise<unknown>; openPage(url: string): Promise<unknown> };
};

/** Subscribes synchronously-callable; the real Tauri listener attaches a moment later. */
function on<T>(event: string, fn: (p: T) => void): Off {
  let off: Off | null = null; let dead = false;
  void listen<T>(event, e => fn(e.payload)).then(u => { if (dead) u(); else off = u; });
  return () => { dead = true; off?.(); };
}

const tauri: Bridge = {
  key: {
    status: () => invoke("key_status"),
    set: (key, baseUrl) => invoke("key_set", { key, baseUrl: baseUrl ?? null }),
    clear: () => invoke("key_clear"),
  },
  read: path => invoke("api_read", { path }),
  now: (method, path, body) => invoke("api_now", { method, path, body: body ?? null }),
  write: (method, path, body) => invoke("api_write", { method, path, body: body ?? null }),
  outbox: {
    pending: () => invoke("outbox_pending"),
    size: () => invoke("outbox_size"),
    clear: () => invoke("outbox_clear"),
    kick: () => invoke("outbox_kick"),
    onSize: fn => on<number>("outbox:size", fn),
    onRetrying: fn => on("outbox:retrying", fn),
  },
  ping: () => invoke("net_ping"),
  boardActive: on => invoke("board_active", { on }),
  async saveFile(name, bytes) {
    const { save } = await import("@tauri-apps/plugin-dialog");
    const path = await save({ defaultPath: name, filters: [{ name: "PDF", extensions: ["pdf"] }] });
    if (!path) return false;
    await invoke("save_file", bytes, { headers: { "x-path": encodeURIComponent(path) } });
    return true;
  },
  onAuthInvalid: fn => on("auth:invalid", () => fn()),
  onSessionGone: fn => on("session:gone", () => fn()),
  onCloseRequested: fn => on<number>("close:requested", fn),
  quit: () => invoke("quit_now"),
  update: { check: () => invoke("update_check"), install: () => invoke("update_install"), openPage: (url: string) => invoke("open_releases", { url }) },
};

const inTauri = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

let bridge: Bridge | null = inTauri ? tauri : null;
/** In a plain browser (development and automated tests) an in-memory stand-in for the website is used. */
export async function getBridge(): Promise<Bridge> {
  if (!bridge) bridge = (await import("./mock-bridge")).mockBridge();
  return bridge;
}
export const isApp = inTauri;
