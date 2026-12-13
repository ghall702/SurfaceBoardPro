# Whiteboard Pro for Windows

The George Hall Tuition live-lesson whiteboard (the Pro / teacher board) as a light Windows app,
built for the **Surface Pen**: the tip writes, the back of the pen rubs out, and fingers scroll and zoom.

<p>
  <a href="https://github.com/ghall702/SurfaceBoardPro/releases/latest/download/WhiteboardPro-x64-setup.exe"><img alt="Download for Windows (x64)" src="https://img.shields.io/badge/Download%20for%20Windows-x64-2563eb?style=for-the-badge"></a>
  <a href="https://github.com/ghall702/SurfaceBoardPro/releases/latest/download/WhiteboardPro-arm64-setup.exe"><img alt="Download for Windows (ARM64)" src="https://img.shields.io/badge/Download%20for%20Windows-ARM64-475569?style=for-the-badge"></a>
  <a href="https://github.com/ghall702/SurfaceBoardPro/releases/latest"><img alt="Latest release" src="https://img.shields.io/github/v/release/ghall702/SurfaceBoardPro?style=for-the-badge&label=latest"></a>
</p>

**x64** suits most Surfaces. Choose **ARM64** for Snapdragon models (Surface Pro X, Surface Pro 11th
Edition, Surface Laptop 7th Edition). Once it's installed, the app keeps itself up to date.

![A lesson on Whiteboard Pro: the teacher's graph in rainbow pen, with two pupils' answers arriving live](docs/screenshots/board.png)

## The Surface Pen

| You do | The board does |
|---|---|
| Write with the pen tip | Draws with the selected tool, with real pen pressure |
| Rub with the back of the pen | Rubs out, whatever tool is selected, with no switching |
| Hold the side button | Rubs out while held (or *Lasso*, or nothing: your choice in Settings) |
| Drag one finger | Scrolls. Fingers never draw unless you turn on *Finger draws*. |
| Pinch with two fingers | Zooms |
| Rest your palm while writing | Ignored |
| Use a mouse | Left button draws, middle button scrolls |

Everything else is the website's own whiteboard, so it looks and works the same:
- pages and backgrounds, pens (including the six pattern pens), highlighter, shapes, text, blinder, laser, lasso, ruler and protractor
- PDFs and pictures (including *Feed to Copilot*) and Copilot worksheets
- pupils joining and permissions, Eyes on me, split view, Hangman, the shared Casio calculator, the connection bar, and Save as PDF & End

| | |
|---|---|
| ![Pupils panel: colours, thickness, drawing and eraser permissions](docs/screenshots/pupils.png) | ![The shared calculator: pupils see every key press](docs/screenshots/calculator.png) |
| **Pupils**: colours, thickness and permissions for each pupil | **Calculator**: pupils see it as you use it |
| ![Pen settings with the live pen test](docs/screenshots/settings.png) | ![Update available card](docs/screenshots/update.png) |
| **Settings**: test the tip, eraser end and fingers | **Updates**: one click, and your lesson reopens by itself |

## First run

1. Download and run the installer (buttons above).
2. On the website's Pro whiteboard, open **Windows devices** (the key button next to Worksheets), name
   this computer and click **Generate key**.
3. Paste the key (`ghwb_…`) into the app. It's kept in Windows Credential Manager.
4. Open ⚙ **Pen & app settings** and use **Test your pen** to check the tip, the eraser end and your fingers.

## Reliability

- **Heartbeat.** The app checks in with the website every **30 seconds**; the heart icon shows when it
  last did. It also checks on waking from sleep and when the internet comes back. If the board was
  ended on the website, the app says so.
- **Nothing you draw is lost.** Every change is written to a queue on disk *before* it's sent, then
  sent in order and retried until the website accepts it. This holds through Wi-Fi drops, sleep, or
  closing the app. "Saving…" or "Offline · N waiting" shows whenever anything is still waiting.
- **Live sync heals itself.** The pupil channels rejoin by themselves after any drop (within 4 s once
  the connection is back). After a gap, the board reloads from the website, re-applies anything still
  waiting, and tells pupils to reload.
- The screen stays awake while a board is open.

These behaviours are tested. Run `cargo test` in `src-tauri` to test the save queue against a local
web server that goes offline, fails and restarts. Run `npm run test:sync` to test live sync end to end:
the board plus two pupils on the real Supabase Realtime client, through a server that drops connections.

## Automatic updates

Each build is published as a [release](https://github.com/ghall702/SurfaceBoardPro/releases). When the
app opens, it checks for a newer one and offers **Update now / Skip this version / Later**. You can
also check from **Settings › Check for updates now**.

**Update now** does four things:
1. Waits until every drawing has reached the website.
2. Downloads the installer for this computer.
3. Checks it against GitHub's published SHA-256.
4. Installs it and reopens the app.

Nothing installs without your click. The repository must stay **public** so the app can see its releases.

## How it's built

- **Tauri 2 + WebView2.** The app is a small native program (a few MB) that draws with the WebView2
  engine built into Windows 10 and 11, so it doesn't bundle a browser. The Surface Pen arrives through
  Windows Ink, so pressure, the eraser end and the side button come straight from the digitiser.
- **The website's own code.** The board, overlays, Hangman, the calculator and the drawing core come
  from the Lovable project. The website's server functions are replaced by the device-key API
  ([docs/WHITEBOARD-API.md](docs/WHITEBOARD-API.md)), and pupils are reached over the same Supabase
  Realtime channels.
- **Pen routing** ([src/lib/whiteboard/pen.ts](src/lib/whiteboard/pen.ts)) is ported from NativeWrite's
  `InputRouter`: the pen beats touch, palms are ignored, one finger scrolls and two fingers zoom.
  Windows' low-latency ink trail draws right under the pen tip.
- **Native side** ([src-tauri/src](src-tauri/src)): the key in Credential Manager, the durable save
  queue, keep-awake, and the updater.

The app identifies itself to the website so pupils can still be kept off Microsoft Edge. The
User-Agent is `GHTWhiteboardPro/1.0 (Windows; Surface Pen) WhiteboardProApp` (with no `Edg/`), plus
the header `X-GHT-Client: whiteboard-pro-windows`. Only the device key is proof of identity. See
[docs/WEBSITE-CHANGES.md](docs/WEBSITE-CHANGES.md).

## Development

Install Node 22 (and Rust to build the app):

```bash
npm ci
```

Run the board in an ordinary browser against an in-memory stand-in for the website:

```bash
npm run dev
```

Run the unit tests:

```bash
npm test
```

Retake the README screenshots (with `npx vite preview --port 4173` running):

```bash
node tests/e2e/screenshots.cjs
```

Build the app and its installer:

```bash
npx tauri build
```

Every push builds and tests the x64 and ARM64 installers in GitHub Actions and publishes them as a
release. Pushes that only change docs don't make a new version.

## Docs

- [docs/WHITEBOARD-API.md](docs/WHITEBOARD-API.md): the website's device-key API and realtime channels
- [docs/WEBSITE-CHANGES.md](docs/WEBSITE-CHANGES.md): the changes made on the website for this app
- [docs/NATIVE-REWRITE-PROMPT.md](docs/NATIVE-REWRITE-PROMPT.md): the brief for a fully native C# version
