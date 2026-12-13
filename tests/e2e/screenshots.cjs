// Retakes the README screenshots. Run with `npx vite preview --port 4173` serving a fresh build.
// Screenshots for the README: a real lesson on the board (teacher pen + two pupils writing live).
const { chromium } = require("playwright");
const { start } = require("./fake-realtime.cjs");
const { createClient } = require("@supabase/supabase-js");
const OUT = require("path").join(__dirname, "../../docs/screenshots");
require("fs").mkdirSync(OUT, { recursive: true });
const sleep = ms => new Promise(r => setTimeout(r, ms));

/* ---------- a tiny handwriting font (glyph strokes on a 6 × 10 box, y down) ---------- */
const G = {
  y: [[[0, 4], [3, 9.5]], [[6, 4], [3, 9.5], [1.6, 13]]],
  x: [[[0.3, 4], [5.7, 10]], [[5.7, 4], [0.3, 10]]],
  "=": [[[0, 5.5], [6, 5.4]], [[0, 8.4], [6, 8.5]]],
  "+": [[[3, 4], [3, 10]], [[0, 7], [6, 7]]],
  "-": [[[0.5, 7], [5.5, 7]]],
  "2": [[[0.4, 2.6], [1.8, 0.5], [4.4, 0.4], [5.7, 2.2], [5.1, 4.6], [0.2, 10], [6, 9.9]]],
  "3": [[[0.4, 1.2], [2.8, 0], [5.4, 1.2], [5.2, 3.8], [2.4, 4.9], [5.3, 6], [5.9, 8.4], [3.6, 10.1], [0.2, 9.1]]],
  "4": [[[4.6, 10], [4.6, 0], [0, 7], [6, 7]]],
  "1": [[[1.4, 2], [3.6, 0], [3.6, 10]]],
  "0": [[[3, 0], [0.4, 2.5], [0.2, 6.5], [1.6, 9.6], [4.4, 9.6], [5.8, 6.5], [5.6, 2.5], [3, 0]]],
  "(": [[[3.8, -0.5], [1.6, 2.5], [1, 5.5], [1.6, 8.6], [3.8, 11.5]]],
  ")": [[[1.2, -0.5], [3.4, 2.5], [4, 5.5], [3.4, 8.6], [1.2, 11.5]]],
  ",": [[[2.6, 9.4], [2.4, 10.4], [1.4, 12]]],
  o: [[[3, 4], [0.5, 5.5], [0.4, 8.5], [3, 10], [5.6, 8.5], [5.5, 5.5], [3, 4]]],
  r: [[[0.8, 4], [0.8, 10]], [[0.8, 6.5], [2.4, 4.4], [4.6, 4.2]]],
  t: [[[2.4, 0.5], [2.4, 8.6], [3.6, 10], [5.2, 9.4]], [[0.4, 4], [5, 4]]],
  s: [[[5.2, 4.8], [3.2, 4], [1, 4.6], [1.2, 6.4], [4.8, 7.4], [5.2, 9.2], [3, 10], [0.6, 9.2]]],
};
const ADV = { t: 7, " ": 4, ",": 5, "(": 6, ")": 6, "1": 7 };
function catmull(pts, n = 8) {
  const out = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] || pts[i], p1 = pts[i], p2 = pts[i + 1], p3 = pts[i + 2] || p2;
    for (let t = 0; t < n; t++) {
      const s = t / n, s2 = s * s, s3 = s2 * s;
      out.push([0, 1].map(k => 0.5 * (2 * p1[k] + (-p0[k] + p2[k]) * s + (2 * p0[k] - 5 * p1[k] + 4 * p2[k] - p3[k]) * s2 + (-p0[k] + 3 * p1[k] - 3 * p2[k] + p3[k]) * s3)));
    }
  }
  out.push(pts[pts.length - 1]);
  return out;
}
let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5);
/** Text → strokes in page coordinates, with a little hand-made wobble. */
function write(text, x, y, size, opts = {}) {
  const strokes = []; let cx = x;
  for (const ch of text) {
    let glyph = G[ch]; let k = size, oy = y;
    if (ch === "²") { glyph = G["2"]; k = size * 0.55; oy = y - size * 1.3; }
    if (glyph) for (const s of glyph) {
      const jit = s.map(([gx, gy]) => [gx + rnd() * 0.35, gy + rnd() * 0.35]);
      strokes.push(catmull(jit).map(([gx, gy], i, a) => [cx + gx * k, oy + gy * k, 0.45 + 0.25 * Math.sin(Math.PI * i / a.length)]));
    }
    cx += (ch === "²" ? 4.5 : ADV[ch] ?? 8.5) * (ch === "²" ? size * 0.9 : k);
  }
  return strokes;
}
const line = (pts, n = 24) => catmull(pts, n).map(([x, y]) => [x + rnd() * 0.6, y + rnd() * 0.6, 0.55]);

