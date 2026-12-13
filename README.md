# Whiteboard Pro for Windows

The George Hall Tuition live lesson whiteboard (Pro / teacher board) as a light Windows app, built for
the **Surface Pen**:

| You do | The board does |
|---|---|
| Write with the pen tip | Draws with the selected tool, with real pen pressure |
| Rub with the back of the pen (eraser end) | Rubs out, whatever tool is selected. No need to switch tools. |
| Hold the side (barrel) button | Rubs out while held (can be changed to *Lasso* or *Nothing* in Settings) |
| Drag one finger | Scrolls the board. Fingers never draw (unless *Finger draws* is turned on). |
| Pinch with two fingers | Zooms in and out |
| Rest your palm while writing | Ignored |
| Use a mouse | Draws with the left button, middle button scrolls |

Everything else is the website's own whiteboard code, so it looks and behaves the same: pages and
backgrounds, pens (including pattern pens), highlighter, shapes, text, blinder, laser, lasso, ruler and
protractor, PDFs and pictures (including *Feed to Copilot*), Copilot worksheets, all six pattern pens, pupils joining and permissions, Eyes on me, split
view, Hangman, connection bar, and Save as PDF & End.

## How it's built

* **Tauri 2 + WebView2.** The app is a small native Windows program (a few MB). It draws the board
  with the WebView2 engine that already ships with Windows 10 and 11, so it doesn't bundle a browser.
  WebView2 reads the Surface Pen through Windows Ink, so pressure, the eraser end and the barrel button
  arrive straight from the digitiser.
* **Same code as the website.** `src/lib/whiteboard/core.ts`, the board page, overlays, Hangman and
  the Pro board come from the Lovable project. The website's server functions are replaced by the
  device-key API (`docs/WHITEBOARD-API.md`), and the board talks to pupils over the same Supabase
  Realtime channels as the website.
* **Pen routing** (`src/lib/whiteboard/pen.ts`) is ported from NativeWrite's `InputRouter`: pen beats
  touch, palms are rejected (pen writing or hovering, just lifted, or a large contact), one finger
  scrolls, two fingers zoom. Windows' low-latency *delegated ink trail* draws ink right under the pen tip.

## Reliability

* **Heartbeat:** the app checks in with the website every **30 seconds** (the heart icon at the top
  right shows when it last did). If the board was ended on the website, or closed after 12 hours
  unused, the app says so.
* Exactly like the website, it also polls pupils every 2 s, pings each pupil every 3 s, measures your
  own connection every 5 s, and rejoins realtime channels by itself after any drop.
* **Nothing is lost.** Every change is written to a queue on disk *before* it is sent. Changes are
  sent in order and retried (1 s → 8 s backoff) until the website accepts them, through Wi-Fi drops,
  sleep, or closing the app. A "Saving…" or "Offline · N waiting" pill shows when anything is
  waiting.
* **After any gap** (back online, waking from sleep, a missed heartbeat) the board reloads from the
  website, re-applies anything still waiting, and tells pupils to reload.
* The screen is kept awake while a board is open.

## First run

1. Install with `WhiteboardPro-…-setup.exe`. Use **x64** for most Surfaces, or **arm64** for
   Snapdragon (Surface Pro X, Surface Pro 11th edition, Surface Laptop 7).
2. On the website's Pro whiteboard, open **Windows devices** (key button next to Worksheets), name the
   Surface, click **Generate key**.
3. Paste the key (`ghwb_…`) into the app. It's stored in Windows Credential Manager.
4. Open ⚙ **Pen & app settings** and use **Test your pen** to check the tip, eraser end and fingers.

## How the app identifies itself (for the website's Edge check)

See `website-patch/LOVABLE-INSTRUCTIONS.md`. In short: User-Agent
`GHTWhiteboardPro/1.0 (Windows; Surface Pen) WhiteboardProApp` (no `Edg/`), header
`X-GHT-Client: whiteboard-pro-windows`, and a valid `ghwb_` device key. Only the key is proof.

## Known differences from the website

* Split view, Hangman, Student tools, the Calculator, worksheet editing and deleting, and the
  "Resize pages to fit" screen log all work and save through the device-key API.
* Device keys are created on the website, not in the app.
* The **Copilot logo** file (`src/assets/copilot-logo.svg`) is a placeholder, because the real one
  wasn't in the Lovable export. Copy the website's `src/assets/copilot-logo.svg` over it to use the real one.
* A native C# rewrite is planned. The prompt for it is in `docs/NATIVE-REWRITE-PROMPT.md`.

## Automatic updates

Every successful push builds a GitHub release (`v1.0.<build number>`) with the installers attached.
When the app opens (and from **Settings › Check for updates now**), it checks
`github.com/ghall702/SurfaceBoardPro/releases/latest`. If there's a newer version, a card offers
**Update now / Skip this version / Later**. Nothing installs without a click.

Update now:
1. Waits until every drawing has reached the website.
2. Downloads the setup .exe for this machine (x64 or ARM64).
3. Checks it against the SHA-256 that GitHub publishes, and refuses it if it doesn't match.
4. Runs it passively, which replaces the app and reopens it. A lesson in progress reopens on its own.

A portable copy opens the download page instead. Automatic checks can be turned off in Settings.

The repository must be **public**, or the app can't see its releases.

## Building

Every push to GitHub builds the Windows installers (x64 and arm64) in GitHub Actions. Download them
from the run's **Artifacts**. Pushing a `v*` tag also attaches them to a GitHub Release.

To build on a Windows PC: install Node 22 and Rust, then

```bash
npm ci
```

```bash
npx tauri build
```

`npm run dev` runs the board in an ordinary browser against an in-memory stand-in for the website, for
development and automated tests. `npm test` runs the unit tests.

`reference/` holds the Lovable bundle's README and API spec for reference.
