# George Hall Tuition — Whiteboard API (for a Windows pen app)

Base URL: `https://georgehalltuition.com/api/public/whiteboard`
All responses are JSON with `Cache-Control: no-store`. Errors are `{ "error": string, "code": string }`.

## 1. Authentication
1. On the website whiteboard (Pro), click the key button next to **Worksheets**, then go to **Windows devices**, name the device and click **Generate key**.
2. The key looks like `ghwb_` followed by 43 URL-safe characters. It is shown **once**. Store it in Windows Credential Manager (DPAPI), never in plain text.
3. Send it on every request: `Authorization: Bearer ghwb_…`
4. A key grants **whiteboard Pro access only** (not Admin Tools, notes or recordings). Revoked keys return `401 unauthorized` straight away.

| HTTP | code | Meaning |
|---|---|---|
| 400 | invalid_body | Body failed validation (message lists the fields) |
| 401 | unauthorized | Missing / wrong / revoked key |
| 404 | not_found | Unknown endpoint, pupil or worksheet |
| 409 | no_session | No board open — call `POST /session` |
| 500 | server_error / save_failed / start_failed | Retry with backoff |

## 2. Endpoints
| Method & path | Body | Returns |
|---|---|---|
| GET `/whoami` | – | `{ device, access: "whiteboard-pro" }` |
| GET `/status` | – | `{ active, sessionId }` |
| POST `/session` | – | `{ sessionId, created }` (reuses an open board; otherwise clears old boards and starts fresh) |
| DELETE `/session` | – | Ends and deletes the board for everyone |
| GET `/state` | – | Full board: `pages, currentPage, allLocked, eyesOnMe, split, objects, participants, realtime` |
| GET `/participants` | – | `{ participants }` (pending + accepted) |
| PATCH `/participants/{id}` | `{ status?: "accepted"\|"declined"\|"removed", color?: "#rrggbb", width?: 1–40, canDraw?, canErase? }` | `{ participant }` |
| POST `/drawing` | `{ canDraw }` | Lock / unlock every pupil |
| PUT `/pages` | `{ pages: Page[], currentPage? }` | Replaces the page list; objects on removed pages are deleted |
| POST `/current-page` | `{ page }` | Moves everyone to a page |
| POST `/objects` | `{ objects: Obj[] }` (≤500) | Upsert. Existing owners are kept; new objects belong to `"pro"` |
| POST `/objects/delete` | `{ ids }` (≤2000) | Deletes any objects (Pro can rub out pupils' ink) |
| POST `/pages/clear` | `{ page }` | `{ removed: ids }` |
| POST `/eyes-on-me` | `{ on }` | Pupils see "Listen & watch" and can't draw |
| POST `/split` | `{ on, src, work, tools?, hm? }` — same rules as the website's split: `src`/`work` page ids (≤64 chars or null), `tools` `{ lasso, protractor, ruler, hangmanTyping?, zoom? }`, `hm` masked hangman only `{ pattern, wrong[], guessed[], misses, deaths, done }` or null | Sets the pupils' split view. Returns `{ ok: true }`; 409 `no_session` with no board |
| POST `/screen-events` | `{ kind: "fit" \| "unfit", w, h }` (screen size in px, 1–20000) | Logs "Resize pages to fit" (`fit`) or reset (`unfit`) in the screen log with the resulting page size; device recorded as "Whiteboard Pro (<key label>)". Returns `{ ok: true }` |
| POST `/worksheets/{id}/questions` | `{ questions: [{ number, parts[], pieces: [{ page, x, y, w, h }] }] }` (x/y/w/h are 0–1 fractions of the page, ≤80 questions, ≤10 pieces each) | Replaces the worksheet's question boxes, like the pencil editor. Returns `{ ok: true }`; 404 if unknown |
| DELETE `/worksheets/{id}` | — | Deletes the worksheet and its stored page images. Returns `{ ok: true }` |
| GET `/worksheets` | – | `{ worksheets: [{ id, title, questions, pages, createdAt }] }` |
| GET `/worksheets/{id}` | – | `{ id, title, method, pages: [{ w, h, url }], questions }` — `url`s are signed for 10 minutes |
| POST `/worksheets` | `{ title, pages: [{ jpeg: "data:image/jpeg;base64,…", w, h, items }] }` | `{ id, count, method, note }` |

## 3. Data shapes
Page coordinates: default page is **1354 × 794** units (`PAGE_W`/`PAGE_H` in `src/lib/whiteboard/core.ts`; the shape "Resize pages to fit" gives an iPad at 1180 × 692). Pages may carry their own `w`/`h` (300–4000) after a fit; always read `page.w ?? 1354` and `page.h ?? 794`. Origin top-left. Rulers/protractors keep A4 scale: 1123 units = 297 mm.
```ts
type Page = { id: string; bg: "grid"|"plain"|"lines"|"dots"|string; img?: string; color?: "#rrggbb"; w?: number; h?: number };
type Pt = [x: number, y: number, pressure: number /* 0–1 */];
type Stroke = { kind: "stroke"; id: string; page: string; z: number; pts: Pt[]; color: string; width: number; hl?: boolean };
// color may be "#rrggbb" or a pattern pen: "pattern:rainbow" | "pattern:green" | "pattern:lavender" | "pattern:mint" | "pattern:galaxy" | "pattern:gold" (colours run along the stroke; galaxy pens add fixed sparkles — see drawPattern in core.ts)
type Image = { kind: "image"; id; page; z; x; y; w; h; src: "data:image/…"; rot?: number; locked?: boolean };
type Shape = { kind: "shape"; id; page; z; shape: string; x; y; w; h; color; width; rot? };
type Text  = { kind: "text";  id; page; z; x; y; w; h; text: string; color; size: number };
```
Use unique ids (e.g. `k` + 10 random hex for strokes, `i…` for images). `z` = `Date.now()` keeps draw order. Round points to 0.1 and pressure to 0.01.

## 4. Realtime (live ink and instant updates)
`GET /state` returns `realtime: { url, anonKey, event: "m", channelFor: "wb-<secret>-{participantId}" }`.
There is one private broadcast channel **per accepted pupil**. Use any Supabase Realtime client (JS, or `supabase-csharp` / `realtime-csharp` on Windows):
```js
const ch = client.channel(`wb-${secret}-${pupilId}`, { config: { broadcast: { self: false } } });
ch.on("broadcast", { event: "m" }, ({ payload }) => handle(payload)).subscribe();
ch.send({ type: "broadcast", event: "m", payload: { t: "ink", ... } });
```
Join a channel for every accepted pupil and send each message to all of them. Messages (`payload.t`):

| t | Direction | Fields |
|---|---|---|
| `ink` | both | `id, page, pts (new points only), color, width, hl?, end?, reset?` — send every ~30 ms while drawing, `end: true` on pen-up |
| `obj` | both | `objs` — created/moved objects (strip big `src` over 200 KB and send `resync` instead) |
| `del` | Pro → pupils | `ids` — removed objects |
| `erase` | pupil → Pro | `ids` — the pupil rubbed out their own ink (already saved by the server) |
| `page` | Pro → pupils | `current` |
| `resync` | Pro → pupils | pupils reload state from the server |
| `eyes`, `pen`, `split`, `view`, `laser`, `calcon`, `calc` | Pro → pupils | as on the website |
| `ping` / `pong` | both | `ts` |
| `orientation` | pupil → Pro | `portrait, vw, vh` |

Order for a reliable stroke: broadcast `ink` live → on pen-up `POST /objects` → then broadcast `obj` (or rely on the `ink` `end`). For erasing: remove locally → broadcast `del` → `POST /objects/delete`. If a REST call fails, keep it in a local queue and retry in order (see §6).

## 5. Pen and eraser on a Surface
Use Windows Ink (`PointerPoint` / `InkCanvas`, or WM_POINTER). Pen tip → stroke with `Properties.Pressure` as the third value. Eraser end: `PointerPoint.Properties.IsEraser` (or `IsInverted`) → hit-test objects whose points are within `max(12, width)` units of the eraser path, then delete as above. Barrel button → optionally switch to lasso. Map screen → page units by `pageX = (screenX - pageLeft) / scale`.

## 6. Reliability checklist
- One sequential retry queue for writes (exponential backoff up to 8 s). Never drop a write.
- On reconnect: `GET /state`, replace local state, keep only strokes still waiting in the queue.
- Rejoin realtime channels automatically after CLOSED / CHANNEL_ERROR / TIMED_OUT.
- Poll `GET /participants` every 3 s to join channels for new pupils and leave removed ones.
- A board closes quietly after 12 hours unused; `409 no_session` means start a new one.

## 7. Worksheets
Upload: render each PDF page to a JPEG (longest side ~1800 px) and extract the text layer as `items: [{ s, x, y, w, h }]` in PDF points with **y measured from the top** (baseline). The server finds questions from the text (White Rose style: numbers in the left gutter, a)/b) parts, two halves per landscape page, questions carried over halves/pages). If the sheet has no text, it falls back to George's chosen OpenAI model.

