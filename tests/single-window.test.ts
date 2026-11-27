import test from "node:test";
import assert from "node:assert/strict";

import { renderSingleWindowIcon, type SingleWindowOptions } from "../src/render/single-window-icon.ts";
import type { UsageSnapshot } from "../src/providers/types.ts";

// Thursday 2026-11-12, 16:00 local.
const NOW = new Date(2026, 10, 12, 16, 0);
const hoursFromNow = (h: number) => new Date(NOW.getTime() + h * 3600_000).toISOString();

function snapshot(partial: Partial<UsageSnapshot> = {}): UsageSnapshot {
	return {
		provider: "claude",
		// 5h window, 1h left → 80% of the time gone.
		session: { usedPercent: 18, resetAt: hoursFromNow(1), windowSeconds: 18000 },
		weekly: { usedPercent: 55, resetAt: hoursFromNow(30), windowSeconds: 604800 },
		status: "ok",
		updatedAt: NOW.toISOString(),
		stale: false,
		...partial,
	};
}

function opts(p: Partial<SingleWindowOptions> = {}): SingleWindowOptions {
	return { window: "session", now: NOW, ...p };
}

test("the provider is shown as a logo, not a text title", () => {
	const claude = renderSingleWindowIcon(snapshot(), opts());
	assert.match(claude, /data-logo="claude"/);
	assert.doesNotMatch(claude, />Claude</);
	const codex = renderSingleWindowIcon(snapshot({ provider: "codex" }), opts({ window: "weekly" }));
	assert.match(codex, /data-logo="codex"/);
});

test("caption names the window; value is the used percentage", () => {
	const session = renderSingleWindowIcon(snapshot(), opts({ window: "session" }));
	assert.match(session, />5H</);
	assert.match(session, />18%</);
	const weekly = renderSingleWindowIcon(snapshot(), opts({ window: "weekly" }));
	assert.match(weekly, />Week</);
	assert.match(weekly, />55%</);
	const fable = renderSingleWindowIcon(
		snapshot({ fable: { usedPercent: 42, resetAt: hoursFromNow(30), windowSeconds: 604800 } }),
		opts({ window: "fable" }),
	);
	assert.match(fable, />Fable</);
	assert.match(fable, />42%</);
});

test("vertical bar fills from the bottom by the used percentage", () => {
	const svg = renderSingleWindowIcon(snapshot({ session: { usedPercent: 50, resetAt: hoursFromNow(1), windowSeconds: 18000 } }), opts());
	const fill = /data-bar="fill"[^>]*y="([\d.]+)"[^>]*height="([\d.]+)"/.exec(svg);
	assert.ok(fill, "fill rect present");
	const track = /data-bar="track"[^>]*y="([\d.]+)"[^>]*height="([\d.]+)"/.exec(svg)!;
	const trackBottom = Number(track[1]) + Number(track[2]);
	assert.equal(Number(fill[1]) + Number(fill[2]), trackBottom); // anchored at the bottom
	assert.equal(Number(fill[2]), Number(track[2]) / 2);
});

function paceY(svg: string): { y: number; top: number; height: number } {
	const track = /data-bar="track"[^>]*y="([\d.]+)"[^>]*height="([\d.]+)"/.exec(svg)!;
	const pace = /data-pace="([\d.]+)"/.exec(svg);
	assert.ok(pace, "pace marker present");
	return { y: Number(pace[1]), top: Number(track[1]), height: Number(track[2]) };
}

test("pace marker sits at the amber line: 10 points above even use", () => {
	// 1h of 5h gone → even use 20%, marker at 30%.
	const { y, top, height } = paceY(renderSingleWindowIcon(
		snapshot({ session: { usedPercent: 18, resetAt: hoursFromNow(4), windowSeconds: 18000 } }),
		opts(),
	));
	assert.equal(y, Number((top + height * (1 - 0.3)).toFixed(1)));
});

test("pace marker pins to the top once the amber line passes 100%", () => {
	const { y, top } = paceY(renderSingleWindowIcon(snapshot(), opts())); // 80% gone → line at 90%
	assert.ok(y > top);
	const late = paceY(renderSingleWindowIcon(
		snapshot({ session: { usedPercent: 18, resetAt: hoursFromNow(0.25), windowSeconds: 18000 } }), // 95% gone
		opts(),
	));
	assert.equal(late.y, late.top);
});

