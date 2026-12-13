export type NetQ = "good" | "fair" | "poor";
/** Connection quality from ping (ms) and, when known, download speed (Mbps). */
export function netQuality(rtt: number, mbps: number | null): NetQ {
  if (rtt > 400 || (mbps !== null && mbps < 5)) return "poor";
  if (rtt > 150 || (mbps !== null && mbps < 20)) return "fair";
  return "good";
}
