import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { chmod, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { UsageCache } from "../src/cache/ttl-cache.ts";
import {
	antigravityCliCandidates,
	fetchAntigravityUsage,
	resolveAntigravityCli,
	type AntigravityExec,
} from "../src/providers/antigravity/antigravity-cli.ts";
import { normalizeAntigravityUsage } from "../src/providers/antigravity/antigravity-normalizer.ts";
import { AntigravityProvider, type AntigravityProviderDeps } from "../src/providers/antigravity/antigravity-provider.ts";
import type { AntigravityUsageReport } from "../src/providers/antigravity/antigravity-types.ts";
import { renderSingleWindowIcon } from "../src/render/single-window-icon.ts";
import { resolveSingleWindowSettings } from "../src/settings/usage-settings.ts";
import { isUsageError } from "../src/utils/errors.ts";

/** A real `antigravity -p /usage --output-format json` report from CLI 1.5.18. */
const REPORT = JSON.parse(
	readFileSync(new URL("./fixtures/antigravity-usage.json", import.meta.url), "utf-8"),
) as AntigravityUsageReport;

// --- normalizer --------------------------------------------------------------

test("maps the Gemini group's 5-hour and weekly buckets to session and weekly", () => {
	const snap = normalizeAntigravityUsage(REPORT, undefined, new Date("2026-11-27T19:42:00Z"));
	assert.equal(snap.provider, "antigravity");
	assert.deepEqual(snap.session, { usedPercent: 39, resetAt: "2026-11-27T22:51:21.000Z", windowSeconds: 18000 });
	assert.deepEqual(snap.weekly, { usedPercent: 10, resetAt: "2026-12-04T17:51:21.000Z", windowSeconds: 604800 });
	assert.equal(snap.status, "ok");
});

test("ignores the Claude and GPT group even when it is listed first", () => {
	const groups = [...(REPORT.command?.data?.groups ?? [])].reverse();
	const snap = normalizeAntigravityUsage({ ...REPORT, command: { data: { groups } } });
	assert.equal(snap.session.usedPercent, 39);
});

test("an untouched window (epoch reset) reads 0% with no reset time", () => {
	const snap = normalizeAntigravityUsage({
		command: {
			data: {
				groups: [{ name: "Gemini Models", buckets: [{ id: "gemini-5h", window: "5h", remaining_fraction: 1, reset_time: "1970-01-01T00:00:00Z" }] }],
			},
		},
	});
	assert.equal(snap.session.usedPercent, 0);
	assert.equal(snap.session.resetAt, null);
	assert.equal(snap.weekly.usedPercent, null);
});

test("falls back to the tab-separated text when the structured data is missing", () => {
	const snap = normalizeAntigravityUsage({ status: "SUCCESS", response: REPORT.response });
	assert.equal(snap.session.usedPercent, 39);
	assert.equal(snap.weekly.usedPercent, 10);
	assert.equal(snap.weekly.resetAt, "2026-12-04T17:51:21.000Z");
});

test("an exhausted 5-hour window is limited", () => {
	const snap = normalizeAntigravityUsage({
		command: { data: { groups: [{ name: "Gemini Models", buckets: [{ id: "gemini-5h", window: "5h", remaining_fraction: 0, reset_time: "2026-11-27T22:51:21Z" }] }] } },
	});
	assert.equal(snap.session.usedPercent, 100);
	assert.equal(snap.status, "limited");
});

// --- CLI ---------------------------------------------------------------------

test("runs /usage in print mode with JSON output, no shell, and auto-update off", async () => {
	let call: { file: string; args: readonly string[]; options: Parameters<AntigravityExec>[2] } | undefined;
	const report = await fetchAntigravityUsage("/bin/agy", async (file, args, options) => {
		call = { file, args, options };
		return { stdout: JSON.stringify(REPORT) };
	});
	assert.equal(report.status, "SUCCESS");
	assert.equal(call?.file, "/bin/agy");
	assert.deepEqual(call?.args, ["-p", "/usage", "--output-format", "json"]);
	assert.equal(call?.options.shell, false);
	assert.equal(call?.options.env.AGY_CLI_DISABLE_AUTO_UPDATE, "true");
});

test("a signed-out CLI surfaces auth_required; other failures surface error", async () => {
	await assert.rejects(
		fetchAntigravityUsage("/bin/agy", async () => {
			throw Object.assign(new Error("exit 1"), { stdout: "", stderr: "Please sign in to continue" });
		}),
		(err) => isUsageError(err) && err.status === "auth_required",
	);
	await assert.rejects(
		fetchAntigravityUsage("/bin/agy", async () => ({ stdout: "not json" })),
		(err) => isUsageError(err) && err.status === "error",
	);
	await assert.rejects(
		fetchAntigravityUsage("/bin/agy", async () => ({ stdout: JSON.stringify({ status: "FAILED", response: "quota service unavailable" }) })),
		(err) => isUsageError(err) && err.status === "error",
	);
});

test("finds the CLI T3 Code installed from its active.json", async () => {
	const home = await mkdtemp(path.join(os.tmpdir(), "sdai-agy-"));
	try {
		const root = path.join(home, ".t3", "tools", "antigravity-acp", `${process.platform}-${process.arch}`);
		await mkdir(path.join(root, "versions", "abc123"), { recursive: true });
		await writeFile(path.join(root, "active.json"), JSON.stringify({ releaseId: "abc123" }));
		const candidates = await antigravityCliCandidates(home);
		assert.equal(candidates[process.env.ANTIGRAVITY_CLI_PATH ? 1 : 0], path.join(root, "versions", "abc123", "antigravity"));
		assert.ok(candidates.includes(path.join(home, ".local", "bin", "agy")));
	} finally {
		await rm(home, { recursive: true, force: true });
	}
});

test("a custom CLI path must be executable", async () => {
	const dir = await mkdtemp(path.join(os.tmpdir(), "sdai-agy-"));
	try {
		const cli = path.join(dir, "agy");
		await writeFile(cli, "#!/bin/sh\n");
		await assert.rejects(resolveAntigravityCli(cli), (err) => isUsageError(err) && err.status === "auth_required");
		await chmod(cli, 0o755);
		assert.equal(await resolveAntigravityCli(cli), cli);
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
});

// --- provider, settings, render ---------------------------------------------

function provider(deps: Partial<AntigravityProviderDeps>): AntigravityProvider {
	return new AntigravityProvider({ cache: new UsageCache({ provider: "antigravity", forceMinIntervalMs: 0 }), deps });
}

test("provider resolves the CLI and returns the Gemini windows", async () => {
	const snap = await provider({ resolveCli: async () => "/bin/agy", fetchUsage: async () => REPORT }).getUsage();
	assert.equal(snap.status, "ok");
	assert.equal(snap.session.usedPercent, 39);
});

test("a report with no Gemini limits is an error, not an empty ok key", async () => {
	const snap = await provider({ resolveCli: async () => "/bin/agy", fetchUsage: async () => ({ status: "SUCCESS", response: "" }) }).getUsage();
	assert.equal(snap.status, "error");
});

test("single-window settings accept antigravity and fall back from fable to weekly", () => {
	assert.deepEqual(resolveSingleWindowSettings({ provider: "antigravity", window: "session" }), { provider: "antigravity", window: "session" });
	assert.deepEqual(resolveSingleWindowSettings({ provider: "antigravity", window: "fable" }), { provider: "antigravity", window: "weekly" });
});

test("the key draws the Antigravity logo with the 5H caption", () => {
	const snap = normalizeAntigravityUsage(REPORT, undefined, new Date("2026-11-27T19:42:00Z"));
	const svg = renderSingleWindowIcon(snap, { window: "session", now: new Date("2026-11-27T19:42:00Z") });
	assert.match(svg, /data-logo="antigravity"/);
	assert.match(svg, />5H</);
	assert.match(svg, />39%</);
});
