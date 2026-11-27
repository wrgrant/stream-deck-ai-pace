/**
 * Raw shape of the Antigravity CLI's usage report: `antigravity -p /usage --output-format json`.
 *
 * The `/usage` slash command answers locally without a model turn (0 tokens). Confirmed against
 * CLI 1.5.18. Unofficial — every field is optional and may change between CLI versions.
 */

export interface AntigravityBucket {
	/** e.g. `gemini-5h`, `gemini-weekly`, `3p-5h`, `3p-weekly`. */
	id?: string | null;
	/** e.g. "Five Hour Limit Remaining". */
	name?: string | null;
	/** `5h` or `weekly`. */
	window?: string | null;
	/** 0..1 share of the window still available. */
	remaining_fraction?: number | null;
	/** ISO timestamp. The Unix epoch (1970-01-01) means the window is untouched and has no reset. */
	reset_time?: string | null;
}

export interface AntigravityGroup {
	/** e.g. "Gemini Models", "Claude and GPT models". */
	name?: string | null;
	buckets?: AntigravityBucket[] | null;
}

export interface AntigravityUsageReport {
	/** `SUCCESS` when the report was produced. */
	status?: string | null;
	/** The report as tab-separated text lines (group, bucket name, percent, reset). */
	response?: string | null;
	command?: {
		name?: string | null;
		data?: {
			groups?: AntigravityGroup[] | null;
		} | null;
	} | null;
}
