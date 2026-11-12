/**
 * Reset-time formatting for the usage keys.
 *
 * All helpers take the reset timestamp as an ISO string (from `UsageWindow.resetAt`) and a
 * reference `now`, so they are deterministic and unit-testable. Output is intentionally short to
 * fit a Stream Deck key.
 */

import type { UsageWindow } from "../providers/types.ts";

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

function pad2(n: number): string {
	return n < 10 ? `0${n}` : `${n}`;
}

/**
 * Format the time remaining until reset as a short countdown.
 *  - ≥ 1h → `7h 58m`
 *  - < 1h → `42m`
 *  - past/0 → `now`
 * Returns `null` for a missing/invalid timestamp.
 */
export function formatCountdown(isoString: string | null, now: Date = new Date()): string | null {
	if (!isoString) {
		return null;
	}
	const target = new Date(isoString);
	if (Number.isNaN(target.getTime())) {
		return null;
	}
	const diffMs = target.getTime() - now.getTime();
	if (diffMs <= 0) {
		return "now";
	}
	const totalMinutes = Math.floor(diffMs / 60_000);
	const days = Math.floor(totalMinutes / (60 * 24));
	const hours = Math.floor((totalMinutes % (60 * 24)) / 60);
	const minutes = totalMinutes % 60;

	if (days > 0) {
		return `${days}d ${hours}h`;
	}
	if (hours > 0) {
		return `${hours}h ${minutes}m`;
	}
	return `${minutes}m`;
}

/** `6pm`, `6:30pm`, `12am` — the shortest unambiguous 12-hour clock time. */
function clock12(d: Date): string {
	const h = d.getHours();
	const m = d.getMinutes();
	const suffix = h < 12 ? "am" : "pm";
	const hour = h % 12 === 0 ? 12 : h % 12;
	return m === 0 ? `${hour}${suffix}` : `${hour}:${pad2(m)}${suffix}`;
}

function startOfDay(d: Date): number {
	return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

/**
 * When a window resets, as short as a key allows, in local time:
 *  - later today → `6pm`
 *  - tomorrow    → `Tmrw 12am`
 *  - later       → `Wed 6:16am` (windows are at most a week, so the weekday is unambiguous)
 * Returns `null` for a missing/invalid timestamp.
 */
export function formatResetWhen(isoString: string | null, now: Date = new Date()): string | null {
	if (!isoString) {
		return null;
	}
	const exact = new Date(isoString).getTime();
	if (Number.isNaN(exact)) {
		return null;
	}
	// Resets land a few ms either side of the minute; show the minute they mean.
	const d = new Date(Math.round(exact / 60_000) * 60_000);
	const days = Math.round((startOfDay(d) - startOfDay(now)) / 86_400_000);
	if (days <= 0) {
		return clock12(d);
	}
	if (days === 1) {
		return `Tmrw ${clock12(d)}`;
	}
	return `${WEEKDAYS[d.getDay()]} ${clock12(d)}`;
}

/**
 * How much of a window's time has already passed, 0..1 — where usage "should" be if spread
 * evenly. `null` when the window length or reset time is unknown.
 */
export function elapsedFraction(
	window: UsageWindow,
	now: Date = new Date(),
): number | null {
	if (!window.resetAt || !window.windowSeconds) {
		return null;
	}
	const resetMs = new Date(window.resetAt).getTime();
	if (Number.isNaN(resetMs)) {
		return null;
	}
	const remaining = (resetMs - now.getTime()) / 1000;
	return Math.max(0, Math.min(1, 1 - remaining / window.windowSeconds));
}
