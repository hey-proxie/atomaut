// @ts-check
import type { FailingCheck } from "../../../plugins/contracts/code-host.ts";
import type { CheckHead } from "../../board-view/view-types-and-filters.ts";
import type { PoolContext } from "../../pool/pool-context.types.ts";
import type { CheckStep } from "../../pr-state-machine/red-check-transitions.types.ts";
import type { Entry } from "../../queue/queue-entries-and-outcomes.ts";

/** What the answer of a finished step is made from: the run, the pull request, its checks outside the run, the step and the record held before. */
export type FinishInput = { entry: Entry; url: string; outside: readonly FailingCheck[]; step: CheckStep; previous?: CheckHead };

/** The pool's context, the run, the record held for the pull request at its head, and the step the board takes for it. */
export type PerformInput = { ctx: PoolContext; entry: Entry; known: CheckHead | undefined; step: CheckStep; failedAt: number | null };

/** A step the board takes that is logged and recorded: a rerun, or a name for a person. */
export type LoggedStep = Extract<CheckStep, { do: "rerun" | "name" }>;
