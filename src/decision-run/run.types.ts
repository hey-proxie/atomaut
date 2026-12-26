import type { Brief } from "./brief.types.ts";
import type { JsonSchema } from "../lib/values/json-schema-check.types.ts";

/** The brief, schema, tier and caps of one decision run. */
export type DecisionRunInput = Readonly<{
  brief: Brief;
  schema: JsonSchema;
  /** The model tier handed to `--model`. */
  tier: string;
  maxTurns: number;
  maxBudgetUsd: number;
  timeoutMs: number;
}>;

export type ExecOptions = Readonly<{ stdin: string; env: Readonly<Record<string, string>>; cwd: string; timeoutMs: number }>;
export type ExecResult = Readonly<{ exitCode: number; stdout: string; timedOut?: boolean }>;
export type DecisionRunDependencies = Readonly<{
  /** Runs `claude` with `argv`. May reject; a rejection is `exit-nonzero`. */
  exec: (argv: readonly string[], options: ExecOptions) => Promise<ExecResult>;
  /** The fixed working directory every decision run starts in. */
  cwd: string;
}>;

export type DecisionFailure = "timeout" | "exit-nonzero" | "unparseable" | "schema-mismatch" | "over-budget";
export type DecisionRunResult =
  | Readonly<{ ok: true; decision: unknown; runId: string; usage: Readonly<{ cacheReadTokens: number; cacheCreationTokens: number; costUsd: number }> }>
  | Readonly<{ ok: false; reason: DecisionFailure }>;


/** One call the decision run made to `exec`: the argv it ran with and the options it ran under. */
export type ExecCall = { argv: readonly string[]; options: ExecOptions };

/** What a stubbed `exec` answers with: a fixed result, or one a function computes. */
export type ExecReply = ExecResult | (() => Promise<ExecResult>);
