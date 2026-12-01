# Changelog

## [0.2.5] - 2026-12-01

- Frames requested by the app's output are paced: at most 20 per second (`PI_TERM_OVERLAY_MAX_FPS`), and on a slow machine at least 1.5 times a frame's cost apart, so output bursts leave pi a third of its time idle. The first change after a pause is still drawn at once. Holding j in Hunk: 122 to 81 frames; wheel scrolling: 58 to 31. With a 40 ms frame cost: holding j 56% to 43% pi CPU, wheel 52% to 34%, j/k every 150 ms unchanged (40/40 keys shown before the next one), j/k every 80 ms 51% to 43% CPU with 24 instead of 34 of 40 keys shown before the next one.
- pi's working loader is turned off while an overlay is open. It sits under the overlay, but its animation made pi redraw about 12 times a second while the agent worked; with a 40 ms frame cost and the agent working, pi's CPU falls from 95% to 9%. It returns when the overlay is hidden.

## [0.2.4] - 2026-12-01

Fewer pi frames while an overlay is open, for slow machines:
- Keys typed into the app no longer make pi render a frame of their own. pi renders right after every key it routes to a component, before the app has answered; the overlay now takes app keys through an input listener, and the app's answer requests the one frame that shows it. With j/k in Hunk, pi renders half as many frames (80 to 40 for 40 keys); with a 40 ms frame cost, keys answered on screen before the next key (80 ms apart) rose from about 45% to 92% and pi's CPU fell from about 65% to 52%.
- Output that paints nothing new (mode switches, cursor parking, a redraw of the same text) no longer requests a frame.
- The Hunk comment snapshot is polled only after keys were typed into Hunk; an idle open overlay runs no `hunk session comment list`.

## [0.2.3] - 2026-12-01

- A line above the editor says when the extension's git checkout is newer than the code the session loaded: `updated on disk, /reload to use: pi-term-overlay a→b`. pi reads extensions only at start and on `/reload` (not on `/new` or `/resume`), so a long-running session could keep old code for days. `updates.ts` is shared unchanged with the other pi-* extensions; all of them draw one line together.

## [0.2.2] - 2026-11-30

- The overlay honours synchronized updates (DECSET 2026). Hunk and lazygit wrap each frame in one, and the PTY delivers it in several reads; the overlay used to show the half-drawn frame in between, so parts of the screen seemed to update separately. It now keeps the last complete frame until the update ends (at most 150 ms).

## [0.2.1] - 2026-11-30

- Lighter overlay rendering: only rows the app changed are rebuilt, cell styles are cached, and SGR output carries only the attributes that change (about 25% fewer bytes per frame). The overlay returns its previous frame when nothing changed and skips width checks for ASCII rows. While scrolling Hunk, pi's own CPU drops by about a third (28% to 19% on Linux, 48% to 37% on macOS in the same scenario); the overlay's own render time drops by about 97%.
- `npm run verify:render` checks the row cache against a full render and xterm's buffer.

## [0.2.0] - 2026-11-27

- New `hunk_open` tool: the agent opens the Hunk overlay itself, optionally with notes on changed lines (a temporary `--agent-context` file for a new Hunk, `hunk session comment apply` for a running one). It returns once the overlay is open instead of waiting for it to close; review notes still come back when the overlay is hidden.
- `/hunk`: the extension's `--watch --agent-notes` now go before a `--` path separator, so `/hunk diff -- src/a.ts` works. Args that start with an option (`/hunk --staged`) review with `diff`.
- New `lazygit_open` and `nvim_open` tools (`nvim_open` takes `file` and `line`; a running nvim opens the file in place). Like `hunk_open`, they return once the overlay is open.
- `/hunk` reload failures now show Hunk's error message.
- `/nvim <file>` on a running nvim now updates the overlay title.
- Mouse wheel over the overlay now scrolls the hosted app (wheel reports when the app enables mouse tracking, arrow keys on the alternate screen otherwise) instead of pi's transcript behind it. Requires pi's fullscreen mode.

## [0.1.2] - 2026-11-26

- Hunk: find the Hunk session on macOS (no `/proc`) via `ps`, so the review loop works when `hunk` runs through a wrapper process (e.g. npm's `hunkdiff`).

## [0.1.1] - 2026-11-25

- Hunk: `q` / `Ctrl+C` is held until the comment snapshot is refreshed, so notes saved right before quitting Hunk are no longer lost.

## [0.1.0] - 2026-11-25

- Initial release: `/hunk`, `/lazygit`, `/nvim` overlays backed by a persistent PTY, `/term-kill`.
- Hunk review comments are sent to the agent when the overlay is hidden; the overlay reopens on the agent's reply.
