import type { StatusThresholds, UsageSnapshot, UsageWindow } from "../providers/types.ts";
import { DEFAULT_THRESHOLDS } from "../providers/types.ts";
import { elapsedFraction, formatCountdown, formatResetWhen } from "../utils/time.ts";
import { logoSvg } from "./logos.ts";
import { fitFontSize } from "./text-fit.ts";
import { SIZE, escapeXml } from "./svg.ts";
import type { WindowKind } from "../settings/usage-settings.ts";

export interface SingleWindowOptions {
	window: WindowKind;
	/** Injectable clock for the reset text and pace marker (testability). */
	now?: Date;
}

const FONT = "Helvetica, Arial, sans-serif";
const BACKGROUND = "#111";
const WHITE = "#fff";
const AMBER = "#ff9f0a";
const RED = "#ff453a";

/** Vertical bar geometry: right edge of the key, full height inside a 14px margin. */
const BAR = { x: 120, y: 14, width: 10, height: 116 };
/** Text starts here and must end before the pace arrow (which sits 9px left of the bar). */
const TEXT_X = 14;
const TEXT_MAX_WIDTH = BAR.x - 11 - TEXT_X;
/** Type scale, matched to Elgato's usage key and then one step larger for legibility at arm's length. */
const TYPE = { caption: 22, value: 40, line: 18, minLine: 14, minValue: 30 };
/** Percentage points of usage ahead of the elapsed time before the key turns amber. */
const AHEAD_OF_PACE_POINTS = 10;

/**
 * Render one usage window (one provider + one window) as a key face:
 *
 *   [logo] 5H        ┃▲ pace marker: the amber line, 10 points above even use
 *   18%              ┃  (the bar is usage, filling from the bottom)
 *   5pm              ┃
 *   in 1h 0m         ┃
 *
 * Line 3 is when the window resets (time today, `Tmrw 4pm`, or `Wed 6:16am`). Line 4 is the
 * countdown, or for Codex the number of reset credits left. The bar and percentage are white
 * while the fill is at or below the pace marker, amber once it passes the marker, and red at
 * the critical threshold.
 */
export function renderSingleWindowIcon(snapshot: UsageSnapshot, options: SingleWindowOptions): string {
	const now = options.now ?? new Date();
	const caption = windowCaption(snapshot, options.window);
	const status = snapshot.status;

	if (status === "auth_required" || status === "rate_limited" || status === "error") {
		return renderMessage(snapshot, caption, messageText(status));
	}
	const win = selectWindow(snapshot, options.window);
	if (win.usedPercent === null) {
		return renderMessage(snapshot, caption, "No data");
	}

	const used = Math.max(0, Math.min(100, Math.round(win.usedPercent)));
	const elapsed = elapsedFraction(win, now);
	const color = usageColor(used, elapsed, snapshot.thresholds ?? DEFAULT_THRESHOLDS);
	const when = formatResetWhen(win.resetAt, now);
	const detail = detailLine(snapshot, win, now);

	return frame(`
  ${header(snapshot, caption)}
  ${fitted(79, TYPE.value, TYPE.minValue, 700, color, `${used}%`)}
  ${when ? fitted(105, TYPE.line, TYPE.minLine, 600, WHITE, when, 0.55) : ""}
  ${detail ? fitted(128, TYPE.line, TYPE.minLine, 600, WHITE, detail, 0.55) : ""}
  ${bar(used, color)}
  ${elapsed === null ? "" : paceMarker(amberLine(elapsed))}`, snapshot.stale);
}

/** Usage color: red at critical, amber when running ahead of time (or past warning with no pace), else white. */
function usageColor(used: number, elapsed: number | null, thresholds: StatusThresholds): string {
	if (used >= thresholds.critical) {
		return RED;
	}
	if (elapsed === null) {
		return used >= thresholds.warning ? AMBER : WHITE;
	}
	return used > amberLine(elapsed) ? AMBER : WHITE;
}

/** Usage percent above which the key turns amber: even use plus the allowance. */
function amberLine(elapsed: number): number {
	return elapsed * 100 + AHEAD_OF_PACE_POINTS;
}