/* ---------- lesson layout (page units, 1354 × 794) ---------- */
const O = [330, 560], U = 55; const P = (x, y) => [O[0] + x * U, O[1] - y * U];
function pupil(rtUrl, id) {
  const client = createClient(rtUrl, "mock", { auth: { persistSession: false, autoRefreshToken: false } });
  const ch = client.channel(`wb-mock-${id}`, { config: { broadcast: { self: false, ack: false } } });
  let ok = false; ch.subscribe(s => { ok = s === "SUBSCRIBED"; if (ok) ch.send({ type: "broadcast", event: "m", payload: { t: "orientation", portrait: false, vw: 1180, vh: 820 } }); });
  let n = 0;
  return {
    ready: async () => { while (!ok) await sleep(50); },
    async stroke(pts, { finish = true } = {}) {
      const id2 = `${id}-${++n}`;
      for (let i = 0; i < pts.length; i += 5) { ch.send({ type: "broadcast", event: "m", payload: { t: "ink", id: id2, page: "p1", pts: pts.slice(i, i + 5).map(p => [p[0], p[1], 0.5]), end: false, reset: i === 0 || undefined } }); await sleep(12); }
      if (finish) ch.send({ type: "broadcast", event: "m", payload: { t: "ink", id: id2, page: "p1", pts: [], end: true } });
      return id2;
    },
    async text(strokes) { for (const s of strokes) await this.stroke(s); },
  };
}

