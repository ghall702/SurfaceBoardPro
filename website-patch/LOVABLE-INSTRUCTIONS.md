# Instructions for Lovable (website changes for the Windows app)

> **Status: done.** Lovable has made all of these changes (see `reference/docs/WHITEBOARD-API.md`). Kept for the record.

Paste the sections below into Lovable. Section 1 matters only if the "no Microsoft Edge" check could
ever reach the API. Section 2 is needed for Split view, Hangman and Student tools to save from the app.

---

## 1. Let the Whiteboard Pro Windows app through the "no Microsoft Edge" check

The Windows app ("Whiteboard Pro") is built on WebView2, which is the Edge engine. It never opens the
pupil pages (`/whiteboard`). It only calls the device-key API `/api/public/whiteboard/*`, and it makes
those calls from its own native code. So the pupil-page Edge block can't affect it. If any Edge check
runs on the API, or is added there later, it must let a request through when it shows all three of
these markers:

1. **User-Agent** starts with `GHTWhiteboardPro/1.0 (Windows; Surface Pen)` and has **no** `Edg/` token.
   The exact value is `GHTWhiteboardPro/1.0 (Windows; Surface Pen) WhiteboardProApp`. The app's own
   browser view uses the same User-Agent, so it doesn't report itself as Edge either.
2. **Header** `X-GHT-Client: whiteboard-pro-windows` on every request.
3. **Device key** `Authorization: Bearer ghwb_…`, a whiteboard device key that `verifyDeviceKey` accepts
   (a valid, unrevoked key from the Windows devices panel).

Rule for Lovable: **only marker 3 proves it is the app.** Markers 1 and 2 are labels that anyone could
copy into a browser. So:

- Never let markers 1 or 2 on their own skip the Edge check, or grant any access.
- Keep blocking Edge for pupils on `/whiteboard` exactly as now. A pupil who copies the User-Agent or
  header still has no valid `ghwb_` key, and pupil pages never accept one.
- On `/api/public/whiteboard/*`, don't apply any browser or Edge check at all. Every request there is
  already rejected with `401 unauthorized` unless it carries a valid device key.
- It's fine to log markers 1 and 2 (for example "request from Whiteboard Pro for Windows") to tell the
  app's traffic apart in logs and analytics.

---

## 2. Add `POST /split` to the whiteboard API (Split view, Hangman, Student tools)

The web Pro board saves split view, the Hangman state and the Student tools switches with the
`proSetSplit` server function. The device-key API has no equivalent, so in the Windows app those
features show live but aren't saved. Pupils' boards re-read the saved value every 2 seconds, so they
can flip back. Please add this case to `handleWhiteboardApi` in `src/lib/whiteboard/api.server.ts`,
next to `POST /eyes-on-me`, and add a row to `docs/WHITEBOARD-API.md`:

```ts
      case "POST /split": {
        const b = await body(req, z.object({
          on: z.boolean(), src: z.string().max(64).nullable(), work: z.string().max(64).nullable(),
          tools: z.object({ lasso: z.boolean(), protractor: z.boolean(), ruler: z.boolean(), hangmanTyping: z.boolean().optional(), zoom: z.boolean().optional() }).optional(),
          // public (masked) hangman state only: the answer never leaves the teacher's device until solved/revealed
          hm: z.object({ pattern: z.string().max(80), wrong: z.array(z.string().max(1)).max(30), guessed: z.array(z.string().max(1)).max(30), misses: z.number().int().min(0).max(20), deaths: z.number().int().min(0).max(30), done: z.boolean() }).nullable().optional(),
        }));
        if (b instanceof Response) return b;
        await db.from("wb_sessions").update({ split: b } as Any).eq("id", s.id);
        return json({ ok: true });
      }
```

This mirrors `proSetSplit` in `src/lib/whiteboard.functions.ts` exactly (same validation, same column),
following the AGENTS.md rule that the API and the Pro server functions change together.

Optional, for parity: a `POST /screen-events` endpoint mirroring `proLogScreenEvent`, so "Resize pages
to fit" from the app is recorded in the screen-size log. The app works fine without it.
