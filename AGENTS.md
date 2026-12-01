# pi-term-overlay maintenance notes

pi extension that hosts `hunk`, `lazygit` and `nvim` in a pi overlay through a PTY.

## Layout

- `index.ts`: commands (`/hunk`, `/lazygit`, `/nvim`, `/term-kill`), agent tools `hunk_open`, `lazygit_open`, `nvim_open` (open the overlay without awaiting it), background session registry, Hunk feedback loop (`agent_settled` reopens the overlay).
- `term-session.ts`: `zigpty` PTY + `@xterm/headless` emulator. Answers OSC 4/10/11 and CSI 14t/18t queries; renders cells to ANSI lines. `renderLines()` rebuilds only rows xterm reports through the private `_core._inputHandler.onRequestRefreshRows` (plus scroll, buffer switch, resize, reset and cursor rows), caches styles by the cell's packed `fg`/`bg` words and emits only the SGR attributes that change. A render is requested only when `renderLines()` returns a new array: redraws that paint the same text keep the array. While the app has a synchronized update (DECSET 2026) open, no render is signalled and `renderLines()` returns the last complete frame (timeout 150 ms); without this pi shows half-drawn Hunk frames, worst on macOS where PTY reads are small.
- `overlay.ts`: overlay component, border, detach key (`Ctrl+\`, `PI_TERM_OVERLAY_DETACH_KEY`). Returns the previous frame array when no row changed and skips width checks for ASCII-only rows. While focused it takes app keys through `tui.addInputListener` (consume), because pi renders a full frame after every key it routes to a component; pi's own keys (detach, key releases, `shift+ctrl+d`, cell-size replies) still go through pi.
- `input.ts`: translates Kitty CSI-u / modifyOtherKeys input from pi to legacy sequences; honours DECCKM and bracketed paste.
- `updates.ts` (+ `updates.test.ts`): shared notice "updated on disk, /reload to use" when the checkout's commit differs from the loaded one. Copied unchanged from pi-team (shared key `pi.extension-updates.v1`, widget `extension-updates`); do not edit it here, report changes to the pi-team session so every pi-* copy stays identical.
- `hunk.ts`: `hunk session` CLI helpers, `hunkArgs` (puts flags before `--`), agent-context sidecar and `comment apply` helpers, and the feedback prompt.

## Rules

- Never add `@earendil-works/*` to `dependencies` or let them be installed into `node_modules`; pi supplies them. They are optional peers.
- Validate with `npm run check` (temporarily links pi's packages for `tsc`). After touching rendering in `term-session.ts`, also run `npm run verify:render`: cached rows must equal a from-scratch render and paint the same cells as xterm's buffer, for random escape sequences and for hunk/nvim/lazygit. `npm test` runs the `updates.ts` tests.
- Rendering cost lands on pi's single thread: every frame pi re-composites every overlay line (`compositeOverlays`, `visibleWidth`), so shorter lines, unchanged arrays and fewer requested frames matter more than micro-optimising the emulator. The Hunk comment snapshot is polled every 3 s only after keys were typed into Hunk. pi caps frames at 60 fps (`MIN_RENDER_INTERVAL_MS = 16`). On top, `FramePacer` in `overlay.ts` paces frames requested by app output: leading edge immediate, then a gap of max(1/`PI_TERM_OVERLAY_MAX_FPS` (20), 1.5 × busy event-loop ms per frame from `performance.eventLoopUtilization`), capped at 250 ms. `show()` calls `ctx.ui.setWorkingVisible(false)` while the overlay is open (the loader animation otherwise drives about 12 frames/s) and `true` on hide; this would override another extension that hides the loader itself.
- For end-to-end checks, drive a real `pi` inside a PTY + `@xterm/headless` harness (spawn pi, type `/hunk`, dump the screen). The Hunk loop triggers a real model turn.
- `typebox` is supplied by pi like `@earendil-works/*`: optional peer, linked only by `npm run check`.
- Hunk facts (0.25): `session reload` refuses an `--agent-context` path outside the session's repo root, so notes for a running session go through `comment apply`; live comments survive reloads, sidecar notes vanish when a reload drops the sidecar; user notes come from the TUI `c` key and `Ctrl+S`; `comment list --type all --json` returns `noteId`, `parentId`, `source`; replies use `--reply-to`; agent notes need `--agent-notes` to be visible; `navigate --comment` works only for non-`user:` ids.
- Bump `version` in `package.json` and add a `CHANGELOG.md` entry for each release, then tag `vX.Y.Z` and create a GitHub release.
- Deploy: other devices (winmini, macbook-pro, s-mac-studio, winmax2) install `git:github.com/zerodice0/pi-term-overlay` like the other pi-* packages; after pushing `main`, run `pi update --extensions` on each (macOS login shells are fish: `ssh <host> 'bash -s' <<'EOF'` with fnm node and `/opt/homebrew/bin` on PATH). Confirm with `get_commands` over `pi --mode rpc` that `/hunk` loads from `~/.pi/agent/git/...`; offline hosts are reported as not updated. rogallyx loads this checkout directly.

## Known gaps

- Only the mouse wheel is forwarded (`TermOverlay.handleMouse`, fullscreen pi only); clicks and drags stay with pi's text selection. In regular `tuiMode` pi does not enable mouse reporting, so the terminal scrolls its own scrollback.
- Kitty input translation is unit-tested only.
- Processes die with pi; no reattach across pi restarts.
