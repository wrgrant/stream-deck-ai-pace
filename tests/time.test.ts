import test from "node:test";
import assert from "node:assert/strict";

import { formatCountdown, formatResetWhen, elapsedFraction } from "../src/utils/time.ts";

// Use a fixed local time. We build the Date from local components so the test is timezone-stable
// for the formatter (which reads local fields).
function localISO(y: number, mo: number, d: number, h: number, mi: number): string {
	return new Date(y, mo - 1, d, h, mi, 0).toISOString();
}

test("formatCountdown: hours and minutes", () => {
	const now = new Date("2026-05-31T06:08:00Z");
	const target = new Date("2026-05-31T14:06:00Z").toISOString();
	assert.equal(formatCountdown(target, now), "7h 58m");
});

test("formatCountdown: under an hour → minutes only", () => {
	const now = new Date("2026-05-31T06:00:00Z");
	const target = new Date("2026-05-31T06:42:00Z").toISOString();
	assert.equal(formatCountdown(target, now), "42m");
});

test("formatCountdown: multi-day → days and hours", () => {
	const now = new Date("2026-05-31T06:00:00Z");
	const target = new Date("2026-06-03T10:00:00Z").toISOString();
	assert.equal(formatCountdown(target, now), "3d 4h");
});

test("formatCountdown: past / now → 'now'", () => {
	const now = new Date("2026-05-31T15:00:00Z");
	const target = new Date("2026-05-31T14:00:00Z").toISOString();
	assert.equal(formatCountdown(target, now), "now");
});

test("formatCountdown: null / invalid → null", () => {
	assert.equal(formatCountdown(null), null);
	assert.equal(formatCountdown("nope"), null);
});

// --- formatResetWhen / elapsedFraction -------------------------------------

test("formatResetWhen: later today shows only the time, minutes dropped on the hour", () => {
	const now = new Date(2026, 10, 12, 16, 20);
	assert.equal(formatResetWhen(new Date(2026, 10, 12, 18, 0).toISOString(), now), "6pm");
	assert.equal(formatResetWhen(new Date(2026, 10, 12, 18, 30).toISOString(), now), "6:30pm");
});

test("formatResetWhen: tomorrow and later days carry a day name", () => {
	const now = new Date(2026, 10, 12, 16, 20); // Thursday
	assert.equal(formatResetWhen(new Date(2026, 10, 13, 0, 0).toISOString(), now), "Tmrw 12am");
	assert.equal(formatResetWhen(new Date(2026, 10, 18, 6, 16).toISOString(), now), "Wed 6:16am");
});

test("formatResetWhen: missing / invalid → null", () => {
	assert.equal(formatResetWhen(null), null);
	assert.equal(formatResetWhen("nope"), null);
});

test("elapsedFraction: share of the window already gone", () => {
	const now = new Date("2026-11-12T22:00:00Z");
	// 5h window resetting in 1h → 4/5 through.
	assert.equal(elapsedFraction({ usedPercent: 1, resetAt: "2026-11-12T23:00:00Z", windowSeconds: 18000 }, now), 0.8);
	// Unknown length → no pace.
	assert.equal(elapsedFraction({ usedPercent: 1, resetAt: "2026-11-12T23:00:00Z" }, now), null);
	// Already reset → clamped to the end.
	assert.equal(elapsedFraction({ usedPercent: 1, resetAt: "2026-11-12T21:00:00Z", windowSeconds: 18000 }, now), 1);
});

test("formatResetWhen: rounds to the nearest minute (a reset at 3:59:59.9 reads 4pm)", () => {
	const now = new Date(2026, 10, 12, 10, 0);
	assert.equal(formatResetWhen(new Date(2026, 10, 12, 15, 59, 59, 900).toISOString(), now), "4pm");
});
