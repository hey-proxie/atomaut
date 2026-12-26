import type { ExecOptions, ExecResult } from "../../../src/plugins/manifest.ts";

/** The environment of a call, which is what an account is told by. */
export type Environment = Pick<ExecOptions, "env" | "withoutEnv" | "timeoutMs">;

/** What a test's `gh` answers a call: the call's words and its options. */
export type GhAnswer = (said: string, options: ExecOptions) => ExecResult;

/** The rate limit pools `gh api rate_limit` prints: each resource's calls left and the epoch second it resets at. */
export type RateLimitPools = { resources: Record<string, { remaining: number; reset: number }> };
