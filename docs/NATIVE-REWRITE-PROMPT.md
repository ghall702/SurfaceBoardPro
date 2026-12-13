# Prompt for a new Claude Code project: native Whiteboard Pro (C# / WinUI 3)

Copy everything below the line into a new Claude Code session. Attach these repositories: **ghall702/SurfaceBoardPro** and **ghall702/NativeWrite**.

---

I'd like a **fully native Windows version** of my teaching whiteboard, "Whiteboard Pro". Write it in **C# with WinUI 3 and Win2D (.NET 8, Windows App SDK)**, the same stack as my NativeWrite project. **Do not use Electron, Tauri, WebView2 or any embedded browser.** My laptop is a Surface and can't handle heavy apps, so it must be light, start fast and ink with low latency.

## What already exists (use as the spec)

1. **ghall702/SurfaceBoardPro**, branch `claude/serene-carson-rq8c2a`, is a working Tauri + WebView2 version of this app. Treat it as the **behaviour spec**: the native app must do everything it does, look the same and talk to the website the same way. Read these files in particular:
   - `README.md`: the features, the reliability rules and the identification markers.
   - `reference/docs/WHITEBOARD-API.md`: the full website API (device-key REST at `https://georgehalltuition.com/api/public/whiteboard/*`, `Authorization: Bearer ghwb_…`), plus the realtime channels.
   - `src/lib/whiteboard/core.ts`: the board object format (strokes, shapes, text, images, pages), pens, pattern pens, the perfect-freehand stroke outline, and the colours. **Objects must be byte-compatible**, because students on the website see and edit the same board live.
   - `src/components/whiteboard/pro-board.tsx`: the teacher board (toolbar, pages, students, split, eyes-on-me, worksheets, calculator, hangman, PDF import/export, check-in indicator, outbox pill).
   - `src/components/whiteboard/board-page.tsx` and `src/lib/whiteboard/pen.ts`: the pen, eraser, touch and palm routing.
   - `src/lib/whiteboard/realtime.ts`: the self-healing Supabase Realtime broadcast channels and the send queue.
   - `src-tauri/src/lib.rs`: the durable outbox, the key in Credential Manager, keep-awake, and the close guard.
   - `src/components/calculator/*`, `src/lib/calculator/engine.ts`, `worksheet-panel.tsx`, `hangman.tsx`, `measure-overlays.tsx`, `export.ts`.
2. **ghall702/NativeWrite** is my native C# ink app. Reuse its patterns and code where they fit: `InputRouter.cs` (pen beats touch, palm rejection, one-finger pan, two-finger pinch), `InputSettings.cs`, `InkCanvasHost.cs` (Win2D low-latency inking), and its `.github/workflows/windows.yml` (CI packaging).

## Must-haves

- **Surface Pen**: the tip writes with pressure; the **eraser end rubs out** without changing the selected tool; the barrel button is configurable (eraser / lasso / nothing). Use WinUI pointer input (`PointerDeviceType.Pen`, `IsEraser`, `IsBarrelButtonPressed`, `Pressure`, and intermediate points) for low-latency ink.
- **Touch is never ink**: one finger pans, two fingers pinch-zoom, palms are rejected (pen inking, pen in range in the last second, under 250 ms after pen-up, or a contact over 50 px). Optional setting: "finger draws". The mouse draws with the left button and pans with the middle button.
- **Reliability, exactly as the existing app does it**:
  - A **heartbeat every 30 seconds** (GET /status), plus a check-in on resume, on network return, and on wake from sleep.
  - A **durable on-disk outbox** for every write. Sends are sequential, with backoff from 1 s to 8 s. 2xx means done. 401 pauses and asks for the key again. 409 drops the op (the session has gone). 400, 404, 413 and 422 are dropped. Network errors and 5xx retry forever. It survives a crash or restart.
  - **Resync** from GET /state, merged with ops still pending in the outbox.
  - The UI shows "Saving N…" / "Offline · N waiting" and a check-in indicator.
  - Closing with unsent ops warns first.
  - Keep the screen awake during a lesson (`SetThreadExecutionState`).
- **Security**: the `ghwb_` device key is stored in **Windows Credential Manager** only. It is never written to logs or settings files.
- **Identification, so the website still blocks Edge for students but lets this app through**. Send these on every request (HTTP and the realtime websocket):
  - User-Agent `GHTWhiteboardPro/1.0 (Windows; Surface Pen) WhiteboardProApp`, with no `Edg/` in it.
  - Header `X-GHT-Client: whiteboard-pro-windows`.
  - The device key is the only real proof of identity.
- **Realtime**: join the same Supabase Realtime broadcast channels (the names come from GET /state; there is a `channelFor` template per participant). Use the official `Supabase.Realtime` C# client or a small Phoenix-websocket client. Auto-rejoin when a channel drops.
- **Rendering must match the web**: port perfect-freehand (stroke outline from pressure points) and the pattern pens (rainbow and the others in `core.ts`) to C#/Win2D, so a stroke looks identical on the website and in the app.
- **Feature parity**: pens and highlighter, the pattern pens, shapes and straightening, the lasso select/move, the eraser, text, images, multiple pages, PDF import (render pages with `Windows.Data.Pdf`), PDF export (a save dialog; cancelling must not end the lesson), the students panel and per-student views, allow-all-drawing, eyes-on-me, split, worksheets (list, upload, edit questions, delete, Feed to Copilot), the Casio-style calculator synced to students, hangman, measure overlays, the net-quality bar, and the settings dialog with the "Test your pen" pad.
- **Automatic updates**, as NativeWrite and the current app do them. Check `releases/latest` of this repo on start and from Settings, ask before installing, verify the download against GitHub's SHA-256 digest, wait for the outbox to empty, install silently and relaunch. Copy `src-tauri/src/updater.rs` and NativeWrite's `Updater.cs`/`ReleaseInfo.cs`. Use version numbers above the Tauri app's (e.g. 2.0.N), so the native app is offered as an upgrade.
- **First run**: paste the device key (and an optional server address), verify it with GET /whoami, then show the idle screen to start a lesson. Auto-retry every 5 s when offline.

## How to work

1. Read both repos first. Then write `PLAN.md`: the project layout, which NativeWrite code you're reusing, the C# libraries you'll use (keep it to the minimum), and a milestone list.
2. Build in milestones. Commit and push after each one:
   1. The app shell, key setup and Credential Manager.
   2. The API client and durable outbox, with unit tests.
   3. The Win2D canvas, pen/eraser/touch routing and perfect-freehand.
   4. Realtime sync with the website. Strokes must round-trip both ways.
   5. The heartbeat, resync and status UI.
   6. The remaining tools and panels.
   7. Packaging.
3. Write **xUnit tests** for the outbox rules, the input routing (pen, eraser, palm and gesture decisions), perfect-freehand output against values taken from the JS version, and the object JSON round-trip against samples from `core.ts`.
4. Add **GitHub Actions** (based on NativeWrite's workflow) that build and test on `windows-latest` and package **x64 and ARM64** (my Surface may be ARM). Produce an MSIX, or an unpackaged self-contained zip plus an installer, and attach them to a release on `v*` tags.
5. You're on Linux, so you can't run WinUI. Keep the core logic (API, outbox, routing, geometry, JSON) in a plain `net8.0` class library so it builds and tests on Linux. Let CI on Windows verify the UI project.
6. Don't change the website. If something needs the website to change, write it in `website-patch/LOVABLE-INSTRUCTIONS.md` and tell me.
7. Don't use the real Microsoft Copilot logo unless I supply the file. Use a neutral placeholder.
