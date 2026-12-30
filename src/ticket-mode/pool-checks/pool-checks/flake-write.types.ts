// @ts-check
import type { PoolContext } from "../../pool/pool-context.types.ts";
import type { CheckStep } from "../../pr-state-machine/red-check-transitions.types.ts";
import type { Entry } from "../../queue/queue-entries-and-outcomes.ts";

/** The run, the pull request and the step whose flakes are written, for the flake log. */
export type FlakeWrite = { ctx: PoolContext; entry: Entry; url: string; step: Extract<CheckStep, { do: "record-pass" }> };
