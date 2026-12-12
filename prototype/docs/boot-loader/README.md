# Boot loader

## Overview
A static app-shell skeleton shown in `ui_kits/vitalhis_app/index.html` from the
moment `<body>` parses until the React app has mounted. This app ships ~50
`<script type="text/babel">` files transpiled in-browser (no build step), so
first meaningful paint can take a noticeable moment; the loader fills that gap
with a branded, non-blank screen instead of leaving the tab looking frozen.

## Screens & states
- **Boot skeleton** — sidebar rail (logo + 5 nav-icon placeholders), header bar
  (title + 2 action placeholders), content area (title/subtitle, 4 stat-card
  placeholders, a 4-column/6-row table skeleton with per-row opacity falloff).
  All skeleton blocks shimmer via a swept-gradient `::after`, staggered with a
  `--d` CSS custom property per element.
- **Status pill** — bottom-center pill with a small drawn ECG trace (same
  motif as `components/RefreshButton.jsx`'s loading state — a fixed waveform
  redrawn on a loop, not a scrolling one) and rotating status text, cycling
  through 4 phrases every 1.3s.
- **Exit transition** — fades + scales up slightly (`vh-loader-out` class)
  over `--dur-slower`/`--ease-accelerate`, then removes itself from the DOM.

## Data model
None — no PHI, no persisted state. Purely presentational, driven by
`localStorage.vitalhis_theme` (read-only, to match light/dark) and timers.

## Interactions & business rules
- **Theme match:** an inline `<script>` at the top of `<head>` sets
  `data-theme` on `<html>` from `localStorage.vitalhis_theme` *before* the
  loader markup renders, so it never flashes the wrong theme.
- **Ready signal:** `App`'s mount effect (`ui_kits/vitalhis_app/index.html`)
  calls `window.__vhLoaderReady()` once, on first mount only. The loader
  enforces a 450ms minimum display time (from first paint) so a fast load
  doesn't flash the skeleton for one frame.
- **No failure path:** if a babel-transpiled file 404s or throws, the loader
  never receives the ready signal and stays on screen indefinitely — see
  backend-build notes.
- Respects `prefers-reduced-motion`: shimmer, ECG draw, and the exit
  fade/scale all collapse to instant/static.

## Persistence
None.

## Backend-build notes
This whole feature is a workaround for shipping un-bundled JSX; it is not
something a production build should need. For a real deployment:
- Add a real build step (Vite/esbuild/webpack) — pre-compiled, code-split,
  minified bundles remove almost all of the wait this loader is masking.
- Replace the timer/mount-based ready signal with real readiness (route chunk
  loaded, auth/session check resolved) if any SSR/auth gate is added later.
- Add a timeout + error/retry state — currently a failed script load leaves
  the skeleton on screen forever with no way out for the user.
- If SSR/SSG is introduced, the server-rendered shell should replace this
  client-only skeleton rather than stacking both.
