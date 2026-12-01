import type { Theme } from "@earendil-works/pi-coding-agent";
import type { Component, Focusable, KeyId, TUI, TuiMouseEvent, TuiMouseEventResult } from "@earendil-works/pi-tui";
import { isKeyRelease, matchesKey, truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import { performance } from "node:perf_hooks";
import { translateInput } from "./input.ts";
import type { TermSession } from "./term-session.ts";

export const DETACH_KEY = (process.env.PI_TERM_OVERLAY_DETACH_KEY || "ctrl+\\") as KeyId;

/**
 * Most frames per second the app's output may ask pi for. A terminal app
 * reads fine at 20; pi re-composites its whole screen on every frame.
 */
const MAX_FPS = Math.max(1, Number(process.env.PI_TERM_OVERLAY_MAX_FPS) || 20);
const MIN_FRAME_GAP_MS = 1000 / MAX_FPS;
/** Gap between paced frames, in multiples of a frame's cost: pi stays at least 1 - 1/1.5 idle. */
const FRAME_COST_FACTOR = 1.5;
/** Longest gap the adaptive pacing may impose on a slow machine. */
const MAX_FRAME_GAP_MS = 250;

/**
 * Paces the frames the app's output requests. The first change after a quiet
 * spell is drawn at once, so a key's answer is not delayed; changes that
 * follow within the gap are merged into one trailing frame. The gap is at
 * least 1/MAX_FPS and at least 1.5 times what a pi frame has been costing (busy
 * event-loop time per frame), so output bursts leave pi a third of its time idle.
 */
class FramePacer {
	private lastAt = Number.NEGATIVE_INFINITY;
	private timer: ReturnType<typeof setTimeout> | undefined;
	private cost = 0;
	private frames = 0;
	private windowStart = performance.now();
	private elu = performance.eventLoopUtilization();

	constructor(
		private readonly draw: () => void,
		private readonly stale: () => boolean,
	) {}

	/** Called from render(): one pi frame happened. */
	frame(): void {
		this.frames++;
		const now = performance.now();
		if (now - this.windowStart < 500) return;
		// A few frames in a long window would charge idle-time work to them; skip those windows.
		if (this.frames >= 3) this.cost = performance.eventLoopUtilization(this.elu).active / this.frames;
		this.elu = performance.eventLoopUtilization();
		this.windowStart = now;
		this.frames = 0;
	}

	get gap(): number {
		return Math.min(MAX_FRAME_GAP_MS, Math.max(MIN_FRAME_GAP_MS, this.cost * FRAME_COST_FACTOR));
	}

	request(): void {
		if (this.timer) return;
		const wait = this.lastAt + this.gap - performance.now();
		if (wait <= 0) {
			this.lastAt = performance.now();
			this.draw();
			return;
		}
		this.timer = setTimeout(() => {
			this.timer = undefined;
			// pi may have drawn the latest screen meanwhile for its own reasons.
			if (!this.stale()) return;
			this.lastAt = performance.now();
			this.draw();
		}, wait);
	}

	dispose(): void {
		if (this.timer) clearTimeout(this.timer);
		this.timer = undefined;
	}
}

/** Vertical space (rows) the overlay leaves free above and below. */
export const OVERLAY_MARGIN_Y = 1;
export const OVERLAY_MARGIN_X = 2;

/**
 * Called with each translated key before it reaches the PTY. Returning a
 * promise holds that key (and any keys typed meanwhile) until it settles.
 */
export type InputGate = (key: string) => Promise<unknown> | undefined;

export class TermOverlay implements Component, Focusable {
	focused = false;
	private unsubscribe: (() => void) | undefined;
	private removeInputListener: (() => void) | undefined;
	private held: string[] | undefined;
	// Output cache: rows are rebuilt only when the session's row string or the frame changes.
	private frameKey = "";
	private frame: string[] = [];
	private rowSources: readonly string[] = [];
	private readonly pacer: FramePacer;

	constructor(
		private readonly tui: TUI,
		private readonly theme: Theme,
		private readonly session: TermSession,
		private readonly title: string,
		private readonly onDetach: () => void,
		private readonly gate?: InputGate,
	) {
		this.pacer = new FramePacer(
			() => this.tui.requestRender(),
			() => this.session.renderLines() !== this.rowSources,
		);
		this.unsubscribe = session.onRender(() => this.pacer.request());
		this.removeInputListener = tui.addInputListener((data) => this.takeKey(data));
	}

	/**
	 * Keys for the app are taken before pi's focus routing: pi renders a full
	 * frame right after every key it hands to a component, but a key changes
	 * nothing on screen until the app answers, and that answer requests its own
	 * frame. On a slow machine the extra frame delayed the answer by a whole
	 * render. Keys pi itself acts on still go the normal way.
	 */
	private takeKey(data: string): { consume: true } | undefined {
		if (!this.focused || this.session.exited) return undefined;
		// Dropped by pi without a frame, a terminal reply pi waits for, pi's debug key, and the
		// detach key (handleInput closes the overlay, which needs pi's frame).
		if (isKeyRelease(data) || /^\x1b\[6;\d+;\d+t$/.test(data)) return undefined;
		if (matchesKey(data, "shift+ctrl+d") || matchesKey(data, DETACH_KEY)) return undefined;
		this.handleInput(data);
		return { consume: true };
	}

	render(width: number): string[] {
		this.pacer.frame();
		const th = this.theme;
		const innerW = Math.max(20, width - 2);
		const totalH = Math.max(8, this.tui.terminal.rows - OVERLAY_MARGIN_Y * 2);
		const innerH = totalH - 2;
		this.session.resize(innerW, innerH);

		const rows = this.session.renderLines();
		const key = `${width}:${innerW}:${this.focused}`;
		const rebuildAll = key !== this.frameKey || this.frame.length !== rows.length + 2;
		if (!rebuildAll && rows === this.rowSources) return this.frame;

		const border = (s: string) => th.fg(this.focused ? "borderAccent" : "borderMuted", s);
		const frame = rebuildAll ? new Array<string>(rows.length + 2) : [...this.frame];
		if (rebuildAll) {
			const title = ` ${this.title} `;
			const hint = ` ${DETACH_KEY} 숨기기 (백그라운드 유지) `;
			const fill = Math.max(0, innerW - visibleWidth(title) - visibleWidth(hint) - 1);
			const top = border("╭─") + th.fg("accent", th.bold(title)) + border("─".repeat(fill)) + th.fg("dim", hint) + border("╮");
			frame[0] = truncateToWidth(top, width);
			frame[rows.length + 1] = border(`╰${"─".repeat(innerW)}╯`);
		}
		const left = border("│");
		const right = left;
		for (let y = 0; y < rows.length; y++) {
			const l = rows[y];
			if (!rebuildAll && l === this.rowSources[y]) continue;
			let body = l;
			// ASCII-only rows are exactly innerW wide; others are measured the way pi measures them.
			if (!this.session.isExactRow(y)) {
				const w = visibleWidth(l);
				if (w > innerW) body = truncateToWidth(l, innerW);
				else if (w < innerW) body = l + " ".repeat(innerW - w);
			}
			frame[y + 1] = left + body + right;
		}
		this.frameKey = key;
		this.frame = frame;
		this.rowSources = rows;
		return frame;
	}

	handleInput(data: string): void {
		if (matchesKey(data, DETACH_KEY)) {
			this.onDetach();
			return;
		}
		const key = translateInput(data, {
			applicationCursorKeys: this.session.applicationCursorKeys,
			bracketedPaste: this.session.bracketedPaste,
		});
		if (key) this.send(key, true);
	}

	/**
	 * Fullscreen pi routes the mouse here. Wheel events go to the PTY and are
	 * always consumed so pi's transcript behind the overlay does not scroll.
	 * Other events fall through to pi's text selection.
	 */
	handleMouse(event: TuiMouseEvent): TuiMouseEventResult | undefined {
		if (event.type !== "wheel") return undefined;
		const direction = Math.sign(event.wheelDelta ?? 0);
		if (direction !== 0 && !this.session.exited) {
			// One report per wheel notch, as a real terminal sends; pi's acceleration stays out.
			const seq = this.session.wheelSequence(event.x - 1, event.y - 1, direction as -1 | 1, event);
			if (seq) this.send(seq, false);
		}
		return { handled: true, render: false };
	}

	private send(key: string, gated: boolean): void {
		if (this.held) {
			this.held.push(key);
			return;
		}
		const wait = gated ? this.gate?.(key) : undefined;
		if (!wait) {
			this.session.write(key);
			return;
		}
		this.held = [key];
		const release = () => {
			const keys = this.held ?? [];
			this.held = undefined;
			if (!this.session.exited) for (const k of keys) this.session.write(k);
		};
		wait.then(release, release);
	}

	invalidate(): void {
		// Theme changes reach the border colors.
		this.frameKey = "";
	}

	dispose(): void {
		this.unsubscribe?.();
		this.unsubscribe = undefined;
		this.removeInputListener?.();
		this.removeInputListener = undefined;
		this.pacer.dispose();
	}
}
