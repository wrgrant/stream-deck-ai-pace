import { execFile } from "node:child_process";
import { access, readFile } from "node:fs/promises";
import { constants } from "node:fs";
import os from "node:os";
import path from "node:path";

import { authRequired, genericError } from "../../utils/errors.ts";
import { resolveCredentialsPath } from "../../utils/paths.ts";
import type { AntigravityUsageReport } from "./antigravity-types.ts";

/** The report answers in about two seconds; allow for a cold start of the 230 MB binary. */
const USAGE_TIMEOUT_MS = 30_000;
/** The JSON report is a few kilobytes. */
const MAX_OUTPUT_BYTES = 1024 * 1024;

/** Injectable subprocess seam, so tests can check the exact invocation. */
export type AntigravityExec = (
	file: string,
	args: readonly string[],
	options: { shell: false; timeout: number; maxBuffer: number; windowsHide: boolean; env: NodeJS.ProcessEnv },
) => Promise<{ stdout: string }>;

const defaultExec: AntigravityExec = (file, args, options) =>
	new Promise((resolve, reject) => {
		execFile(file, [...args], options, (err, stdout) => (err ? reject(err) : resolve({ stdout: String(stdout) })));
	});

/**
 * Candidate CLI locations, most specific first. The Stream Deck app launches plugins with a
 * minimal PATH, so the usual install locations are listed explicitly:
 *  1. `ANTIGRAVITY_CLI_PATH`;
 *  2. the copy T3 Code installs and keeps updated (its `active.json` names the current release);
 *  3. the standalone `agy` installs.
 */
export async function antigravityCliCandidates(home: string = os.homedir()): Promise<string[]> {
	const candidates: string[] = [];
	const fromEnv = process.env.ANTIGRAVITY_CLI_PATH?.trim();
	if (fromEnv) {
		candidates.push(fromEnv);
	}
	const t3Root = path.join(home, ".t3", "tools", "antigravity-acp", `${process.platform}-${process.arch}`);
	try {
		const active = JSON.parse(await readFile(path.join(t3Root, "active.json"), "utf-8")) as { releaseId?: unknown };
		if (typeof active.releaseId === "string" && /^[A-Za-z0-9._-]+$/.test(active.releaseId)) {
			candidates.push(path.join(t3Root, "versions", active.releaseId, "antigravity"));
		}
	} catch {
		// No T3 install; fall through to the standalone locations.
	}
	candidates.push(path.join(home, ".local", "bin", "agy"), "/opt/homebrew/bin/agy", "/usr/local/bin/agy");
	return candidates;
}

/**
 * Resolve the CLI to run: the Property Inspector override when set, else the first executable
 * candidate.
 *
 * @throws {UsageError} `auth_required` when no CLI is found (the key reads "Login", which is the
 *   action that fixes it: install and sign in to Antigravity).
 */
export async function resolveAntigravityCli(customPath?: string): Promise<string> {
	const candidates = customPath?.trim() ? [resolveCredentialsPath("", customPath)] : await antigravityCliCandidates();
	for (const candidate of candidates) {
		try {
			await access(candidate, constants.X_OK);
			return candidate;
		} catch {
			// Not installed here; try the next location.
		}
	}
	throw authRequired("Antigravity CLI not found. Install it (or Antigravity in T3 Code) and sign in.");
}

/**
 * Run the CLI's `/usage` report. It answers locally from the CLI's own Google sign-in, which
 * the CLI keeps and renews; this plugin never reads or refreshes that credential.
 *
 * Auto-update is turned off for this call so polling never swaps the binary under a running
 * session.
 *
 * @throws {UsageError} `auth_required` when the CLI reports a sign-in problem, `error` otherwise.
 */
export async function fetchAntigravityUsage(
	cliPath: string,
	execImpl: AntigravityExec = defaultExec,
): Promise<AntigravityUsageReport> {
	let stdout: string;
	try {
		({ stdout } = await execImpl(cliPath, ["-p", "/usage", "--output-format", "json"], {
			shell: false,
			timeout: USAGE_TIMEOUT_MS,
			maxBuffer: MAX_OUTPUT_BYTES,
			windowsHide: true,
			env: { ...process.env, AGY_CLI_DISABLE_AUTO_UPDATE: "true" },
		}));
	} catch (err) {
		const e = err as { killed?: boolean; stdout?: unknown; stderr?: unknown };
		const output = `${String(e.stdout ?? "")}\n${String(e.stderr ?? "")}`;
		if (looksLikeSignIn(output)) {
			throw authRequired("Antigravity is signed out. Sign in to Antigravity again.");
		}
		throw genericError(e.killed ? "Antigravity usage report timed out." : "Antigravity usage report failed.");
	}

	let report: AntigravityUsageReport;
	try {
		report = JSON.parse(stdout) as AntigravityUsageReport;
	} catch {
		throw genericError("Antigravity usage report was not valid JSON.");
	}
	if (report.status && report.status !== "SUCCESS") {
		if (looksLikeSignIn(report.response ?? "")) {
			throw authRequired("Antigravity is signed out. Sign in to Antigravity again.");
		}
		throw genericError(`Antigravity usage report returned ${report.status}.`);
	}
	return report;
}

function looksLikeSignIn(text: string): boolean {
	return /sign[\s-]?in|log[\s-]?in|unauthenticated|not authenticated|oauth/i.test(text);
}
