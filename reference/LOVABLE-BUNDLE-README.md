# Whiteboard Package for Claude Code / Windows App Development

This bundle contains all source code, API handlers, real-time protocols, database schemas, and documentation for the George Hall Tuition Whiteboard.

## Directory Structure

```
├── README.md                           # This overview and architectural guide
├── docs/
│   └── WHITEBOARD-API.md               # Complete REST & Realtime API specification for native apps
├── src/
│   ├── components/whiteboard/          # React client UI components
│   │   ├── board-page.tsx              # Outer board wrapper
│   │   ├── device-keys-dialog.tsx      # Pro device key manager dialog (generate/revoke ghwb_ keys)
│   │   ├── hangman.tsx                 # Hangman game overlay
│   │   ├── measure-overlays.tsx        # Protractor / ruler / compass tools
│   │   ├── net-bar.tsx                 # Network & connection status bar
│   │   ├── pro-board.tsx               # Teacher (Pro) interactive whiteboard UI
│   │   ├── screen-log.tsx              # Screen resolution / DPI debug logger
│   │   ├── student-board.tsx           # Student interactive whiteboard UI
│   │   └── worksheet-panel.tsx         # Copilot worksheet extraction & question insertion panel
│   ├── lib/
│   │   ├── whiteboard.functions.ts     # TanStack Start server functions (auth, sessions, objects)
│   │   └── whiteboard/                 # Whiteboard core logic, state sync, and utilities
│   │       ├── AGENTS.md               # Rules for ink ownership, API keys, and worksheets
│   │       ├── api.server.ts           # REST API implementation (/api/public/whiteboard/*)
│   │       ├── core.ts                 # Canvas math, smoothing, lasso, hit-testing, patterns
│   │       ├── device-keys.server.ts   # Device key hashing (SHA-256) and validation (ghwb_)
│   │       ├── export.ts               # PDF and image export helpers
│   │       ├── idle.ts & idle.test.ts  # Auto-close / inactivity detection
│   │       ├── lasso.test.ts           # Lasso selection tests
│   │       ├── realtime.ts             # Supabase Realtime broadcast channels & message shapes
│   │       ├── straighten.test.ts      # Stroke straightening tests
│   │       ├── worksheet.ts            # Worksheet data models
│   │       ├── worksheet-split.ts      # PDF text layer & layout question splitter
│   │       ├── worksheet-split.test.ts # Splitter tests
│   │       ├── worksheets.functions.ts # Worksheet server functions
│   │       ├── worksheets.server.ts    # Worksheet storage & OpenAI vision fallback
│   │       └── fixtures/mixed-ratio.json # Test fixture for worksheets
│   └── routes/
│       ├── whiteboard.tsx              # Student route (/whiteboard?r=room&p=pupil)
│       ├── whiteboard-pro.tsx          # Teacher Pro route (/whiteboard-pro?r=room)
│       └── api/public/whiteboard/$.ts  # Public REST API catch-all route for native apps
└── database/
    ├── migrations/                     # SQL migrations for wb_* tables
    │   ├── 0001_initial_wb_tables.sql
    │   ├── 0043_wb_last_activity.sql
    │   ├── 0044_wb_screen_events.sql
    │   ├── 0045_wb_names_preferred_name.sql
    │   └── 0047_whiteboard_device_keys_and_worksheets.sql
    └── types/
        └── whiteboard-db-types.ts      # Extracted Supabase TypeScript definitions for wb_* tables
```

## Key Architectural Notes for the Windows App

1. **Authentication**:
   - The Windows companion app uses Pro Device Keys: `Authorization: Bearer ghwb_<hex>`.
   - Keys can be generated on the web Pro board under "Pro Device Keys" or via the server.
   - The API endpoint is `/api/public/whiteboard/*`.

2. **Realtime Protocol**:
   - Ephemeral live strokes and pointer movement use Supabase Realtime broadcast channels (`wb:<room>:<page>`).
   - Durable whiteboard strokes/objects are saved to the backend via POST `/objects` in batches.
   - Erases are broadcast immediately to hide ink, then confirmed server-side via POST `/objects/delete`.

3. **Hardware / Surface Pen Integration**:
   - `core.ts` contains smoothing, stroke geometry, and eraser hit testing.
   - A native Windows app can take advantage of the Surface Pen's hardware eraser tip (via DirectManipulation or PointerEvent pointerType === 'eraser') to trigger instant erasures without toggling tools.

4. **Coordinate System**:
   - Default page is 1354 × 794 units (PAGE_W/PAGE_H in core.ts, mirrored in whiteboard.functions.ts). "Resize pages to fit" may give pages their own w/h; always use page.w ?? 1354, page.h ?? 794.
   - Coordinates are page units, origin top-left; scale to the screen. Rulers keep A4 scale (1123 units = 297 mm).

## Also included (Dec 2026)
- `src/components/copilot/copilot-logo.tsx` — the real Copilot logo used on the Worksheets and "Feed to Copilot" buttons.
- `styles/copilot-glow.css` — the `.copilot-glow` button style extracted from `src/styles.css`.
- `src/components/calculator/`, `src/lib/calculator/` — the Casio FX-85GT PLUS calculator (engine, tests, panel and realtime channel).
- New API endpoints: POST /split, POST /screen-events, POST /worksheets/{id}/questions, DELETE /worksheets/{id} (see docs/WHITEBOARD-API.md). Only the ghwb_ device key grants access; User-Agent/X-GHT-Client are informational.