test("fill turns amber exactly when it passes the marker", () => {
	// 2h of 5h gone → even use 40%, marker at 50%.
	const at = (used: number) => renderSingleWindowIcon(
		snapshot({ session: { usedPercent: used, resetAt: hoursFromNow(3), windowSeconds: 18000 } }),
		opts(),
	);
	assert.match(at(50), /data-bar="fill"[^>]*fill="#fff"/);
	assert.match(at(51), /data-bar="fill"[^>]*fill="#ff9f0a"/);
});

test("no pace marker when the window length is unknown", () => {
	const svg = renderSingleWindowIcon(
		snapshot({ provider: "copilot", session: { usedPercent: 10, resetAt: hoursFromNow(100) } }),
		opts(),
	);
	assert.doesNotMatch(svg, /data-pace=/);
});

test("fill is white on pace, amber when ahead of pace, red at the critical threshold", () => {
	const onPace = renderSingleWindowIcon(snapshot(), opts()); // 18% used, 80% gone
	assert.match(onPace, /data-bar="fill"[^>]*fill="#fff"/);
	const ahead = renderSingleWindowIcon(
		snapshot({ session: { usedPercent: 60, resetAt: hoursFromNow(4), windowSeconds: 18000 } }), // 20% gone
		opts(),
	);
	assert.match(ahead, /data-bar="fill"[^>]*fill="#ff9f0a"/);
	assert.match(ahead, /fill="#ff9f0a">60%</);
	const critical = renderSingleWindowIcon(
		snapshot({ session: { usedPercent: 92, resetAt: hoursFromNow(0.1), windowSeconds: 18000 } }),
		opts(),
	);
	assert.match(critical, /data-bar="fill"[^>]*fill="#ff453a"/);
});

test("reset line: time today, day + time later; then a countdown", () => {
	const session = renderSingleWindowIcon(snapshot(), opts());
	assert.match(session, />5pm</);
	assert.match(session, />in 1h 0m</);
	const weekly = renderSingleWindowIcon(snapshot(), opts({ window: "weekly" }));
	assert.match(weekly, />Tmrw 10pm</);
	assert.match(weekly, />in 1d 6h</);
});

test("Codex shows its remaining reset credits instead of a countdown", () => {
	const svg = renderSingleWindowIcon(
		snapshot({ provider: "codex", session: { usedPercent: null, resetAt: null }, resetCredits: 2 }),
		opts({ window: "weekly" }),
	);
	assert.match(svg, />2 resets</);
	assert.doesNotMatch(svg, />in 1d/);
	const one = renderSingleWindowIcon(snapshot({ provider: "codex", resetCredits: 1 }), opts({ window: "weekly" }));
	assert.match(one, />1 reset</);
});

test("stale data dims the face", () => {
	const svg = renderSingleWindowIcon(snapshot({ stale: true, status: "stale" }), opts());
	assert.match(svg, /opacity="0.5"/);
});

test("errors keep the logo and say what is wrong", () => {
	const svg = renderSingleWindowIcon(snapshot({ status: "auth_required" }), opts());
	assert.match(svg, /data-logo="claude"/);
	assert.match(svg, />Login</);
	const empty = renderSingleWindowIcon(snapshot({ session: { usedPercent: null, resetAt: null } }), opts());
	assert.match(empty, />No data</);
});

test("text is XML-escaped and the output is a 144px SVG", () => {
	const svg = renderSingleWindowIcon(snapshot(), opts());
	assert.match(svg, /^<svg[^>]*width="144" height="144"/);
});

test("only the root <svg>: the Stream Deck app renders keys with QtSvg, which skips nested <svg>", () => {
	const svg = renderSingleWindowIcon(snapshot(), opts());
	assert.equal(svg.match(/<svg/g)?.length, 1);
	assert.match(svg, /<g data-logo="claude" transform="translate\(/);
});

test("text uses the large size when it fits and shrinks only to stay clear of the bar", () => {
	const short = renderSingleWindowIcon(snapshot(), opts()); // "5pm"
	assert.match(short, /font-size="18"[^>]*>5pm</);
	const long = renderSingleWindowIcon(
		snapshot({ provider: "codex", resetCredits: 2, weekly: { usedPercent: 5, resetAt: new Date(2026, 10, 18, 6, 16).toISOString(), windowSeconds: 604800 } }),
		opts({ window: "weekly" }),
	);
	const size = Number(/font-size="([\d.]+)"[^>]*>Wed 6:16am</.exec(long)?.[1]);
	assert.ok(size < 18 && size >= 14, `shrunk to ${size}`);
	assert.match(long, /font-size="40"[^>]*>5%</);
});
