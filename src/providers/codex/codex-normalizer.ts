import { worstStatus } from "../status.ts";
import type { StatusThresholds, UsageSnapshot, UsageWindow } from "../types.ts";
import { DEFAULT_THRESHOLDS } from "../types.ts";
import type { CodexRateLimitWindow, CodexUsageResponse } from "./codex-types.ts";

/** Windows up to a day long are the short "session" window; longer ones are weekly. */
const SESSION_MAX_SEC = 86400;

/**
 * Convert a raw Codex rate-limit window into the normalized {@link UsageWindow}.
 *
 * `used_percent` is already a 0..100 percentage (clamped + rounded). `reset_at` is a unix
 * timestamp in **seconds** → converted to an ISO string. Missing values become `null`.
 */
function normalizeWindow(window: CodexRateLimitWindow | null | undefined): UsageWindow {
	const pct = window?.used_percent;
	const usedPercent =
		typeof pct === "number" && Number.isFinite(pct) ? Math.max(0, Math.min(100, Math.round(pct))) : null;
	const resetAt =
		typeof window?.reset_at === "number" && Number.isFinite(window.reset_at)
			? new Date(window.reset_at * 1000).toISOString()
			: null;
	const length = window?.limit_window_seconds;
	const windowSeconds = typeof length === "number" && Number.isFinite(length) && length > 0 ? length : null;
	return { usedPercent, resetAt, windowSeconds };
}

const EMPTY: UsageWindow = { usedPercent: null, resetAt: null, windowSeconds: null };

/**
 * Normalize a raw Codex usage response into a provider-agnostic {@link UsageSnapshot}.
 *
 * Each window lands in `session` or `weekly` by its length, because the slot it arrives in is
 * not stable: weekly-only plans send the 7-day window as `primary_window`. A window of unknown
 * length keeps the slot mapping (primary → session, secondary → weekly). An incomplete response
 * never throws.
 */
export function normalizeCodexUsage(
	raw: CodexUsageResponse,
	thresholds: StatusThresholds = DEFAULT_THRESHOLDS,
	now: Date = new Date(),
): UsageSnapshot {
	const rateLimit = raw.rate_limit ?? undefined;
	let session = EMPTY;
	let weekly = EMPTY;
	const slots: Array<[CodexRateLimitWindow | null | undefined, "session" | "weekly"]> = [
		[rateLimit?.primary_window, "session"],
		[rateLimit?.secondary_window, "weekly"],
	];
	for (const [rawWindow, slot] of slots) {
		if (!rawWindow) {
			continue;
		}
		const window = normalizeWindow(rawWindow);
		const kind = window.windowSeconds === null ? slot : window.windowSeconds! <= SESSION_MAX_SEC ? "session" : "weekly";
		if (kind === "session") {
			session = window;
		} else {
			weekly = window;
		}
	}

	const credits = raw.rate_limit_reset_credits?.available_count;
	return {
		provider: "codex",
		session,
		weekly,
		resetCredits: typeof credits === "number" && Number.isFinite(credits) ? Math.max(0, Math.round(credits)) : null,
		status: worstStatus(session, weekly, thresholds),
		updatedAt: now.toISOString(),
		stale: false,
		thresholds,
	};
}
