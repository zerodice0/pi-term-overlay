// Check TermSession.renderLines() against a from-scratch render.
//
// 1. Random escape sequences are fed into the emulator. After each write the
//    cached rows must equal renderAllLines() byte for byte, and both renderings
//    must paint the same cells (text, width, attributes, colors) in a probe
//    terminal as the emulator's own buffer.
// 2. hunk, nvim and lazygit (when installed) are driven through the PTY with
//    the same checks on every frame.
//
// Usage: node scripts/verify-render.mjs [writes]
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import xterm from "@xterm/headless";
import { TermSession } from "../term-session.ts";

const WRITES = Number(process.argv[2] ?? 10000);
const repo = new URL("..", import.meta.url).pathname;
let frames = 0;
let failures = 0;
let skipped = 0;
let held = 0;
const fail = (msg) => {
	if (failures++ < 5) console.log(`FAIL ${msg}`);
};

// Semantic cell value: packed attribute words keep stale color bits, so compare meaning.
// 16-color cells are emitted as 256-palette indexes (`38;5;n`), which name the same color.
const P16 = 1 << 24;
const P256 = 2 << 24;
const mode = (m) => (m === P16 ? P256 : m);
const cellKey = (c) =>
	[
		c.getChars(),
		c.getWidth(),
		Boolean(c.isBold()),
		Boolean(c.isDim()),
		Boolean(c.isItalic()),
		Boolean(c.isUnderline()),
		Boolean(c.isInverse()),
		Boolean(c.isInvisible()),
		Boolean(c.isStrikethrough()),
		mode(c.getFgColorMode()),
		c.isFgDefault() ? -1 : c.getFgColor(),
		mode(c.getBgColorMode()),
		c.isBgDefault() ? -1 : c.getBgColor(),
	].join("|");