/** Countdown to reset, or — for Codex — the reset credits left, which matter more there. */
function detailLine(snapshot: UsageSnapshot, win: UsageWindow, now: Date): string | null {
	if (typeof snapshot.resetCredits === "number") {
		return `${snapshot.resetCredits} reset${snapshot.resetCredits === 1 ? "" : "s"}`;
	}
	const countdown = formatCountdown(win.resetAt, now);
	if (countdown === null) {
		return null;
	}
	return countdown === "now" ? "now" : `in ${countdown}`;
}

function bar(used: number, color: string): string {
	const fillHeight = (BAR.height * used) / 100;
	const track = `<rect data-bar="track" x="${BAR.x}" y="${BAR.y}" width="${BAR.width}" height="${BAR.height}" rx="${BAR.width / 2}" fill="${WHITE}" fill-opacity="0.12"/>`;
	if (fillHeight <= 0) {
		return track;
	}
	const fill = `<rect data-bar="fill" x="${BAR.x}" y="${num(BAR.y + BAR.height - fillHeight)}" width="${BAR.width}" height="${num(fillHeight)}" rx="${Math.min(BAR.width / 2, fillHeight / 2)}" fill="${color}"/>`;
	return track + fill;
}

/**
 * The amber line: a notch cut across the bar plus a small arrow pointing at it from the left,
 * so it reads over both the track and the fill. Fill past it is amber. Pinned to the top of
 * the bar once the line passes 100%.
 */
function paceMarker(linePercent: number): string {
	const y = num(BAR.y + BAR.height * (1 - Math.min(100, linePercent) / 100));
	return `<g data-pace="${y}">
    <rect x="${BAR.x - 1}" y="${num(y - 1.5)}" width="${BAR.width + 2}" height="3" fill="${BACKGROUND}"/>
    <path d="M ${BAR.x - 9} ${num(y - 5)} L ${BAR.x - 3} ${y} L ${BAR.x - 9} ${num(y + 5)} Z" fill="${WHITE}" fill-opacity="0.75"/>
  </g>`;
}

function header(snapshot: UsageSnapshot, caption: string): string {
	// The logo glyph fills ~80% of its box, so a 32px box puts the mark at ~26px.
	return `${logoSvg(snapshot.provider, 9, 9, 32)}
  ${text(45, 34, TYPE.caption, 700, WHITE, caption)}`;
}

/** A left-aligned text line at the preferred size, shrunk only as far as needed to clear the bar. */
function fitted(y: number, preferred: number, min: number, weight: number, fill: string, value: string, opacity?: number): string {
	return text(TEXT_X, y, fitFontSize(value, TEXT_MAX_WIDTH, preferred, min), weight, fill, value, opacity);
}

function renderMessage(snapshot: UsageSnapshot, caption: string, message: string): string {
	return frame(`
  ${header(snapshot, caption)}
  ${fitted(86, TYPE.caption, TYPE.minLine, 700, WHITE, message)}`, false);
}

function frame(body: string, dimmed: boolean): string {
	return `<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}" viewBox="0 0 ${SIZE} ${SIZE}">
  <rect width="${SIZE}" height="${SIZE}" fill="${BACKGROUND}"/>
  <g${dimmed ? ' opacity="0.5"' : ""}>${body}
  </g>
</svg>`;
}

function text(x: number, y: number, size: number, weight: number, fill: string, value: string, opacity?: number): string {
	const op = opacity === undefined ? "" : ` fill-opacity="${opacity}"`;
	return `<text x="${x}" y="${y}" font-family="${FONT}" font-size="${size}" font-weight="${weight}"${op} fill="${fill}">${escapeXml(value)}</text>`;
}

/** Round to one decimal for compact, stable SVG coordinates. */
function num(n: number): number {
	return Number(n.toFixed(1));
}

function messageText(status: UsageSnapshot["status"]): string {
	switch (status) {
		case "auth_required":
			return "Login";
		case "rate_limited":
			return "Rate limited";
		default:
			return "Error";
	}
}

function windowCaption(snapshot: UsageSnapshot, window: WindowKind): string {
	if (snapshot.provider === "copilot") {
		return "Month";
	}
	switch (window) {
		case "weekly":
			return "Week";
		case "fable":
			return "Fable";
		default:
			return "5H";
	}
}

function selectWindow(snapshot: UsageSnapshot, window: WindowKind): UsageWindow {
	switch (window) {
		case "weekly":
			return snapshot.weekly;
		case "fable":
			return snapshot.fable ?? { usedPercent: null, resetAt: null };
		default:
			return snapshot.session;
	}
}
