import { UsageCache } from "../../cache/ttl-cache.ts";
import { genericError } from "../../utils/errors.ts";
import { noopLogger, type SafeLogger } from "../../utils/logger.ts";
import type { GetUsageOptions, Provider, StatusThresholds, UsageSnapshot } from "../types.ts";
import { DEFAULT_THRESHOLDS } from "../types.ts";
import { fetchAntigravityUsage, resolveAntigravityCli } from "./antigravity-cli.ts";
import type { AntigravityUsageReport } from "./antigravity-types.ts";
import { normalizeAntigravityUsage } from "./antigravity-normalizer.ts";

/** Injectable dependencies — real implementations by default, overridable in tests. */
export interface AntigravityProviderDeps {
	resolveCli: (customPath?: string) => Promise<string>;
	fetchUsage: (cliPath: string) => Promise<AntigravityUsageReport>;
	now: () => number;
}

const defaultDeps: AntigravityProviderDeps = {
	resolveCli: resolveAntigravityCli,
	fetchUsage: (cliPath) => fetchAntigravityUsage(cliPath),
	now: Date.now,
};

export interface AntigravityProviderOptions {
	cache: UsageCache;
	thresholds?: StatusThresholds;
	/** Path to the Antigravity CLI, overriding discovery. */
	customCredentialsPath?: string;
	logger?: SafeLogger;
	deps?: Partial<AntigravityProviderDeps>;
}

/**
 * Antigravity provider: the Gemini 5-hour and weekly windows of a Google AI plan, read from the
 * Antigravity CLI's `/usage` report behind the shared {@link UsageCache}. Always resolves to a
 * {@link UsageSnapshot}.
 */
export class AntigravityProvider implements Provider {
	private readonly cache: UsageCache;
	private readonly thresholds: StatusThresholds;
	private readonly customCredentialsPath?: string;
	private readonly log: SafeLogger;
	private readonly deps: AntigravityProviderDeps;

	constructor(options: AntigravityProviderOptions) {
		this.cache = options.cache;
		this.thresholds = options.thresholds ?? DEFAULT_THRESHOLDS;
		this.customCredentialsPath = options.customCredentialsPath;
		this.log = options.logger ?? noopLogger;
		this.deps = { ...defaultDeps, ...options.deps };
	}

	async getUsage(options: GetUsageOptions = {}): Promise<UsageSnapshot> {
		const snapshot = await this.cache.get(() => this.runPipeline(), { force: options.force });
		this.log.info(`antigravity usage: status=${snapshot.status} stale=${snapshot.stale}`);
		return snapshot;
	}

	private async runPipeline(): Promise<UsageSnapshot> {
		const cli = await this.deps.resolveCli(this.customCredentialsPath);
		const raw = await this.deps.fetchUsage(cli);
		const snapshot = normalizeAntigravityUsage(raw, this.thresholds, new Date(this.deps.now()));
		if (snapshot.session.usedPercent === null && snapshot.weekly.usedPercent === null) {
			throw genericError("Antigravity usage report had no Gemini limits.");
		}
		return snapshot;
	}
}
