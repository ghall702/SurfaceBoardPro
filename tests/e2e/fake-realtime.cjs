// Minimal Supabase Realtime (Phoenix protocol v2) stand-in for sync tests: joins, heartbeats,
// broadcast relay (binary + JSON + REST fallback), and controls to drop or refuse connections.
const http = require("http");
const { WebSocketServer } = require("ws");

function start(port = 0) {
  const topics = new Map(); // topic -> Map(ws -> {self, joinRef})
  const stats = { joins: 0, relayed: 0, connects: 0 };
  let downUntil = 0;
  const server = http.createServer((req, res) => {
    if (req.method === "POST" && req.url.startsWith("/realtime/v1/api/broadcast")) {
      let b = ""; req.on("data", d => (b += d)); req.on("end", () => {
        if (Date.now() < downUntil) { res.writeHead(503); return res.end(); }
        try { for (const m of JSON.parse(b).messages || []) relay(null, "realtime:" + m.topic, m.event, Buffer.from(JSON.stringify(m.payload))); } catch {}
        res.writeHead(202, { "content-type": "application/json" }); res.end("{}");
      });
      return;
    }
    res.writeHead(404); res.end();
  });
  const wss = new WebSocketServer({ noServer: true });
  server.on("upgrade", (req, sock, head) => {
    if (Date.now() < downUntil) { sock.destroy(); return; }
    wss.handleUpgrade(req, sock, head, ws => wss.emit("connection", ws, req));
  });
  const sendJ = (ws, a) => ws.readyState === 1 && ws.send(JSON.stringify(a));
  function relay(from, topic, event, payloadBuf, encoding = 1, meta = Buffer.alloc(0)) {
    const subs = topics.get(topic); if (!subs) return;
    const t = Buffer.from(topic), e = Buffer.from(event);
    const head = Buffer.from([4, t.length, e.length, meta.length, encoding]);
    const frame = Buffer.concat([head, t, e, meta, payloadBuf]);
    for (const [ws, info] of subs) {
      if (ws === from && !info.self) continue;
      if (ws.readyState === 1) { ws.send(frame); stats.relayed++; }
    }
  }
  wss.on("connection", ws => {
    stats.connects++;
    ws.on("message", (data, isBinary) => {
      if (isBinary) {
        const b = Buffer.from(data);
        if (b[0] !== 3) return;
        const [jl, rl, tl, el, ml, enc] = [b[1], b[2], b[3], b[4], b[5], b[6]];
        let o = 7; o += jl; o += rl;
        const topic = b.subarray(o, o + tl).toString(); o += tl;
        const event = b.subarray(o, o + el).toString(); o += el;
        const meta = b.subarray(o, o + ml); o += ml;
        relay(ws, topic, event, b.subarray(o), enc, meta);
        return;
      }
      const [joinRef, ref, topic, event, payload] = JSON.parse(data.toString());
      if (topic === "phoenix" && event === "heartbeat") return sendJ(ws, [null, ref, "phoenix", "phx_reply", { status: "ok", response: {} }]);
      if (event === "phx_join") {
        if (!topics.has(topic)) topics.set(topic, new Map());
        topics.get(topic).set(ws, { self: Boolean(payload?.config?.broadcast?.self), joinRef });
        stats.joins++;
        return sendJ(ws, [joinRef, ref, topic, "phx_reply", { status: "ok", response: { postgres_changes: [] } }]);
      }
      if (event === "phx_leave") { topics.get(topic)?.delete(ws); return sendJ(ws, [joinRef, ref, topic, "phx_reply", { status: "ok", response: {} }]); }
      if (event === "broadcast") { relay(ws, topic, payload.event, Buffer.from(JSON.stringify(payload.payload))); return; }
      if (ref) sendJ(ws, [joinRef, ref, topic, "phx_reply", { status: "ok", response: {} }]);
    });
    ws.on("close", () => { for (const s of topics.values()) s.delete(ws); });
  });
  return new Promise(r => server.listen(port, "127.0.0.1", () => r({
    url: `http://127.0.0.1:${server.address().port}`, stats, topics,
    /** Kill every connection now, like Wi-Fi dropping. */
    drop() { for (const ws of wss.clients) ws.terminate(); for (const s of topics.values()) s.clear(); },
    /** Refuse all connections for ms (an outage), dropping current ones. */
    outage(ms) { downUntil = Date.now() + ms; this.drop(); },
    members(topic) { return topics.get(topic)?.size ?? 0; },
    close() { this.drop(); wss.close(); server.close(); },
  })));
}
module.exports = { start };