// One probe terminal per size; autowrap off so an over-wide glyph cannot scroll the probe.
const probes = new Map();
let probe;
const paint = (cols, rows, lines) =>
	new Promise((resolve) => {
		const key = `${cols}x${rows}`;
		probe = probes.get(key);
		if (!probe) {
			probe = new xterm.Terminal({ cols, rows, scrollback: 0, allowProposedApi: true });
			probes.set(key, probe);
		}
		probe.write(`\x1b[0m\x1b[?7l\x1b[H\x1b[2J${lines.map((l, y) => `\x1b[${y + 1};1H${l}\x1b[0m`).join("")}`, resolve);
	});
let current = "";
process.on("uncaughtException", (err) => {
	console.log(`CRASH during ${current}: ${err.stack.split("\n").slice(0, 3).join(" / ")}`);
	process.exit(2);
});

// xterm 5.5 can leave one BufferLine at several rows (scroll after a shrinking resize);
// a write then changes all of them although only one row was touched. Not comparable.
const aliased = (term) => {
	const lines = term._core.buffer.lines;
	const seen = new Set();
	for (let i = 0; i < lines.length; i++) {
		const line = lines.get(i);
		if (seen.has(line)) return true;
		seen.add(line);
	}
	return false;
};

async function check(session, label) {
	frames++;
	current = `check ${label}`;
	const term = session.term;
	// The app opened its next synchronized update before this check ran; the
	// session keeps showing the last complete frame until it ends.
	if (session.syncHeldFor() > 0) {
		held++;
		return;
	}
	if (aliased(term)) {
		skipped++;
		session.markAllDirty();
		session.renderLines();
		return;
	}
	const cached = session.renderLines();
	const full = session.renderAllLines();
	for (let y = 0; y < full.length; y++) {
		if (cached[y] !== full[y]) return fail(`${label}: cached row ${y} is stale`);
	}
	// Expected cells: the emulator's buffer, with the cursor cell inverted.
	const buf = term.buffer.active;
	const hidden = Boolean(term._core.coreService.isCursorHidden);
	const expected = [];
	const cell = buf.getNullCell();
	for (let y = 0; y < term.rows; y++) {
		const line = buf.getLine(buf.viewportY + y);
		const row = [];
		for (let x = 0; x < term.cols; x++) {
			line.getCell(x, cell);
			let key = cellKey(cell);
			if (!hidden && y === buf.cursorY && x === buf.cursorX) {
				const parts = key.split("|");
				parts[6] = String(parts[6] !== "true");
				key = parts.join("|");
			}
			row.push(key);
		}
		expected.push(row);
	}
	await paint(term.cols, term.rows, full);
	const out = probe.buffer.active;
	const pc = out.getNullCell();
	for (let y = 0; y < term.rows; y++) {
		const line = out.getLine(y);
		for (let x = 0; x < term.cols; x++) {
			line.getCell(x, pc);
			const got = cellKey(pc).split("|");
			const want = expected[y][x].split("|");
			// The second half of a wide character is drawn by its first half.
			if (want[1] === "0") continue;
			// xterm can keep a wide glyph in a one-column cell (it did not fit with autowrap off);
			// drawn, it spills into the next column, as it did before the row cache.
			const squeezed = (k) => k && k.split("|")[1] === "1" && k.codePointAt(0) > 0x1100;
			if (squeezed(expected[y][x]) || squeezed(expected[y][x - 1])) continue;
			// A wide glyph whose second cell was overwritten (DCH with autowrap off) leaves a
			// buffer no terminal can draw; the glyph pushes the next character one column right.
			if (x > 0 && expected[y][x - 1].split("|")[1] === "2") continue;
			// An empty cell renders as a space.
			if (want[0] === "") want[0] = " ";
			if (got[0] === "") got[0] = " ";
			if (got.join("|") !== want.join("|")) return fail(`${label}: row ${y} col ${x} painted ${got.join("|")}, buffer ${want.join("|")}`);
		}
	}
}

const rnd = (n) => Math.floor(Math.random() * n);
const ops = [
	() => `\x1b[${1 + rnd(14)};${1 + rnd(80)}H`,
	() => "\r\n",
	() => "\n\n\n",
	() => `\x1b[3${rnd(8)};4${rnd(8)}m`,
	() => `\x1b[38;2;${rnd(256)};${rnd(256)};${rnd(256)}m`,
	() => `\x1b[48;5;${rnd(256)}m`,
	() => `\x1b[9${rnd(8)}m`,
	() => "\x1b[1;3;4;7;9m",
	() => "\x1b[2;8m",
	() => `\x1b[2${[2, 3, 4, 7, 8, 9][rnd(6)]}m`,
	() => "\x1b[39;49m",
	() => "\x1b[0m",
	() => "hello world ",
	() => "한글テスト😀",
	() => "x".repeat(rnd(90)),
	() => `\x1b[${rnd(3)}J`,
	() => `\x1b[${rnd(3)}K`,
	() => `\x1b[${1 + rnd(5)}X`,
	() => `\x1b[${1 + rnd(4)}L`,
	() => `\x1b[${1 + rnd(4)}M`,
	() => `\x1b[${1 + rnd(4)}@`,
	() => `\x1b[${1 + rnd(4)}P`,
	() => `\x1b[${1 + rnd(3)}S`,
	() => `\x1b[${1 + rnd(3)}T`,
	(rows) => {
		const top = 1 + rnd(rows - 1);
		return `\x1b[${top};${top + 1 + rnd(rows - top)}r`;
	},
	() => "\x1b[r",
	() => "\x1bM",
	() => "\x1bD",
	() => "\x1b[?1049h",
	() => "\x1b[?1049l",
	() => "\x1b[?25l",
	() => "\x1b[?25h",
	() => "\x1b#8",
	() => "\t\tTAB",
	() => "\x1b[?7l",
	() => "\x1b[?7h",
	// Origin mode (DECOM) is left out: with the cursor outside the region, xterm 5.5 throws in erase.
	() => (rnd(40) === 0 ? "\x1bc" : ""),
];

// 1. Synthetic writes.
const history = [];
{
	const session = new TermSession({ name: "verify", file: "sleep", args: ["600"], cwd: tmpdir(), cols: 60, rows: 12, appearance: "dark" });
	const write = (d) => new Promise((resolve) => session.term.write(d, resolve));
	for (let i = 0; i < WRITES; i++) {
		if (i % 500 === 0) {
			// xterm 5.5 keeps the inactive buffer's scroll region across a shrink and later
			// throws in scroll(); start each size from a reset. Real apps cover resize with content.
			await write("\x1bc");
			session.resize(40 + rnd(40), 6 + rnd(10));
			await check(session, `resize before write #${i}`);
		}
		let d = "";
		for (let k = 1 + rnd(4); k > 0; k--) d += ops[rnd(ops.length)](session.term.rows);
		current = `session write #${i} ${JSON.stringify(d)}`;
		history.push(JSON.stringify(d));
		if (history.length > 8) history.shift();
		await write(d);
		const before = failures;
		await check(session, `write #${i} ${JSON.stringify(d)}`);
		if (failures > before && failures <= 5) {
			const b = session.term._core.buffer;
			console.log(`  rows ${session.term.rows} region ${b.scrollTop}-${b.scrollBottom} cursor ${b.x},${b.y}; last writes: ${history.join(" ")}`);
		}
	}
	session.dispose();
	console.log(`synthetic: ${WRITES} writes`);
}

// 2. Real apps, when installed.
const has = (cmd) => {
	try {
		execFileSync("sh", ["-c", `command -v ${cmd}`], { stdio: "ignore" });
		return true;
	} catch {
		return false;
	}
};
const scratch = mkdtempSync(join(tmpdir(), "pto-verify-"));
writeFileSync(join(scratch, "long.txt"), Array.from({ length: 400 }, (_, i) => `line ${i + 1} 한글 テスト 😀\tx`).join("\n"));
const wheelDown = "\x1b[<65;30;10M";
const wheelUp = "\x1b[<64;30;10M";
const apps = [
	["hunk", ["show", "HEAD~1", "--watch", "--agent-notes"], repo, ["j", "j", wheelDown, wheelDown, wheelUp, "]", "[", "G", "g", "a", "a"]],
	["nvim", ["--clean", "long.txt"], scratch, [wheelDown, "\x04", "\x04", "\x15", "G", "gg", "ihello\x1b", ":set nu\r", "\x06", "\x02", "zt", "u"]],
	["lazygit", [], repo, ["j", "j", "k", "2", "3", "4", "]", "[", wheelDown]],
];
for (const [file, args, cwd, keys] of apps) {
	if (!has(file)) {
		console.log(`${file}: not installed, skipped`);
		continue;
	}
	const before = frames;
	const session = new TermSession({ name: file, file, args, cwd, cols: 110, rows: 32, appearance: "dark" });
	let queue = Promise.resolve();
	session.onRender(() => {
		queue = queue.then(() => check(session, file));
	});
	const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
	await sleep(2500);
	for (let round = 0; round < 3; round++) {
		for (const key of keys) {
			session.write(key);
			await sleep(120);
		}
	}
	session.resize(90, 28);
	await sleep(800);
	session.resize(110, 32);
	await sleep(800);
	await queue;
	session.kill();
	await sleep(300);
	session.dispose();
	console.log(`${file}: ${frames - before} frames`);
}
rmSync(scratch, { recursive: true, force: true });

console.log(`frames ${frames}, failures ${failures}, skipped (xterm line aliasing) ${skipped}, inside a synchronized update ${held}`);
process.exit(failures ? 1 : 0);
