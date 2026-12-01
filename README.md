# pi-term-overlay

Run `hunk`, `lazygit` and `nvim` inside a [pi](https://pi.dev) overlay. Each tool lives in a
persistent PTY (rendered through `@xterm/headless`), so hiding the overlay never kills it.

Hunk gets a review loop: leave comments in Hunk, hide the overlay, and pi sends them to the
agent. The agent answers inside Hunk, and the overlay reopens on its reply.

## Install

```bash
pi install git:github.com/zerodice0/pi-term-overlay
```

Requirements on `PATH`:

- [`hunk`](https://github.com/modem-dev/hunk): `npm i -g hunkdiff`
- [`lazygit`](https://github.com/jesseduffield/lazygit)
- [`nvim`](https://neovim.io)

Linux and macOS (anything `zigpty` ships native PTY bindings for). TUI mode only.

pi reads the extension once per process. When the git checkout moves past the loaded commit (for example after `pi update`), a line above the editor says so until `/reload`:
`updated on disk, /reload to use: pi-term-overlay 051cc92→c63c6da`.

## Commands

| Command | Action |
| --- | --- |
| `/hunk [args]` | Open Hunk (`hunk diff --watch --agent-notes` by default). On a running session, args reload it, e.g. `/hunk show HEAD~1`, `/hunk diff main`, `/hunk diff -- src/a.ts`. The extension's flags go before `--`, so path filters work. |
| `/lazygit` | Open lazygit. |
| `/nvim [file]` | Open nvim. On a running session, opens the file in it via `nvim --server --remote`. |
| `/term-kill [hunk\|lazygit\|nvim\|all]` | Kill background processes. |

- `Ctrl+\` hides the overlay; the process keeps running (the footer shows `⧉ hunk · nvim`).
  Override with `PI_TERM_OVERLAY_DETACH_KEY` (a pi key id such as `ctrl+]`).
- The app's output asks pi for at most 20 frames per second (`PI_TERM_OVERLAY_MAX_FPS`), and fewer when pi's frames are slow: the gap between frames stays at least 1.5 times what a frame costs, so bursts leave pi a third of its time idle. The first change after a pause is drawn at once.
- While an overlay is open, pi's working loader (hidden under it) is turned off so its animation does not redraw the screen; it returns when the overlay is hidden.
- Quitting the app itself (`q` in hunk/lazygit, `:q` in nvim) ends the process.
- Processes end when pi quits or the session is switched or reloaded.

## Agent tools

The agent can open the overlays itself when you ask for them, so you do not have to type the
commands. Each tool returns as soon as the overlay is open and never waits for you to close it.
They fail outside TUI mode, or while a different overlay is open.

| Tool | Parameters |
| --- | --- |
| `hunk_open` | `args?`, `notes?` (see below) |
| `lazygit_open` | `args?`, e.g. `["log"]`; ignored when lazygit is already running |
| `nvim_open` | `file?`, `line?`; a running nvim opens the file in place |

### `hunk_open`

- `args`: Hunk command arguments, default `["diff"]` (e.g. `["show", "HEAD~1"]`,
  `["diff", "--", "src/a.ts"]`).
- `notes`: optional agent notes, each `{ file, line | oldLine, summary, rationale? }`.
  A new Hunk gets them through a temporary `--agent-context` file (removed when Hunk exits);
  a running Hunk is reloaded with the new args and gets them through `hunk session comment apply`.
- The result includes the Hunk session id. Your review notes reach the agent when you hide the
  overlay, as in the loop below.

## Hunk review loop

1. In Hunk, press `c` on a line, write a note, save with `Ctrl+S`.
2. Hide the overlay with `Ctrl+\`. New or edited user notes are sent to the agent.
3. The agent replies with `hunk session comment add <session> --reply-to <noteId>` and edits code
   if asked (`--watch` reloads the diff).
4. When the agent settles, the Hunk overlay reopens on the first reply.

If Hunk is quit by accident (`q` or `Ctrl+C`), the overlay holds that key until it has refreshed
the comment snapshot, so notes saved right before quitting are still sent. The agent answers in
chat because the Hunk session is gone.

## Development

```bash
git clone https://github.com/zerodice0/pi-term-overlay
cd pi-term-overlay && npm install
pi install ./            # load the local checkout
npm run check            # type-check against the installed pi
npm test                 # updates.ts unit tests
```

## License

MIT
