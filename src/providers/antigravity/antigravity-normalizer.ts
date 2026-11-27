import { worstStatus } from "../status.ts";
import type { StatusThresholds, UsageSnapshot, UsageWindow } from "../types.ts";
import { DEFAULT_THRESHOLDS } from "../types.ts";
import type { AntigravityBucket, AntigravityGroup, AntigravityUsageReport } from "./antigravity-types.ts";

const FIVE_HOURS_SEC = 5 * 3600;
const WEEK_SEC = 7 * 86400;
const EMPTY: UsageWindow = { usedPercent: null, resetAt: null, windowSeconds: null };

/**
 * The Gemini group is the one the Google AI Pro plan meters Gemini models against. The report
 * also carries a "Claude and GPT models" group; the key shows Gemini only.
 */
function findGeminiGroup(groups: AntigravityGroup[]): AntigravityGroup | undefined {
	return (
		groups.find((g) => g.buckets?.some((b) => b.id?.startsWith("gemini-"))) ??
		groups.find((g) => /^gemini/i.test(g.name?.trim() ?? ""))
	);
}

function bucketKind(bucket: AntigravityBucket): "session" | "weekly" | null {
	const tag = `${bucket.window ?? ""} ${bucket.id ?? ""} ${bucket.name ?? ""}`.toLowerCase();
	if (/week/.test(tag)) {
		return "weekly";
	}
	if (/\b5h\b|five hour|-5h/.test(tag)) {
		return "session";
	}
	return null;
}

/**
 * `reset_time` at or before the epoch means the window has not been touched (it reads 100%
 * remaining with no reset), so there is no reset to show.
 */
function normalizeReset(value: string | null | undefined): string | null {
	if (typeof value !== "string") {
		return null;
	}
	const ms = Date.parse(value);
	return Number.isFinite(ms) && ms > 0 ? new Date(ms).toISOString() : null;
}

function normalizeBucket(bucket: AntigravityBucket, windowSeconds: number): UsageWindow {
	const remaining = bucket.remaining_fraction;
	const usedPercent =
		typeof remaining === "number" && Number.isFinite(remaining)
			? Math.max(0, Math.min(100, Math.round((1 - remaining) * 100)))
			: null;
	return { usedPercent, resetAt: normalizeReset(bucket.reset_time), windowSeconds };
}

/** Parse the tab-separated `response` text when the structured `command.data` is missing. */
function groupsFromText(text: string): AntigravityGroup[] {
	const byName = new Map<string, AntigravityBucket[]>();
	for (const line of text.split(/\r?\n/)) {
		const [group, name, percent, reset] = line.split("\t").map((cell) => cell?.trim());
		const pct = Number.parseFloat(percent ?? "");
		if (!group || !name || !Number.isFinite(pct)) {
			continue;
		}
		const buckets = byName.get(group) ?? [];
		buckets.push({ name, remaining_fraction: pct / 100, reset_time: reset ?? null });
		byName.set(group, buckets);
	}
	return [...byName].map(([name, buckets]) => ({ name, buckets }));
}

/**
 * Normalize an Antigravity CLI usage report into a {@link UsageSnapshot}: the Gemini group's
 * 5-hour bucket becomes `session`, its weekly bucket `weekly`. Incomplete reports never throw;
 * missing buckets become unknown windows.
 */
export function normalizeAntigravityUsage(
	raw: AntigravityUsageReport,
	thresholds: StatusThresholds = DEFAULT_THRESHOLDS,
	now: Date = new Date(),
): UsageSnapshot {
	const structured = raw.command?.data?.groups;
	const groups = Array.isArray(structured) && structured.length > 0 ? structured : groupsFromText(raw.response ?? "");
	const gemini = findGeminiGroup(groups);

	let session = EMPTY;
	let weekly = EMPTY;
	for (const bucket of gemini?.buckets ?? []) {
		const kind = bucketKind(bucket);
		if (kind === "session") {
			session = normalizeBucket(bucket, FIVE_HOURS_SEC);
		} else if (kind === "weekly") {
			weekly = normalizeBucket(bucket, WEEK_SEC);
		}
	}

	return {
		provider: "antigravity",
		session,
		weekly,
		status: worstStatus(session, weekly, thresholds),
		updatedAt: now.toISOString(),
		stale: false,
		thresholds,
	};
}