Each question: `{ number: "3", parts: ["a","b","c","d"], pieces: [{ page, x, y, w, h }] }` — fractions of the page, in reading order. To insert: crop each piece from `pages[page].url`, stack them top to bottom with a 12 px gap, and add the result as an `image` object.

## 8. Example (curl)
```bash
KEY=ghwb_...
curl -H "Authorization: Bearer $KEY" https://georgehalltuition.com/api/public/whiteboard/status
curl -X POST -H "Authorization: Bearer $KEY" https://georgehalltuition.com/api/public/whiteboard/session
curl -X POST -H "Authorization: Bearer $KEY" -H "Content-Type: application/json" \
  -d '{"objects":[{"kind":"stroke","id":"k0a1b2c3d4e","page":"<pageId>","z":1765580000000,"pts":[[100,100,0.5],[300,200,0.6]],"color":"pattern:rainbow","width":4}]}' \
  https://georgehalltuition.com/api/public/whiteboard/objects
```


## Browser checks and client identification
The Windows app sends `User-Agent: GHTWhiteboardPro/1.0 (Windows; Surface Pen) WhiteboardProApp` and `X-GHT-Client: whiteboard-pro-windows`. These are informational only and never grant or bypass anything — anyone can copy them. `/api/public/whiteboard/*` applies no Edge or browser check; the only proof of access is a valid `Authorization: Bearer ghwb_…` device key. The Edge block on pupil pages is unchanged.