(async () => {
  const rt = await start();
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, bypassCSP: true });
  const page = await ctx.newPage();
  const part = (id, name, color, device) => ({ id, name, device, status: "accepted", color, width: 4, canDraw: true, canErase: true, rttMs: 38, mbps: 42, lastSeen: "" });
  await page.addInitScript(([url, parts]) => { localStorage.setItem("wb-mock-rt", url); window.__mockParts = parts; }, [rt.url, [part("amy", "Amy", "#dc2626", "iPad"), part("ben", "Ben", "#2563eb", "Chromebook")]]);
  await page.goto("http://localhost:4173/");
  await page.getByText("Start whiteboard").click();
  await page.waitForSelector("[data-page] canvas"); await sleep(800);
  const amy = pupil(rt.url, "amy"), ben = pupil(rt.url, "ben");
  await amy.ready(); await ben.ready(); await sleep(500);

  const box = await page.locator("[data-page] canvas").nth(1).boundingBox();
  const k = box.width / 1354;
  const cdp = await ctx.newCDPSession(page);
  const pen = (type, x, y, f = 0.6) => cdp.send("Input.dispatchMouseEvent", { type, x: box.x + x * k, y: box.y + y * k, button: "left", buttons: type === "mouseReleased" ? 0 : 1, clickCount: 1, pointerType: "pen", force: f });
  async function teacher(pts) {
    await pen("mousePressed", pts[0][0], pts[0][1], pts[0][2]);
    for (const p of pts.slice(1)) await pen("mouseMoved", p[0], p[1], p[2]);
    await pen("mouseReleased", pts.at(-1)[0], pts.at(-1)[1]); await sleep(40);
  }
  const colour = c => page.locator(`button[aria-label="Colour ${c}"]`).first().click();

  // Teacher: the question, axes and ticks in dark ink.
  await colour("#111827");
  for (const s of write("y = x² - 4x + 3", 90, 70, 4.6)) await teacher(s);
  await colour("#2563eb");
  for (const s of write("roots", 860, 120, 3.2)) await teacher(s);
  await colour("#111827");
  await teacher(line([[O[0] - 90, O[1]], [O[0] + 5.7 * U, O[1] + 1]], 30));
  await teacher(line([[O[0] + 5.7 * U - 14, O[1] - 9], [O[0] + 5.7 * U, O[1]], [O[0] + 5.7 * U - 14, O[1] + 9]], 6));
  await teacher(line([[O[0], O[1] + 2.4 * U], [O[0] + 1, O[1] - 5.6 * U]], 30));
  await teacher(line([[O[0] - 9, O[1] - 5.6 * U + 14], [O[0], O[1] - 5.6 * U], [O[0] + 9, O[1] - 5.6 * U + 14]], 6));
  for (let i = 1; i <= 4; i++) { const [tx, ty] = P(i, 0); await teacher(line([[tx, ty - 7], [tx, ty + 7]], 4)); for (const s of write(String(i), tx - 9, ty + 16, 2.6)) await teacher(s); }
  for (let j = 1; j <= 3; j++) { const [tx, ty] = P(0, j); await teacher(line([[tx - 7, ty], [tx + 7, ty]], 4)); for (const s of write(String(j), tx - 34, ty - 13, 2.6)) await teacher(s); }
  // The curve with the rainbow pattern pen.
  await page.locator('button[aria-label="Rainbow pen"]').first().click();
  const curve = []; for (let x = -0.35; x <= 4.36; x += 0.05) curve.push([...P(x, x * x - 4 * x + 3), 0.6]);
  await teacher(curve);

  // Pupils answer live.
  const [vx, vy] = P(2, -1);
  const ring = []; for (let a = 0; a <= Math.PI * 2.15; a += 0.12) ring.push([vx + Math.cos(a) * 26, vy + Math.sin(a) * 20]);
  await amy.stroke(ring);
  await amy.text(write("(2, -1)", vx + 40, vy + 14, 3.1));
  for (const r of [1, 3]) { const [rx, ry] = P(r, 0); const dot = []; for (let a = 0; a <= Math.PI * 2.1; a += 0.3) dot.push([rx + Math.cos(a) * 6, ry + Math.sin(a) * 6]); await ben.stroke(dot); }
  await ben.text(write("x = 1", 860, 200, 3.4));
  await ben.text(write("x = 3", 860, 270, 3.4));
  // Amy is still writing when the picture is taken: her live ink shows on the board.
  await amy.stroke(line([[vx + 40, vy + 75], [vx + 160, vy + 79]], 20), { finish: false });
  await sleep(500);
  await page.mouse.move(1400, 880);
  await page.screenshot({ path: `${OUT}/board.png` });

  // Pupils panel.
  await page.locator("button", { hasText: /^2$/ }).last().click(); await sleep(400);
  await page.screenshot({ path: `${OUT}/pupils.png` });
  await page.keyboard.press("Escape"); await page.locator("button", { hasText: /^2$/ }).last().click().catch(() => {}); await sleep(300);

  // Calculator, shared with pupils.
  await page.locator('button[aria-label="Calculator"]').click(); await sleep(600);
  for (const id of ["n2", "add", "n3", "mul", "n4", "eq"]) { const key = page.locator(`button[data-id="${id}"]`).first(); if (await key.count()) await key.click(); }
  await sleep(400);
  await page.screenshot({ path: `${OUT}/calculator.png` });
  await page.locator('button[aria-label="Calculator"]').click(); await sleep(300);

  // Settings with the pen test pad (pen tip, then the eraser end).
  await page.locator('button[aria-label="Pen and app settings"]').click(); await sleep(400);
  const pad = page.getByText("Touch here with the pen tip");
  await pad.scrollIntoViewIfNeeded();
  const pb = await pad.boundingBox();
  await cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", x: pb.x + 40, y: pb.y + 10, button: "left", buttons: 1, clickCount: 1, pointerType: "pen", force: 0.72 });
  for (let i = 1; i < 12; i++) await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: pb.x + 40 + i * 12, y: pb.y + 10 + Math.sin(i / 2) * 8, button: "left", buttons: 1, pointerType: "pen", force: 0.72 });
  await sleep(200);
  await page.screenshot({ path: `${OUT}/settings.png` });
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: pb.x + 180, y: pb.y + 10, button: "left", buttons: 0, clickCount: 1, pointerType: "pen" });
  await page.keyboard.press("Escape"); await page.locator('button[aria-label="Close"]').first().click().catch(() => {}); await sleep(300);

  // Update card.
  await page.evaluate(() => { window.__mockUpdate = { current: "1.0.6", latest: "1.0.7", available: true, installable: true, page: "", notes: "" }; });
  await page.locator('button[aria-label="Pen and app settings"]').click(); await sleep(300);
  await page.getByText("Check for updates now").click(); await sleep(400);
  await page.locator('button[aria-label="Close"]').first().click(); await sleep(400);
  const card = page.getByRole("status").filter({ hasText: "is available" });
  await card.screenshot({ path: `${OUT}/update.png` });

  await browser.close(); rt.close(); process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
