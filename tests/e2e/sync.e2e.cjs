// Run: npm run build && npx vite preview --port 4173, then npm run test:sync
// End-to-end live sync test: Whiteboard Pro (the app's board, in Chromium) + two simulated pupils
// using the real Supabase Realtime client, through a local Realtime server that can drop and fail.
const { chromium } = require("playwright");
const { start } = require("./fake-realtime.cjs");
const { createClient } = require("@supabase/supabase-js");

const results = [];
const check = (name, ok, extra = "") => { results.push({ name, ok }); console.log(`${ok ? "PASS" : "FAIL"}  ${name}${extra ? "  — " + extra : ""}`); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function until(fn, ms = 15000, step = 50) { const t = Date.now(); while (Date.now() - t < ms) { if (await fn()) return Date.now() - t; await sleep(step); } return -1; }

/** A pupil's board: same channel name and settings as the website's student board. */
function pupil(rtUrl, id) {
  // (Node's realtime client doesn't always reconnect its socket after an outage, so the simulated
  // pupil starts a fresh client each time; the board under test uses the browser one, unchanged.)
  const mk = () => createClient(rtUrl, "mock", { auth: { persistSession: false, autoRefreshToken: false }, realtime: { params: { eventsPerSecond: 60 } } });
  let client = mk();
  const got = []; let ch; let subscribed = false; let joins = 0; let dead = false;
  const open = () => {
    const c = client.channel(`wb-mock-${id}`, { config: { broadcast: { self: false, ack: false } } });
    c.on("broadcast", { event: "m" }, ({ payload }) => got.push({ at: Date.now(), ...payload }));
    c.subscribe(st => {
      if (c !== ch || dead) return;
      subscribed = st === "SUBSCRIBED";
      if (subscribed) { joins++; c.send({ type: "broadcast", event: "m", payload: { t: "orientation", portrait: false, vw: 1180, vh: 820 } }); }
      if (st === "CHANNEL_ERROR" || st === "TIMED_OUT" || st === "CLOSED") { if (c.retrying) return; c.retrying = true; setTimeout(() => { if (dead) return; const old = client; ch = undefined; old.removeAllChannels().finally(() => { old.realtime.disconnect(); if (dead) return; client = mk(); open(); }); }, 1000); }
    });
    ch = c;
  };
  open();
  return {
    id, got, get subscribed() { return subscribed; }, get joins() { return joins; },
    send: m => ch && ch.send({ type: "broadcast", event: "m", payload: m }),
    /** Writes a stroke the way the student board does: ink batches every 30 ms, then end. */
    async write(strokeId, n = 12, opts = {}) {
      let reset = true;
      for (let i = 0; i < n; i++) {
        const pts = [0, 1, 2].map(k => [200 + (i * 3 + k) * 8, 300 + Math.sin((i * 3 + k) / 4) * 40, 0.5]);
        this.send({ t: "ink", id: strokeId, page: "p1", color: opts.color ?? "#e11d48", pts, end: false, reset: reset || undefined }); reset = false;
        if (opts.midway && i === Math.floor(n / 2)) await opts.midway();
        await sleep(30);
      }
      this.send({ t: "ink", id: strokeId, page: "p1", color: opts.color ?? "#e11d48", pts: [], end: true });
    },
    close() { dead = true; return client.removeAllChannels(); },
  };
}

(async () => {
  const rt = await start();
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 }, deviceScaleFactor: 1, bypassCSP: true });
  const errors = []; page.on("pageerror", e => errors.push(String(e)));
  const mkPart = (id, name, color) => ({ id, name, device: "iPad", status: "accepted", color, width: 4, canDraw: true, canErase: true, rttMs: null, mbps: null, lastSeen: "" });
  await page.addInitScript(([url, parts]) => { localStorage.setItem("wb-mock-rt", url); window.__mockParts = parts; }, [rt.url, [mkPart("stu1", "Amy", "#e11d48"), mkPart("stu2", "Ben", "#2563eb")]]);
  for (let i = 0; i < 30; i++) { try { await page.goto("http://localhost:4173/"); break; } catch { await sleep(500); } }
  await page.getByText("Start whiteboard").click();
  await page.waitForSelector("[data-page] canvas");
  const dbg = () => page.evaluate(() => ({ objects: window.__wbDebug.objects().map(o => ({ id: o.id, owner: o.owner, color: o.color, n: o.pts?.length })), live: window.__wbDebug.live() }));
  const mockLog = () => page.evaluate(() => window.__mockLog.map(l => `${l.method} ${l.path}`));

  // 1. Teacher joins a channel per accepted pupil.
  const amy = pupil(rt.url, "stu1"), ben = pupil(rt.url, "stu2");
  let t = await until(() => rt.members("realtime:wb-mock-stu1") === 2 && rt.members("realtime:wb-mock-stu2") === 2 && amy.subscribed && ben.subscribed);
  check("Teacher and both pupils connected to each pupil's channel", t >= 0, `${t} ms`);

  // 2. Pupil's join reaches the teacher, who answers (calculator state on join/orientation).
  t = await until(() => amy.got.some(m => m.t === "calcon"));
  check("Pupil hears from the teacher straight after joining", t >= 0);

  // 3. LIVE: teacher sees Amy's stroke while she is still writing.
  let seenLiveAfter = -1; const t0 = Date.now();
  await amy.write("amy-1", 14, { midway: async () => { const ms = await until(async () => (await dbg()).live.includes("amy-1"), 2000, 10); seenLiveAfter = ms; await page.screenshot({ path: require("path").join(require("os").tmpdir(), "live-mid-stroke.png") }); } });
  check("Teacher sees a pupil's writing live, mid-stroke", seenLiveAfter >= 0, `visible within ${seenLiveAfter} ms of the latest points`);
  t = await until(async () => (await dbg()).objects.some(o => o.id === "amy-1" && o.owner === "stu1"));
  const amy1 = (await dbg()).objects.find(o => o.id === "amy-1");
  check("Pupil's finished stroke stays on the teacher's board", t >= 0, `${amy1?.n} points, colour ${amy1?.color}, owner ${amy1?.owner}`);
  check("All points arrived (14 batches × 3)", amy1?.n === 42, `${amy1?.n}`);

  // 4. The other pupil sees Amy's ink live too (teacher relays it).
  t = await until(() => ben.got.some(m => m.t === "ink" && m.id === "amy-1" && m.owner === "stu1"));
  const benEnd = await until(() => ben.got.some(m => m.t === "ink" && m.id === "amy-1" && m.end));
  check("Other pupils see that writing live (relayed by the teacher)", t >= 0 && benEnd >= 0);

  // 5. Teacher writes with the pen: pupils get live ink, and it is saved to the website.
  const canvas = page.locator("[data-page] canvas").nth(1); const box = await canvas.boundingBox();
  const cdp = await page.context().newCDPSession(page);
  const P = (type, x, y) => cdp.send("Input.dispatchMouseEvent", { type, x, y, button: "left", buttons: type === "mouseReleased" ? 0 : 1, clickCount: 1, pointerType: "pen", force: 0.6 });
  const before = amy.got.length;
  await P("mousePressed", box.x + 300, box.y + 400);
  for (let i = 1; i <= 15; i++) { await P("mouseMoved", box.x + 300 + i * 15, box.y + 400 + i * 4); await sleep(16); }
  const liveDuring = amy.got.slice(before).filter(m => m.t === "ink" && !m.end).length;
  await P("mouseReleased", box.x + 525, box.y + 460);
  t = await until(() => amy.got.slice(before).some(m => m.t === "ink" && m.end) && ben.got.some(m => m.t === "ink" && m.owner === "pro" && m.end));
  check("Pupils see the teacher's pen writing live", liveDuring > 0 && t >= 0, `${liveDuring} live batches before pen-up`);
  t = await until(async () => (await mockLog()).includes("POST /objects"));
  check("Teacher's stroke is saved to the website", t >= 0);

  // 6. Connection quality pings answer.
  amy.send({ t: "ping", ts: 123 });
  t = await until(() => amy.got.some(m => m.t === "pong" && m.ts === 123));
  check("Ping/pong between pupil and teacher (connection bars)", t >= 0, `${t} ms`);

  // 7. Wi-Fi blip: every realtime connection is cut.
  const amyJoins = amy.joins;
  rt.drop();
  t = await until(() => rt.members("realtime:wb-mock-stu1") === 2 && rt.members("realtime:wb-mock-stu2") === 2 && amy.joins > amyJoins, 30000);
  check("After a dropped connection, everyone reconnects by themselves", t >= 0, `${t} ms`);
  // (The teacher also sends "resync" when it rejoins; a pupil who rejoins later reloads by itself,
  // as the website's student board does on every rejoin, so that message is a bonus, not relied on.)
  await amy.write("amy-2", 6);
  t = await until(async () => (await dbg()).objects.some(o => o.id === "amy-2"));
  check("Live writing works again after the blip", t >= 0, `${t} ms`);

  // 8. Longer outage (10 s with no realtime at all), then back.
  rt.outage(10000);
  await sleep(10500);
  t = await until(() => rt.members("realtime:wb-mock-stu1") === 2 && rt.members("realtime:wb-mock-stu2") === 2 && amy.subscribed && ben.subscribed, 30000);
  check("After a 10 s outage, everyone is back", t >= 0, `${t} ms after the server returned`);
  await ben.write("ben-1", 6, { color: "#2563eb" });
  t = await until(async () => (await dbg()).objects.some(o => o.id === "ben-1" && o.owner === "stu2"));
  check("Live writing works again after the outage", t >= 0, `${t} ms`);

  // Pupils' boards save their own strokes on the website; the stand-in website stores them the same way.
  await page.evaluate(() => { for (const o of window.__wbDebug.objects()) if (o.owner && o.owner !== "pro") window.__mockObjects.set(o.id, o); });

  // 9. Pupil without permission to draw: teacher sees it, but it isn't kept or relayed.
  await page.evaluate(() => { window.__mockParts = window.__mockParts.map(p => p.id === "stu2" ? { ...p, canDraw: false } : p); });
  await sleep(2600); // the teacher refreshes the pupil list every 2 s
  const amyBefore = amy.got.length;
  await ben.write("ben-locked", 6, { color: "#2563eb", midway: async () => { const ms = await until(async () => (await dbg()).live.includes("ben-locked"), 2000, 10); check("Locked pupil's writing still shows live to the teacher", ms >= 0); } });
  await sleep(2000);
  const d = await dbg();
  check("…but it isn't kept", !d.objects.some(o => o.id === "ben-locked") && !d.live.includes("ben-locked"));
  check("…and other pupils don't see it", !amy.got.slice(amyBefore).some(m => m.id === "ben-locked"));

  // 10. Pupil rubs out their own stroke.
  amy.send({ t: "erase", ids: ["amy-1"] });
  t = await until(async () => !(await dbg()).objects.some(o => o.id === "amy-1"));
  check("Pupil rubbing out their own writing removes it for the teacher", t >= 0);
  t = await until(() => ben.got.some(m => m.t === "del" && m.ids?.includes("amy-1")));
  check("…and for the other pupils", t >= 0);

  // 11. Heartbeat: checks in with the website every 30 s; goes "Offline" and recovers by itself.
  const statusCalls = async () => (await mockLog()).filter(l => l === "GET /status").length;
  const s0 = await statusCalls();
  t = await until(async () => (await statusCalls()) > s0, 33000, 250);
  check("Heartbeat checks in with the website (every 30 s)", t >= 0, `next check-in after ${(t / 1000).toFixed(1)} s`);
  await page.evaluate(() => { window.__mockOffline = true; });
  t = await until(async () => (await page.getByText(/Offline ·/).count()) > 0, 33000, 250);
  check("Website unreachable: the board shows Offline", t >= 0, `${(t / 1000).toFixed(1)} s`);
  const states0 = (await mockLog()).filter(l => l === "GET /state").length;
  await page.evaluate(() => { window.__mockOffline = false; });
  t = await until(async () => (await mockLog()).filter(l => l === "GET /state").length > states0 && (await page.getByText(/Offline ·/).count()) === 0, 33000, 250);
  check("Website back: the board checks in, reloads from the website and clears Offline", t >= 0, `${(t / 1000).toFixed(1)} s`);
  t = await until(() => amy.got.some(m => m.t === "resync" && m.at > Date.now() - 5000), 5000);
  check("…and tells pupils to resync", t >= 0);
  const after = await dbg();
  check("Board content intact after all of that", after.objects.some(o => o.id === "amy-2") && after.objects.some(o => o.id === "ben-1"), `${after.objects.length} objects`);

  check("No errors in the board", errors.length === 0, errors.slice(0, 3).join(" | "));
  await page.screenshot({ path: require("path").join(require("os").tmpdir(), "after.png") });
  await amy.close(); await ben.close(); await browser.close(); rt.close();
  const failed = results.filter(r => !r.ok).length;
  console.log(`\n${results.length - failed}/${results.length} passed`);
  process.exit(failed ? 1 : 0);
})().catch(e => { console.error(e); process.exit(2); });
