// Automatic updates: checks GitHub a few seconds after the app opens (if turned on) and offers the new
// version. Nothing installs without the teacher pressing "Update now".
import { bridge } from "@/lib/whiteboard/api";
import type { UpdateInfo } from "@/lib/bridge";

type Prefs = { auto: boolean; skipped?: string };
const KEY = "wb-update-prefs";
export const getUpdatePrefs = (): Prefs => { try { return { auto: true, ...JSON.parse(localStorage.getItem(KEY) ?? "{}") }; } catch { return { auto: true }; } };
export const setUpdatePrefs = (p: Partial<Prefs>) => localStorage.setItem(KEY, JSON.stringify({ ...getUpdatePrefs(), ...p }));

let offer: UpdateInfo | null = null;
const subs = new Set<(u: UpdateInfo | null) => void>();
export const onOffer = (f: (u: UpdateInfo | null) => void) => { subs.add(f); f(offer); return () => { subs.delete(f); }; };
const publish = (u: UpdateInfo | null) => { offer = u; subs.forEach(f => f(u)); };
export const dismissOffer = (skip = false) => { if (skip && offer?.latest) setUpdatePrefs({ skipped: offer.latest }); publish(null); };

/** Asked from Settings: always reports. Returns the info or throws when GitHub can't be reached. */
export async function checkNow(): Promise<UpdateInfo> {
  const u = await bridge().update.check();
  publish(u.available ? u : null);
  return u;
}

let started = false;
export function checkOnStartup() {
  if (started) return; started = true;
  if (!getUpdatePrefs().auto) return;
  setTimeout(async () => {
    try {
      const u = await bridge().update.check();
      if (u.available && getUpdatePrefs().skipped !== u.latest) publish(u);
    } catch { /* offline: try again next time the app opens */ }
  }, 4000);
}

export async function installUpdate(u: UpdateInfo) {
  if (!u.installable) { await bridge().update.openPage(u.page); return; }
  await bridge().update.install(); // the app closes and the installer reopens it
}
